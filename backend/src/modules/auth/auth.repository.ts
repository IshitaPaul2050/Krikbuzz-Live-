import type { Database } from '../../db/connection.js';
import type { UserRecord, UserRole } from '../../types/domain.js';

export interface CreateUserParams {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
}

export class AuthRepository {
  constructor(private readonly db: Database) {}

  findByEmail(email: string): UserRecord | undefined {
    return this.db
      .prepare(
        'SELECT id, email, password_hash, name, role, created_at, updated_at FROM users WHERE email = ?'
      )
      .get(email.toLowerCase()) as UserRecord | undefined;
  }

  findById(id: string): UserRecord | undefined {
    return this.db
      .prepare(
        'SELECT id, email, password_hash, name, role, created_at, updated_at FROM users WHERE id = ?'
      )
      .get(id) as UserRecord | undefined;
  }

  listAll(): UserRecord[] {
    return this.db
      .prepare(
        'SELECT id, email, password_hash, name, role, created_at, updated_at FROM users ORDER BY created_at DESC'
      )
      .all() as unknown as UserRecord[];
  }

  create(params: CreateUserParams): UserRecord {
    this.db
      .prepare(
        'INSERT INTO users (id, email, password_hash, name, role) VALUES (?, ?, ?, ?, ?)'
      )
      .run(params.id, params.email.toLowerCase(), params.passwordHash, params.name, params.role);

    const created = this.findById(params.id);
    if (!created) {
      throw new Error('Failed to retrieve newly created user');
    }
    return created;
  }
}
