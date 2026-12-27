-- Phase 4 migration: add cycle column to innings_summaries so looping demo games
-- keep separate summaries per game cycle.
CREATE TABLE IF NOT EXISTS innings_summaries_new (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  cycle INTEGER NOT NULL DEFAULT 1 CHECK (cycle >= 1),
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  summary_text TEXT NOT NULL,
  highlights_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (match_id, cycle, innings)
);

INSERT OR IGNORE INTO innings_summaries_new (
  id, match_id, cycle, innings, summary_text, highlights_json, created_at
)
SELECT
  id, match_id, 1, innings, summary_text, highlights_json, created_at
FROM innings_summaries;

DROP TABLE innings_summaries;
ALTER TABLE innings_summaries_new RENAME TO innings_summaries;
