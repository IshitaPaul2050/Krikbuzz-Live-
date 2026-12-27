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
  cycle: number;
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

export interface BallDto {
  seq: number;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  overLabel: string;
  isLegal: boolean;
  batter: string;
  bowler: string;
  nonStriker: string | null;
  runsBat: number;
  runsExtras: number;
  extraType: ExtraType | null;
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  dismissedBatter: string | null;
  score: {
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
  };
  commentary: string | null;
  commentaryStatus: CommentaryStatus;
  createdAt: string;
}

export interface MatchDto {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  teamAShort: string;
  teamBShort: string;
  venue: string | null;
  format: string;
  oversLimit: number;
  status: MatchStatus;
  currentInnings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  targetRuns: number | null;
  lastSeq: number;
  loopCount: number;
  cycle: number;
  winner: string | null;
}

export interface BatterStatDto {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
  isOnStrike: boolean;
}

export interface BowlerStatDto {
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
}

export interface InningsScoreDto {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: {
    total: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  fours: number;
  sixes: number;
  batters: BatterStatDto[];
  bowlers: BowlerStatDto[];
}

export interface ScoreSummaryDto {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  targetRuns: number | null;
  runsNeeded: number | null;
  ballsRemaining: number;
  requiredRunRate: number | null;
  thisOver: string[];
}

export interface ScorecardDto {
  matchId: string;
  cycle: number;
  status: MatchStatus;
  oversLimit: number;
  currentInnings: 1 | 2;
  targetRuns: number | null;
  winner: string | null;
  lastSeq: number;
  current: ScoreSummaryDto;
  innings: InningsScoreDto[];
}

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function toMatchDto(m: MatchRecord): MatchDto {
  return {
    id: m.id,
    title: m.title,
    teamA: m.team_a,
    teamB: m.team_b,
    teamAShort: m.team_a_short,
    teamBShort: m.team_b_short,
    venue: m.venue,
    format: m.format,
    oversLimit: m.overs_limit,
    status: m.status,
    currentInnings: m.current_innings,
    battingTeam: m.batting_team,
    bowlingTeam: m.bowling_team,
    targetRuns: m.target_runs,
    lastSeq: m.last_seq,
    loopCount: m.loop_count,
    cycle: m.loop_count + 1,
    winner: m.winner,
  };
}

export function toBallDto(b: BallRecord): BallDto {
  return {
    seq: b.seq,
    matchId: b.match_id,
    cycle: b.cycle,
    innings: b.innings,
    over: b.over_number,
    ballInOver: b.ball_in_over,
    overLabel: `${b.over_number}.${b.ball_in_over}`,
    isLegal: b.is_legal === 1,
    batter: b.batter,
    bowler: b.bowler,
    nonStriker: b.non_striker,
    runsBat: b.runs_bat,
    runsExtras: b.runs_extras,
    extraType: b.extra_type,
    totalRuns: b.total_runs,
    isWicket: b.is_wicket === 1,
    wicketType: b.wicket_type,
    dismissedBatter: b.dismissed_batter,
    score: {
      runs: b.score_runs,
      wickets: b.score_wickets,
      legalBalls: b.score_legal_balls,
      overs: formatOvers(b.score_legal_balls),
      runRate: calculateRunRate(b.score_runs, b.score_legal_balls),
    },
    commentary: b.commentary,
    commentaryStatus: b.commentary_status,
    createdAt: b.created_at,
  };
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

export interface PredictionRecord {
  id: string;
  match_id: string;
  cycle: number;
  user_id: string;
  innings: 1 | 2;
  over_number: number;
  bucket: PredictionBucket;
  actual_runs: number | null;
  actual_bucket: PredictionBucket | null;
  points_awarded: number | null;
  status: PredictionStatus;
  created_at: string;
  scored_at: string | null;
}

export interface PredictionDto {
  id: string;
  matchId: string;
  cycle: number;
  userId: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  pointsAwarded: number | null;
  status: PredictionStatus;
  createdAt: string;
  scoredAt: string | null;
}

export interface LeaderboardEntryDto {
  rank: number;
  userId: string;
  name: string;
  points: number;
  scoredCount: number;
  exactHits: number;
  adjacentHits: number;
  pendingCount: number;
}

export function toPredictionDto(record: PredictionRecord): PredictionDto {
  return {
    id: record.id,
    matchId: record.match_id,
    cycle: record.cycle,
    userId: record.user_id,
    innings: record.innings,
    over: record.over_number,
    bucket: record.bucket,
    actualRuns: record.actual_runs,
    actualBucket: record.actual_bucket,
    pointsAwarded: record.points_awarded,
    status: record.status,
    createdAt: record.created_at,
    scoredAt: record.scored_at,
  };
}
