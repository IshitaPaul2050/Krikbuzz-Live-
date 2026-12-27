import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { config } from '../config/env.js';
import { createDatabase, type Database } from './connection.js';
import { runMigrations } from './migrate.js';

export interface SeedOptions {
  adminEmail?: string;
  adminPassword?: string;
  adminName?: string;
  bcryptRounds?: number;
}

export interface SeedResult {
  demoMatchSeeded: boolean;
  adminSeeded: boolean;
}

export function seedDatabase(db: Database, options: SeedOptions = {}): SeedResult {
  const matchStmt = db.prepare(`
    INSERT OR IGNORE INTO matches (
      id, title, team_a, team_b, team_a_short, team_b_short,
      venue, format, overs_limit, status, current_innings,
      batting_team, bowling_team
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const matchRes = matchStmt.run(
    'demo',
    'India vs Australia — Live Demo T20',
    'India',
    'Australia',
    'IND',
    'AUS',
    'Wankhede Stadium, Mumbai',
    'T20',
    20,
    'live',
    1,
    'India',
    'Australia'
  );

  let adminSeeded = false;
  const adminEmail = options.adminEmail?.trim().toLowerCase();
  const adminPassword = options.adminPassword;

  if (adminEmail && adminPassword) {
    if (adminPassword.length < 8) {
      throw new Error('ADMIN_PASSWORD must be at least 8 characters long.');
    }
    const existingAdmin = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(adminEmail) as { id: string } | undefined;

    if (!existingAdmin) {
      const rounds = options.bcryptRounds ?? config.bcryptRounds;
      const passwordHash = bcrypt.hashSync(adminPassword, rounds);
      db.prepare(
        'INSERT INTO users (id, email, password_hash, name, role) VALUES (?, ?, ?, ?, ?)'
      ).run(
        crypto.randomUUID(),
        adminEmail,
        passwordHash,
        options.adminName?.trim() || 'Match Admin',
        'admin'
      );
      adminSeeded = true;
    }
  }

  return {
    demoMatchSeeded: matchRes.changes > 0,
    adminSeeded,
  };
}

// Allow running directly via `npm run seed`
const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const db = createDatabase(config.databasePath);
  try {
    runMigrations(db);
    const result = seedDatabase(db, {
      adminEmail: config.adminEmail,
      adminPassword: config.adminPassword,
      adminName: config.adminName,
      bcryptRounds: config.bcryptRounds,
    });
    console.log(
      `[db] Seed complete (demoMatchSeeded=${result.demoMatchSeeded}, adminSeeded=${result.adminSeeded})`
    );
  } finally {
    db.close();
  }
}
