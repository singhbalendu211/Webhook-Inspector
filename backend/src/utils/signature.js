import crypto from "node:crypto";

export const DEFAULT_TOLERANCE_SECONDS = 300;

function getHeaderCaseInsensitive(headers, targetName) {
  if (!headers || typeof headers !== "object") return null;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === targetName && value !== undefined && value !== null) {
      return Array.isArray(value) ? String(value[0]) : String(value);
    }
  }
  return null;
}

function timingSafeEqualHex(expectedHex, actualHex) {
  if (typeof expectedHex !== "string" || typeof actualHex !== "string") return false;
  const normExpected = expectedHex.trim().toLowerCase();
  const normActual = actualHex.trim().toLowerCase();

  if (
    normExpected.length === 0 ||
    normExpected.length !== normActual.length ||
    normExpected.length % 2 !== 0 ||
    !/^[0-9a-f]+$/.test(normExpected) ||
    !/^[0-9a-f]+$/.test(normActual)
  ) {
    return false;
  }

  return crypto.timingSafeEqual(
    Buffer.from(normExpected, "hex"),
    Buffer.from(normActual, "hex")
  );
}

function parseTimestampedSignatureHeader(headerValue) {
  let timestamp = null;
  const v1Signatures = [];

  for (const part of headerValue.split(",")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const val = part.slice(eqIndex + 1).trim();
    if (key === "t" && val) {
      timestamp = val;
    } else if (key === "v1" && val) {
      v1Signatures.push(val);
    }
  }

  return { timestamp, v1Signatures };
}

function verifyTimestampedHmac({
  headerName,
  headerValue,
  rawBuffer,
  signingSecret,
  nowSeconds,
  toleranceSeconds,
}) {
  const { timestamp, v1Signatures } = parseTimestampedSignatureHeader(headerValue);
  if (!timestamp || !/^\d+$/.test(timestamp) || v1Signatures.length === 0) {
    return { status: "failed", detail: `Malformed ${headerName} header` };
  }

  const expectedHex = crypto
    .createHmac("sha256", signingSecret)
    .update(`${timestamp}.`)
    .update(rawBuffer)
    .digest("hex");

  const signatureMatches = v1Signatures.some((sig) =>
    timingSafeEqualHex(expectedHex, sig)
  );
  if (!signatureMatches) {
    return { status: "failed", detail: `${headerName} mismatch` };
  }

  const ageSeconds = Math.abs(nowSeconds - Number(timestamp));
  if (ageSeconds > toleranceSeconds) {
    return {
      status: "failed",
      detail: `Timestamp outside ${toleranceSeconds}s tolerance (${ageSeconds}s off)`,
    };
  }

  return { status: "verified", detail: `Valid ${headerName} (HMAC-SHA256)` };
}

/**
 * Verifies incoming webhook HMAC-SHA256 signatures against exact raw wire bytes
 * before sanitization/serialization alters the payload.
 */
export function verifyIncomingSignature({
  headers = {},
  rawBody = Buffer.alloc(0),
  signingSecret = null,
  nowSeconds = Math.floor(Date.now() / 1000),
  toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
}) {
  const rawBuffer = Buffer.isBuffer(rawBody)
    ? rawBody
    : Buffer.from(typeof rawBody === "string" ? rawBody : "", "utf8");

  const stripeSig = getHeaderCaseInsensitive(headers, "stripe-signature");
  const githubSig = getHeaderCaseInsensitive(headers, "x-hub-signature-256");
  const genericSig = getHeaderCaseInsensitive(headers, "x-webhook-signature");

  if (stripeSig) {
    if (!signingSecret) {
      return {
        status: "none",
        detail: "Stripe-Signature received (no endpoint secret configured)",
      };
    }
    return verifyTimestampedHmac({
      headerName: "Stripe-Signature",
      headerValue: stripeSig,
      rawBuffer,
      signingSecret,
      nowSeconds,
      toleranceSeconds,
    });
  }

  if (githubSig) {
    if (!signingSecret) {
      return {
        status: "none",
        detail: "X-Hub-Signature-256 received (no endpoint secret configured)",
      };
    }
    if (!githubSig.startsWith("sha256=")) {
      return { status: "failed", detail: "Malformed X-Hub-Signature-256 header" };
    }
    const expectedHex = crypto
      .createHmac("sha256", signingSecret)
      .update(rawBuffer)
      .digest("hex");
    const matched = timingSafeEqualHex(expectedHex, githubSig.slice(7));
    return matched
      ? { status: "verified", detail: "Valid X-Hub-Signature-256 (HMAC-SHA256)" }
      : { status: "failed", detail: "X-Hub-Signature-256 mismatch" };
  }

  if (genericSig) {
    if (!signingSecret) {
      return {
        status: "none",
        detail: "X-Webhook-Signature received (no endpoint secret configured)",
      };
    }
    if (genericSig.includes("t=") && genericSig.includes("v1=")) {
      return verifyTimestampedHmac({
        headerName: "X-Webhook-Signature",
        headerValue: genericSig,
        rawBuffer,
        signingSecret,
        nowSeconds,
        toleranceSeconds,
      });
    }
    const cleanHex = genericSig.startsWith("sha256=")
      ? genericSig.slice(7)
      : genericSig;
    const expectedHex = crypto
      .createHmac("sha256", signingSecret)
      .update(rawBuffer)
      .digest("hex");
    return timingSafeEqualHex(expectedHex, cleanHex)
      ? { status: "verified", detail: "Valid X-Webhook-Signature (HMAC-SHA256)" }
      : { status: "failed", detail: "X-Webhook-Signature mismatch" };
  }

  if (signingSecret) {
    return { status: "failed", detail: "Missing signature header" };
  }

  return { status: "none", detail: null };
}

/**
 * Generates fresh HMAC-SHA256 replay headers with a current timestamp so delayed
 * replays pass strict timestamp tolerance checks on destination test servers.
 */
export function buildReplaySignatureHeaders({
  bodyString = "",
  reSignSecret,
  originalHeaders = {},
  nowSeconds = Math.floor(Date.now() / 1000),
}) {
  const timestamp = String(nowSeconds);
  const timestampedHmac = crypto
    .createHmac("sha256", reSignSecret)
    .update(`${timestamp}.${bodyString}`, "utf8")
    .digest("hex");

  const nextHeaders = {
    "stripe-signature": `t=${timestamp},v1=${timestampedHmac}`,
    "x-webhook-signature": `t=${timestamp},v1=${timestampedHmac}`,
  };

  if (getHeaderCaseInsensitive(originalHeaders, "x-hub-signature-256")) {
    const rawHmac = crypto
      .createHmac("sha256", reSignSecret)
      .update(bodyString, "utf8")
      .digest("hex");
    nextHeaders["x-hub-signature-256"] = `sha256=${rawHmac}`;
  }

  return nextHeaders;
}
