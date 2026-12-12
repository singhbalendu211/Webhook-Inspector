import { query } from "../db.js";
import { AppError } from "../utils/AppError.js";
import { assertSafeDestinationUrl } from "../utils/ssrfGuard.js";

// Headers that belong ONLY to the original network hop (must be stripped)
const BLOCKED_HEADERS = new Set([
  "host",
  "content-length",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "accept-encoding",
]);

function buildForwardHeaders(savedHeaders = {}) {
  const clean = {};

  // Object.entries turns { a: 1, b: 2 } into [["a", 1], ["b", 2]] so we can loop!
  for (const [key, value] of Object.entries(savedHeaders)) {
    const lower = key.toLowerCase();
    if (BLOCKED_HEADERS.has(lower)) continue; // skip blocked transport headers
    if (value === "[REDACTED]") continue;     // skip redacted secrets
    clean[lower] = String(value);
  }

  // Stamp a helpful trace header so the target knows this was replayed
  clean["x-replayed-by"] = "webhook-engine";
  return clean;
}


function prepareOutgoingRequest(original, safeUrl) {
  const urlObj = new URL(safeUrl);

  // Re-attach any saved query parameters (e.g. ?ping=1)
  if (original.query_params && typeof original.query_params === "object") {
    for (const [key, val] of Object.entries(original.query_params)) {
      urlObj.searchParams.append(key, String(val));
    }
  }

  const fetchOptions = {
    method: original.method,
    headers: buildForwardHeaders(original.headers),
    signal: AbortSignal.timeout(5000),
    redirect: "manual",
  };

  // HTTP spec: GET and HEAD requests cannot carry a body
  const hasBody = original.body !== null && original.body !== undefined;
  if (original.method !== "GET" && original.method !== "HEAD" && hasBody) {
    fetchOptions.body =
      typeof original.body === "string"
        ? original.body
        : JSON.stringify(original.body);
  }

  return { targetUrl: urlObj.toString(), fetchOptions };
}

export async function replayCapturedRequest(
  requestId,
  destinationUrl,
  userId,
  onReplayCreated
) {
  // 1. Retrieve the previously captured request
  const requestResult = await query(
    `SELECT wr.*
    FROM webhook_requests wr
    JOIN webhook_endpoints we ON wr.endpoint_id = we.id
    WHERE wr.id = $1 AND we.user_id = $2;`,
    [requestId, userId]
  );

  if (requestResult.rows.length === 0) {
    throw new AppError(404, "REQUEST_NOT_FOUND", "Request not found");
  }

  const original = requestResult.rows[0];

  // 2. Run SSRF guard BEFORE making any network call
  const safeUrl = await assertSafeDestinationUrl(destinationUrl);
  const { targetUrl, fetchOptions } = prepareOutgoingRequest(original, safeUrl);

  // 3. Execute outgoing HTTP request and capture status/body/errors
  let status = "failed";
  let responseStatus = null;
  let responseBody = null;
  let errorMessage = null;
  const startTime = Date.now();

  try {
    const response = await fetch(targetUrl, fetchOptions);
    responseStatus = response.status;

    const rawText = await response.text();
    responseBody = rawText.slice(0, 10000); // Cap at 10KB so huge responses never bloat DB

    status = response.status >= 200 && response.status < 400 ? "success" : "failed";
  } catch (err) {
    status = "failed";
    errorMessage =
      err.name === "TimeoutError"
        ? "Request timed out after 5000ms"
        : err.message;
  }

  const durationMs = Date.now() - startTime;

  // 4. Store replay history in PostgreSQL
  const insertSql = `
    INSERT INTO webhook_replays
      (request_id, destination_url, status, response_status, response_body, duration_ms, error_message)
    VALUES
      ($1, $2, $3, $4, $5, $6, $7)
    RETURNING *;
  `;

  const insertResult = await query(insertSql, [
    requestId,
    targetUrl,
    status,
    responseStatus,
    responseBody,
    durationMs,
    errorMessage,
  ]);

  const replay = insertResult.rows[0];
  onReplayCreated?.(replay, original.endpoint_id);
  return replay;
}

export async function getReplaysByRequestId(requestId, userId) {
  const requestCheck = await query(
    `SELECT wr.id
    FROM webhook_requests wr
    JOIN webhook_endpoints we ON wr.endpoint_id = we.id
    WHERE wr.id = $1 AND we.user_id = $2;`,
    [requestId, userId]
  );

  if (requestCheck.rows.length === 0) {
    throw new AppError(404, "REQUEST_NOT_FOUND", "Request not found");
  }

  const result = await query(
    "SELECT * FROM webhook_replays WHERE request_id = $1 ORDER BY replayed_at DESC;",
    [requestId]
  );

  return result.rows;
}