# Krikbuzz Live

Real-time live cricket match centre with AI commentary, predictions, fan chat, and grounded match Q&A.

## Current Status

**Phase 4 — Fan Engagement & AI Integration** is complete (built on Phases 1–3):
- Modular TypeScript + Express + `ws` backend (`backend/`)
- Database migrations `001`–`004` (`node:sqlite`, WAL mode, foreign keys)
- JWT Auth & server-side `fan`/`admin` RBAC
- Live ball simulator (`demo` match, every `3000ms`, infinite loop with strictly increasing `seq`)
- WebSocket hub (`/ws?matchId=<id>&since=<seq>`) with zero-gap/zero-duplicate replay→live handoff, optional Redis pub/sub scaling, and live events for balls, predictions, leaderboard, chat, commentary, and innings summaries
- Over predictions with server-side locking, duplicate prevention, automatic 10 / 3 / 0 scoring, and live leaderboard
- Realtime fan chat (`GET`/`POST /api/matches/:id/chat`) with **5 msgs / 10 s** rate limiting (`429` + `Retry-After`) and AI + rule moderation (**HTTP `422`**)
- Multi-provider LLM client (Gemini, Groq, OpenRouter, OpenAI, or grounded offline fallback)
- Non-blocking one-line AI commentary for every ball (`commentary` WS event + persisted in `balls`)
- Grounded "Ask the Match" (`POST /api/matches/:id/ask`) with out-of-scope refusal and **post-LLM numeric hallucination guard**
- Innings summary with 3 grounded highlights (`GET /api/matches/:id/summaries` + `innings_summary` WS event) — **G2 bonus**
- Phase 1–4 unit, contract, AI guardrail, and 50-client WebSocket load tests

See [docs/architecture.md](docs/architecture.md) for the ERD, module layout, and security notes.

## Prerequisites

- Node.js `>= 22.5` (uses built-in `node:sqlite`)

## Quick Start

```powershell
cd backend
npm install
Copy-Item .env.example .env
# Optional: set ADMIN_EMAIL and ADMIN_PASSWORD in .env to seed an admin user
npm run migrate
npm run seed
npm run dev
```

The API listens on `http://localhost:4000`.

## Scripts (`backend/`)

- `npm run dev` — Start development server with watch reload
- `npm run build` — Compile TypeScript to `dist/`
- `npm run start` — Run compiled production server
- `npm run migrate` — Apply database migrations
- `npm run seed` — Seed the `demo` match (and optional admin user from env)
- `npm run typecheck` — Type-check without emitting files
- `npm test` — Run Phase 1 contract and security tests

## Required Contract Verification

- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` `{ email, password, name }` → `201` `{ token, user }` (always `role: "fan"`)
- `POST /api/auth/login` `{ email, password }` → `200` `{ token, user }`
- `GET /api/matches` → `200` `{ matches }`
- `GET /api/matches/:id/balls?since=<seq>` → `200` `{ balls }`
- `POST /api/matches/:id/simulate` → `401` (unauth), `403` (fan), passes RBAC for admin (`501` until Phase 2)
