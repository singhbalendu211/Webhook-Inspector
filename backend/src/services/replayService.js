/**
 * ============================================================================
 * REPLAY SERVICE (services/replayService.js)
 * ============================================================================
 * WHAT THIS FILE DOES:
 * Suppose Server A (Stripe) sent us a webhook while Server C (your own backend)
 * was crashed or offline. We already saved that webhook in PostgreSQL.
 *
 * When Server C comes back online, the user clicks "Replay Request" in the UI.
 * This service:
 *   1. Loads the saved request from PostgreSQL (only if the logged-in user owns it).
 *   2. Calls `ssrfGuard` to make sure the destination URL is a safe public server.
 *   3. Strips dangerous/redacted headers & attaches saved query params/body.
 *   4. Fires a real HTTP/HTTPS request with strict memory & timeout limits.
 *   5. Saves the replay attempt (200 OK or timeout/error) into `webhook_replays`
 *      and emits a Socket.IO update to the dashboard.
 */

import http from "node:http";
import https from "node:https";
import { query } from "../db.js";
import { AppError } from "../utils/AppError.js";
import { assertSafeDestinationUrl } from "../utils/ssrfGuard.js";

// Safety caps so a malicious destination server can't hang our server forever
// or send a 5GB response that crashes our Node.js RAM (OOM = Out Of Memory).
const MAX_RESPONSE_BYTES = 10 * 1024; // Cap captured response at 10KB to prevent OOM
const REPLAY_TIMEOUT_MS = 5000;       // Abort if target doesn't respond within 5 seconds

// Hop-by-hop HTTP headers belong strictly to the ORIGINAL connection between
// Stripe -> Webhook Inspector. If we kept old "host" or "content-length", the
// NEW destination server would reject or misread our outgoing replay request!
const BLOCKED_HEADERS = new Set([
  "host",
  "content-length",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "accept-encoding",
]);

/**
 * Cleans saved headers before forwarding them to the replay destination.
 * Also skips any header whose value was replaced with "[REDACTED]" earlier.
 */
function buildForwardHeaders(savedHeaders = {}) {
  const clean = {};

  for (const [key, value] of Object.entries(savedHeaders)) {
    const lower = key.toLowerCase();
    if (BLOCKED_HEADERS.has(lower)) continue; // skip blocked transport headers
    if (value === "[REDACTED]") continue;     // skip redacted secrets (don't leak dummy string)
    clean[lower] = String(value);
  }

  // Stamp a helpful trace header so the destination server can tell this was a replay.
  clean["x-replayed-by"] = "webhook-engine";
  return clean;
}

/**
 * Rebuilds the full outgoing HTTP request (URL + query params + headers + body)
 * from the database row saved earlier.
 */
function prepareOutgoingRequest(original, safeUrl) {
  const urlObj = new URL(safeUrl);

  // Re-attach non-redacted saved query parameters (e.g. ?event=paid) onto the target URL.
  if (original.query_params && typeof original.query_params === "object") {
    for (const [key, val] of Object.entries(original.query_params)) {
      if (val === "[REDACTED]") continue;
      if (Array.isArray(val)) {
        val.forEach((item) => {
          if (item !== "[REDACTED]") {
            urlObj.searchParams.append(key, String(item));
          }
        });
      } else {
        urlObj.searchParams.append(key, String(val));
      }
    }
  }

  const headers = buildForwardHeaders(original.headers);

  // By HTTP rules, GET and HEAD requests should not carry a request body.
  let body = null;
  const hasBody = original.body !== null && original.body !== undefined;
  if (original.method !== "GET" && original.method !== "HEAD" && hasBody) {
    body =
      typeof original.body === "string"
        ? original.body
        : JSON.stringify(original.body);
  }

  return {
    targetUrl: urlObj.toString(),
    method: original.method,
    headers,
    body,
  };
}

/**
 * Sends an outbound HTTP/HTTPS request WITHOUT using `fetch()`.
 *
 * WHY `node:http` / `node:https` INSTEAD OF `fetch()`?
 * 1. `fetch()` automatically follows 301/302 redirects — an attacker could point us
 *    to `https://good.com` which returns `302 -> http://127.0.0.1/secret`, bypassing SSRF!
 *    Low-level `http.request()` does NOT follow redirects automatically.
 * 2. `http.request()` lets us pass a custom `lookup` function so Node connects directly
 *    to `pinnedAddress` (already verified by `ssrfGuard`) instead of doing a second DNS query.
 * 3. Streaming chunks lets us cut off the download immediately after 10KB.
 */
function sendPinnedHttpRequest({
  targetUrl,
  method,
  headers,
  body,
  pinnedAddress,
  pinnedFamily,
}) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(targetUrl);
    const transport = urlObj.protocol === "https:" ? https : http;
    // `settled` ensures we never call resolve() or reject() twice (Promises only settle once).
    let settled = false;

    const finishResolve = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const req = transport.request(
      urlObj,
      {
        method,
        headers,
        signal: AbortSignal.timeout(REPLAY_TIMEOUT_MS),
        lookup: (_hostname, opts, cb) => {
          // Force Node to connect to our pinned, SSRF-verified IP address.
          // Handle `opts.all` so Node 20+'s Happy Eyeballs (`autoSelectFamily`) works smoothly.
          if (opts && opts.all) {
            return cb(null, [{ address: pinnedAddress, family: pinnedFamily }]);
          }
          return cb(null, pinnedAddress, pinnedFamily);
        },
      },
      (res) => {
        const chunks = [];
        let totalBytes = 0;

        res.on("data", (chunk) => {
          const remaining = MAX_RESPONSE_BYTES - totalBytes;
          if (remaining > 0) {
            chunks.push(chunk.subarray(0, remaining));
            totalBytes += Math.min(chunk.length, remaining);
          }

          if (totalBytes >= MAX_RESPONSE_BYTES) {
            // Stop reading immediately once we've captured 10KB (triggers "close", not "end").
            res.destroy();
          }
        });

        res.on("end", () => {
          finishResolve({
            status: res.statusCode ?? 0,
            bodyText: Buffer.concat(chunks).toString("utf8"),
          });
        });

        // When `res.destroy()` aborts at 10KB, Node emits "close" instead of "end".
        res.on("close", () => {
          finishResolve({
            status: res.statusCode ?? 0,
            bodyText: Buffer.concat(chunks).toString("utf8"),
          });
        });

        res.on("error", finishReject);
      }
    );

    req.on("error", finishReject);

    if (body !== null) {
      req.write(body);
    }
    req.end();
  });
}

export async function replayCapturedRequest(
  requestId,
  destinationUrl,
  userId,
  onReplayCreated
) {
  // 1. Retrieve the previously captured request (owned by this user)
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

  // 2. Run SSRF guard BEFORE making any network call and pin the verified IP
  const { url: safeUrl, pinnedAddress, pinnedFamily } =
    await assertSafeDestinationUrl(destinationUrl);
  const { targetUrl, method, headers, body } = prepareOutgoingRequest(
    original,
    safeUrl
  );

  // 3. Execute outgoing HTTP request and capture bounded status/body/errors
  let status = "failed";
  let responseStatus = null;
  let responseBody = null;
  let errorMessage = null;
  const startTime = Date.now();

  try {
    const response = await sendPinnedHttpRequest({
      targetUrl,
      method,
      headers,
      body,
      pinnedAddress,
      pinnedFamily,
    });
    responseStatus = response.status;
    responseBody = response.bodyText;

    status = response.status >= 200 && response.status < 400 ? "success" : "failed";
  } catch (err) {
    status = "failed";
    errorMessage =
      err.name === "TimeoutError" || err.name === "AbortError"
        ? `Request timed out after ${REPLAY_TIMEOUT_MS}ms`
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
