import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config/env.js';
import { createDatabase, type Database, withTransaction } from './connection.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

interface MigrationDef {
  id: string;
  filePath: string;
}

function getMigrations(): MigrationDef[] {
  return [
    {
      id: '001_initial_schema',
      filePath: path.join(__dirname, 'schema.sql'),
    },
    {
      id: '002_add_ball_cycle',
      filePath: path.join(__dirname, 'migrations', '002_add_ball_cycle.sql'),
    },
    {
      id: '003_add_prediction_cycle',
      filePath: path.join(__dirname, 'migrations', '003_add_prediction_cycle.sql'),
    },
    {
      id: '004_add_summary_cycle',
      filePath: path.join(__dirname, 'migrations', '004_add_summary_cycle.sql'),
    },
  ];
}

export function runMigrations(db: Database): string[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const applied: string[] = [];
  const checkStmt = db.prepare('SELECT id FROM schema_migrations WHERE id = ?');
  const insertStmt = db.prepare('INSERT INTO schema_migrations (id) VALUES (?)');

  for (const migration of getMigrations()) {
    const exists = checkStmt.get(migration.id) as { id: string } | undefined;
    if (exists) {
      continue;
    }
    const sql = fs.readFileSync(migration.filePath, 'utf8');
    withTransaction(db, () => {
      db.exec(sql);
      insertStmt.run(migration.id);
    });
    applied.push(migration.id);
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
