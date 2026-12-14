# Webhook Inspector

A self-hosted webhook debugging and replay platform built with **Node.js, Express 5, PostgreSQL, Socket.IO, React, and TypeScript**. Generate isolated webhook URLs, inspect sanitized headers/query parameters/payloads in real time, and safely replay captured requests to external destinations.

---

## Features

- **Dynamic & Temporary Endpoints:** Generate 96-bit random `/webhook/wh_...` URLs with optional TTL expiration (`expiresInMinutes`, `410 Gone` rejection, and automatic background cleanup).
- **Real-Time Inspector (`Socket.IO`):** Authenticated user and endpoint rooms stream captured requests, endpoint changes, and replay results live into the 3-pane React UI without refreshing.
- **Query, Filter & Pagination:** Filter captured requests by HTTP method, search across body/query/content-type, sort oldest/newest first, and paginate results.
- **SSRF-Safe Request Replay:** Re-send captured requests to external targets with latency tracking (`duration_ms`), response capture, and PostgreSQL replay history.
- **Security Hardening:** `JWT` + `bcryptjs` authentication, per-user ownership isolation across REST and WebSocket rooms, recursive secret redaction (`headers`, `query_params`, and nested JSON bodies), `helmet`, tiered `express-rate-limit` rules, `1MB` payload limits, and DNS-pinning SSRF protection.
- **Containerized Stack:** Multi-stage React + Nginx frontend, Express API, and PostgreSQL with persistent volumes via Compose (works with both Docker and Podman).

---

## Screenshots

![Landing Page](docs/screenshots/landing.png)

![Dashboard Inspector](docs/screenshots/dashboard.png)

---

## Architecture

```text
  External Provider (Stripe / GitHub / Postman)
        │
        ▼  HTTP ALL /webhook/:slug
┌──────────────────────────────────────────────────────────┐
│  Express 5 Backend (backend/src/app.js)                  │
│  ├─ Helmet + CORS + Tiered Rate Limiters                 │
│  ├─ Zod Request Validation + JWT Auth Middleware         │
│  ├─ Secret Redaction (headers, query_params, body)       │
│  ├─ Socket.IO Server (JWT handshake + user/endpoint room)│
│  └─ Replay Service ──▶ SSRF Guard (DNS pin, 5s, 10KB cap)│
└───────────────┬───────────────────────────────┬──────────┘
                │                               │
                ▼                               ▼ Socket.IO + REST
┌───────────────────────────┐     ┌────────────────────────┐
│  PostgreSQL 16            │     │  React 19 + TS UI      │
│  - users                  │     │  (Nginx proxy in prod) │
│  - webhook_endpoints      │     │  - Auth / Landing      │
│  - webhook_requests       │     │  - 3-Pane Inspector    │
│  - webhook_replays        │     │  - Live Replay History │
└───────────────────────────┘     └────────────────────────┘
```

---

## Database Schema

Defined in [`backend/db/init.sql`](backend/db/init.sql) with `ON DELETE CASCADE` foreign keys:

| Table | Purpose | Key Columns |
| :--- | :--- | :--- |
| `users` | Registered accounts | `id (UUID PK)`, `name`, `email (UNIQUE)`, `password_hash`, `created_at` |
| `webhook_endpoints` | Generated endpoints per user | `id (UUID PK)`, `user_id (FK -> users)`, `slug (UNIQUE)`, `name`, `created_at`, `expires_at` |
| `webhook_requests` | Captured HTTP deliveries | `id (UUID PK)`, `endpoint_id (FK -> webhook_endpoints)`, `method`, `headers (JSONB)`, `query_params (JSONB)`, `body (JSONB)`, `content_type`, `received_at` |
| `webhook_replays` | Outbound replay attempts & responses | `id (UUID PK)`, `request_id (FK -> webhook_requests)`, `destination_url`, `status`, `response_status`, `response_body`, `duration_ms`, `error_message`, `replayed_at` |

---

## API Documentation

All `/api/*` routes (except `/api/auth/register` and `/api/auth/login`) require `Authorization: Bearer <token>`.  
All responses share a consistent JSON envelope (`{ success: true, data, ... }` or `{ success: false, error: { code, message, details? } }`).

### Authentication
| Method | Route | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Public | Create user account (`201`) and return JWT |
| `POST` | `/api/auth/login` | Public | Authenticate credentials (`200`) and return JWT |
| `GET` | `/api/auth/me` | JWT | Fetch current user profile |

### Endpoints & Public Ingestion
| Method | Route | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/endpoints` | JWT | Create endpoint (`{ name, expiresInMinutes? }`) |
| `GET` | `/api/endpoints` | JWT | List active (non-expired) endpoints for current user |
| `GET` | `/api/endpoints/:id` | JWT | Get single endpoint owned by current user |
| `DELETE` | `/api/endpoints/:id` | JWT | Delete endpoint (cascades requests & replays) |
| `ALL` | `/webhook/:slug` | Public | Capture incoming webhook (`410 Gone` if expired) |

### Captured Requests & Replay
| Method | Route | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/endpoints/:id/requests` | JWT | Filter (`method`, `contentType`, `search`, `from`, `to`), sort (`sortBy`, `order`), and paginate (`page`, `limit`) |
| `GET` | `/api/requests` | JWT | Search/filter requests across all endpoints owned by current user |
| `GET` | `/api/requests/:id` | JWT | Get full details of one captured request |
| `DELETE` | `/api/requests/:id` | JWT | Delete one captured request |
| `POST` | `/api/requests/:id/replay` | JWT | Replay request to `{ destinationUrl }` (rate-limited + SSRF-protected) |
| `GET` | `/api/requests/:id/replays` | JWT | List replay attempts for a request (newest first) |

### Socket.IO Events
- **Auth:** Client sends `{ token }` in `socket.handshake.auth`.
- **Client → Server:** `join:endpoint` (verifies endpoint ownership in DB), `leave:endpoint`.
- **Server → Client:** `endpoint:created`, `endpoint:deleted`, `request:captured`, `request:deleted`, `replay:created`.

---

## Technical & Security Decisions

1. **DNS-Pinning SSRF Guard + Stream Cap (`ssrfGuard.js`, `replayService.js`):**
   Checking DNS before `fetch()` leaves a TOCTOU window vulnerable to DNS rebinding (`TTL: 0`). The replay engine validates all resolved IPs (blocking `localhost`, `.local`, `.internal`, loopback, RFC1918, `100.64.0.0/10` CGNAT, cloud metadata `169.254.0.0/16`, multicast, and embedded URL credentials), disables redirects, pins the validated IP directly into Node's `http`/`https.request` `lookup`, enforces a `5000ms` timeout, and destroys response streams after `10KB` to prevent memory exhaustion.
2. **Recursive Secret Redaction (`sanitize.js`):**
   Sensitive keys (`authorization`, `cookie`, `x-api-key`, `password`, `token`, `api_key`, etc.) are scrubbed to `"[REDACTED]"` across headers, query parameters, and nested JSON payloads before persistence, and stripped when replaying.
3. **App vs. Server Separation (`app.js` / `server.js`):**
   Keeping Express + Socket.IO creation in `app.js` and `listen()` + background cleanup timers in `server.js` allows Supertest integration tests to run against `app` without port collisions.
4. **Nginx Reverse Proxy in Containers (`frontend/nginx.conf`):**
   Builds the React bundle once with Node and serves static assets via `nginx:alpine`, proxying `/api/`, `/webhook/`, and WebSocket `/socket.io/` upgrades to the `backend` container.

---

## Setup Instructions

### Option 1: Run Full Stack with Docker / Podman Compose

```bash
# From project root (works with docker compose or podman compose)
podman compose up --build
```

- **Frontend:** `http://localhost:5173`
- **Backend API:** `http://localhost:5000`
- **PostgreSQL (host port):** `localhost:5433` (data persists in the `pgdata` volume; schema initializes automatically from `backend/db/init.sql`)

To stop while keeping database data:
```bash
podman compose down
```

### Option 2: Run Locally Without Containers

1. **PostgreSQL:** Create a database and run [`backend/db/init.sql`](backend/db/init.sql).
2. **Backend:**
   ```bash
   cd backend
   npm install
   cp .env.example .env   # Fill in DB_* and a random 64-char hex JWT_SECRET
   npm run dev
   ```
3. **Frontend:**
   ```bash
   cd frontend
   npm install
   cp .env.example .env
   npm run dev
   ```

---

## Running Tests

Backend tests use **Vitest** and **Supertest** (`tests/unit/securityUtils.test.js`, `tests/integration/api.test.js`, and `tests/integration/dbPersistence.test.js`):

```bash
cd backend
npm test
```

*(Unit and mocked API tests run without a database; `dbPersistence.test.js` runs automatically against PostgreSQL when `.env` credentials are configured and cleans up its temporary test rows in `afterAll`.)*
