export type UserRole = 'fan' | 'admin';

export interface UserRecord {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  role: UserRole;
  created_at: string;
  updated_at: string;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export type MatchStatus = 'scheduled' | 'live' | 'innings_break' | 'completed';
export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';
export type PredictionBucket = '0-5' | '6-10' | '11+';
export type PredictionStatus = 'pending' | 'locked' | 'scored';
export type CommentaryStatus = 'pending' | 'ready' | 'failed';
export type ModerationStatus = 'approved' | 'blocked';

export interface MatchRecord {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  team_a_short: string;
  team_b_short: string;
  venue: string | null;
  format: string;
  overs_limit: number;
  status: MatchStatus;
  current_innings: 1 | 2;
  batting_team: string;
  bowling_team: string;
  target_runs: number | null;
  last_seq: number;
  loop_count: number;
  winner: string | null;
  created_at: string;
  updated_at: string;
}

export interface BallRecord {
  id: number;
  match_id: string;
  seq: number;
  innings: 1 | 2;
  over_number: number;
  ball_in_over: number;
  is_legal: 0 | 1;
  batter: string;
  bowler: string;
  non_striker: string | null;
  runs_bat: number;
  runs_extras: number;
  extra_type: ExtraType | null;
  total_runs: number;
  is_wicket: 0 | 1;
  wicket_type: string | null;
  dismissed_batter: string | null;
  score_runs: number;
  score_wickets: number;
  score_legal_balls: number;
  commentary: string | null;
  commentary_status: CommentaryStatus;
  created_at: string;
}

export function toPublicUser(record: UserRecord): PublicUser {
  return {
    id: record.id,
    email: record.email,
    name: record.name,
    role: record.role,
    createdAt: record.created_at,
  };
}
