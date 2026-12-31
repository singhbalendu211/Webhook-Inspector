import pg from "pg";
const { Pool } = pg;

// Enable TLS for remote cloud URLs while keeping local/Compose Postgres unencrypted unless DB_SSL=true.
// Explicit DB_SSL=false overrides auto-detection (useful for container hostnames like "db").
const useSsl =
  process.env.DB_SSL === "false"
    ? false
    : process.env.DB_SSL === "true" ||
      Boolean(
        process.env.DATABASE_URL &&
          !process.env.DATABASE_URL.includes("localhost") &&
          !process.env.DATABASE_URL.includes("127.0.0.1")
      );

const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      // Managed cloud Postgres providers often use private/self-signed CA chains.
      ssl: useSsl ? { rejectUnauthorized: false } : false,
      max: 10,
      idleTimeoutMillis: 30000,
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

export const query = (text, params) => pool.query(text, params);
// Closes idle pool sockets so integration tests exit immediately instead of waiting for idleTimeoutMillis.
export const closePool = () => pool.end();

// Idempotently ensure signature columns exist on long-lived DBs (e.g. Neon) without re-running init.sql.
export async function ensureSignatureSchema() {
  await pool.query(`
    ALTER TABLE webhook_endpoints
      ADD COLUMN IF NOT EXISTS signing_secret TEXT;
    ALTER TABLE webhook_requests
      ADD COLUMN IF NOT EXISTS signature_status VARCHAR(20) NOT NULL DEFAULT 'none',
      ADD COLUMN IF NOT EXISTS signature_detail TEXT;
  `);
}
