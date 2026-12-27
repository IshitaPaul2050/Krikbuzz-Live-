export type UserRole = 'fan' | 'admin';
export type PredictionBucket = '0-5' | '6-10' | '11+';
export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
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
  status: 'scheduled' | 'live' | 'innings_break' | 'completed';
  currentInnings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  targetRuns: number | null;
  lastSeq: number;
  loopCount: number;
  cycle: number;
  winner: string | null;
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
  extraType: 'wide' | 'noball' | 'bye' | 'legbye' | null;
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
  commentaryStatus: 'pending' | 'ready' | 'failed';
  createdAt: string;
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
  status: MatchDto['status'];
  oversLimit: number;
  currentInnings: 1 | 2;
  targetRuns: number | null;
  winner: string | null;
  lastSeq: number;
  current: ScoreSummaryDto;
  innings: InningsScoreDto[];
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
  status: 'pending' | 'locked' | 'scored';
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

export interface ChatMessageDto {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface AskResponseDto {
  answer: string;
  grounded: boolean;
  source: 'llm' | 'data' | 'refusal';
}

export interface InningsSummaryDto {
  id: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  summaryText: string;
  highlights: string[];
  createdAt: string;
}
