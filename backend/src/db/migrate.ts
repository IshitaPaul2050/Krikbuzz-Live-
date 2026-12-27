import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config/env.js';
import { createDatabase, type Database, withTransaction } from './connection.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INITIAL_MIGRATION_ID = '001_initial_schema';

export function runMigrations(db: Database): string[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const applied: string[] = [];
  const exists = db
    .prepare('SELECT id FROM schema_migrations WHERE id = ?')
    .get(INITIAL_MIGRATION_ID) as { id: string } | undefined;

  if (!exists) {
    const schemaPath = path.join(__dirname, 'schema.sql');
    const sql = fs.readFileSync(schemaPath, 'utf8');

    withTransaction(db, () => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (id) VALUES (?)').run(INITIAL_MIGRATION_ID);
    });
    applied.push(INITIAL_MIGRATION_ID);
  }

  return applied;
}

// Allow running directly via `npm run migrate`
const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const db = createDatabase(config.databasePath);
  try {
    const applied = runMigrations(db);
    if (applied.length > 0) {
      console.log(`[db] Applied migrations: ${applied.join(', ')}`);
    } else {
      console.log('[db] Database schema is already up to date.');
    }
  } finally {
    db.close();
  }
}
