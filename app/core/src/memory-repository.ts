import { AppError } from './errors.js';
import type { Repository } from './repository.js';
import type { Poll, User, Vote } from './types.js';

/**
 * In-memory Repository used by unit tests. Data is lost when the process
 * stops. Records are copied in and out so callers cannot change stored
 * data by accident, the same as a real database.
 */
export class MemoryRepository implements Repository {
  private readonly users = new Map<string, User>();
  private readonly userIdByEmail = new Map<string, string>();
  private readonly polls = new Map<string, Poll>();
  private readonly pollIdByCode = new Map<string, string>();
  private readonly votes = new Map<string, Map<string, Vote>>(); // pollId -> studentId -> vote

  async ping(): Promise<void> {
    // always reachable
  }

  async createUser(user: User): Promise<void> {
    if (this.userIdByEmail.has(user.email)) {
      throw new AppError('CONFLICT', 'An account with this email already exists');
    }
    this.users.set(user.id, structuredClone(user));
    this.userIdByEmail.set(user.email, user.id);
  }

  async getUserById(id: string): Promise<User | null> {
    return copyOrNull(this.users.get(id));
  }

  async getUserByEmail(email: string): Promise<User | null> {
    const id = this.userIdByEmail.get(email);
    return id ? copyOrNull(this.users.get(id)) : null;
  }

  async createPoll(poll: Poll): Promise<void> {
    if (this.pollIdByCode.has(poll.code)) {
      throw new AppError('CONFLICT', 'Poll code already in use');
    }
    this.polls.set(poll.id, structuredClone(poll));
    this.pollIdByCode.set(poll.code, poll.id);
  }

  async getPollById(id: string): Promise<Poll | null> {
    return copyOrNull(this.polls.get(id));
  }

  async getPollByCode(code: string): Promise<Poll | null> {
    const id = this.pollIdByCode.get(code);
    return id ? copyOrNull(this.polls.get(id)) : null;
  }

  async listPollsByOwner(ownerId: string): Promise<Poll[]> {
    return [...this.polls.values()].filter((p) => p.ownerId === ownerId).map((p) => structuredClone(p));
  }

  async updatePoll(poll: Poll, expectedVersion: number): Promise<void> {
    const current = this.polls.get(poll.id);
    if (!current) throw new AppError('NOT_FOUND', 'Poll not found');
    if (current.version !== expectedVersion) {
      throw new AppError('CONFLICT', 'Poll was changed by someone else; reload and try again');
    }
    this.polls.set(poll.id, structuredClone(poll));
  }

  async putVote(vote: Vote): Promise<void> {
    let byStudent = this.votes.get(vote.pollId);
    if (!byStudent) {
      byStudent = new Map();
      this.votes.set(vote.pollId, byStudent);
    }
    byStudent.set(vote.studentId, structuredClone(vote));
  }

  async getVote(pollId: string, studentId: string): Promise<Vote | null> {
    return copyOrNull(this.votes.get(pollId)?.get(studentId));
  }

  async listVotes(pollId: string): Promise<Vote[]> {
    return [...(this.votes.get(pollId)?.values() ?? [])].map((v) => structuredClone(v));
  }
}

function copyOrNull<T>(value: T | undefined): T | null {
  return value === undefined ? null : structuredClone(value);
}
