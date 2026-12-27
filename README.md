# Krikbuzz Live

A real-time, mobile-first cricket match centre with AI commentary, over predictions, fan chat moderation, and grounded match Q&A.

## Features Completed (Phases 1–5)

- **M1 Auth & Roles:** Signup/login with `bcryptjs` + HS256-pinned JWT, server-side `fan`/`admin` RBAC (self-signup always assigns `fan`).
- **M2 Live Match Engine:** Sequenced deliveries stored atomically in SQLite (`node:sqlite`, WAL mode, ANSI SQL ready for PostgreSQL). Always-live `demo` match auto-ticks every `3s` and loops forever without resetting `seq`. Exact scorecard math (runs, wickets, legal-ball overs, CRR, RRR, extras, batting/bowling tables).
- **M3 Realtime WebSocket Hub:** `/ws?matchId=<id>&since=<seq>` with snapshot, single-serialization fan-out, heartbeat ping/pong, and race-free zero-gap/zero-duplicate replay→live handoff. Verified with **50 concurrent clients well under 1 second**.
- **M4 Predictions & Leaderboard:** Predict `0-5`, `6-10`, or `11+` runs before an over starts; server locks at first ball, prevents duplicate predictions, scores on completion (**10** exact / **3** adjacent / **0** miss), and broadcasts live leaderboard updates.
- **M5 Fan Chat:** Realtime chat per match, **5 msgs / 10 s** sliding-window rate limit (`429` + `Retry-After`), and rule + LLM moderation returning **HTTP `422`** (blocked messages audited privately, never broadcast).
- **M6 Grounded AI:** Multi-provider LLM client (Gemini, Groq, OpenRouter, OpenAI, or grounded offline fallback). Async non-blocking one-line commentary per ball; "Ask the Match" refuses out-of-scope questions and runs a **post-LLM numeric hallucination guard**.
- **M7 Mobile-First UI:** React + TypeScript + Vite responsive stadium dashboard with live scoreboard, `This Over` chips, ball-by-ball commentary feed, full scorecard, predictions/leaderboard, fan chat, Ask AI, admin simulator controls, loading/empty/error states, and keyboard/ARIA basics.
- **Good-to-Have & Bonus:**
  - **G1:** Optional `RedisPubSub` scaling adapter (`REDIS_URL` + `docker compose --profile scale up`).
  - **G2:** AI innings summary with 3 grounded highlights at the end of each innings.
  - **Bonus:** PWA manifest + service worker offline scorecard caching, browser push notifications for wickets, and Voice "Ask the Match" (Web Speech API).

## Quick Start (Local Dev)

Requires Node.js `>= 22.5`.

**Terminal 1 — Backend (`http://localhost:4000`):**
```powershell
cd backend
npm install
Copy-Item .env.example .env
# Optional: set ADMIN_EMAIL, ADMIN_PASSWORD, and GEMINI_API_KEY / GROQ_API_KEY / etc.
npm run migrate
npm run seed
npm run dev
```

**Terminal 2 — Frontend (`http://localhost:3000`):**
```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000` (Vite proxies `/api` and `/ws` directly to port `4000`).

## Docker Deployment

```powershell
# Standard (backend + frontend)
docker compose up --build

# With optional Redis service for multi-instance pub/sub scaling (G1)
docker compose --profile scale up --build
```

## Required API & WebSocket Contract

| Endpoint | Auth | Notes |
| :--- | :--- | :--- |
| `GET /api/health` | Public | `{ "status": "ok" }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `201` `{ token, user }` (always `fan`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `200` `{ token, user }` |
| `GET /api/auth/me` | Bearer | Current user from live DB |
| `GET /api/matches` | Public | Matches with live `score` summary |
| `GET /api/matches/:id` | Public | Full match detail + scorecard |
| `GET /api/matches/:id/scorecard` | Public | Exact computed scorecard |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `{ balls, lastSeq, hasMore }` strictly after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | Public | `snapshot`, ordered `ball` (`type:"ball"`, increasing `seq`), `replay_complete`, `commentary`, `prediction_locked`, `leaderboard`, `chat`, `innings_summary` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5` \| `6-10` \| `11+`) |
| `GET /api/matches/:id/predictions/me` | Bearer | Logged-in user's predictions |
| `GET /api/matches/:id/leaderboard` | Public | Live ranked leaderboard |
| `GET /api/matches/:id/chat` | Public | Approved chat messages |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` → `201`, `422` moderated, `429` rate limit |
| `POST /api/matches/:id/ask` | Public | `{ question }` → `{ answer, grounded, source }` |
| `GET /api/matches/:id/summaries` | Public | Innings summaries with 3 highlights |
| `POST /api/matches/:id/simulate` | Admin | `{ action: "step" \| "start" \| "stop", count }` |

## Testing & Load Test

```powershell
# Backend unit, integration, AI guardrail, WS replay, 50-client fan-out & E2E contract tests
cd backend
npm run typecheck
npm run build
npm test

# Standalone 50-client load test against a running server
npm run load-test

# Frontend typecheck & production build
cd ../frontend
npm run typecheck
npm run build
```

## Documentation

- [docs/architecture.md](docs/architecture.md) — Module layout, Mermaid ERD, security design, API matrix.
- [docs/walkthrough-guide.md](docs/walkthrough-guide.md) — Deep dives on reconnect replay, anti-hallucination guardrails, and scaling to 100,000 fans.
