import { describe, expect, it } from 'vitest';
import { POLL_CODE_ALPHABET } from '../src/polls.js';
import { setup } from './helpers.js';

const pollInput = { question: 'Which cloud is faster?', options: ['AWS', 'Azure', 'Same'] };

async function scenario() {
  const s = setup();
  const lecturer = await s.userAs('lecturer', 'lecturer@uni.edu');
  const otherLecturer = await s.userAs('lecturer', 'other@uni.edu');
  const student = await s.userAs('student', 'student1@uni.edu');
  const student2 = await s.userAs('student', 'student2@uni.edu');
  return { ...s, lecturer, otherLecturer, student, student2 };
}

describe('PollService: creating polls', () => {
  it('creates a draft poll with a 6-character join code and option ids', async () => {
    const { polls, lecturer } = await scenario();
    const poll = await polls.createPoll(lecturer, pollInput);

    expect(poll.status).toBe('draft');
    expect(poll.ownerId).toBe(lecturer.userId);
    expect(poll.code).toHaveLength(6);
    expect([...poll.code].every((c) => POLL_CODE_ALPHABET.includes(c))).toBe(true);
    expect(poll.options).toEqual([
      { id: 'o1', text: 'AWS' },
      { id: 'o2', text: 'Azure' },
      { id: 'o3', text: 'Same' },
    ]);
    expect(poll).toMatchObject({ version: 1, originProvider: 'local' });
  });

  it('does not let a student create a poll', async () => {
    const { polls, student } = await scenario();
    await expect(polls.createPoll(student, pollInput)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it.each([
    ['only one option', { question: 'Q?', options: ['A'] }],
    ['duplicate options', { question: 'Q?', options: ['Yes', 'yes'] }],
    ['empty question', { question: '   ', options: ['A', 'B'] }],
    ['eleven options', { question: 'Q?', options: Array.from({ length: 11 }, (_, i) => `Option ${i}`) }],
  ])('rejects a poll with %s', async (_label, input) => {
    const { polls, lecturer } = await scenario();
    await expect(polls.createPoll(lecturer, input)).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('lists only the lecturer’s own polls', async () => {
    const { polls, lecturer, otherLecturer } = await scenario();
    await polls.createPoll(lecturer, pollInput);
    await polls.createPoll(otherLecturer, pollInput);
    const mine = await polls.listMyPolls(lecturer);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.ownerId).toBe(lecturer.userId);
  });
});

describe('PollService: opening and closing', () => {
  it('lets the owner open and close a poll, increasing the version', async () => {
    const { polls, lecturer } = await scenario();
    const poll = await polls.createPoll(lecturer, pollInput);
    const opened = await polls.setStatus(lecturer, poll.id, { status: 'open' });
    expect(opened).toMatchObject({ status: 'open', version: 2 });
    const closed = await polls.setStatus(lecturer, poll.id, { status: 'closed' });
    expect(closed).toMatchObject({ status: 'closed', version: 3 });
  });

  it('does not let another lecturer change the status', async () => {
    const { polls, lecturer, otherLecturer } = await scenario();
    const poll = await polls.createPoll(lecturer, pollInput);
    await expect(polls.setStatus(otherLecturer, poll.id, { status: 'open' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('rejects an invalid status', async () => {
    const { polls, lecturer } = await scenario();
    const poll = await polls.createPoll(lecturer, pollInput);
    await expect(polls.setStatus(lecturer, poll.id, { status: 'draft' })).rejects.toMatchObject({
      code: 'VALIDATION',
    });
  });

  it('detects a concurrent update with optimistic locking', async () => {
    const { polls, repo, lecturer } = await scenario();
    const poll = await polls.createPoll(lecturer, pollInput);
    await polls.setStatus(lecturer, poll.id, { status: 'open' }); // version is now 2
    await expect(repo.updatePoll({ ...poll, status: 'closed' }, 1)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('PollService: joining, voting and results', () => {
  it('hides draft polls from students', async () => {
    const { polls, lecturer, student } = await scenario();
    const poll = await polls.createPoll(lecturer, pollInput);
    await expect(polls.joinByCode(student, poll.code)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(polls.getResults(student, poll.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(polls.vote(student, poll.id, { optionId: 'o1' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('runs a full poll: open, join by code, vote, results', async () => {
    const { polls, lecturer, student, student2 } = await scenario();
    const poll = await polls.createPoll(lecturer, pollInput);
    await polls.setStatus(lecturer, poll.id, { status: 'open' });

    const joined = await polls.joinByCode(student, ` ${poll.code.toLowerCase()} `); // forgiving input
    expect(joined.id).toBe(poll.id);

    await polls.vote(student, poll.id, { optionId: 'o1' });
    await polls.vote(student2, poll.id, { optionId: 'o2' });

    const results = await polls.getResults(lecturer, poll.id);
    expect(results.totalVotes).toBe(2);
    expect(results.options.map((o) => o.votes)).toEqual([1, 1, 0]);
    expect(results.myVote).toBeNull(); // the lecturer did not vote

    const studentView = await polls.getResults(student, poll.id);
    expect(studentView.myVote).toBe('o1');
  });

  it('counts a student once even if they vote again (changes the vote)', async () => {
    const { polls, lecturer, student } = await scenario();
    const poll = await polls.createPoll(lecturer, pollInput);
    await polls.setStatus(lecturer, poll.id, { status: 'open' });

    const first = await polls.vote(student, poll.id, { optionId: 'o1' });
    const second = await polls.vote(student, poll.id, { optionId: 'o3' });
    expect(second.version).toBe(2);
    expect(second.createdAt).toBe(first.createdAt);

    const results = await polls.getResults(student, poll.id);
    expect(results.totalVotes).toBe(1);
    expect(results.options.map((o) => o.votes)).toEqual([0, 0, 1]);
  });

  it('rejects votes on a closed poll', async () => {
    const { polls, lecturer, student } = await scenario();
    const poll = await polls.createPoll(lecturer, pollInput);
    await polls.setStatus(lecturer, poll.id, { status: 'open' });
    await polls.setStatus(lecturer, poll.id, { status: 'closed' });
    await expect(polls.vote(student, poll.id, { optionId: 'o1' })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'This poll is closed',
    });
    // results remain visible after closing
    await expect(polls.getResults(student, poll.id)).resolves.toMatchObject({ status: 'closed' });
  });

  it('rejects an option that is not part of the poll', async () => {
    const { polls, lecturer, student } = await scenario();
    const poll = await polls.createPoll(lecturer, pollInput);
    await polls.setStatus(lecturer, poll.id, { status: 'open' });
    await expect(polls.vote(student, poll.id, { optionId: 'o9' })).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('does not let a lecturer vote', async () => {
    const { polls, lecturer } = await scenario();
    const poll = await polls.createPoll(lecturer, pollInput);
    await polls.setStatus(lecturer, poll.id, { status: 'open' });
    await expect(polls.vote(lecturer, poll.id, { optionId: 'o1' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('rejects a malformed join code', async () => {
    const { polls, student } = await scenario();
    await expect(polls.joinByCode(student, 'ABC')).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});
