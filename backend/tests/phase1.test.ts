import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createTestContext, TEST_ADMIN, type TestContext } from './helpers.js';

interface JsonResponse<T = Record<string, unknown>> {
  status: number;
  body: T;
}

async function requestJson<T = Record<string, unknown>>(
  baseUrl: string,
  path: string,
  init?: RequestInit
): Promise<JsonResponse<T>> {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json()) as T;
  return { status: res.status, body };
}

describe('Phase 1: Foundation & Authentication', () => {
  let ctx: TestContext;
  let fanToken = '';
  let fanId = '';
  let adminToken = '';

  before(async () => {
    ctx = await createTestContext();
  });

  after(async () => {
    await ctx.close();
  });

  it('GET /api/health returns { status: "ok" }', async () => {
    const res = await requestJson<{ status: string }>(ctx.baseUrl, '/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok' });
  });

  it('POST /api/auth/signup creates a fan user and ignores client-supplied role', async () => {
    const res = await requestJson<{
      token: string;
      user: { id: string; email: string; name: string; role: string; password_hash?: string };
    }>(ctx.baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: '  Virat.Fan@Example.COM  ',
        password: 'Password123!',
        name: '  Aarav  ',
        role: 'admin',
      }),
    });

    assert.equal(res.status, 201);
    assert.equal(typeof res.body.token, 'string');
    assert.ok(res.body.token.length > 20);
    assert.equal(res.body.user.email, 'virat.fan@example.com');
    assert.equal(res.body.user.name, 'Aarav');
    assert.equal(res.body.user.role, 'fan');
    assert.equal(res.body.user.password_hash, undefined);

    fanToken = res.body.token;
    fanId = res.body.user.id;
  });

  it('POST /api/auth/signup rejects duplicate email (case-insensitive) with 409', async () => {
    const res = await requestJson<{ error: { code: string } }>(ctx.baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'VIRAT.FAN@example.com',
        password: 'Password123!',
        name: 'Duplicate',
      }),
    });

    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'EMAIL_EXISTS');
  });

  it('POST /api/auth/signup validates input fields', async () => {
    const res = await requestJson<{ error: { code: string; details: unknown[] } }>(
      ctx.baseUrl,
      '/api/auth/signup',
      {
        method: 'POST',
        body: JSON.stringify({
          email: 'not-an-email',
          password: 'short',
          name: '   ',
        }),
      }
    );

    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.ok(Array.isArray(res.body.error.details));
    assert.ok(res.body.error.details.length >= 3);
  });

  it('POST /api/auth/login authenticates valid fan credentials', async () => {
    const res = await requestJson<{
      token: string;
      user: { id: string; email: string; role: string };
    }>(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'virat.fan@EXAMPLE.com',
        password: 'Password123!',
      }),
    });

    assert.equal(res.status, 200);
    assert.equal(typeof res.body.token, 'string');
    assert.equal(res.body.user.id, fanId);
    assert.equal(res.body.user.role, 'fan');
  });

  it('POST /api/auth/login returns generic 401 for wrong password and unknown email', async () => {
    const wrongPass = await requestJson<{ error: { code: string; message: string } }>(
      ctx.baseUrl,
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({
          email: 'virat.fan@example.com',
          password: 'WrongPassword!',
        }),
      }
    );
    const unknownUser = await requestJson<{ error: { code: string; message: string } }>(
      ctx.baseUrl,
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({
          email: 'ghost@example.com',
          password: 'WrongPassword!',
        }),
      }
    );

    assert.equal(wrongPass.status, 401);
    assert.equal(unknownUser.status, 401);
    assert.equal(wrongPass.body.error.message, unknownUser.body.error.message);
  });

  it('POST /api/auth/login authenticates seeded admin account', async () => {
    const res = await requestJson<{
      token: string;
      user: { email: string; role: string };
    }>(ctx.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: TEST_ADMIN.email,
        password: TEST_ADMIN.password,
      }),
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.user.role, 'admin');
    adminToken = res.body.token;
  });

  it('GET /api/auth/me requires valid Bearer JWT', async () => {
    const missing = await requestJson(ctx.baseUrl, '/api/auth/me');
    assert.equal(missing.status, 401);

    const invalid = await requestJson(ctx.baseUrl, '/api/auth/me', {
      headers: { authorization: 'Bearer not.a.real.jwt' },
    });
    assert.equal(invalid.status, 401);

    const ok = await requestJson<{ user: { id: string; role: string } }>(
      ctx.baseUrl,
      '/api/auth/me',
      {
        headers: { authorization: `Bearer ${fanToken}` },
      }
    );
    assert.equal(ok.status, 200);
    assert.equal(ok.body.user.id, fanId);
    assert.equal(ok.body.user.role, 'fan');
  });

  it('POST /api/matches/demo/simulate enforces admin role on server', async () => {
    const unauth = await requestJson(ctx.baseUrl, '/api/matches/demo/simulate', {
      method: 'POST',
    });
    assert.equal(unauth.status, 401);

    const asFan = await requestJson<{ error: { code: string } }>(
      ctx.baseUrl,
      '/api/matches/demo/simulate',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${fanToken}` },
      }
    );
    assert.equal(asFan.status, 403);
    assert.equal(asFan.body.error.code, 'FORBIDDEN');

    const asAdmin = await requestJson<{
      matchId: string;
      generated: number;
      lastSeq: number;
      balls: Array<{ seq: number }>;
    }>(ctx.baseUrl, '/api/matches/demo/simulate', {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(asAdmin.status, 200);
    assert.equal(asAdmin.body.matchId, 'demo');
    assert.equal(asAdmin.body.generated, 1);
    assert.equal(asAdmin.body.balls[0].seq, 1);
    assert.equal(asAdmin.body.lastSeq, 1);
  });

  it('GET /api/admin/users enforces admin role and never exposes password hashes', async () => {
    const asFan = await requestJson(ctx.baseUrl, '/api/admin/users', {
      headers: { authorization: `Bearer ${fanToken}` },
    });
    assert.equal(asFan.status, 403);

    const asAdmin = await requestJson<{ users: Array<Record<string, unknown>> }>(
      ctx.baseUrl,
      '/api/admin/users',
      {
        headers: { authorization: `Bearer ${adminToken}` },
      }
    );
    assert.equal(asAdmin.status, 200);
    assert.equal(asAdmin.body.users.length, 2);
    for (const user of asAdmin.body.users) {
      assert.equal(user.password_hash, undefined);
    }
  });

  it('GET /api/matches returns seeded demo match and handles 404', async () => {
    const list = await requestJson<{ matches: Array<{ id: string; status: string }> }>(
      ctx.baseUrl,
      '/api/matches'
    );
    assert.equal(list.status, 200);
    assert.ok(list.body.matches.some((m) => m.id === 'demo' && m.status === 'live'));

    const missing = await requestJson<{ error: { code: string } }>(
      ctx.baseUrl,
      '/api/matches/does-not-exist'
    );
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'MATCH_NOT_FOUND');
  });

  it('GET /api/matches/demo/balls?since=<seq> replays balls strictly after seq in order', async () => {
    const startSeq = (
      await requestJson<{ lastSeq: number }>(ctx.baseUrl, '/api/matches/demo/balls?since=0')
    ).body.lastSeq;
    const insert = ctx.db.prepare(`
      INSERT INTO balls (
        match_id, seq, innings, over_number, ball_in_over, is_legal,
        batter, bowler, runs_bat, runs_extras, total_runs,
        score_runs, score_wickets, score_legal_balls
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insert.run('demo', startSeq + 1, 1, 0, 1, 1, 'R Sharma', 'M Starc', 4, 0, 4, 4, 0, 1);
    insert.run('demo', startSeq + 2, 1, 0, 2, 1, 'R Sharma', 'M Starc', 0, 0, 0, 4, 0, 2);
    insert.run('demo', startSeq + 3, 1, 0, 3, 1, 'R Sharma', 'M Starc', 6, 0, 6, 10, 0, 3);

    const replay = await requestJson<{ balls: Array<{ seq: number; totalRuns: number }> }>(
      ctx.baseUrl,
      `/api/matches/demo/balls?since=${startSeq + 1}`
    );
    assert.equal(replay.status, 200);
    assert.deepEqual(
      replay.body.balls.map((b) => b.seq),
      [startSeq + 2, startSeq + 3]
    );
  });

  it('Database constraints prevent duplicate predictions and duplicate ball sequence numbers', () => {
    assert.throws(() => {
      ctx.db
        .prepare(
          `INSERT INTO balls (
            match_id, seq, innings, over_number, ball_in_over, is_legal,
            batter, bowler, runs_bat, runs_extras, total_runs,
            score_runs, score_wickets, score_legal_balls
          ) VALUES ('demo', 1, 1, 0, 1, 1, 'R Sharma', 'M Starc', 0, 0, 0, 0, 0, 1)`
        )
        .run();
    }, /UNIQUE constraint failed/i);

    ctx.db
      .prepare(
        `INSERT INTO predictions (id, match_id, user_id, innings, over_number, bucket)
         VALUES ('pred-1', 'demo', ?, 1, 2, '6-10')`
      )
      .run(fanId);

    assert.throws(() => {
      ctx.db
        .prepare(
          `INSERT INTO predictions (id, match_id, user_id, innings, over_number, bucket)
           VALUES ('pred-2', 'demo', ?, 1, 2, '11+')`
        )
        .run(fanId);
    }, /UNIQUE constraint failed/i);
  });

  it('Returns structured 404 for unknown routes and 400 for malformed JSON', async () => {
    const unknown = await requestJson<{ error: { code: string } }>(
      ctx.baseUrl,
      '/api/unknown-endpoint'
    );
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.error.code, 'NOT_FOUND');

    const badJsonRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{invalid json',
    });
    const badJsonBody = (await badJsonRes.json()) as { error: { code: string } };
    assert.equal(badJsonRes.status, 400);
    assert.equal(badJsonBody.error.code, 'INVALID_JSON');
  });

  it('Revokes access when a deleted user presents a previously valid JWT', async () => {
    ctx.db.prepare('DELETE FROM users WHERE id = ?').run(fanId);
    const res = await requestJson<{ error: { code: string } }>(ctx.baseUrl, '/api/auth/me', {
      headers: { authorization: `Bearer ${fanToken}` },
    });
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'UNAUTHORIZED');
  });
});
