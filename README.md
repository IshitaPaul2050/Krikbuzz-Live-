# Krikbuzz Live

Real-time live cricket match centre with AI commentary, predictions, fan chat, and grounded match Q&A.

## Current Status

**Phase 1 — Foundation & Authentication** is complete:
- Modular TypeScript + Express backend (`backend/`)
- Relational database schema (`node:sqlite`, WAL mode, foreign keys, ANSI SQL ready for PostgreSQL) covering all phases (`users`, `matches`, `balls`, `predictions`, `chat_messages`, `innings_summaries`)
- Idempotent migrations and seed script (seeds always-live `demo` match + optional env-driven admin user)
- Signup (`POST /api/auth/signup`), Login (`POST /api/auth/login`), Current User (`GET /api/auth/me`)
- HS256 JWT authentication + server-side `fan`/`admin` RBAC middleware
- Core API structure (`GET /api/health`, `GET /api/matches`, `GET /api/matches/:id/balls?since=<seq>`, admin-protected `POST /api/matches/:id/simulate` stub & `GET /api/admin/users`)
- Contract & security integration tests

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
