# Walkthrough Guide — Krikbuzz Live

This guide answers the three core architecture questions directly against the implemented codebase.

## 1. How does a reconnecting fan get missed balls without gaps or duplicates?

1. **Monotonic sequence numbers forever (`balls.seq`)**:
   - Every delivery is assigned `seq = matches.last_seq + 1` inside a `BEGIN IMMEDIATE` SQLite transaction ([matches.repository.ts](file:///d:/krikbuzzlive/backend/src/modules/matches/matches.repository.ts)).
   - Because each ball carries a `cycle` column (`002_add_ball_cycle.sql`), when the always-live `demo` match finishes a game and loops into a new game, the score resets from `0/0 (0.0)` while `seq` **keeps strictly increasing** (`241, 242, ...`).
2. **Client-side tracking**:
   - [useLiveMatch.ts](file:///d:/krikbuzzlive/frontend/src/hooks/useLiveMatch.ts) tracks `lastSeqRef.current` (plus `seenSeqsRef` deduplication) and persists the last snapshot in `localStorage`.
   - On reconnect, it opens `/ws?matchId=demo&since=<lastSeq>` with exponential backoff.
3. **Server-side race-free replay → live handoff** ([wsHub.ts](file:///d:/krikbuzzlive/backend/src/modules/realtime/wsHub.ts)):
   - Before querying SQLite, `WebSocketHub` registers the socket in `mode = 'replaying'` with `lastSentSeq = since` and a per-socket `pendingLive` queue.
   - It reads all rows `WHERE match_id = ? AND seq > since ORDER BY seq ASC` and sends them in order.
   - Any live ball broadcast *while* replay was running is appended to `pendingLive`.
   - After replay finishes, the hub sorts `pendingLive` by `seq`, skips any `seq <= lastSentSeq`, sends the rest, switches `mode = 'live'`, and emits `{ type: "replay_complete", replayedCount, lastSeq }`.

```mermaid
sequenceDiagram
    participant C as Reconnecting Fan
    participant W as WebSocketHub
    participant D as SQLite (balls)
    participant S as Live Simulator

    C->>W: Connect /ws?matchId=demo&since=10
    Note over W: Register client mode=replaying, lastSentSeq=10
    W->>D: SELECT * FROM balls WHERE seq > 10 ORDER BY seq ASC
    S-->>W: Live ball seq=13 arrives mid-replay
    Note over W: Buffer seq=13 in pendingLive
    D-->>W: Returns seq 11, 12
    W-->>C: Send ball seq=11, seq=12 (lastSentSeq=12)
    Note over W: Drain pendingLive skipping seq <= 12
    W-->>C: Send ball seq=13 (lastSentSeq=13)
    Note over W: Switch client mode=live
    W-->>C: Send replay_complete (replayedCount=2)
```

## 2. How do you stop the AI from inventing stats?

Implemented in [askService.ts](file:///d:/krikbuzzlive/backend/src/modules/ai/askService.ts) and [commentaryService.ts](file:///d:/krikbuzzlive/backend/src/modules/ai/commentaryService.ts):

1. **Ground-truth snapshot built from SQLite**:
   - Every `/ask` request computes a fresh `MatchFactsSnapshot` from stored `balls` using `computeScorecard()` — never from model memory.
   - Commentary prompts receive *only* that single delivery's structured JSON fields and run asynchronously so they never block the live feed.
2. **Pre-LLM out-of-scope refusal**:
   - Questions asking for information absent from our schema (weather, toss winner, umpires, career stats, betting odds, future winners, crowd size, etc.) are refused immediately (`grounded: false, source: 'refusal'`).
3. **Post-LLM numeric verification guardrail**:
   - When an external LLM (Gemini / Groq / OpenRouter / OpenAI) replies, the service extracts every numeric token (`\d+(?:\.\d+)?`) from the text and verifies each appears in the serialized `MatchFactsSnapshot` (plus small rule constants like `0, 1, 2, 3, 4, 6, 10, 20`).
   - If the model hallucinates *any* ungrounded number (verified directly in [phase4.test.ts](file:///d:/krikbuzzlive/backend/tests/phase4.test.ts) where a mock LLM returns `999 runs`), the output is rejected and replaced with the exact deterministic data-computed answer.

## 3. What breaks first at 100,000 concurrent fans?

In order of what hits its ceiling first — and how we evolve each layer:

1. **Single-node OS / Node.js socket & memory ceiling**:
   - One Node process comfortably handles thousands to ~10–25k idle WS connections, but 100k TLS + WS sockets hits file-descriptor (`ulimit -n`), heap buffer, and event-loop fan-out limits.
   - **Fix**: Horizontally scale WS gateway nodes behind a Layer-4/7 load balancer using our `RedisPubSub` adapter ([pubsub.ts](file:///d:/krikbuzzlive/backend/src/modules/realtime/pubsub.ts)) — or a dedicated edge fan-out layer (e.g., Go/Rust/Cloudflare Durable Objects/Managed WS).
2. **Broadcast CPU & egress fan-out on a single event loop**:
   - Even with single `JSON.stringify` per ball, writing to 100k sockets serially causes tail latency spikes.
   - **Fix**: Shard sockets across multiple workers/nodes (e.g. 10–20 nodes × 5k–10k sockets each), use binary/compressed frames (`permessage-deflate` off for CPU-bound tiny payloads, keep compact JSON), and batch slow-client backpressure checks (disconnect sockets whose `bufferedAmount` exceeds a threshold).
3. **SQLite single-writer bottleneck & restart replay storm ("thundering herd")**:
   - 100k fans reconnecting simultaneously after a brief outage would hammer SQLite with `SELECT * FROM balls WHERE seq > ?` and prediction writes/chat writes (`SQLITE_BUSY`).
   - **Fix**:
     - Migrate relational storage from SQLite to **PostgreSQL** (our ANSI schema in [schema.sql](file:///d:/krikbuzzlive/backend/src/db/schema.sql) maps directly) with read replicas.
     - Cache the last ~200 balls and current scorecard in **Redis** (sorted set keyed by `seq`) so reconnect replays serve straight from RAM in sub-millisecond time without touching the primary DB.
     - Move rate-limiting ([rateLimiter.ts](file:///d:/krikbuzzlive/backend/src/modules/chat/rateLimiter.ts)) from in-memory to **Redis** sliding-window counters so limits stay consistent across instances.
4. **LLM rate limits & cost under burst load**:
   - Thousands of simultaneous `/ask` questions or chat messages would exhaust LLM RPM quotas immediately.
   - **Fix**: Cache common `/ask` answers keyed by `(matchId, lastSeq, normalizedQuestion)`, queue async commentary once per ball (already O(1) per ball regardless of fan count!), and run fast deterministic pre-filtering before LLM moderation.
