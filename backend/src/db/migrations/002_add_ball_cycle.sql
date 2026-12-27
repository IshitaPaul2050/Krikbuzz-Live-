-- Phase 2 migration: track match loop cycle on balls so seq stays strictly
-- increasing forever while the demo match loops into fresh games.
ALTER TABLE balls ADD COLUMN cycle INTEGER NOT NULL DEFAULT 1 CHECK (cycle >= 1);

CREATE INDEX IF NOT EXISTS idx_balls_match_cycle_seq
  ON balls (match_id, cycle, seq);
