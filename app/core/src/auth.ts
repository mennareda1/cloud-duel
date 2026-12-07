import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import type { ServiceContext } from './context.js';
import { AppError, parse } from './errors.js';
import type { Principal, PublicUser, Role, User } from './types.js';

const ISSUER = 'cloudduel';
const AUDIENCE = 'cloudduel-api';

export interface AuthOptions {
  /**
   * Secret used to sign login tokens (JWT). Must be identical on AWS and
   * Azure so a token from one cloud is accepted by the other after failover.
   */
  jwtSecret: string;
  tokenTtlSeconds?: number; // default 8 hours
  bcryptRounds?: number; // default 10; tests use fewer for speed
}

export interface AuthResult {
  user: PublicUser;
  token: string;
}

const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

// bcrypt only uses the first 72 bytes of a password, so longer ones are rejected.
const passwordSchema = z
  .string()
  .min(8, 'password must be at least 8 characters')
  .refine((p) => new TextEncoder().encode(p).length <= 72, 'password must be at most 72 bytes');

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: z.string().trim().min(1).max(100),
  role: z.enum(['lecturer', 'student']),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200),
});

const claimsSchema = z.object({
  sub: z.string().min(1),
  email: z.string(),
  name: z.string(),
  role: z.enum(['lecturer', 'student']),
});

export class AuthService {
  private readonly key: Uint8Array;
  private readonly ttlSeconds: number;
  private readonly rounds: number;
  private dummyHash: Promise<string> | undefined;

  constructor(
    private readonly ctx: ServiceContext,
    options: AuthOptions,
  ) {
    if (options.jwtSecret.length < 32) {
      throw new Error('jwtSecret must be at least 32 characters long');
    }
    this.key = new TextEncoder().encode(options.jwtSecret);
    this.ttlSeconds = options.tokenTtlSeconds ?? 8 * 60 * 60;
    this.rounds = options.bcryptRounds ?? 10;
  }

  async register(input: unknown): Promise<AuthResult> {
    const data = parse(registerSchema, input);
    if (await this.ctx.repo.getUserByEmail(data.email)) {
      throw new AppError('CONFLICT', 'An account with this email already exists');
    }
    const now = this.ctx.now().toISOString();
    const user: User = {
      id: randomUUID(),
      email: data.email,
      name: data.name,
      role: data.role,
      passwordHash: await bcrypt.hash(data.password, this.rounds),
      createdAt: now,
      updatedAt: now,
      version: 1,
      originProvider: this.ctx.provider,
    };
    await this.ctx.repo.createUser(user); // repository also enforces unique email
    return { user: toPublicUser(user), token: await this.issueToken(user) };
  }

  async login(input: unknown): Promise<AuthResult> {
    const data = parse(loginSchema, input);
    const user = await this.ctx.repo.getUserByEmail(data.email);
    // Always run bcrypt, even for unknown emails, so response timing does not
    // reveal which emails are registered.
    const hash = user?.passwordHash ?? (await this.getDummyHash());
    const passwordOk = await bcrypt.compare(data.password, hash);
    if (!user || !passwordOk) {
      throw new AppError('UNAUTHORIZED', 'Invalid email or password');
    }
    return { user: toPublicUser(user), token: await this.issueToken(user) };
  }

  /** Check a JWT and return who it belongs to. */
  async verifyToken(token: string): Promise<Principal> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ['HS256'],
      });
      const claims = claimsSchema.parse(payload);
      return { userId: claims.sub, email: claims.email, name: claims.name, role: claims.role };
    } catch {
      throw new AppError('UNAUTHORIZED', 'Invalid or expired token');
    }
  }

  /** Read the principal from an HTTP `Authorization: Bearer <token>` header. */
  async principalFromHeader(header: string | null | undefined): Promise<Principal> {
    const match = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? '');
    if (!match?.[1]) {
      throw new AppError('UNAUTHORIZED', 'Missing bearer token');
    }
    return this.verifyToken(match[1]);
  }

  private issueToken(user: User): Promise<string> {
    return new SignJWT({ email: user.email, name: user.name, role: user.role })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(user.id)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.ttlSeconds}s`)
      .sign(this.key);
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= bcrypt.hash('cloudduel-timing-dummy-password', this.rounds);
    return this.dummyHash;
  }
}

/** Throw FORBIDDEN unless the principal has the given role. */
export function requireRole(principal: Principal, role: Role): void {
  if (principal.role !== role) {
    throw new AppError('FORBIDDEN', `Only a ${role} can do this`);
  }
}

export function toPublicUser(user: User): PublicUser {
  return { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt };
}
