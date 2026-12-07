import type { Repository } from './repository.js';
import type { Provider } from './types.js';

/** What the business logic needs from its environment. */
export interface ServiceContext {
  repo: Repository;
  provider: Provider; // recorded on every change as originProvider
  now: () => Date; // replaceable in tests
}

export function createContext(repo: Repository, provider: Provider, now: () => Date = () => new Date()): ServiceContext {
  return { repo, provider, now };
}
