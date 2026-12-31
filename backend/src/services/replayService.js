import http from "node:http";
import https from "node:https";
import { query } from "../db.js";
import { AppError } from "../utils/AppError.js";
import { assertSafeDestinationUrl } from "../utils/ssrfGuard.js";
import { buildReplaySignatureHeaders } from "../utils/signature.js";

const MAX_RESPONSE_BYTES = 10 * 1024; // Cap captured response at 10KB to prevent OOM
const REPLAY_TIMEOUT_MS = 5000;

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

function prepareOutgoingRequest(original, safeUrl, reSignSecret = null) {
  const urlObj = new URL(safeUrl);

  // Re-attach non-redacted saved query parameters (e.g. ?ping=1)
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

  // HTTP spec: GET and HEAD requests cannot carry a body
  let body = null;
  const hasBody = original.body !== null && original.body !== undefined;
  if (original.method !== "GET" && original.method !== "HEAD" && hasBody) {
    body =
      typeof original.body === "string"
        ? original.body
        : JSON.stringify(original.body);
  }

  if (reSignSecret) {
    delete headers["stripe-signature"];
    delete headers["x-webhook-signature"];
    delete headers["x-hub-signature-256"];
    Object.assign(
      headers,
      buildReplaySignatureHeaders({
        bodyString: body ?? "",
        reSignSecret,
        originalHeaders: original.headers,
      })
    );
  }

  return {
    targetUrl: urlObj.toString(),
    method: original.method,
    headers,
    body,
  };
}

/**
 * Sends an outbound HTTP/HTTPS request without auto-following redirects, pinning
 * the already-validated DNS IP and destroying the stream after MAX_RESPONSE_BYTES.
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
          // Pin to the exact IP validated by assertSafeDestinationUrl (prevents DNS rebinding).
          // Handle opts.all for Node 20+ Happy Eyeballs (autoSelectFamily) compatibility.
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
            // Abort early so a multi-MB/GB response stream cannot exhaust server RAM.
            res.destroy();
          }
        });

        res.on("end", () => {
          finishResolve({
            status: res.statusCode ?? 0,
            bodyText: Buffer.concat(chunks).toString("utf8"),
          });
        });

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
  onReplayCreated,
  reSignSecret = null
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
    safeUrl,
    reSignSecret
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
