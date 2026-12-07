import { randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { requireRole } from './auth.js';
import type { ServiceContext } from './context.js';
import { AppError, parse } from './errors.js';
import type { Poll, PollResults, Principal, Vote } from './types.js';

/** Join-code characters: no 0/O or 1/I, so codes are easy to read aloud. */
export const POLL_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const POLL_CODE_LENGTH = 6;

export const createPollSchema = z
  .object({
    question: z.string().trim().min(1).max(300),
    options: z.array(z.string().trim().min(1).max(120)).min(2).max(10),
  })
  .refine((d) => new Set(d.options.map((o) => o.toLowerCase())).size === d.options.length, {
    message: 'options must be unique',
    path: ['options'],
  });

export const setStatusSchema = z.object({ status: z.enum(['open', 'closed']) });
export const voteSchema = z.object({ optionId: z.string().min(1).max(20) });
export const pollCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{6}$/, 'code must be 6 letters or digits');

export function generatePollCode(): string {
  let code = '';
  for (let i = 0; i < POLL_CODE_LENGTH; i++) {
    code += POLL_CODE_ALPHABET.charAt(randomInt(POLL_CODE_ALPHABET.length));
  }
  return code;
}

export class PollService {
  constructor(private readonly ctx: ServiceContext) {}

  /** Lecturer creates a poll. It starts as a draft that students cannot see. */
  async createPoll(principal: Principal, input: unknown): Promise<Poll> {
    requireRole(principal, 'lecturer');
    const data = parse(createPollSchema, input);
    const now = this.ctx.now().toISOString();

    // A new code is tried if one is already taken (rare: 32^6 ≈ 1 billion codes).
    for (let attempt = 0; attempt < 5; attempt++) {
      const poll: Poll = {
        id: randomUUID(),
        code: generatePollCode(),
        ownerId: principal.userId,
        question: data.question,
        options: data.options.map((text, i) => ({ id: `o${i + 1}`, text })),
        status: 'draft',
        createdAt: now,
        updatedAt: now,
        version: 1,
        originProvider: this.ctx.provider,
      };
      try {
        await this.ctx.repo.createPoll(poll);
        return poll;
      } catch (err) {
        if (err instanceof AppError && err.code === 'CONFLICT') continue;
        throw err;
      }
    }
    throw new Error('Could not generate a unique poll code');
  }

  /** Lecturer's own polls, newest first. */
  async listMyPolls(principal: Principal): Promise<Poll[]> {
    requireRole(principal, 'lecturer');
    const polls = await this.ctx.repo.listPollsByOwner(principal.userId);
    return polls.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getPoll(principal: Principal, pollId: string): Promise<Poll> {
    return this.loadVisiblePoll(principal, pollId);
  }

  /** Owner opens or closes a poll. A closed poll can be reopened. */
  async setStatus(principal: Principal, pollId: string, input: unknown): Promise<Poll> {
    requireRole(principal, 'lecturer');
    const { status } = parse(setStatusSchema, input);
    const poll = await this.ctx.repo.getPollById(pollId);
    if (!poll) throw new AppError('NOT_FOUND', 'Poll not found');
    if (poll.ownerId !== principal.userId) {
      throw new AppError('FORBIDDEN', 'Only the poll owner can change its status');
    }
    if (poll.status === status) return poll;

    const updated: Poll = {
      ...poll,
      status,
      updatedAt: this.ctx.now().toISOString(),
      version: poll.version + 1,
      originProvider: this.ctx.provider,
    };
    await this.ctx.repo.updatePoll(updated, poll.version);
    return updated;
  }

  /** Find a poll by its join code (typed in or read from a QR code). */
  async joinByCode(principal: Principal, code: unknown): Promise<Poll> {
    void principal; // any logged-in user may join
    const normalized = parse(pollCodeSchema, code);
    const poll = await this.ctx.repo.getPollByCode(normalized);
    if (!poll || poll.status === 'draft') {
      throw new AppError('NOT_FOUND', 'No poll found with this code');
    }
    return poll;
  }

  /**
   * Student votes. Voting again replaces the earlier vote, so a student is
   * never counted twice, even if a request is retried during failover.
   */
  async vote(principal: Principal, pollId: string, input: unknown): Promise<Vote> {
    requireRole(principal, 'student');
    const { optionId } = parse(voteSchema, input);
    const poll = await this.ctx.repo.getPollById(pollId);
    if (!poll || poll.status === 'draft') throw new AppError('NOT_FOUND', 'Poll not found');
    if (poll.status !== 'open') throw new AppError('CONFLICT', 'This poll is closed');
    if (!poll.options.some((o) => o.id === optionId)) {
      throw new AppError('VALIDATION', 'optionId: not an option of this poll');
    }

    const existing = await this.ctx.repo.getVote(pollId, principal.userId);
    const now = this.ctx.now().toISOString();
    const vote: Vote = {
      pollId,
      studentId: principal.userId,
      optionId,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      version: (existing?.version ?? 0) + 1,
      originProvider: this.ctx.provider,
    };
    await this.ctx.repo.putVote(vote);
    return vote;
  }

  /** Vote counts, worked out from the vote records each time. */
  async getResults(principal: Principal, pollId: string): Promise<PollResults> {
    const poll = await this.loadVisiblePoll(principal, pollId);
    const votes = await this.ctx.repo.listVotes(pollId);

    const counts = new Map<string, number>();
    for (const v of votes) counts.set(v.optionId, (counts.get(v.optionId) ?? 0) + 1);

    return {
      pollId: poll.id,
      code: poll.code,
      question: poll.question,
      status: poll.status,
      totalVotes: votes.length,
      options: poll.options.map((o) => ({ ...o, votes: counts.get(o.id) ?? 0 })),
      myVote: votes.find((v) => v.studentId === principal.userId)?.optionId ?? null,
    };
  }

  /** Drafts are visible only to their owner; others get NOT_FOUND. */
  private async loadVisiblePoll(principal: Principal, pollId: string): Promise<Poll> {
    const poll = await this.ctx.repo.getPollById(pollId);
    if (!poll || (poll.status === 'draft' && poll.ownerId !== principal.userId)) {
      throw new AppError('NOT_FOUND', 'Poll not found');
    }
    return poll;
  }
}
