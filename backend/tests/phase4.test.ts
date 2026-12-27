import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import WebSocket from 'ws';
import type { LlmClient } from '../src/modules/ai/llmClient.js';
import type { ChatMessageDto } from '../src/modules/chat/chat.repository.js';
import { SlidingWindowRateLimiter } from '../src/modules/chat/rateLimiter.js';
import type { InningsSummaryDto } from '../src/modules/ai/inningsSummaryService.js';
import type { BallDto } from '../src/types/domain.js';
import { createTestContext, TEST_ADMIN, type TestContext } from './helpers.js';

interface WsEvent {
  type: string;
  seq?: number;
  commentary?: string;
  message?: ChatMessageDto;
  summary?: InningsSummaryDto;
}

function connectWs(url: string): Promise<{ ws: WebSocket; events: WsEvent[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const events: WsEvent[] = [];
    ws.on('message', (raw) => events.push(JSON.parse(raw.toString()) as WsEvent));
    ws.once('open', () => resolve({ ws, events }));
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

async function signup(baseUrl: string, email: string, name: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, name, password: 'Password123!' }),
  });
  return ((await res.json()) as { token: string }).token;
}

describe('Phase 4: Fan chat, rate limit & AI moderation', () => {
  let ctx: TestContext;
  let fanToken = '';
  let spamToken = '';

  before(async () => {
    ctx = await createTestContext();
    fanToken = await signup(ctx.baseUrl, 'chatfan@krikbuzz.test', 'Riya');
    spamToken = await signup(ctx.baseUrl, 'spammer@krikbuzz.test', 'Spammer');
  });

  after(async () => {
    await ctx.close();
  });

  it('SlidingWindowRateLimiter allows 5 requests per 10s and recovers after window', () => {
    let nowMs = 1000;
    const limiter = new SlidingWindowRateLimiter(5, 10000, () => nowMs);
    for (let i = 0; i < 5; i += 1) {
      assert.equal(limiter.consume('u1').allowed, true);
      nowMs += 500;
    }
    const blocked = limiter.consume('u1');
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSeconds >= 1);

    nowMs += 10000;
    assert.equal(limiter.consume('u1').allowed, true);
  });

  it('broadcasts approved chat in realtime, blocks abusive messages (HTTP 422), and hides blocked messages from history', async () => {
    const watcher = await connectWs(`${ctx.wsUrl}?matchId=demo`);
    await waitFor(() => watcher.events.some((e) => e.type === 'snapshot'));

    // Unauthenticated chat rejected
    const unauth = await fetch(`${ctx.baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Hello!' }),
    });
    assert.equal(unauth.status, 401);

    // Approved message
    const okRes = await fetch(`${ctx.baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: 'What a cover drive by Rohit!' }),
    });
    assert.equal(okRes.status, 201);

    await waitFor(() =>
      watcher.events.some((e) => e.type === 'chat' && e.message?.text.includes('cover drive'))
    );

    // Abusive message -> HTTP 422
    const badRes = await fetch(`${ctx.baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: 'You are a fucking idiot' }),
    });
    assert.equal(badRes.status, 422);
    const badBody = (await badRes.json()) as { error: { code: string } };
    assert.equal(badBody.error.code, 'MODERATION_BLOCKED');

    // Public chat history only contains approved messages
    const histRes = await fetch(`${ctx.baseUrl}/api/matches/demo/chat`);
    const histBody = (await histRes.json()) as { messages: ChatMessageDto[] };
    assert.equal(histBody.messages.length, 1);
    assert.equal(histBody.messages[0].text, 'What a cover drive by Rohit!');

    watcher.ws.close();
  });

  it('enforces 5 messages per 10 seconds rate limit with HTTP 429 and Retry-After header', async () => {
    for (let i = 1; i <= 5; i += 1) {
      const res = await fetch(`${ctx.baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${spamToken}` },
        body: JSON.stringify({ text: `Cheer #${i}!` }),
      });
      assert.equal(res.status, 201);
    }

    const sixth = await fetch(`${ctx.baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${spamToken}` },
      body: JSON.stringify({ text: 'Cheer #6!' }),
    });
    assert.equal(sixth.status, 429);
    assert.ok(sixth.headers.get('retry-after'));
    const body = (await sixth.json()) as { error: { code: string } };
    assert.equal(body.error.code, 'RATE_LIMITED');
  });
});

describe('Phase 4: AI commentary, Ask the Match guardrails & innings summaries', () => {
  let ctx: TestContext;
  let adminToken = '';

  before(async () => {
    ctx = await createTestContext();
    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: TEST_ADMIN.email, password: TEST_ADMIN.password }),
    });
    adminToken = ((await loginRes.json()) as { token: string }).token;
  });

  after(async () => {
    await ctx.close();
  });

  it('generates non-blocking one-line commentary for every ball and persists it in SQLite', async () => {
    const watcher = await connectWs(`${ctx.wsUrl}?matchId=demo`);
    await waitFor(() => watcher.events.some((e) => e.type === 'snapshot'));

    const simRes = await fetch(`${ctx.baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'step', count: 3 }),
    });
    assert.equal(simRes.status, 200);

    await waitFor(
      () => watcher.events.filter((e) => e.type === 'commentary').length === 3
    );

    const ballsRes = await fetch(`${ctx.baseUrl}/api/matches/demo/balls?since=0`);
    const balls = ((await ballsRes.json()) as { balls: BallDto[] }).balls;
    assert.equal(balls.length, 3);
    for (const b of balls) {
      assert.equal(b.commentaryStatus, 'ready');
      assert.ok(b.commentary && b.commentary.length > 10);
      assert.ok(b.commentary.includes(b.batter));
      assert.ok(b.commentary.includes(b.bowler));
    }

    watcher.ws.close();
  });

  it('Ask the Match answers accurately from stored data and refuses out-of-scope questions', async () => {
    // Grounded top scorer question
    const topRes = await fetch(`${ctx.baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    assert.equal(topRes.status, 200);
    const topBody = (await topRes.json()) as { answer: string; grounded: boolean; source: string };
    assert.equal(topBody.grounded, true);
    assert.equal(topBody.source, 'data');

    // Verify the returned number matches the computed scorecard exactly
    const scRes = await fetch(`${ctx.baseUrl}/api/matches/demo/scorecard`);
    const sc = ((await scRes.json()) as {
      scorecard: { innings: Array<{ batters: Array<{ name: string; runs: number }> }> };
    }).scorecard;
    const expectedTop = [...sc.innings[0].batters].sort((a, b) => b.runs - a.runs)[0];
    assert.ok(topBody.answer.includes(expectedTop.name));
    assert.ok(topBody.answer.includes(`${expectedTop.runs} runs`));

    // Out-of-scope refusal: weather
    const weatherRes = await fetch(`${ctx.baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'What is the weather forecast tomorrow?' }),
    });
    const weatherBody = (await weatherRes.json()) as { answer: string; grounded: boolean; source: string };
    assert.equal(weatherRes.status, 200);
    assert.equal(weatherBody.grounded, false);
    assert.equal(weatherBody.source, 'refusal');

    // Out-of-scope refusal: career stats / betting odds
    const oddsRes = await fetch(`${ctx.baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'What are the betting odds and Rohit career centuries?' }),
    });
    const oddsBody = (await oddsRes.json()) as { grounded: boolean; source: string };
    assert.equal(oddsBody.grounded, false);
    assert.equal(oddsBody.source, 'refusal');
  });

  it('rejects hallucinated numbers from an external LLM and falls back to exact stored data', async () => {
    const hallucinatingLlm: LlmClient = {
      providerName: 'fake-hallucinator',
      isExternal: true,
      async complete() {
        return 'Rohit Sharma has scored 999 runs today!';
      },
    };
    const hallucinateCtx = await createTestContext({ llmClient: hallucinatingLlm });
    try {
      const loginRes = await fetch(`${hallucinateCtx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: TEST_ADMIN.email, password: TEST_ADMIN.password }),
      });
      const token = ((await loginRes.json()) as { token: string }).token;

      await fetch(`${hallucinateCtx.baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'step', count: 2 }),
      });

      const askRes = await fetch(`${hallucinateCtx.baseUrl}/api/matches/demo/ask`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: 'Who is the top scorer?' }),
      });
      const askBody = (await askRes.json()) as { answer: string; grounded: boolean; source: string };
      assert.equal(askRes.status, 200);
      assert.equal(askBody.grounded, true);
      assert.equal(askBody.source, 'data'); // Rejected hallucinated LLM output!
      assert.ok(!askBody.answer.includes('999'));
    } finally {
      await hallucinateCtx.close();
    }
  });

  it('generates and broadcasts a grounded 3-highlight innings summary when an innings ends (G2)', async () => {
    // Use a 1-over match so innings 1 finishes quickly in test.
    ctx.db
      .prepare(
        `INSERT INTO matches (
          id, title, team_a, team_b, team_a_short, team_b_short,
          format, overs_limit, status, current_innings, batting_team, bowling_team
        ) VALUES ('mini', 'Mini T1', 'India', 'Australia', 'IND', 'AUS', 'T1', 1, 'live', 1, 'India', 'Australia')`
      )
      .run();

    const watcher = await connectWs(`${ctx.wsUrl}?matchId=mini`);
    await waitFor(() => watcher.events.some((e) => e.type === 'snapshot'));

    let innings = 1;
    let safety = 0;
    while (innings === 1 && safety < 25) {
      safety += 1;
      const stepRes = await fetch(`${ctx.baseUrl}/api/matches/mini/simulate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'step', count: 1 }),
      });
      const stepBody = (await stepRes.json()) as { match: { currentInnings: number } };
      innings = stepBody.match.currentInnings;
    }
    assert.equal(innings, 2);

    await waitFor(() => watcher.events.some((e) => e.type === 'innings_summary'));

    const sumRes = await fetch(`${ctx.baseUrl}/api/matches/mini/summaries`);
    assert.equal(sumRes.status, 200);
    const sumBody = (await sumRes.json()) as { summaries: InningsSummaryDto[] };
    assert.equal(sumBody.summaries.length, 1);
    assert.equal(sumBody.summaries[0].innings, 1);
    assert.equal(sumBody.summaries[0].highlights.length, 3);

    watcher.ws.close();
  });
});
