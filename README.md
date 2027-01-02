<div align="center">

# Webhook Inspector

**Self-hosted HTTP webhook capture, real-time inspector, and SSRF-safe replay platform.**

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Vercel-0f766e?style=for-the-badge)](https://webhook-inspector-psi.vercel.app)
[![Backend API](https://img.shields.io/badge/API-Render-18181b?style=for-the-badge)](https://webhook-inspector-ioxq.onrender.com)
[![Node.js](https://img.shields.io/badge/Node.js-24-339933?style=flat-square&logo=nodedotjs&logoColor=white)](backend/package.json)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white)](backend/db/init.sql)
[![React + TypeScript](https://img.shields.io/badge/React%2019-TypeScript-0284c7?style=flat-square&logo=react&logoColor=white)](frontend/package.json)
[![Socket.IO](https://img.shields.io/badge/Realtime-Socket.IO-010101?style=flat-square&logo=socketdotio&logoColor=white)](backend/src/app.js)
[![Vitest](https://img.shields.io/badge/Tests-28%20Passing-16a34a?style=flat-square&logo=vitest&logoColor=white)](backend/tests)

[Live Demo](https://webhook-inspector-psi.vercel.app) · [Screenshots](#screenshots) · [Architecture](#architecture) · [Database Schema](#database-schema) · [API Reference](#api-reference) · [Quick Start](#quick-start)

</div>

---

> [!NOTE]
> **Live Deployment:** Open [webhook-inspector-psi.vercel.app](https://webhook-inspector-psi.vercel.app) to create an account, generate a webhook endpoint, and send test traffic to `https://webhook-inspector-ioxq.onrender.com/webhook/<your-slug>`.
> *(Keep-alive monitored via `GET /health`; if the Render free-tier backend ever cold-starts, the first request may take ~30–45s.)*

---

## Screenshots

| Landing & Authentication | Real-Time 3-Pane Inspector |
| :---: | :---: |
| ![Landing Page](docs/screenshots/landing.png) | ![Dashboard Inspector](docs/screenshots/dashboard.png) |

---

## Key Capabilities

- **Dynamic & Temporary Endpoints** — Generate 96-bit random `/webhook/wh_...` URLs with 1-click full URL copy, optional TTL expiration (`expiresInMinutes`), `410 Gone` rejection after expiry, and automatic background cleanup.
- **HMAC Signature Verification & Secret Rotation** — Verify incoming `Stripe-Signature` (`±300s` anti-replay tolerance), `X-Hub-Signature-256`, and `X-Webhook-Signature` headers against raw request bytes before redaction, and `Set / Edit / Clear` secrets anytime via `PATCH /api/endpoints/:id` (without exposing raw secrets in API responses).
- **Real-Time Streaming (`Socket.IO`)** — Authenticated user and endpoint rooms stream captured requests, endpoint updates/deletions, and replay outcomes live without page refreshes.
- **Search, Filter & Pagination** — Filter deliveries by HTTP method, search across JSON bodies/query strings/content types, sort newest or oldest first, and paginate efficiently.
- **SSRF-Safe Request Replay & Re-Signing** — Re-send any captured webhook to external destinations with latency tracking (`duration_ms`), capped response capture, persistent replay history, and optional fresh-timestamp HMAC re-signing (`reSignSecret`) for delayed replays.
- **Defense-in-Depth Security** — `JWT` + `bcryptjs` authentication, per-user ownership isolation across REST and Socket.IO rooms, recursive header/query/payload redaction, `helmet`, tiered `express-rate-limit` rules, `1MB` payload limits, and DNS-pinning SSRF protection.
- **Containerized Full Stack** — Multi-stage React + Nginx frontend, Express API, and PostgreSQL with persistent volumes via Compose (`docker` or `podman`).

---

## Architecture

```mermaid
flowchart LR
    Sender["External Provider\n(Stripe / GitHub / Postman)"] -->|"ALL /webhook/:slug"| API
    UI["React 19 + TS UI\n(Vercel / Nginx)"] <-->|"REST + JWT\n& Socket.IO Rooms"| API

    subgraph Backend["Express 5 API Server (Render / Container)"]
        API["Helmet · CORS · Rate Limiters\nZod · Raw-Body HMAC · Redaction"]
        Socket["Socket.IO Server\n(JWT Handshake + Room Auth)"]
        Replay["Replay Engine\n(SSRF + DNS Pinning + Re-Sign)"]
    end

    API --> DB[("PostgreSQL 16\n(Neon / Volume)")]
    API --> Socket
    API --> Replay
    Replay --> DB
    Replay -->|"5s Timeout · 10KB Cap\nManual Redirects"| Target["Destination Server"]
```

---

## Project Structure

```text
webhook-engine/
├── backend/
│   ├── db/init.sql                  # PostgreSQL schema & indexes
│   ├── src/
│   │   ├── middleware/              # JWT auth, Zod validation, rate limiters, error handler
│   │   ├── schemas/                 # Zod schemas (auth, endpoints, query, replay)
│   │   ├── services/                # Request search/pagination, SSRF-safe replay, TTL cleanup
│   │   ├── utils/                   # SSRF guard, HMAC signature utils, sanitizer, slug generator, AppError
│   │   ├── app.js                   # Express app + Socket.IO setup (importable for Supertest)
│   │   ├── db.js                    # pg Pool + idempotent startup schema check (local & Neon SSL)
│   │   └── server.js                # HTTP server entrypoint + cleanup scheduler
│   ├── tests/
│   │   ├── unit/                    # Pure unit tests (slugs, redaction, SSRF)
│   │   └── integration/             # Supertest mocked API + real PostgreSQL persistence tests
│   └── Dockerfile
├── frontend/
│   ├── src/
│   │   ├── api/                     # Typed fetch client with Bearer token injection
│   │   ├── components/              # Landing/Auth, Header, Dashboard, Lists, Request Inspector
│   │   ├── lib/                     # Authenticated Socket.IO client
│   │   ├── types/                   # Shared TypeScript API & domain interfaces
│   │   └── utils/                   # IST datetime formatting & method badge helpers
│   ├── nginx.conf                   # Production reverse proxy (/api, /webhook, /socket.io)
│   └── Dockerfile                   # Multi-stage Node -> Nginx build
├── docs/screenshots/                # README preview images
└── docker-compose.yaml              # Full-stack Compose setup (db + backend + frontend)
```

---

## Database Schema

Defined in [`backend/db/init.sql`](backend/db/init.sql) with `ON DELETE CASCADE` foreign keys:

```mermaid
erDiagram
    USERS ||--o{ WEBHOOK_ENDPOINTS : owns
    WEBHOOK_ENDPOINTS ||--o{ WEBHOOK_REQUESTS : captures
    WEBHOOK_REQUESTS ||--o{ WEBHOOK_REPLAYS : replays

    USERS {
        uuid id PK
        varchar name
        varchar email UK
        text password_hash
        timestamptz created_at
    }
    WEBHOOK_ENDPOINTS {
        uuid id PK
        uuid user_id FK
        varchar slug UK
        varchar name
        text signing_secret
        timestamptz created_at
        timestamptz expires_at
    }
    WEBHOOK_REQUESTS {
        uuid id PK
        uuid endpoint_id FK
        varchar method
        jsonb headers
        jsonb query_params
        jsonb body
        varchar content_type
        varchar signature_status
        text signature_detail
        timestamptz received_at
    }
    WEBHOOK_REPLAYS {
        uuid id PK
        uuid request_id FK
        text destination_url
        varchar status
        int response_status
        text response_body
        int duration_ms
        text error_message
        timestamptz replayed_at
    }
```

---

## API Reference

All `/api/*` routes (except `/api/auth/register` and `/api/auth/login`) require `Authorization: Bearer <token>`.  
All endpoints return a consistent JSON envelope (`{ success: true, data, ... }` or `{ success: false, error: { code, message, details? } }`).

| Group | Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **Health** | `GET` | `/health` | Public | Lightweight keep-alive probe (`200 OK`) |
| **Auth** | `POST` | `/api/auth/register` | Public | Create user account (`201`) and return JWT |
| | `POST` | `/api/auth/login` | Public | Verify credentials (`200`) and return JWT |
| | `GET` | `/api/auth/me` | JWT | Fetch authenticated user profile |
| **Endpoints** | `POST` | `/api/endpoints` | JWT | Create endpoint (`{ name, expiresInMinutes?, signingSecret? }`) |
| | `GET` | `/api/endpoints` | JWT | List active endpoints (`has_signing_secret` boolean only) |
| | `GET` | `/api/endpoints/:id` | JWT | Get single endpoint owned by current user |
| | `PATCH` | `/api/endpoints/:id` | JWT | Set, update, or clear endpoint `signingSecret` |
| | `DELETE` | `/api/endpoints/:id` | JWT | Delete endpoint (cascades requests & replays) |
| **Ingestion** | `ALL` | `/webhook/:slug` | Public | Capture incoming webhook, verify HMAC (`410 Gone` if expired) |
| **Requests** | `GET` | `/api/endpoints/:id/requests` | JWT | Filter (`method`, `contentType`, `search`, `from`, `to`), sort, paginate |
| | `GET` | `/api/requests` | JWT | Search/filter requests across all owned endpoints |
| | `GET` | `/api/requests/:id` | JWT | Get full details of one captured request |
| | `DELETE` | `/api/requests/:id` | JWT | Delete one captured request |
| **Replay** | `POST` | `/api/requests/:id/replay` | JWT | Replay request to `{ destinationUrl, reSignSecret? }` (SSRF-guarded) |
| | `GET` | `/api/requests/:id/replays` | JWT | List replay history for a request (newest first) |

<details>
<summary><strong>Socket.IO Real-Time Events &amp; Example Payloads</strong></summary>

- **Handshake Auth:** Client sends `{ token }` via `socket.handshake.auth`.
- **Client → Server:** `join:endpoint` (validates endpoint ownership in PostgreSQL before joining `endpoint:<id>`), `leave:endpoint`.
- **Server → Client:** `endpoint:created`, `endpoint:updated`, `endpoint:deleted`, `request:captured`, `request:deleted`, `replay:created`.

```json
// Example POST /api/requests/:id/replay response (201 Created)
{
  "success": true,
  "data": {
    "replay": {
      "id": "c3b259b7-cc01-40bd-9afa-427066057556",
      "request_id": "fbfbfff6-3589-494f-8804-147e2af72494",
      "destination_url": "https://httpbin.org/anything",
      "status": "success",
      "response_status": 200,
      "duration_ms": 529,
      "error_message": null,
      "replayed_at": "2026-12-14T13:20:24.363Z"
    }
  }
}
```

</details>

---

## Technical & Security Decisions

1. **DNS-Pinning SSRF Guard + Stream Cap (`ssrfGuard.js`, `replayService.js`)** — Validating DNS before calling `fetch()` leaves a TOCTOU gap for DNS rebinding (`TTL: 0`). The replay engine validates every resolved IP (blocking `localhost`, `.local`, `.internal`, loopback, RFC1918, `100.64.0.0/10` CGNAT, `169.254.0.0/16` cloud metadata, multicast, and URL credentials), pins the verified IP directly into Node's `http`/`https.request` `lookup` callback, disables redirects, enforces a `5000ms` timeout, and destroys response streams once `10KB` is read to prevent OOM DoS.
2. **Raw-Body HMAC Verification & Anti-Replay Re-Signing (`signature.js`, `app.js`)** — `express.json` / `express.text` `verify` hooks preserve `req.rawBody` so HMAC-SHA256 checks run against exact wire bytes *before* secret redaction alters the JSON, compared with `crypto.timingSafeEqual` within a `±300s` window. Delayed replays accept an optional `reSignSecret` to strip stale signatures and stamp a fresh timestamp.
3. **Recursive Secret Redaction (`sanitize.js`)** — Sensitive keys (`authorization`, `cookie`, `x-api-key`, `password`, `token`, `api_key`, etc.) are scrubbed to `"[REDACTED]"` across headers, query parameters, and nested JSON bodies before persistence, and omitted during replay.
4. **App vs. Server Separation (`app.js` / `server.js`)** — Isolating Express + Socket.IO setup in `app.js` from `.listen()` and background intervals in `server.js` allows Supertest integration tests to execute against `app` without port collisions.
5. **Dual Local & Cloud PostgreSQL Config (`db.js`)** — Supports both local/container `DB_*` variables and cloud `DATABASE_URL` connection strings with automatic TLS detection (overridable via `DB_SSL=false`) plus idempotent `ensureSignatureSchema()` startup checks.

---

## Quick Start

### Option 1: Full Stack with Podman / Docker Compose

```bash
# Works with either podman compose or docker compose
podman compose up --build
```

| Service | URL / Port | Notes |
| :--- | :--- | :--- |
| Frontend (Nginx) | `http://localhost:5173` | Proxies `/api`, `/webhook`, and `/socket.io` |
| Backend API | `http://localhost:5000` | Express 5 + Socket.IO |
| PostgreSQL 16 | `localhost:5433` | Auto-runs `backend/db/init.sql`; persists via `pgdata` volume |

Stop containers while keeping database data:
```bash
podman compose down
```

<details>
<summary><strong>Option 2: Run Locally Without Containers</strong></summary>

1. Create a PostgreSQL database and execute [`backend/db/init.sql`](backend/db/init.sql).
2. **Backend:**
   ```bash
   cd backend
   npm install
   cp .env.example .env   # Configure DB_* and a 64-char hex JWT_SECRET
   npm run dev
   ```
3. **Frontend:**
   ```bash
   cd frontend
   npm install
   cp .env.example .env
   npm run dev
   ```

</details>

---

## Running Tests

`backend/tests` contains **28 automated tests** across 3 suites using **Vitest** and **Supertest** (`securityUtils.test.js` — 12 unit tests, mocked `api.test.js` — 15 integration tests, and real-DB `dbPersistence.test.js`):

```bash
cd backend
npm test
```

*(Unit and mocked API tests run without a database; `dbPersistence.test.js` runs automatically when `.env` PostgreSQL credentials exist and cleans up temporary test rows via `ON DELETE CASCADE` in `afterAll`.)*
