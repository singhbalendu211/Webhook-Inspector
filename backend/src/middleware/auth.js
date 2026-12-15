/*
 * ============================================================================
 * JWT AUTHENTICATION MIDDLEWARE: src/middleware/auth.js
 * ============================================================================
 * HOW JWT WORKS (Think of a signed wristband at an event):
 * 1. On login/register, `signAuthToken(user)` creates a 3-part token:
 *       Header . Payload({ userId, email }) . Signature
 *    NOTE: The Payload is Base64-encoded (anyone can read it), NOT encrypted!
 *    Never store passwords inside a JWT. Security comes from the Signature:
 *    if an attacker edits `userId`, `jwt.verify()` detects the mismatch and rejects it.
 *
 * 2. On protected routes, `requireAuth` checks `Authorization: Bearer <token>`,
 *    verifies the signature, and attaches `req.user = { id, email }`.
 */
import jwt from "jsonwebtoken";
import { AppError } from "../utils/AppError.js";

export function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new AppError(500, "CONFIG_ERROR", "JWT_SECRET is not configured");
  }
  return secret;
}

export function signAuthToken(user) {
  return jwt.sign(
    { userId: user.id, email: user.email },
    getJwtSecret(),
    { expiresIn: process.env.JWT_EXPIRES_IN || "7d" }
  );
}

export function requireAuth(req, res, next) {
  // Expected HTTP header format: "Authorization: Bearer eyJhbGci..."
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return next(new AppError(401, "UNAUTHORIZED", "Authentication required"));
  }

  // Strip the 7-character prefix "Bearer " to isolate the raw token string
  const token = authHeader.slice(7).trim();
  if (!token) {
    return next(new AppError(401, "UNAUTHORIZED", "Authentication required"));
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret());
    // Attach trusted user identity from the verified token (NEVER trust req.body.userId!)
    req.user = { id: decoded.userId, email: decoded.email };
    next();
  } catch {
    return next(new AppError(401, "UNAUTHORIZED", "Invalid or expired token"));
  }
}
