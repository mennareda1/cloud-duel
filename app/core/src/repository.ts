import type { SyncChange, SyncOutcome } from './sync.js';
import type { Poll, User, Vote } from './types.js';

/**
 * Storage interface. The business logic only talks to this interface, so
 * the same code runs on DynamoDB (AWS), Cosmos DB (Azure) or in memory.
 *
 * Rules every implementation must follow:
 * - createUser:  throw AppError('CONFLICT') if the email is already used.
 * - createPoll:  throw AppError('CONFLICT') if the join code is already used.
 * - updatePoll:  throw AppError('CONFLICT') if the stored version differs
 *                from expectedVersion (optimistic locking).
 * - putVote:     insert or overwrite the vote for (pollId, studentId).
 * - Return null (not an error) when a record does not exist.
 * - ping:        resolve if the database is reachable, otherwise throw
 *                (used by the /api/health endpoint for failover decisions).
 * - applySync:   store a record received from the other cloud ONLY if it is
 *                newer than the stored copy (see isNewer in sync.ts), keeping
 *                the email / join-code uniqueness: return 'conflict' if that
 *                email or code already belongs to a different record.
 *                Must be safe to call twice with the same change ('stale').
 */
export interface Repository {
  ping(): Promise<void>;

  createUser(user: User): Promise<void>;
  getUserById(id: string): Promise<User | null>;
  getUserByEmail(email: string): Promise<User | null>;

  createPoll(poll: Poll): Promise<void>;
  getPollById(id: string): Promise<Poll | null>;
  getPollByCode(code: string): Promise<Poll | null>;
  listPollsByOwner(ownerId: string): Promise<Poll[]>;
  updatePoll(poll: Poll, expectedVersion: number): Promise<void>;

  putVote(vote: Vote): Promise<void>;
  getVote(pollId: string, studentId: string): Promise<Vote | null>;
  listVotes(pollId: string): Promise<Vote[]>;

  applySync(change: SyncChange): Promise<SyncOutcome>;
}
