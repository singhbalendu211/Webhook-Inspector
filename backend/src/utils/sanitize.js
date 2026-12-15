/**
 * ============================================================================
 * DATA SANITIZER (utils/sanitize.js)
 * ============================================================================
 * WHY THIS FILE EXISTS:
 * External services (Stripe, GitHub, Postman) often send secret tokens,
 * passwords, or API keys inside webhook headers or JSON bodies.
 * If we saved those raw secrets into PostgreSQL and displayed them in the UI,
 * anyone with database access or viewing the dashboard could leak secrets.
 *
 * This file automatically replaces sensitive values with "[REDACTED]" BEFORE
 * storing anything in the database!
 */

// Using a JavaScript `Set` instead of an array gives O(1) instant lookup.
// We store everything in lowercase so "Authorization" and "authorization" both match.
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

/**
 * SECURITY GUARD — Prototype Pollution Prevention:
 * Attackers sometimes send malicious JSON like: { "__proto__": { "isAdmin": true } }
 * In JavaScript, writing `obj["__proto__"] = ...` can accidentally modify the shared
 * blueprint (`Object.prototype`) of ALL objects in the server!
 * Skipping these 3 magic keys blocks Prototype Pollution attacks completely.
 */
const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Scrubs secret HTTP headers before saving them.
 *
 * Example:
 *   Input:  { "content-type": "application/json", "Authorization": "Bearer secret123" }
 *   Output: { "content-type": "application/json", "Authorization": "[REDACTED]" }
 */
export function sanitizeHeaders(headers = {}) {
  const sanitized = {};

  for (const key of Object.keys(headers)) {
    if (UNSAFE_OBJECT_KEYS.has(key)) continue;
    // Lowercase only for checking against SENSITIVE_HEADERS, while preserving original header key casing.
    sanitized[key] = SENSITIVE_HEADERS.has(key.toLowerCase())
      ? "[REDACTED]"
      : headers[key];
  }

  return sanitized;
}

/**
 * Recursively walks through nested JSON bodies or query params and hides secrets.
 * "Recursive" means if an object contains another object (or array of objects),
 * `sanitizePayload` calls itself on the inner pieces too.
 *
 * Example:
 *   Input:  { user: { name: "Balendu", password: "123" }, items: [{ api_key: "sk_live" }] }
 *   Output: { user: { name: "Balendu", password: "[REDACTED]" }, items: [{ api_key: "[REDACTED]" }] }
 */
export function sanitizePayload(value) {
  // Case 1: Array (e.g., [{ token: "abc" }, { name: "ok" }]) -> sanitize every element inside.
  if (Array.isArray(value)) {
    return value.map(sanitizePayload);
  }

  // Case 2: Plain object (note: `typeof null === "object"` in JS, so `value &&` protects against null).
  if (value && typeof value === "object") {
    const sanitized = {};
    for (const [key, val] of Object.entries(value)) {
      if (UNSAFE_OBJECT_KEYS.has(key)) continue;
      sanitized[key] = SENSITIVE_BODY_KEYS.has(key.toLowerCase())
        ? "[REDACTED]"
        : sanitizePayload(val); // Dig deeper in case `val` is a nested object/array.
    }
    return sanitized;
  }

  // Case 3: Primitive value (string, number, boolean, null) -> safe to return as-is.
  return value;
}
