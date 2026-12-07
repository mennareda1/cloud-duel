/** Data model shared by every cloud provider. */

export type Role = 'lecturer' | 'student';
export type Provider = 'aws' | 'azure' | 'local';
export type PollStatus = 'draft' | 'open' | 'closed';

/**
 * Metadata every stored record carries. Used by the cross-cloud sync:
 * the copy with the higher `version` (then later `updatedAt`) wins, and
 * `originProvider` stops a change from being synced back to its origin.
 */
export interface SyncMeta {
  updatedAt: string; // ISO-8601 timestamp
  version: number; // starts at 1, +1 on every change
  originProvider: Provider; // the cloud that made this change
}

export interface User extends SyncMeta {
  id: string;
  email: string; // stored lower-case
  name: string;
  role: Role;
  passwordHash: string; // bcrypt hash, never the password itself
  createdAt: string;
}

/** A user as returned by the API, without the password hash. */
export type PublicUser = Pick<User, 'id' | 'email' | 'name' | 'role' | 'createdAt'>;

export interface PollOption {
  id: string; // "o1", "o2", ...
  text: string;
}

export interface Poll extends SyncMeta {
  id: string;
  code: string; // 6-character join code, e.g. "K7QM2X"
  ownerId: string; // lecturer's user id
  question: string;
  options: PollOption[];
  status: PollStatus;
  createdAt: string;
}

/** One vote per (pollId, studentId); changing a vote overwrites it. */
export interface Vote extends SyncMeta {
  pollId: string;
  studentId: string;
  optionId: string;
  createdAt: string;
}

/** The logged-in user making a request, read from their JWT. */
export interface Principal {
  userId: string;
  email: string;
  name: string;
  role: Role;
}

export interface PollResults {
  pollId: string;
  code: string;
  question: string;
  status: PollStatus;
  totalVotes: number;
  options: Array<PollOption & { votes: number }>;
  myVote: string | null; // option id the requesting user chose, if any
}
