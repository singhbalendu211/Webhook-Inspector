/*
 * ============================================================================
 * DATABASE CONNECTION: src/db.js
 * ============================================================================
 * WHAT IS A POOL?
 * Opening a fresh PostgreSQL connection for every HTTP request is slow (~50ms each).
 * A `Pool` keeps up to `max: 10` reusable database connections open and shares them!
 */
import pg from "pg";
const { Pool } = pg;

/*
 * SSL/TLS DECISION:
 * - Local Postgres (Windows / Podman container) usually runs WITHOUT SSL.
 * - Cloud Postgres (Neon / Render / Supabase) REQUIRES SSL over the public internet.
 *
 * Precedence:
 * 1. If DB_SSL="false" -> force OFF (even if DATABASE_URL isn't "localhost", e.g. Docker "db").
 * 2. Else if DB_SSL="true" -> force ON.
 * 3. Else -> auto-turn ON when DATABASE_URL points to a remote host (not localhost / 127.0.0.1).
 */
const useSsl =
  process.env.DB_SSL === "false"
    ? false
    : process.env.DB_SSL === "true" ||
      Boolean(
        process.env.DATABASE_URL &&
          !process.env.DATABASE_URL.includes("localhost") &&
          !process.env.DATABASE_URL.includes("127.0.0.1")
      );

/*
 * CONNECTION BRANCHES (Ternary `? :`):
 * - Branch A (Cloud): When DATABASE_URL is provided (e.g. postgresql://user:pass@neon.tech/db),
 *   connect using that single connectionString.
 * - Branch B (Local / Compose): Otherwise fall back to the 5 separate DB_* env vars.
 */
const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      // Keep TLS encryption ON, while accepting cloud provider private/self-signed certs.
      ssl: useSsl ? { rejectUnauthorized: false } : false,
      max: 10,
      idleTimeoutMillis: 30000, // Close unused idle connections after 30 seconds
    })
  : new Pool({
      user: process.env.DB_USER,
      host: process.env.DB_HOST,
      database: process.env.DB_NAME,
      password: process.env.DB_PASSWORD,
      port: Number(process.env.DB_PORT) || 5432,
      ssl: process.env.DB_SSL === "true" ? { rejectUnauthorized: false } : false,
      max: 10,
      idleTimeoutMillis: 30000,
    });

pool.on("connect", () => {
  console.log("Connected to PostgreSQL Database.");
});

pool.on("error", (err) => {
  console.error("Unexpected PostgreSQL pool error:", err.message);
});

// Helper used across routes/services: ALWAYS pass values in `params` ($1, $2) to prevent SQL injection.
export const query = (text, params) => pool.query(text, params);

// Closes idle pool sockets cleanly at the end of integration tests so Vitest exits right away.
export const closePool = () => pool.end();
