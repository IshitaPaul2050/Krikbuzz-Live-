import {
  calculateRunRate,
  formatOvers,
  type BallRecord,
  type BatterStatDto,
  type BowlerStatDto,
  type InningsScoreDto,
  type MatchRecord,
  type ScorecardDto,
  type ScoreSummaryDto,
} from '../../types/domain.js';

function formatBallBadge(ball: BallRecord): string {
  if (ball.is_wicket === 1) {
    return ball.total_runs > 0 ? `W+${ball.total_runs}` : 'W';
  }
  if (ball.extra_type === 'wide') {
    return ball.total_runs > 1 ? `Wd+${ball.total_runs - 1}` : 'Wd';
  }
  if (ball.extra_type === 'noball') {
    return ball.runs_bat > 0 ? `Nb+${ball.runs_bat}` : 'Nb';
  }
  if (ball.extra_type === 'bye') {
    return `B${ball.runs_extras}`;
  }
  if (ball.extra_type === 'legbye') {
    return `LB${ball.runs_extras}`;
  }
  return String(ball.runs_bat);
}

interface InternalBatter {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  isOut: boolean;
  dismissal: string | null;
}

interface InternalBowler {
  name: string;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
}

export function computeInningsScore(
  innings: 1 | 2,
  battingTeam: string,
  bowlingTeam: string,
  inningsBalls: BallRecord[]
): InningsScoreDto {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let wides = 0;
  let noBalls = 0;
  let byes = 0;
  let legByes = 0;
  let fours = 0;
  let sixes = 0;

  const battersMap = new Map<string, InternalBatter>();
  const bowlersMap = new Map<string, InternalBowler>();

  const getOrCreateBatter = (name: string): InternalBatter => {
    let entry = battersMap.get(name);
    if (!entry) {
      entry = { name, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false, dismissal: null };
      battersMap.set(name, entry);
    }
    return entry;
  };

  const getOrCreateBowler = (name: string): InternalBowler => {
    let entry = bowlersMap.get(name);
    if (!entry) {
      entry = { name, legalBalls: 0, runsConceded: 0, wickets: 0, wides: 0, noBalls: 0 };
      bowlersMap.set(name, entry);
    }
    return entry;
  };

  for (const ball of inningsBalls) {
    runs += ball.total_runs;
    if (ball.is_wicket === 1) {
      wickets += 1;
    }
    if (ball.is_legal === 1) {
      legalBalls += 1;
    }

    if (ball.extra_type === 'wide') {
      wides += ball.runs_extras;
    } else if (ball.extra_type === 'noball') {
      noBalls += ball.runs_extras;
    } else if (ball.extra_type === 'bye') {
      byes += ball.runs_extras;
    } else if (ball.extra_type === 'legbye') {
      legByes += ball.runs_extras;
    }

    if (ball.runs_bat === 4) {
      fours += 1;
    } else if (ball.runs_bat === 6) {
      sixes += 1;
    }

    const batter = getOrCreateBatter(ball.batter);
    if (ball.non_striker) {
      getOrCreateBatter(ball.non_striker);
    }
    batter.runs += ball.runs_bat;
    // Wides do not count as a ball faced by the batter; no-balls & legal balls do.
    if (ball.extra_type !== 'wide') {
      batter.balls += 1;
    }
    if (ball.runs_bat === 4) {
      batter.fours += 1;
    } else if (ball.runs_bat === 6) {
      batter.sixes += 1;
    }

    if (ball.is_wicket === 1) {
      const dismissedName = ball.dismissed_batter ?? ball.batter;
      const dismissed = getOrCreateBatter(dismissedName);
      dismissed.isOut = true;
      const wt = ball.wicket_type ?? 'out';
      dismissed.dismissal = wt === 'run out' ? 'run out' : `${wt} b ${ball.bowler}`;
    }

    const bowler = getOrCreateBowler(ball.bowler);
    if (ball.is_legal === 1) {
      bowler.legalBalls += 1;
    }
    // Byes and leg-byes are NOT charged to the bowler.
    if (ball.extra_type !== 'bye' && ball.extra_type !== 'legbye') {
      bowler.runsConceded += ball.total_runs;
    }
    if (ball.extra_type === 'wide') {
      bowler.wides += 1;
    }
    if (ball.extra_type === 'noball') {
      bowler.noBalls += 1;
    }
    // Run outs are not credited to the bowler.
    if (ball.is_wicket === 1 && ball.wicket_type !== 'run out') {
      bowler.wickets += 1;
    }
  }

  const lastBall = inningsBalls[inningsBalls.length - 1];
  const onStrikeName =
    lastBall && !lastBall.is_wicket ? lastBall.batter : undefined;

  const batters: BatterStatDto[] = Array.from(battersMap.values()).map((b) => ({
    name: b.name,
    runs: b.runs,
    balls: b.balls,
    fours: b.fours,
    sixes: b.sixes,
    strikeRate: b.balls > 0 ? Number(((b.runs * 100) / b.balls).toFixed(2)) : 0,
    isOut: b.isOut,
    dismissal: b.dismissal,
    isOnStrike: !b.isOut && b.name === onStrikeName,
  }));

  const bowlers: BowlerStatDto[] = Array.from(bowlersMap.values()).map((bw) => ({
    name: bw.name,
    legalBalls: bw.legalBalls,
    overs: formatOvers(bw.legalBalls),
    runsConceded: bw.runsConceded,
    wickets: bw.wickets,
    wides: bw.wides,
    noBalls: bw.noBalls,
    economy: calculateRunRate(bw.runsConceded, bw.legalBalls),
  }));

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    extras: {
      total: wides + noBalls + byes + legByes,
      wides,
      noBalls,
      byes,
      legByes,
    },
    fours,
    sixes,
    batters,
    bowlers,
  };
}

export function computeThisOverBadges(inningsBalls: BallRecord[]): string[] {
  if (inningsBalls.length === 0) {
    return [];
  }
  const latestOver = inningsBalls[inningsBalls.length - 1].over_number;
  return inningsBalls
    .filter((b) => b.over_number === latestOver)
    .map(formatBallBadge);
}

export function computeScorecard(match: MatchRecord, cycleBalls: BallRecord[]): ScorecardDto {
  const innings1Balls = cycleBalls.filter((b) => b.innings === 1);
  const innings2Balls = cycleBalls.filter((b) => b.innings === 2);

  // Team A bats first in innings 1, Team B bats second in innings 2.
  const firstBattingTeam =
    innings2Balls.length > 0 || match.current_innings === 2 ? match.bowling_team : match.batting_team;
  const firstBowlingTeam =
    firstBattingTeam === match.team_a ? match.team_b : match.team_a;

  const innings: InningsScoreDto[] = [
    computeInningsScore(1, firstBattingTeam, firstBowlingTeam, innings1Balls),
  ];

  if (match.current_innings === 2 || innings2Balls.length > 0) {
    innings.push(computeInningsScore(2, firstBowlingTeam, firstBattingTeam, innings2Balls));
  }

  const activeInnings = innings[innings.length - 1];
  const activeBalls = activeInnings.innings === 2 ? innings2Balls : innings1Balls;
  const totalBallsLimit = match.overs_limit * 6;
  const ballsRemaining = Math.max(0, totalBallsLimit - activeInnings.legalBalls);

  let runsNeeded: number | null = null;
  let requiredRunRate: number | null = null;
  if (activeInnings.innings === 2 && match.target_runs !== null) {
    runsNeeded = Math.max(0, match.target_runs - activeInnings.runs);
    requiredRunRate =
      runsNeeded === 0
        ? 0
        : ballsRemaining > 0
          ? calculateRunRate(runsNeeded, ballsRemaining)
          : null;
  }

  const current: ScoreSummaryDto = {
    innings: activeInnings.innings,
    battingTeam: activeInnings.battingTeam,
    bowlingTeam: activeInnings.bowlingTeam,
    runs: activeInnings.runs,
    wickets: activeInnings.wickets,
    legalBalls: activeInnings.legalBalls,
    overs: activeInnings.overs,
    runRate: activeInnings.runRate,
    targetRuns: match.target_runs,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    thisOver: computeThisOverBadges(activeBalls),
  };

  return {
    matchId: match.id,
    cycle: match.loop_count + 1,
    status: match.status,
    oversLimit: match.overs_limit,
    currentInnings: match.current_innings,
    targetRuns: match.target_runs,
    winner: match.winner,
    lastSeq: match.last_seq,
    current,
    innings,
  };
}
