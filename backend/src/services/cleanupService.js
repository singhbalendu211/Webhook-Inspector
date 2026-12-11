import { query } from "../db.js";

export async function cleanupExpiredEndpoints(onDeleted) {
  try {
    const result = await query(
      "DELETE FROM webhook_endpoints WHERE expires_at IS NOT NULL AND expires_at <= NOW() RETURNING id;"
    );

    if (result.rowCount > 0) {
      console.log(`Cleaned up ${result.rowCount} expired endpoint(s).`);
      if (onDeleted) {
        onDeleted(result.rows.map((row) => row.id));
      }
    }
  } catch (err) {
    console.error("Expired endpoint cleanup failed:", err.message);
  }
}

export function startEndpointCleanupJob(intervalMs = 5 * 60 * 1000, onDeleted) {
  // Run once on startup, then periodically
  cleanupExpiredEndpoints(onDeleted);

  const timer = setInterval(() => cleanupExpiredEndpoints(onDeleted), intervalMs);
  timer.unref();
  return timer;
}