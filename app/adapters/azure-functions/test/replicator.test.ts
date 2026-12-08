import { InvocationContext } from '@azure/functions';
import { createApp, handleHttp, MemoryRepository } from '@cloudduel/core';
import { makePoll, makeUser, makeVote } from '@cloudduel/core/testing';
import { describe, expect, it } from 'vitest';
import { changesFromFeed, createReplicator } from '../src/replicator.js';

const SECRET = 'sync-secret-for-tests-only-0123456789';

const user = makeUser({ originProvider: 'azure' });
const poll = makePoll({ ownerId: user.id, originProvider: 'azure' });
const fromAws = makeVote({ pollId: poll.id, originProvider: 'aws' });
const vote = makeVote({ pollId: poll.id, originProvider: 'azure' });
// Change-feed documents as Cosmos DB stores them (plus system fields).
const documents = [
  { id: 'user', pk: `user:${user.id}`, type: 'user', data: user, _etag: '"1"', _ts: 1 },
  { id: 'email', pk: `email:${user.email}`, type: 'emailLock', data: { userId: user.id } },
  { id: 'poll', pk: `poll:${poll.id}`, type: 'poll', data: poll },
  { id: `vote:${fromAws.studentId}`, pk: `poll:${poll.id}`, type: 'vote', data: fromAws },
  { id: `vote:${vote.studentId}`, pk: `poll:${poll.id}`, type: 'vote', data: vote },
];

describe('changesFromFeed', () => {
  it('returns only records made on Azure, without Cosmos fields or lock documents', () => {
    expect(changesFromFeed(documents)).toEqual([
      { type: 'user', record: user },
      { type: 'poll', record: poll },
      { type: 'vote', record: vote },
    ]);
  });
});

describe('replicator', () => {
  it('delivers Azure changes to AWS, which stores them', async () => {
    const repo = new MemoryRepository();
    const aws = createApp({ repo, provider: 'aws', jwtSecret: 'x'.repeat(32), syncSecret: SECRET });
    const fakeFetch = (async (url: string, init: RequestInit) => {
      const res = await handleHttp(aws, {
        method: 'POST',
        path: new URL(url).pathname,
        headers: init.headers as Record<string, string>,
        body: init.body as string,
      });
      return new Response(res.body, { status: res.status });
    }) as unknown as typeof fetch;

    const replicate = createReplicator({ targetBaseUrl: () => 'https://aws.test', secret: async () => SECRET, fetchImpl: fakeFetch });
    await replicate(documents, new InvocationContext());

    expect(await repo.getUserByEmail(user.email)).toEqual(user);
    expect(await repo.getPollByCode(poll.code)).toEqual(poll);
    expect(await repo.listVotes(poll.id)).toEqual([vote]);
  });

  it('throws when AWS rejects the batch, so the retry policy runs it again', async () => {
    const fakeFetch = (async () => new Response('{}', { status: 503 })) as unknown as typeof fetch;
    const replicate = createReplicator({ targetBaseUrl: () => 'https://aws.test', secret: async () => SECRET, fetchImpl: fakeFetch });
    await expect(replicate(documents, new InvocationContext())).rejects.toThrow(/HTTP 503/);
  });
});
