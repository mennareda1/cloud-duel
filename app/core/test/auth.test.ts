import { describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth.js';
import { setup, TEST_SECRET } from './helpers.js';

const lecturer = { email: 'Dr.Smith@Uni.edu ', password: 'password123', name: 'Dr Smith', role: 'lecturer' };

describe('AuthService', () => {
  it('registers a user and returns a token that verifies to that user', async () => {
    const { auth } = setup();
    const { user, token } = await auth.register(lecturer);

    expect(user.email).toBe('dr.smith@uni.edu'); // trimmed and lower-cased
    expect(user.role).toBe('lecturer');
    expect(user).not.toHaveProperty('passwordHash');

    const principal = await auth.verifyToken(token);
    expect(principal).toEqual({ userId: user.id, email: user.email, name: 'Dr Smith', role: 'lecturer' });
  });

  it('stores a bcrypt hash, never the plain password', async () => {
    const { auth, repo } = setup();
    await auth.register(lecturer);
    const stored = await repo.getUserByEmail('dr.smith@uni.edu');
    expect(stored?.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(stored?.passwordHash).not.toContain('password123');
  });

  it('rejects a duplicate email regardless of letter case', async () => {
    const { auth } = setup();
    await auth.register(lecturer);
    await expect(auth.register({ ...lecturer, email: 'DR.SMITH@uni.edu' })).rejects.toMatchObject({
      code: 'CONFLICT',
      status: 409,
    });
  });

  it.each([
    ['short password', { ...lecturer, password: 'short' }],
    ['invalid email', { ...lecturer, email: 'not-an-email' }],
    ['unknown role', { ...lecturer, role: 'admin' }],
    ['missing name', { ...lecturer, name: '  ' }],
    ['password over 72 bytes', { ...lecturer, password: 'x'.repeat(73) }],
  ])('rejects registration with %s', async (_label, input) => {
    const { auth } = setup();
    await expect(auth.register(input)).rejects.toMatchObject({ code: 'VALIDATION', status: 400 });
  });

  it('logs in with correct credentials', async () => {
    const { auth } = setup();
    await auth.register(lecturer);
    const { user, token } = await auth.login({ email: 'dr.smith@uni.edu', password: 'password123' });
    expect(user.name).toBe('Dr Smith');
    await expect(auth.verifyToken(token)).resolves.toMatchObject({ role: 'lecturer' });
  });

  it('gives the same error for a wrong password and an unknown email', async () => {
    const { auth } = setup();
    await auth.register(lecturer);
    const wrongPassword = auth.login({ email: 'dr.smith@uni.edu', password: 'wrong-password' });
    const unknownEmail = auth.login({ email: 'nobody@uni.edu', password: 'password123' });
    const expected = { code: 'UNAUTHORIZED', message: 'Invalid email or password' };
    await expect(wrongPassword).rejects.toMatchObject(expected);
    await expect(unknownEmail).rejects.toMatchObject(expected);
  });

  it('rejects tokens signed with a different secret (e.g. a misconfigured cloud)', async () => {
    const { auth, ctx } = setup();
    const { token } = await auth.register(lecturer);
    const other = new AuthService(ctx, { jwtSecret: 'a-completely-different-secret-of-32-chars!!' });
    await expect(other.verifyToken(token)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('accepts tokens from another instance with the same secret (cross-cloud failover)', async () => {
    const aws = setup();
    const { token } = await aws.auth.register(lecturer);
    const azure = new AuthService(setup().ctx, { jwtSecret: TEST_SECRET });
    await expect(azure.verifyToken(token)).resolves.toMatchObject({ email: 'dr.smith@uni.edu' });
  });

  it('rejects a tampered token', async () => {
    const { auth } = setup();
    const { token } = await auth.register(lecturer);
    const [header, , signature] = token.split('.');
    const forgedPayload = Buffer.from(JSON.stringify({ sub: 'x', email: 'x', name: 'x', role: 'lecturer' })).toString('base64url');
    await expect(auth.verifyToken(`${header}.${forgedPayload}.${signature}`)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('rejects an expired token', async () => {
    const { ctx } = setup();
    const shortLived = new AuthService(ctx, { jwtSecret: TEST_SECRET, tokenTtlSeconds: -10, bcryptRounds: 4 });
    const { token } = await shortLived.register(lecturer);
    await expect(shortLived.verifyToken(token)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('reads a bearer token from an Authorization header', async () => {
    const { auth } = setup();
    const { token } = await auth.register(lecturer);
    await expect(auth.principalFromHeader(`Bearer ${token}`)).resolves.toMatchObject({ role: 'lecturer' });
    await expect(auth.principalFromHeader(undefined)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(auth.principalFromHeader('Basic abc')).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('refuses to start with a weak signing secret', () => {
    const { ctx } = setup();
    expect(() => new AuthService(ctx, { jwtSecret: 'too-short' })).toThrow(/at least 32/);
  });
});
