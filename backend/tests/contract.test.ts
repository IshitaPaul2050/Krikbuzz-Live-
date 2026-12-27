import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import WebSocket from 'ws';
import { createTestContext, TEST_ADMIN, type TestContext } from './helpers.js';

/**
 * End-to-end verification of every endpoint in the Required Contract table.
 */
describe('Required Contract (E2E)', () => {
  let ctx: TestContext;
  let fanToken = '';
  let adminToken = '';

  before(async () => {
    ctx = await createTestContext();
  });

  after(async () => {
    await ctx.close();
  });

  it('GET /api/health -> { status: "ok" }', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok' });
  });

  it('POST /api/auth/signup & POST /api/auth/login -> { token, user }', async () => {
    const signupRes = await fetch(`${ctx.baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'contract.fan@example.com',
        password: 'Password123!',
        name: 'Contract Fan',
      }),
    });
    assert.equal(signupRes.status, 201);
    const signupBody = (await signupRes.json()) as {
      token: string;
      user: { role: string };
    };
    assert.ok(signupBody.token);
    assert.equal(signupBody.user.role, 'fan');
    fanToken = signupBody.token;

    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: TEST_ADMIN.email,
        password: TEST_ADMIN.password,
      }),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = (await loginRes.json()) as {
      token: string;
      user: { role: string };
    };
    assert.ok(loginBody.token);
    assert.equal(loginBody.user.role, 'admin');
    adminToken = loginBody.token;
  });

  it('POST /api/matches/:id/simulate is admin only', async () => {
    const unauth = await fetch(`${ctx.baseUrl}/api/matches/demo/simulate`, { method: 'POST' });
    assert.equal(unauth.status, 401);

    const asFan = await fetch(`${ctx.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { authorization: `Bearer ${fanToken}` },
    });
    assert.equal(asFan.status, 403);

    const asAdmin = await fetch(`${ctx.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(asAdmin.status, 200);
  });

  it('GET /api/matches & GET /api/matches/:id/balls?since=<seq> -> { balls: [...] }', async () => {
    const matchesRes = await fetch(`${ctx.baseUrl}/api/matches`);
    assert.equal(matchesRes.status, 200);
    const matchesBody = (await matchesRes.json()) as { matches: Array<{ id: string }> };
    assert.ok(matchesBody.matches.some((m) => m.id === 'demo'));

    const ballsRes = await fetch(`${ctx.baseUrl}/api/matches/demo/balls?since=0`);
    assert.equal(ballsRes.status, 200);
    const ballsBody = (await ballsRes.json()) as { balls: Array<{ seq: number }> };
    assert.equal(ballsBody.balls.length, 1);
    assert.equal(ballsBody.balls[0].seq, 1);
  });

  it('WS /ws?matchId=demo&since=<seq> emits { type: "ball", seq } in order', async () => {
    const messages: Array<{ type: string; seq?: number }> = [];
    const ws = new WebSocket(`${ctx.wsUrl}?matchId=demo&since=0`);
    await new Promise<void>((resolve, reject) => {
      ws.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    await fetch(`${ctx.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}` },
    });

    const deadline = Date.now() + 1500;
    while (
      messages.filter((m) => m.type === 'ball').length < 2 &&
      Date.now() < deadline
    ) {
      await new Promise((r) => setTimeout(r, 10));
    }

    const ballMsgs = messages.filter((m) => m.type === 'ball');
    assert.deepEqual(
      ballMsgs.map((m) => m.seq),
      [1, 2]
    );
    ws.close();
  });

  it('POST /api/matches/:id/predictions, GET /leaderboard, POST /chat, POST /ask', async () => {
    const predRes = await fetch(`${ctx.baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    assert.equal(predRes.status, 201);

    const lbRes = await fetch(`${ctx.baseUrl}/api/matches/demo/leaderboard`);
    assert.equal(lbRes.status, 200);
    const lbBody = (await lbRes.json()) as { leaderboard: unknown[] };
    assert.ok(Array.isArray(lbBody.leaderboard));

    const chatRes = await fetch(`${ctx.baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: 'Great bowling!' }),
    });
    assert.equal(chatRes.status, 201);

    const askRes = await fetch(`${ctx.baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'What is the current score?' }),
    });
    assert.equal(askRes.status, 200);
    const askBody = (await askRes.json()) as { answer: string };
    assert.equal(typeof askBody.answer, 'string');
    assert.ok(askBody.answer.length > 0);
  });
});
