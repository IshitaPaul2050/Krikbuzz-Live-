import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import WebSocket from 'ws';
import {
  runsToBucket,
  scorePredictionBucket,
} from '../src/modules/predictions/predictions.scoring.js';
import { LocalPubSub } from '../src/modules/realtime/pubsub.js';
import type { LeaderboardEntryDto, PredictionDto } from '../src/types/domain.js';
import { createTestContext, TEST_ADMIN, type TestContext } from './helpers.js';

interface WsMessage {
  type: string;
  seq?: number;
  matchId?: string;
  lastSeq?: number;
  replayedCount?: number;
  over?: number;
  lockedCount?: number;
  leaderboard?: LeaderboardEntryDto[];
  score?: { runs: number; wickets: number; legalBalls: number; overs: string; runRate: number };
}

function connectWs(url: string): Promise<{ ws: WebSocket; messages: WsMessage[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: WsMessage[] = [];
    ws.on('message', (raw) => {
      messages.push(JSON.parse(raw.toString()) as WsMessage);
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

async function signupUser(baseUrl: string, email: string, name: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, name, password: 'Password123!' }),
  });
  assert.equal(res.status, 201);
  const body = (await res.json()) as { token: string };
  return body.token;
}

describe('Phase 3: Prediction scoring unit tests', () => {
  it('maps runs to buckets and awards 10 / 3 / 0 points accurately', () => {
    assert.equal(runsToBucket(0), '0-5');
    assert.equal(runsToBucket(5), '0-5');
    assert.equal(runsToBucket(6), '6-10');
    assert.equal(runsToBucket(10), '6-10');
    assert.equal(runsToBucket(11), '11+');
    assert.equal(runsToBucket(24), '11+');

    // Exact match: 10 pts
    assert.equal(scorePredictionBucket('0-5', '0-5'), 10);
    assert.equal(scorePredictionBucket('6-10', '6-10'), 10);
    assert.equal(scorePredictionBucket('11+', '11+'), 10);

    // Adjacent ("next") bucket: 3 pts
    assert.equal(scorePredictionBucket('0-5', '6-10'), 3);
    assert.equal(scorePredictionBucket('6-10', '0-5'), 3);
    assert.equal(scorePredictionBucket('6-10', '11+'), 3);
    assert.equal(scorePredictionBucket('11+', '6-10'), 3);

    // Opposite buckets: 0 pts
    assert.equal(scorePredictionBucket('0-5', '11+'), 0);
    assert.equal(scorePredictionBucket('11+', '0-5'), 0);
  });

  it('LocalPubSub delivers published messages and unsubscribes cleanly', async () => {
    const pubsub = new LocalPubSub();
    const received: string[] = [];
    const unsub = pubsub.subscribe('match:demo', (msg) => received.push(msg));
    await pubsub.publish('match:demo', 'ball-1');
    unsub();
    await pubsub.publish('match:demo', 'ball-2');
    await pubsub.close();
    assert.deepEqual(received, ['ball-1']);
  });
});

describe('Phase 3: Predictions, Locking, Leaderboard & WebSocket Hub', () => {
  let ctx: TestContext;
  let adminToken = '';
  let fan1Token = '';
  let fan2Token = '';
  let fan3Token = '';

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
    adminToken = ((await loginRes.json()) as { token: string }).token;
    fan1Token = await signupUser(ctx.baseUrl, 'fan1@krikbuzz.test', 'Aarav');
    fan2Token = await signupUser(ctx.baseUrl, 'fan2@krikbuzz.test', 'Diya');
    fan3Token = await signupUser(ctx.baseUrl, 'fan3@krikbuzz.test', 'Kabir');
  });

  after(async () => {
    await ctx.close();
  });

  it('enforces auth, prevents duplicate predictions, locks when over starts, scores & broadcasts leaderboard', async () => {
    // Unauthenticated prediction rejected
    const unauth = await fetch(`${ctx.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '6-10' }),
    });
    assert.equal(unauth.status, 401);

    // Three fans predict over 0 BEFORE over 0 starts
    const p1 = await fetch(`${ctx.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '0-5' }),
    });
    const p2 = await fetch(`${ctx.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${fan2Token}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '6-10' }),
    });
    const p3 = await fetch(`${ctx.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${fan3Token}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '11+' }),
    });
    assert.equal(p1.status, 201);
    assert.equal(p2.status, 201);
    assert.equal(p3.status, 201);

    // Double prediction by same fan for same over rejected with 409
    const dup = await fetch(`${ctx.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '11+' }),
    });
    assert.equal(dup.status, 409);
    assert.equal(((await dup.json()) as { error: { code: string } }).error.code, 'DUPLICATE_PREDICTION');

    // Open a WebSocket listener to observe lock & leaderboard broadcasts
    const watcher = await connectWs(`${ctx.wsUrl}?matchId=demo`);
    await waitFor(() => watcher.messages.some((m) => m.type === 'snapshot'));

    // First ball of over 0 locks all pending predictions for over 0
    const simFirst = await fetch(`${ctx.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'step', count: 1 }),
    });
    assert.equal(simFirst.status, 200);
    await waitFor(() => watcher.messages.some((m) => m.type === 'prediction_locked'));

    // Late prediction for over 0 is now rejected with 409 OVER_LOCKED
    const lateUserToken = await signupUser(ctx.baseUrl, 'late@krikbuzz.test', 'Late');
    const lateRes = await fetch(`${ctx.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${lateUserToken}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '6-10' }),
    });
    assert.equal(lateRes.status, 409);
    assert.equal(((await lateRes.json()) as { error: { code: string } }).error.code, 'OVER_LOCKED');

    // Bowl remaining deliveries until over 0 completes (6 legal balls)
    let legalBalls = 0;
    let safety = 0;
    while (legalBalls < 6 && safety < 25) {
      safety += 1;
      const stepRes = await fetch(`${ctx.baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'step', count: 1 }),
      });
      const stepBody = (await stepRes.json()) as {
        scorecard: { current: { legalBalls: number; runs: number } };
      };
      legalBalls = stepBody.scorecard.current.legalBalls;
    }
    assert.equal(legalBalls, 6);

    await waitFor(() => watcher.messages.some((m) => m.type === 'leaderboard'));

    // Verify scored points against actual runs in over 0
    const allBallsRes = await fetch(`${ctx.baseUrl}/api/matches/demo/balls?since=0`);
    const allBalls = ((await allBallsRes.json()) as { balls: Array<{ over: number; totalRuns: number }> }).balls;
    const over0Runs = allBalls.filter((b) => b.over === 0).reduce((s, b) => s + b.totalRuns, 0);
    const actualBucket = runsToBucket(over0Runs);

    const lbRes = await fetch(`${ctx.baseUrl}/api/matches/demo/leaderboard`);
    assert.equal(lbRes.status, 200);
    const lbBody = (await lbRes.json()) as { leaderboard: LeaderboardEntryDto[] };
    assert.equal(lbBody.leaderboard.length, 3);

    const myRes = await fetch(`${ctx.baseUrl}/api/matches/demo/predictions/me`, {
      headers: { authorization: `Bearer ${fan1Token}` },
    });
    const myBody = (await myRes.json()) as { predictions: PredictionDto[] };
    assert.equal(myBody.predictions.length, 1);
    assert.equal(myBody.predictions[0].status, 'scored');
    assert.equal(myBody.predictions[0].actualRuns, over0Runs);
    assert.equal(myBody.predictions[0].actualBucket, actualBucket);
    assert.equal(
      myBody.predictions[0].pointsAwarded,
      scorePredictionBucket('0-5', actualBucket)
    );

    // Leaderboard sorted descending by points
    assert.ok(lbBody.leaderboard[0].points >= lbBody.leaderboard[1].points);
    assert.ok(lbBody.leaderboard[1].points >= lbBody.leaderboard[2].points);

    watcher.ws.close();
  });

  it('replays missed balls strictly after since before delivering live balls with zero duplicates', async () => {
    // Capture current lastSeq
    const statusRes = await fetch(`${ctx.baseUrl}/api/matches/demo`);
    const startSeq = ((await statusRes.json()) as { scorecard: { lastSeq: number } }).scorecard.lastSeq;

    // Bowl 4 more balls while client is disconnected
    await fetch(`${ctx.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'step', count: 4 }),
    });

    // Reconnect with since = startSeq
    const client = await connectWs(`${ctx.wsUrl}?matchId=demo&since=${startSeq}`);
    await waitFor(() => client.messages.some((m) => m.type === 'replay_complete'));

    // Now bowl 2 live balls
    await fetch(`${ctx.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'step', count: 2 }),
    });

    await waitFor(
      () => client.messages.filter((m) => m.type === 'ball').length === 6
    );

    const ballSeqs = client.messages
      .filter((m) => m.type === 'ball')
      .map((m) => m.seq);

    assert.deepEqual(
      ballSeqs,
      [
        startSeq + 1,
        startSeq + 2,
        startSeq + 3,
        startSeq + 4,
        startSeq + 5,
        startSeq + 6,
      ]
    );

    const replayDone = client.messages.find((m) => m.type === 'replay_complete');
    assert.equal(replayDone?.replayedCount, 4);

    // Every ball message carries live score data
    const lastBallMsg = client.messages.filter((m) => m.type === 'ball').pop();
    assert.ok(lastBallMsg?.score);
    assert.equal(typeof lastBallMsg.score.overs, 'string');
    assert.equal(typeof lastBallMsg.score.runRate, 'number');

    client.ws.close();
  });

  it('fans out every ball to 50 concurrent WebSocket clients within 1 second', async () => {
    const CLIENT_COUNT = 50;
    const clients = await Promise.all(
      Array.from({ length: CLIENT_COUNT }, () => connectWs(`${ctx.wsUrl}?matchId=demo`))
    );
    await Promise.all(
      clients.map((c) => waitFor(() => c.messages.some((m) => m.type === 'snapshot')))
    );

    const statusRes = await fetch(`${ctx.baseUrl}/api/matches/demo`);
    const beforeSeq = ((await statusRes.json()) as { scorecard: { lastSeq: number } }).scorecard.lastSeq;

    const startTime = performance.now();
    await fetch(`${ctx.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'step', count: 1 }),
    });

    await Promise.all(
      clients.map((c) =>
        waitFor(
          () => c.messages.some((m) => m.type === 'ball' && m.seq === beforeSeq + 1),
          1000
        )
      )
    );
    const elapsedMs = performance.now() - startTime;
    assert.ok(elapsedMs < 1000, `50-client fan-out took ${elapsedMs.toFixed(1)}ms (> 1000ms)`);

    for (const c of clients) {
      c.ws.close();
    }
  });

  it('closes invalid WebSocket connections cleanly (missing/unknown matchId)', async () => {
    const closeCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${ctx.wsUrl}?matchId=does-not-exist`);
      ws.once('close', (code) => resolve(code));
    });
    assert.equal(closeCode, 1008);
  });
});
