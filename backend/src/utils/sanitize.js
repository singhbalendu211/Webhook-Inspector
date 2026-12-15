const SENSITIVE_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-auth-token",
]);

const SENSITIVE_BODY_KEYS = new Set([
  "password",
  "pass",
  "secret",
  "token",
  "access_token",
  "refresh_token",
  "api_key",
  "apikey",
  "client_secret",
  "private_key",
  "credit_card",
  "card_number",
  "cvv",
]);

// Skip prototype-mutating keys when copying untrusted req.body / req.query objects.
const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function sanitizeHeaders(headers = {}) {
  const sanitized = {};

  for (const key of Object.keys(headers)) {
    if (UNSAFE_OBJECT_KEYS.has(key)) continue;
    sanitized[key] = SENSITIVE_HEADERS.has(key.toLowerCase())
      ? "[REDACTED]"
      : headers[key];
  }

  return sanitized;
}

export function sanitizePayload(value) {
  if (Array.isArray(value)) {
    return value.map(sanitizePayload);
  }

  if (value && typeof value === "object") {
    const sanitized = {};
    for (const [key, val] of Object.entries(value)) {
      if (UNSAFE_OBJECT_KEYS.has(key)) continue;
      sanitized[key] = SENSITIVE_BODY_KEYS.has(key.toLowerCase())
        ? "[REDACTED]"
        : sanitizePayload(val);
    }
    return sanitized;
  }

  return value;
}
