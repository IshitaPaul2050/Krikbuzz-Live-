# Krikbuzz Live

Real-time live cricket match centre with AI commentary, predictions, fan chat, and grounded match Q&A.

## Current Status

**Phase 3 — Real-Time System & Predictions** is complete (built on Phases 1 & 2):
- Modular TypeScript + Express + `ws` backend (`backend/`)
- Database migrations `001_initial_schema`, `002_add_ball_cycle`, and `003_add_prediction_cycle` (`node:sqlite`, WAL mode, foreign keys)
- JWT Auth & server-side `fan`/`admin` RBAC
- Live ball simulator (`demo` match, every `3000ms`, infinite loop with strictly increasing `seq`)
- WebSocket hub at `/ws?matchId=<id>&since=<seq>` with snapshot, zero-gap/zero-duplicate replay→live handoff, single-serialization fan-out, and heartbeat ping/pong
- Optional `RedisPubSub` scaling adapter (set `REDIS_URL` and install `redis` to scale across multiple instances; defaults to `LocalPubSub`)
- Over predictions (`POST /api/matches/:id/predictions`, `GET /api/matches/:id/predictions/me`) with server-side locking when an over starts, duplicate prevention, automatic scoring (10 / 3 / 0), and live leaderboard (`GET /api/matches/:id/leaderboard` + WebSocket broadcasts)
- Phase 1, 2 & 3 tests including a **50-client concurrent WebSocket fan-out test (< 1 s)**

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
