import { MemoryRepository } from '../src/memory-repository.js';
import { runRepositoryContract } from '../src/testing/repository-contract.js';

runRepositoryContract('in-memory', () => new MemoryRepository());
