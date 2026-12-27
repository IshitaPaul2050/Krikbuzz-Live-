-- Krikbuzz Live relational database schema
-- Written in standard ANSI/SQLite SQL so it maps directly to PostgreSQL in production.

CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Users & RBAC (M1)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Matches metadata (M2)
CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  team_a TEXT NOT NULL,
  team_b TEXT NOT NULL,
  team_a_short TEXT NOT NULL,
  team_b_short TEXT NOT NULL,
  venue TEXT,
  format TEXT NOT NULL DEFAULT 'T20',
  overs_limit INTEGER NOT NULL DEFAULT 20 CHECK (overs_limit > 0),
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('scheduled', 'live', 'innings_break', 'completed')),
  current_innings INTEGER NOT NULL DEFAULT 1 CHECK (current_innings IN (1, 2)),
  batting_team TEXT NOT NULL,
  bowling_team TEXT NOT NULL,
  target_runs INTEGER,
  last_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  loop_count INTEGER NOT NULL DEFAULT 0 CHECK (loop_count >= 0),
  winner TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Sequenced ball-by-ball feed (M2, M3, M6a)
-- over_number is 0-indexed (over 0 = deliveries 0.1..0.6, over 1 = 1.1..1.6).
CREATE TABLE IF NOT EXISTS balls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL CHECK (seq > 0),
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number INTEGER NOT NULL CHECK (over_number >= 0),
  ball_in_over INTEGER NOT NULL CHECK (ball_in_over >= 0),
  is_legal INTEGER NOT NULL DEFAULT 1 CHECK (is_legal IN (0, 1)),
  batter TEXT NOT NULL,
  bowler TEXT NOT NULL,
  non_striker TEXT,
  runs_bat INTEGER NOT NULL DEFAULT 0 CHECK (runs_bat >= 0),
  runs_extras INTEGER NOT NULL DEFAULT 0 CHECK (runs_extras >= 0),
  extra_type TEXT CHECK (extra_type IN ('wide', 'noball', 'bye', 'legbye') OR extra_type IS NULL),
  total_runs INTEGER NOT NULL DEFAULT 0 CHECK (total_runs >= 0),
  is_wicket INTEGER NOT NULL DEFAULT 0 CHECK (is_wicket IN (0, 1)),
  wicket_type TEXT,
  dismissed_batter TEXT,
  score_runs INTEGER NOT NULL DEFAULT 0 CHECK (score_runs >= 0),
  score_wickets INTEGER NOT NULL DEFAULT 0 CHECK (score_wickets BETWEEN 0 AND 10),
  score_legal_balls INTEGER NOT NULL DEFAULT 0 CHECK (score_legal_balls >= 0),
  commentary TEXT,
  commentary_status TEXT NOT NULL DEFAULT 'pending' CHECK (commentary_status IN ('pending', 'ready', 'failed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (match_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_balls_match_seq
  ON balls (match_id, seq);

CREATE INDEX IF NOT EXISTS idx_balls_match_innings_over
  ON balls (match_id, innings, over_number);

-- Over predictions & leaderboard scoring (M4)
CREATE TABLE IF NOT EXISTS predictions (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_number INTEGER NOT NULL CHECK (over_number >= 0),
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  actual_runs INTEGER,
  actual_bucket TEXT CHECK (actual_bucket IN ('0-5', '6-10', '11+') OR actual_bucket IS NULL),
  points_awarded INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'locked', 'scored')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  scored_at TEXT,
  UNIQUE (match_id, user_id, innings, over_number)
);

CREATE INDEX IF NOT EXISTS idx_predictions_match_innings_over
  ON predictions (match_id, innings, over_number);

CREATE INDEX IF NOT EXISTS idx_predictions_match_user
  ON predictions (match_id, user_id);

-- Fan chat with AI moderation metadata (M5)
CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  moderation_status TEXT NOT NULL DEFAULT 'approved' CHECK (moderation_status IN ('approved', 'blocked')),
  moderation_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_chat_match_created
  ON chat_messages (match_id, created_at DESC);

-- AI innings summaries (G2)
CREATE TABLE IF NOT EXISTS innings_summaries (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  summary_text TEXT NOT NULL,
  highlights_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (match_id, innings)
);
