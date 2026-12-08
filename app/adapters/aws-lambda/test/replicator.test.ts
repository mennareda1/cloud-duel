import { marshall } from '@aws-sdk/util-dynamodb';
import { createApp, handleHttp, MemoryRepository } from '@cloudduel/core';
import { makePoll, makeUser, makeVote } from '@cloudduel/core/testing';
import { keys } from '@cloudduel/storage-dynamodb';
import type { DynamoDBStreamEvent } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { changesFromStream, createReplicator } from '../src/replicator.js';

const SECRET = 'sync-secret-for-tests-only-0123456789';

function streamEvent(items: Array<Record<string, unknown>>): DynamoDBStreamEvent {
  return {
    Records: items.map((item, i) => ({
      eventName: 'INSERT',
      dynamodb: { SequenceNumber: String(i), NewImage: marshall(item, { removeUndefinedValues: true }) as never },
    })),
  };
}

const user = makeUser({ originProvider: 'aws' });
const poll = makePoll({ ownerId: user.id, originProvider: 'aws' });
const fromAzure = makeVote({ pollId: poll.id, originProvider: 'azure' });
const vote = makeVote({ pollId: poll.id, originProvider: 'aws' });
const items = [
  { ...keys.user(user.id), entity: 'user', ...user },
  { ...keys.email(user.email), entity: 'emailLock', userId: user.id },
  { ...keys.poll(poll.id), gsi1pk: `OWNER#${poll.ownerId}`, gsi1sk: 'x', entity: 'poll', ...poll },
  { ...keys.vote(fromAzure.pollId, fromAzure.studentId), entity: 'vote', ...fromAzure },
  { ...keys.vote(vote.pollId, vote.studentId), entity: 'vote', ...vote },
];

describe('changesFromStream', () => {
  it('returns only records made on AWS, without table keys or lock items', () => {
    expect(changesFromStream(streamEvent(items))).toEqual([
      { type: 'user', record: user },
      { type: 'poll', record: poll },
      { type: 'vote', record: vote },
    ]);
  });
});

describe('replicator', () => {
  it('delivers AWS changes to the other cloud, which stores them', async () => {
    const repo = new MemoryRepository();
    const azure = createApp({ repo, provider: 'azure', jwtSecret: 'x'.repeat(32), syncSecret: SECRET });
    const fakeFetch = (async (url: string, init: RequestInit) => {
      const res = await handleHttp(azure, {
        method: 'POST',
        path: new URL(url).pathname,
        headers: init.headers as Record<string, string>,
        body: init.body as string,
      });
      return new Response(res.body, { status: res.status });
    }) as unknown as typeof fetch;

    const replicate = createReplicator({ targetBaseUrl: 'https://azure.test', secret: async () => SECRET, fetchImpl: fakeFetch });
    await replicate(streamEvent(items));

    expect(await repo.getUserByEmail(user.email)).toEqual(user);
    expect(await repo.getPollByCode(poll.code)).toEqual(poll);
    expect(await repo.listVotes(poll.id)).toEqual([vote]); // the Azure-made vote was not echoed back
  });

  it('throws when the other cloud rejects the batch, so Lambda retries it', async () => {
    const fakeFetch = (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch;
    const replicate = createReplicator({ targetBaseUrl: 'https://azure.test', secret: async () => 'wrong', fetchImpl: fakeFetch });
    await expect(replicate(streamEvent(items))).rejects.toThrow(/HTTP 401/);
  });

  it('does nothing (no network call) when a batch has no AWS-made changes', async () => {
    let called = false;
    const fakeFetch = (async () => {
      called = true;
      return new Response('{}');
    }) as unknown as typeof fetch;
    const replicate = createReplicator({ targetBaseUrl: 'https://azure.test', secret: async () => SECRET, fetchImpl: fakeFetch });
    await replicate(streamEvent([items[3]!]));
    expect(called).toBe(false);
  });
});
