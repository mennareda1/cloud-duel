import { AuthService } from '../src/auth.js';
import { createContext } from '../src/context.js';
import { MemoryRepository } from '../src/memory-repository.js';
import { PollService } from '../src/polls.js';
import type { Principal, Role } from '../src/types.js';

/** Test-only secret; real secrets come from Parameter Store / Key Vault. */
export const TEST_SECRET = 'test-secret-that-is-at-least-32-characters-long';

export function setup() {
  const repo = new MemoryRepository();
  const ctx = createContext(repo, 'local');
  const auth = new AuthService(ctx, { jwtSecret: TEST_SECRET, bcryptRounds: 4 });
  const polls = new PollService(ctx);

  async function userAs(role: Role, email: string): Promise<Principal> {
    const { token } = await auth.register({ email, password: 'password123', name: email.split('@')[0], role });
    return auth.verifyToken(token);
  }

  return { repo, ctx, auth, polls, userAs };
}
