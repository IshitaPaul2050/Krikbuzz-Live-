import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { AppError } from '../../middleware/errorHandler.js';
import { toPublicUser, type PublicUser, type UserRole } from '../../types/domain.js';
import type { AuthRepository } from './auth.repository.js';
import type { LoginInput, SignupInput } from './auth.schema.js';

export interface AuthTokenPayload {
  sub: string;
  role: UserRole;
  email: string;
  name: string;
}

export interface AuthServiceOptions {
  jwtSecret: string;
  jwtExpiresIn: string;
  bcryptRounds: number;
}

export interface AuthResult {
  token: string;
  user: PublicUser;
}

export class AuthService {
  constructor(
    private readonly authRepository: AuthRepository,
    private readonly options: AuthServiceOptions
  ) {}

  async signup(input: SignupInput): Promise<AuthResult> {
    const email = input.email.trim().toLowerCase();
    const existing = this.authRepository.findByEmail(email);
    if (existing) {
      throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
    }

    const passwordHash = await bcrypt.hash(input.password, this.options.bcryptRounds);

    let record;
    try {
      // Self-signup ALWAYS creates a fan account; admin roles are never self-assigned.
      record = this.authRepository.create({
        id: crypto.randomUUID(),
        email,
        passwordHash,
        name: input.name.trim(),
        role: 'fan',
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
      }
      throw error;
    }

    const user = toPublicUser(record);
    const token = this.signToken(user);
    return { token, user };
  }

  async login(input: LoginInput): Promise<AuthResult> {
    const email = input.email.trim().toLowerCase();
    const record = this.authRepository.findByEmail(email);

    if (!record) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const validPassword = await bcrypt.compare(input.password, record.password_hash);
    if (!validPassword) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const user = toPublicUser(record);
    const token = this.signToken(user);
    return { token, user };
  }

  verifyTokenAndLoadUser(token: string): PublicUser {
    let userId: string;
    try {
      const payload = jwt.verify(token, this.options.jwtSecret, {
        algorithms: ['HS256'],
      });
      if (typeof payload === 'string' || typeof payload.sub !== 'string') {
        throw new AppError(401, 'INVALID_TOKEN', 'Invalid authentication token');
      }
      userId = payload.sub;
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      if (error instanceof jwt.TokenExpiredError) {
        throw new AppError(401, 'TOKEN_EXPIRED', 'Authentication token has expired');
      }
      throw new AppError(401, 'INVALID_TOKEN', 'Invalid authentication token');
    }

    const user = this.authRepository.findById(userId);
    if (!user) {
      throw new AppError(401, 'UNAUTHORIZED', 'User account no longer exists');
    }

    return toPublicUser(user);
  }

  listUsers(): PublicUser[] {
    return this.authRepository.listAll().map(toPublicUser);
  }

  private signToken(user: PublicUser): string {
    const payload: AuthTokenPayload = {
      sub: user.id,
      role: user.role,
      email: user.email,
      name: user.name,
    };

    return jwt.sign(payload, this.options.jwtSecret, {
      algorithm: 'HS256',
      expiresIn: this.options.jwtExpiresIn as jwt.SignOptions['expiresIn'],
    });
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return /UNIQUE constraint failed/i.test(error.message);
}
