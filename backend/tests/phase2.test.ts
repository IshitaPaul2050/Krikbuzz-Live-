import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { MatchEventBus, type BallRecordedEvent } from '../src/modules/matches/events.js';
import { MatchesRepository } from '../src/modules/matches/matches.repository.js';
import { computeScorecard } from '../src/modules/matches/scorecard.js';
import { BallSimulator } from '../src/modules/matches/simulator.js';
import {
  calculateRunRate,
  formatOvers,
  type BallDto,
  type BallRecord,
  type MatchRecord,
  type ScorecardDto,
} from '../src/types/domain.js';
import { createTestContext, TEST_ADMIN, type TestContext } from './helpers.js';

function makeBall(overrides: Partial<BallRecord>): BallRecord {
  return {
    id: 1,
    match_id: 'demo',
    cycle: 1,
    seq: 1,
    innings: 1,
    over_number: 0,
    ball_in_over: 1,
    is_legal: 1,
    batter: 'Rohit Sharma',
    bowler: 'Mitchell Starc',
    non_striker: 'Yashasvi Jaiswal',
    runs_bat: 0,
    runs_extras: 0,
    extra_type: null,
    total_runs: 0,
    is_wicket: 0,
    wicket_type: null,
    dismissed_batter: null,
    score_runs: 0,
    score_wickets: 0,
    score_legal_balls: 1,
    commentary: null,
    commentary_status: 'pending',
    created_at: '2026-12-27 14:00:00',
    ...overrides,
  };
}

describe('Phase 2: Score calculation unit tests', () => {
  it('formatOvers and calculateRunRate handle legal balls accurately', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(1), '0.1');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(14), '2.2');
    assert.equal(formatOvers(120), '20.0');

    assert.equal(calculateRunRate(0, 0), 0);
    assert.equal(calculateRunRate(12, 6), 12);
    assert.equal(calculateRunRate(25, 14), 10.71);
  });

  it('computes runs, wickets, overs (legal balls only), extras, batter and bowler stats', () => {
    const match: MatchRecord = {
      id: 'demo',
      title: 'Test Match',
      team_a: 'India',
      team_b: 'Australia',
      team_a_short: 'IND',
      team_b_short: 'AUS',
      venue: 'Mumbai',
      format: 'T20',
      overs_limit: 20,
      status: 'live',
      current_innings: 1,
      batting_team: 'India',
      bowling_team: 'Australia',
      target_runs: null,
      last_seq: 6,
      loop_count: 0,
      winner: null,
      created_at: '2026-12-27 14:00:00',
      updated_at: '2026-12-27 14:00:00',
    };

    const balls: BallRecord[] = [
      // 0.1: Four
      makeBall({ seq: 1, ball_in_over: 1, runs_bat: 4, total_runs: 4, score_runs: 4, score_legal_balls: 1 }),
      // Wide (illegal, +1 extra, does NOT count as ball faced or legal ball)
      makeBall({
        seq: 2,
        ball_in_over: 2,
        is_legal: 0,
        runs_bat: 0,
        runs_extras: 1,
        extra_type: 'wide',
        total_runs: 1,
        score_runs: 5,
        score_legal_balls: 1,
      }),
      // No-ball with boundary (+4 bat + 1 extra = 5 total, illegal, DOES count as ball faced)
      makeBall({
        seq: 3,
        ball_in_over: 2,
        is_legal: 0,
        runs_bat: 4,
        runs_extras: 1,
        extra_type: 'noball',
        total_runs: 5,
        score_runs: 10,
        score_legal_balls: 1,
      }),
      // 0.2: Leg-bye 2 (legal, NOT charged to bowler)
      makeBall({
        seq: 4,
        ball_in_over: 2,
        is_legal: 1,
        runs_bat: 0,
        runs_extras: 2,
        extra_type: 'legbye',
        total_runs: 2,
        score_runs: 12,
        score_legal_balls: 2,
      }),
      // 0.3: Run out (legal, NOT credited to bowler)
      makeBall({
        seq: 5,
        ball_in_over: 3,
        is_legal: 1,
        runs_bat: 0,
        total_runs: 0,
        is_wicket: 1,
        wicket_type: 'run out',
        dismissed_batter: 'Rohit Sharma',
        score_runs: 12,
        score_wickets: 1,
        score_legal_balls: 3,
      }),
      // 0.4: Caught behind (legal, credited to bowler)
      makeBall({
        seq: 6,
        ball_in_over: 4,
        batter: 'Virat Kohli',
        is_legal: 1,
        runs_bat: 0,
        total_runs: 0,
        is_wicket: 1,
        wicket_type: 'caught',
        dismissed_batter: 'Virat Kohli',
        score_runs: 12,
        score_wickets: 2,
        score_legal_balls: 4,
      }),
    ];

    const scorecard = computeScorecard(match, balls);
    assert.equal(scorecard.current.runs, 12);
    assert.equal(scorecard.current.wickets, 2);
    assert.equal(scorecard.current.legalBalls, 4);
    assert.equal(scorecard.current.overs, '0.4');
    assert.equal(scorecard.current.runRate, 18);
    assert.deepEqual(scorecard.current.thisOver, ['4', 'Wd', 'Nb+4', 'LB2', 'W', 'W']);

    const rohit = scorecard.innings[0].batters.find((b) => b.name === 'Rohit Sharma');
    assert.ok(rohit);
    assert.equal(rohit.runs, 8);
    assert.equal(rohit.balls, 4); // 4, nb+4, lb2, run out (wide excluded)
    assert.equal(rohit.fours, 2);
    assert.equal(rohit.isOut, true);
    assert.equal(rohit.dismissal, 'run out');

    const starc = scorecard.innings[0].bowlers.find((b) => b.name === 'Mitchell Starc');
    assert.ok(starc);
    assert.equal(starc.legalBalls, 4);
    assert.equal(starc.overs, '0.4');
    assert.equal(starc.runsConceded, 10); // 4 + 1(wd) + 5(nb) — leg-bye excluded
    assert.equal(starc.wickets, 1); // caught only — run out excluded
    assert.equal(starc.wides, 1);
    assert.equal(starc.noBalls, 1);
  });

  it('computes required run rate in 2nd innings chase', () => {
    const match: MatchRecord = {
      id: 'demo',
      title: 'Test Match',
      team_a: 'India',
      team_b: 'Australia',
      team_a_short: 'IND',
      team_b_short: 'AUS',
      venue: 'Mumbai',
      format: 'T20',
      overs_limit: 2,
      status: 'live',
      current_innings: 2,
      batting_team: 'Australia',
      bowling_team: 'India',
      target_runs: 25,
      last_seq: 13,
      loop_count: 0,
      winner: null,
      created_at: '2026-12-27 14:00:00',
      updated_at: '2026-12-27 14:00:00',
    };

    const balls: BallRecord[] = [
      makeBall({
        seq: 13,
        innings: 2,
        batter: 'Travis Head',
        bowler: 'Jasprit Bumrah',
        runs_bat: 6,
        total_runs: 6,
        score_runs: 6,
        score_legal_balls: 1,
      }),
    ];

    const scorecard = computeScorecard(match, balls);
    assert.equal(scorecard.current.runsNeeded, 19);
    assert.equal(scorecard.current.ballsRemaining, 11);
    assert.equal(scorecard.current.requiredRunRate, 10.36);
  });
});

describe('Phase 2: Simulator lifecycle & infinite loop', () => {
  it('transitions innings 1 -> innings 2 -> completed -> loops forever with strictly increasing seq', () => {
    const db = createDatabase(':memory:');
    try {
      runMigrations(db);
      db.prepare(
        `INSERT INTO matches (
          id, title, team_a, team_b, team_a_short, team_b_short,
          format, overs_limit, status, current_innings, batting_team, bowling_team
        ) VALUES ('short', 'Short Loop Test', 'India', 'Australia', 'IND', 'AUS', 'T1', 1, 'live', 1, 'India', 'Australia')`
      ).run();

      const repo = new MatchesRepository(db);
      const bus = new MatchEventBus();
      const emitted: BallRecordedEvent[] = [];
      bus.onMatchBall('short', (ev) => emitted.push(ev));

      // Deterministic random returning 0.35 -> always 1 legal run.
      const sim = new BallSimulator(repo, bus, {
        matchId: 'short',
        random: () => 0.35,
      });

      // Innings 1: 6 legal singles -> 6/0, switches to innings 2 with target 7.
      const inn1Events = sim.simulateBalls('short', 6);
      assert.equal(inn1Events.length, 6);
      assert.equal(inn1Events[5].inningsEnded, true);
      assert.equal(inn1Events[5].match.currentInnings, 2);
      assert.equal(inn1Events[5].match.targetRuns, 7);
      assert.equal(inn1Events[5].match.battingTeam, 'Australia');

      // Innings 2: 6 legal singles -> 6/0 vs target 7 -> Tie.
      const inn2Events = sim.simulateBalls('short', 6);
      assert.equal(inn2Events[5].inningsEnded, true);
      assert.equal(inn2Events[5].match.status, 'completed');
      assert.equal(inn2Events[5].match.winner, 'Tie');

      // Next ball loops seamlessly into cycle 2 while seq continues at 13!
      const loopEvent = sim.simulateNextBall('short');
      assert.equal(loopEvent.matchReset, true);
      assert.equal(loopEvent.ball.seq, 13);
      assert.equal(loopEvent.ball.cycle, 2);
      assert.equal(loopEvent.ball.innings, 1);
      assert.equal(loopEvent.match.cycle, 2);
      assert.equal(loopEvent.match.status, 'live');
      assert.equal(loopEvent.match.battingTeam, 'India');
      assert.equal(loopEvent.scorecard.current.runs, 1);
      assert.equal(loopEvent.scorecard.current.legalBalls, 1);
      assert.equal(loopEvent.scorecard.current.overs, '0.1');

      // All 13 emitted seq numbers are strictly increasing.
      assert.deepEqual(
        emitted.map((e) => e.ball.seq),
        [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]
      );
    } finally {
      db.close();
    }
  });

  it('auto-simulator generates balls automatically and stops cleanly', async () => {
    const db = createDatabase(':memory:');
    try {
      runMigrations(db);
      db.prepare(
        `INSERT INTO matches (
          id, title, team_a, team_b, team_a_short, team_b_short,
          format, overs_limit, status, current_innings, batting_team, bowling_team
        ) VALUES ('demo', 'Demo', 'India', 'Australia', 'IND', 'AUS', 'T20', 20, 'live', 1, 'India', 'Australia')`
      ).run();

      const repo = new MatchesRepository(db);
      const bus = new MatchEventBus();
      const sim = new BallSimulator(repo, bus, {
        matchId: 'demo',
        intervalMs: 100,
      });

      const received: number[] = [];
      bus.onMatchBall('demo', (ev) => received.push(ev.ball.seq));

      sim.start();
      assert.equal(sim.isRunning(), true);
      await new Promise((resolve) => setTimeout(resolve, 360));
      sim.stop();
      assert.equal(sim.isRunning(), false);

      assert.ok(received.length >= 2, `Expected >= 2 auto-simulated balls, got ${received.length}`);
      for (let i = 1; i < received.length; i += 1) {
        assert.equal(received[i], received[i - 1] + 1);
      }

      const countAfterStop = received.length;
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.equal(received.length, countAfterStop);
    } finally {
      db.close();
    }
  });

  it('reconstructs striker/score state accurately after simulator restart', () => {
    const db = createDatabase(':memory:');
    try {
      runMigrations(db);
      db.prepare(
        `INSERT INTO matches (
          id, title, team_a, team_b, team_a_short, team_b_short,
          format, overs_limit, status, current_innings, batting_team, bowling_team
        ) VALUES ('demo', 'Demo', 'India', 'Australia', 'IND', 'AUS', 'T20', 20, 'live', 1, 'India', 'Australia')`
      ).run();

      const repo = new MatchesRepository(db);
      const bus = new MatchEventBus();

      const sim1 = new BallSimulator(repo, bus, { matchId: 'demo', random: () => 0.35 }); // single
      const first = sim1.simulateNextBall('demo');
      assert.equal(first.ball.batter, 'Rohit Sharma');
      assert.equal(first.ball.seq, 1);

      // Simulate process restart with a fresh BallSimulator instance.
      const sim2 = new BallSimulator(repo, bus, { matchId: 'demo', random: () => 0.35 });
      const second = sim2.simulateNextBall('demo');
      assert.equal(second.ball.seq, 2);
      assert.equal(second.ball.batter, 'Yashasvi Jaiswal'); // rotated on odd run
      assert.equal(second.scorecard.current.runs, 2);
      assert.equal(second.scorecard.current.legalBalls, 2);
      assert.equal(second.scorecard.current.overs, '0.2');
    } finally {
      db.close();
    }
  });
});

describe('Phase 2: Ball-by-ball and Scorecard APIs', () => {
  let ctx: TestContext;
  let adminToken = '';

  before(async () => {
    ctx = await createTestContext();
    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: TEST_ADMIN.email,
        password: TEST_ADMIN.password,
      }),
    });
    const loginBody = (await loginRes.json()) as { token: string };
    adminToken = loginBody.token;
  });

  after(async () => {
    await ctx.close();
  });

  it('POST /api/matches/demo/simulate generates balls and updates scorecard & replay API', async () => {
    const simRes = await fetch(`${ctx.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ action: 'step', count: 8 }),
    });
    assert.equal(simRes.status, 200);
    const simBody = (await simRes.json()) as {
      generated: number;
      lastSeq: number;
      balls: BallDto[];
      scorecard: ScorecardDto;
    };
    assert.equal(simBody.generated, 8);
    assert.equal(simBody.lastSeq, 8);
    assert.deepEqual(
      simBody.balls.map((b) => b.seq),
      [1, 2, 3, 4, 5, 6, 7, 8]
    );

    // Full replay
    const allRes = await fetch(`${ctx.baseUrl}/api/matches/demo/balls?since=0`);
    const allBody = (await allRes.json()) as {
      balls: BallDto[];
      lastSeq: number;
      hasMore: boolean;
    };
    assert.equal(allRes.status, 200);
    assert.equal(allBody.balls.length, 8);
    assert.equal(allBody.lastSeq, 8);
    assert.equal(allBody.hasMore, false);

    // Catch-up replay after seq 5
    const sinceRes = await fetch(`${ctx.baseUrl}/api/matches/demo/balls?since=5`);
    const sinceBody = (await sinceRes.json()) as { balls: BallDto[]; hasMore: boolean };
    assert.equal(sinceRes.status, 200);
    assert.deepEqual(
      sinceBody.balls.map((b) => b.seq),
      [6, 7, 8]
    );
    assert.equal(sinceBody.hasMore, false);

    // Paginated replay with limit
    const limitedRes = await fetch(`${ctx.baseUrl}/api/matches/demo/balls?since=1&limit=3`);
    const limitedBody = (await limitedRes.json()) as { balls: BallDto[]; hasMore: boolean };
    assert.equal(limitedRes.status, 200);
    assert.deepEqual(
      limitedBody.balls.map((b) => b.seq),
      [2, 3, 4]
    );
    assert.equal(limitedBody.hasMore, true);

    // Scorecard matches cumulative sum of balls
    const scRes = await fetch(`${ctx.baseUrl}/api/matches/demo/scorecard`);
    const scBody = (await scRes.json()) as { scorecard: ScorecardDto };
    assert.equal(scRes.status, 200);
    const totalRuns = allBody.balls.reduce((acc, b) => acc + b.totalRuns, 0);
    const totalWickets = allBody.balls.filter((b) => b.isWicket).length;
    const totalLegal = allBody.balls.filter((b) => b.isLegal).length;
    assert.equal(scBody.scorecard.current.runs, totalRuns);
    assert.equal(scBody.scorecard.current.wickets, totalWickets);
    assert.equal(scBody.scorecard.current.legalBalls, totalLegal);
    assert.equal(scBody.scorecard.current.overs, formatOvers(totalLegal));
    assert.equal(scBody.scorecard.current.runRate, calculateRunRate(totalRuns, totalLegal));

    // Match list includes live score summary
    const listRes = await fetch(`${ctx.baseUrl}/api/matches`);
    const listBody = (await listRes.json()) as {
      matches: Array<{ id: string; lastSeq: number; score: ScorecardDto['current'] }>;
    };
    const demo = listBody.matches.find((m) => m.id === 'demo');
    assert.ok(demo);
    assert.equal(demo.lastSeq, 8);
    assert.equal(demo.score.runs, totalRuns);
  });
});
