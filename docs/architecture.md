# Krikbuzz Live Architecture

## Overview

Phase 1 establishes the backend API foundation, relational database schema, JWT authentication, and server-side RBAC (`fan` and `admin`) designed so subsequent phases (ball simulator, WebSocket hub, predictions, fan chat/moderation, AI commentary & Q&A, Redis pub/sub, and mobile-first frontend) plug directly into the same modular layout.

## Backend Structure

```text
backend/
├── src/
│   ├── config/env.ts                # Zod-validated environment configuration
│   ├── db/
│   │   ├── connection.ts            # SQLite (node:sqlite) connection, WAL & foreign keys
│   │   ├── schema.sql               # Full relational schema across all phases
│   │   ├── migrate.ts               # Idempotent migration runner (schema_migrations)
│   │   └── seed.ts                  # Idempotent demo match + optional env-driven admin seed
│   ├── middleware/
│   │   ├── auth.ts                  # Bearer JWT verification + DB reload + requireRole()
│   │   ├── errorHandler.ts          # AppError + structured JSON error & 404 handlers
│   │   ├── requestLogger.ts         # Structured request latency logging
│   │   └── validate.ts              # Zod validator for body/query/params
│   ├── modules/
│   │   ├── health/                  # GET /api/health
│   │   ├── auth/                    # signup, login, me (repository -> service -> controller)
│   │   ├── matches/                 # matches list/detail, balls?since=<seq>, admin simulate stub
│   │   └── users/                   # GET /api/admin/users (admin RBAC verification)
│   ├── types/                       # Shared domain types & Express Request augmentation
│   ├── app.ts                       # Testable Express app factory
│   └── server.ts                    # HTTP server bootstrap + graceful shutdown
└── tests/
    ├── helpers.ts                   # Isolated in-memory DB & ephemeral HTTP server
    └── phase1.test.ts               # Contract, auth, RBAC, replay & DB constraint tests
```

## Database Entity-Relationship Diagram

```mermaid
erDiagram
    USERS ||--o{ PREDICTIONS : places
    USERS ||--o{ CHAT_MESSAGES : sends
    MATCHES ||--o{ BALLS : records
    MATCHES ||--o{ PREDICTIONS : receives
    MATCHES ||--o{ CHAT_MESSAGES : hosts
    MATCHES ||--o{ INNINGS_SUMMARIES : summarizes

    USERS {
        text id PK
        text email UK
        text password_hash
        text name
        text role "fan | admin"
        text created_at
        text updated_at
    }
    MATCHES {
        text id PK
        text title
        text team_a
        text team_b
        text status "scheduled | live | innings_break | completed"
        int current_innings
        int last_seq
        int loop_count
    }
    BALLS {
        int id PK
        text match_id FK
        int seq "UNIQUE(match_id, seq)"
        int innings
        int over_number
        int ball_in_over
        int is_legal
        int total_runs
        int is_wicket
        int score_runs
        int score_wickets
        int score_legal_balls
        text commentary
        text commentary_status
    }
    PREDICTIONS {
        text id PK
        text match_id FK
        text user_id FK
        int innings
        int over_number
        text bucket "0-5 | 6-10 | 11+"
        int points_awarded
        text status "pending | locked | scored"
    }
    CHAT_MESSAGES {
        text id PK
        text match_id FK
        text user_id FK
        text text
        text moderation_status "approved | blocked"
        text moderation_reason
    }
    INNINGS_SUMMARIES {
        text id PK
        text match_id FK
        int innings
        text summary_text
        text highlights_json
    }
```

## Security Design (Phase 1)

- **Password hashing:** `bcryptjs` with configurable cost factor (`BCRYPT_ROUNDS`, default `10`).
- **Role escalation protection:** `POST /api/auth/signup` ignores any client-supplied `role` field and always assigns `role = 'fan'`. Admin accounts are seeded only from server environment variables (`ADMIN_EMAIL`, `ADMIN_PASSWORD`).
- **JWT hardening:** HS256 explicitly pinned on both sign and verify. Production requires `JWT_SECRET` (≥ 32 chars) or refuses to boot.
- **Live user & role check:** `authenticate` verifies the JWT signature and reloads the user from SQLite so deleted users or role changes take effect immediately.
- **Enumeration prevention:** `POST /api/auth/login` returns the same generic `401 Invalid email or password` for unknown email and wrong password.
- **Zero-dependency SQLite default:** Uses Node's built-in `node:sqlite` (`WAL` mode + `PRAGMA foreign_keys = ON`) with ANSI-compatible SQL so migrating to PostgreSQL in production is straightforward.

## Phase 1 API Endpoints

| Method | Path | Auth | Status |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Implemented (`{ "status": "ok" }`) |
| `POST` | `/api/auth/signup` | Public | Implemented (`201`, `{ token, user }`, always `fan`) |
| `POST` | `/api/auth/login` | Public | Implemented (`200`, `{ token, user }`) |
| `GET` | `/api/auth/me` | Bearer JWT | Implemented (`200`, `{ user }`) |
| `GET` | `/api/matches` | Public | Implemented (`200`, `{ matches }` with live `score`) |
| `GET` | `/api/matches/:id` | Public | Implemented (`200`, `{ match, scorecard }`) |
| `GET` | `/api/matches/:id/scorecard` | Public | Implemented (`200`, `{ scorecard }`) |
| `GET` | `/api/matches/:id/balls?since=<seq>&limit=<n>` | Public | Implemented (`200`, `{ balls, lastSeq, hasMore }`) |
| `POST` | `/api/matches/:id/simulate` | Admin only | Implemented (`{ action: 'step'|'start'|'stop', count }`) |
| `POST` | `/api/matches/:id/predictions` | Bearer JWT | Implemented (`201`, `{ prediction }`, locked once over starts) |
| `GET` | `/api/matches/:id/predictions/me` | Bearer JWT | Implemented (`200`, `{ predictions }`) |
| `GET` | `/api/matches/:id/leaderboard` | Public | Implemented (`200`, `{ matchId, leaderboard }`) |
| `GET` | `/api/matches/:id/chat?limit=<n>` | Public | Implemented (`200`, approved messages only) |
| `POST` | `/api/matches/:id/chat` | Bearer JWT | Implemented (`201` approved, `422` moderated, `429` rate limit) |
| `POST` | `/api/matches/:id/ask` | Public | Implemented (`200`, `{ answer, grounded, source }`) |
| `GET` | `/api/matches/:id/summaries` | Public | Implemented (`200`, `{ matchId, summaries }` with 3 highlights) |
| `GET` | `/api/admin/users` | Admin only | Implemented (`200`, `{ users }`) |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | Implemented (`snapshot`, `ball`, `replay_complete`, `prediction_locked`, `leaderboard`, `chat`, `commentary`, `innings_summary`) |

## Fan Engagement & Grounded AI (Phase 4)

- **Multi-provider LLM client** ([llmClient.ts](file:///d:/krikbuzzlive/backend/src/modules/ai/llmClient.ts)): Supports Gemini, Groq, OpenRouter, and OpenAI via native `fetch` with `AbortController` timeouts. Falls back transparently to grounded deterministic engines when no API key is set or an upstream LLM fails.
- **Chat rate limit & moderation** ([rateLimiter.ts](file:///d:/krikbuzzlive/backend/src/modules/chat/rateLimiter.ts), [moderationService.ts](file:///d:/krikbuzzlive/backend/src/modules/ai/moderationService.ts)): Enforces **5 messages / 10 seconds** per user (`429` + `Retry-After`) *before* moderation so spammers cannot burn LLM quota. Runs fast rule-based safety filtering plus optional LLM moderation; blocked messages are audited in SQLite (`moderation_status = 'blocked'`), never broadcast, and return **HTTP `422`**.
- **Non-blocking ball commentary** ([commentaryService.ts](file:///d:/krikbuzzlive/backend/src/modules/ai/commentaryService.ts)): Balls broadcast over WebSocket *immediately*; commentary runs asynchronously in the background from ball JSON only, persists to `balls.commentary`, and pushes a `commentary` WebSocket frame.
- **Anti-hallucination "Ask the Match"** ([askService.ts](file:///d:/krikbuzzlive/backend/src/modules/ai/askService.ts)): Builds an exact `MatchFactsSnapshot` from SQLite, refuses out-of-scope questions (weather, toss, career stats, betting odds, future predictions), and **verifies every number in any LLM response** against the stored facts — rejecting ungrounded outputs and returning exact data-computed answers instead.
- **Innings summaries (G2)** ([inningsSummaryService.ts](file:///d:/krikbuzzlive/backend/src/modules/ai/inningsSummaryService.ts)): Triggered asynchronously whenever an innings ends; saves a concise recap with 3 highlights per `(match_id, cycle, innings)` (`004_add_summary_cycle.sql`) and broadcasts `innings_summary` over WebSocket.

## Realtime Replay & Predictions (Phase 3)

- **Zero-gap, zero-duplicate replay→live handoff:** When a client connects with `?since=<seq>`, `WebSocketHub` registers it in `replaying` mode **before** querying SQLite. Any live ball emitted during replay is queued per client. After replaying all DB balls with `seq > since` in ascending order, the hub drains the queue skipping `seq <= lastSentSeq`, switches the client to `live`, and emits `replay_complete`.
- **Single-serialization fan-out:** Each broadcast message is `JSON.stringify`'d once and published through `RealtimePubSub` (`LocalPubSub` by default, optional `RedisPubSub` when `REDIS_URL` is configured for multi-instance scaling).
- **Predictions lifecycle:** Over numbers are 0-indexed (`0` = `0.1..0.6`). Self-service predictions are allowed strictly before the first ball of that over is bowled (`409 OVER_LOCKED` afterwards) and unique per `(match_id, cycle, user_id, innings, over_number)` (`409 DUPLICATE_PREDICTION`).
- **Scoring & leaderboard:** On over completion (6th legal ball) or early innings end, actual over runs map to `0-5`, `6-10`, or `11+`. Exact match = **10 pts**, adjacent bucket = **3 pts**, opposite bucket = **0 pts**. Leaderboard updates broadcast immediately over WebSocket.

## Ball Engine & Replay Guarantees (Phase 2)

- **Atomic sequence assignment:** Every delivery is persisted inside a `BEGIN IMMEDIATE` SQLite transaction that computes `seq = matches.last_seq + 1`, inserts the ball, and updates `matches`.
- **Infinite loop without resetting `seq`:** Each ball stores a `cycle` column (`002_add_ball_cycle.sql`). When the `demo` match finishes innings 2, the next tick starts `cycle + 1` from `0/0 (0.0)` while `seq` keeps strictly increasing forever so reconnecting clients never collide or miss balls.
- **Exact scorecard math:** Runs, wickets, legal balls, overs (`floor(legal/6).(legal%6)`), run rate, required run rate, batter stats, and bowler stats are computed directly from stored balls in [scorecard.ts](file:///d:/krikbuzzlive/backend/src/modules/matches/scorecard.ts). Wides/no-balls do not increment legal balls; byes/leg-byes are not charged to bowlers; run outs are not credited to bowlers.
- **Restart recovery:** `BallSimulator` reconstructs striker, non-striker, odd-run rotation, and bowler state directly from persisted balls if the server restarts mid-innings.
- **Auto-simulation:** Controlled by `SIMULATOR_ENABLED` (default `true` outside tests) and `SIMULATOR_INTERVAL_MS` (default `3000` ms) with non-overlapping `setTimeout` ticks, emitting typed events via `MatchEventBus` for Phase 3 WebSocket fan-out.

## Upcoming Phases

- **Phase 2:** Ball simulator for `demo` match (≤ 3 s cadence, infinite loop), scorecard calculation, WebSocket hub (`/ws?matchId=<id>&since=<seq>`) with ordered replay before live stream.
- **Phase 3:** Over predictions (locking, scoring 10 / 3 / 0, leaderboard) and realtime fan chat (5 msgs / 10 s rate limit, AI moderation returning HTTP 422).
- **Phase 4:** Grounded AI ball-by-ball commentary (async, non-blocking), "Ask the match" Q&A over stored DB stats with anti-hallucination guardrails, optional innings summary.
- **Phase 5:** Mobile-first web client, PWA/offline scorecard, load testing (50+ concurrent WebSocket clients), Redis pub/sub scaling.
