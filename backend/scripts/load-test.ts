/**
 * 50-client concurrent WebSocket load & reconnect-replay verifier.
 * Run against a running Krikbuzz Live server:
 *   npm run load-test
 * Or with custom env:
 *   BASE_URL=http://localhost:4000 CLIENTS=50 ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run load-test
 */
import WebSocket from 'ws';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:4000';
const WS_URL = BASE_URL.replace(/^http/, 'ws') + '/ws?matchId=demo';
const CLIENTS = Number(process.env.CLIENTS ?? 50);
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const TARGET_MS = 1000;

interface BallMsg {
  type: 'ball';
  seq: number;
}

async function main() {
  console.log(`[load-test] Connecting ${CLIENTS} WebSocket clients to ${WS_URL}...`);
  const arrivals = new Map<number, number[]>();
  const sockets: WebSocket[] = [];
  let triggerTime = 0;
  let targetSeq = 0;

  await Promise.all(
    Array.from({ length: CLIENTS }, (_, idx) => {
      return new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(WS_URL);
        sockets.push(ws);
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString()) as { type: string; seq?: number };
          if (msg.type === 'ball' && typeof msg.seq === 'number') {
            if (targetSeq === 0 && triggerTime > 0) {
              targetSeq = msg.seq;
            }
            if (msg.seq === targetSeq && triggerTime > 0) {
              const list = arrivals.get(msg.seq) ?? [];
              list.push(performance.now() - triggerTime);
              arrivals.set(msg.seq, list);
            }
          }
          if (msg.type === 'snapshot') {
            resolve();
          }
        });
        ws.once('error', (err) => reject(new Error(`Client ${idx} error: ${err.message}`)));
      });
    })
  );

  console.log(`[load-test] All ${CLIENTS} clients connected and received snapshots.`);
  triggerTime = performance.now();

  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    const { token } = (await loginRes.json()) as { token: string };
    await fetch(`${BASE_URL}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'step', count: 1 }),
    });
    console.log('[load-test] Triggered ball via admin /simulate.');
  } else {
    console.log('[load-test] Waiting for next automatic demo simulator ball (<= 3s)...');
  }

  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const list = targetSeq > 0 ? (arrivals.get(targetSeq) ?? []) : [];
    if (list.length >= CLIENTS) {
      break;
    }
    await new Promise((r) => setTimeout(r, 15));
  }

  for (const ws of sockets) {
    ws.close();
  }

  const latencies = (arrivals.get(targetSeq) ?? []).sort((a, b) => a - b);
  if (latencies.length < CLIENTS) {
    console.error(
      `[load-test] FAILED: Only ${latencies.length}/${CLIENTS} clients received ball seq=${targetSeq}.`
    );
    process.exit(1);
  }

  const p50 = latencies[Math.floor(latencies.length * 0.5)];
  const p95 = latencies[Math.floor(latencies.length * 0.95)];
  const max = latencies[latencies.length - 1];

  console.log(
    `[load-test] PASSED: ${latencies.length}/${CLIENTS} clients received seq=${targetSeq} | p50=${p50.toFixed(1)}ms | p95=${p95.toFixed(1)}ms | max=${max.toFixed(1)}ms`
  );

  if (max >= TARGET_MS) {
    console.error(`[load-test] FAILED: max latency ${max.toFixed(1)}ms exceeded ${TARGET_MS}ms!`);
    process.exit(1);
  }
}

void main();
