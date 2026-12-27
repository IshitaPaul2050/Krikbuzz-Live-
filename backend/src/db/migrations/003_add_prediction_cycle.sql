-- Phase 3 migration: rebuild predictions with cycle column so demo match loops
-- keep unique (match_id, cycle, user_id, innings, over_number) constraints.
CREATE TABLE IF NOT EXISTS predictions_new (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle INTEGER NOT NULL DEFAULT 1 CHECK (cycle >= 1),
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
  UNIQUE (match_id, cycle, user_id, innings, over_number)
);

INSERT OR IGNORE INTO predictions_new (
  id, match_id, cycle, user_id, innings, over_number, bucket,
  actual_runs, actual_bucket, points_awarded, status, created_at, scored_at
)
SELECT
  id, match_id, 1, user_id, innings, over_number, bucket,
  actual_runs, actual_bucket, points_awarded, status, created_at, scored_at
FROM predictions;

DROP TABLE predictions;
ALTER TABLE predictions_new RENAME TO predictions;

CREATE INDEX IF NOT EXISTS idx_predictions_match_cycle_innings_over
  ON predictions (match_id, cycle, innings, over_number);

CREATE INDEX IF NOT EXISTS idx_predictions_match_user
  ON predictions (match_id, user_id);
