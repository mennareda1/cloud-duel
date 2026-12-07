/**
 * Repository "contract" tests: one set of tests that every storage
 * implementation (memory, DynamoDB, Cosmos DB) must pass. This proves all
 * clouds behave the same way for the business logic.
 *
 * Only for tests: it imports vitest.
 */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Repository } from '../repository.js';
import type { Poll, User, Vote } from '../types.js';

const NOW = '2026-01-01T00:00:00.000Z';

export function makeUser(overrides: Partial<User> = {}): User {
  const id = randomUUID();
  return {
    id,
    email: `user-${id}@uni.edu`,
    name: 'Test User',
    role: 'student',
    passwordHash: '$2b$04$hashhashhashhashhashhu',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
    originProvider: 'local',
    ...overrides,
  };
}

export function makePoll(overrides: Partial<Poll> = {}): Poll {
  return {
    id: randomUUID(),
    code: randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase(),
    ownerId: randomUUID(),
    question: 'Which cloud?',
    options: [
      { id: 'o1', text: 'AWS' },
      { id: 'o2', text: 'Azure' },
    ],
    status: 'draft',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
    originProvider: 'local',
    ...overrides,
  };
}

export function makeVote(overrides: Partial<Vote> = {}): Vote {
  return {
    pollId: randomUUID(),
    studentId: randomUUID(),
    optionId: 'o1',
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
    originProvider: 'local',
    ...overrides,
  };
}

export function runRepositoryContract(name: string, makeRepo: () => Repository | Promise<Repository>): void {
  describe(`Repository contract: ${name}`, () => {
    let repo: Repository;
    beforeEach(async () => {
      repo = await makeRepo();
    });

    it('responds to ping when the database is reachable', async () => {
      await expect(repo.ping()).resolves.toBeUndefined();
    });

    describe('users', () => {
      it('stores a user and finds it by id and by email, unchanged', async () => {
        const user = makeUser();
        await repo.createUser(user);
        expect(await repo.getUserById(user.id)).toEqual(user);
        expect(await repo.getUserByEmail(user.email)).toEqual(user);
      });

      it('returns null for unknown users', async () => {
        expect(await repo.getUserById(randomUUID())).toBeNull();
        expect(await repo.getUserByEmail(`nobody-${randomUUID()}@uni.edu`)).toBeNull();
      });

      it('rejects a second user with the same email', async () => {
        const user = makeUser();
        await repo.createUser(user);
        await expect(repo.createUser(makeUser({ email: user.email }))).rejects.toMatchObject({ code: 'CONFLICT' });
      });
    });

    describe('polls', () => {
      it('stores a poll and finds it by id and by code, unchanged', async () => {
        const poll = makePoll();
        await repo.createPoll(poll);
        expect(await repo.getPollById(poll.id)).toEqual(poll);
        expect(await repo.getPollByCode(poll.code)).toEqual(poll);
      });

      it('returns null for unknown polls', async () => {
        expect(await repo.getPollById(randomUUID())).toBeNull();
        expect(await repo.getPollByCode('ZZZZZZ')).toBeNull();
      });

      it('rejects a second poll with the same code', async () => {
        const poll = makePoll();
        await repo.createPoll(poll);
        await expect(repo.createPoll(makePoll({ code: poll.code }))).rejects.toMatchObject({ code: 'CONFLICT' });
      });

      it('lists only the polls of the given owner', async () => {
        const ownerId = randomUUID();
        const a = makePoll({ ownerId, createdAt: '2026-01-01T10:00:00.000Z' });
        const b = makePoll({ ownerId, createdAt: '2026-01-02T10:00:00.000Z' });
        await repo.createPoll(a);
        await repo.createPoll(b);
        await repo.createPoll(makePoll()); // someone else's
        const listed = await repo.listPollsByOwner(ownerId);
        expect(listed.map((p) => p.id).sort()).toEqual([a.id, b.id].sort());
      });

      it('updates a poll when the expected version matches', async () => {
        const poll = makePoll();
        await repo.createPoll(poll);
        const updated: Poll = { ...poll, status: 'open', version: 2, updatedAt: '2026-01-01T01:00:00.000Z' };
        await repo.updatePoll(updated, 1);
        expect(await repo.getPollById(poll.id)).toEqual(updated);
        expect(await repo.getPollByCode(poll.code)).toEqual(updated);
      });

      it('rejects an update based on an old version', async () => {
        const poll = makePoll();
        await repo.createPoll(poll);
        await repo.updatePoll({ ...poll, status: 'open', version: 2 }, 1);
        await expect(repo.updatePoll({ ...poll, status: 'closed', version: 2 }, 1)).rejects.toMatchObject({
          code: 'CONFLICT',
        });
        expect((await repo.getPollById(poll.id))?.status).toBe('open');
      });
    });

    describe('votes', () => {
      it('stores a vote and overwrites it for the same student', async () => {
        const vote = makeVote();
        await repo.putVote(vote);
        expect(await repo.getVote(vote.pollId, vote.studentId)).toEqual(vote);

        const changed: Vote = { ...vote, optionId: 'o2', version: 2 };
        await repo.putVote(changed);
        expect(await repo.getVote(vote.pollId, vote.studentId)).toEqual(changed);
        expect(await repo.listVotes(vote.pollId)).toEqual([changed]);
      });

      it('lists all votes of one poll and none from other polls', async () => {
        const poll = makePoll();
        await repo.createPoll(poll); // the poll record must not appear in the vote list
        const votes = Array.from({ length: 25 }, () => makeVote({ pollId: poll.id }));
        for (const v of votes) await repo.putVote(v);
        await repo.putVote(makeVote()); // another poll

        const listed = await repo.listVotes(poll.id);
        expect(listed).toHaveLength(25);
        expect(listed.map((v) => v.studentId).sort()).toEqual(votes.map((v) => v.studentId).sort());
      });

      it('returns null / empty for unknown votes', async () => {
        expect(await repo.getVote(randomUUID(), randomUUID())).toBeNull();
        expect(await repo.listVotes(randomUUID())).toEqual([]);
      });
    });
  });
}
