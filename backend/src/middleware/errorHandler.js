/*
 * ============================================================================
 * CENTRALIZED GLOBAL ERROR HANDLER: src/middleware/errorHandler.js
 * ============================================================================
 * Express recognizes an error-handling middleware because it has 4 parameters:
 *   (err, req, res, next)
 * Whenever ANY route calls `next(error)` or `throw new AppError(...)`, execution
 * jumps straight here so all errors follow one predictable JSON format:
 *   { success: false, error: { code, message, details? } }
 */
import { ZodError } from "zod";
import { AppError } from "../utils/AppError.js";
import { sendError } from "../utils/response.js";

export function errorHandler(err, req, res, next) {
  // 1. Zod schema failures (missing fields, invalid email, bad UUID) -> 400 Bad Request
  if (err instanceof ZodError) {
    const details = err.issues.map((issue) => ({
      field: issue.path.join(".") || "body",
      message: issue.message,
    }));
    return sendError(res, 400, "VALIDATION_ERROR", "Validation failed", details);
  }

  // 2. Intentional business errors we threw ourselves (404 Not Found, 403 SSRF, 409 Email Exists)
  if (err instanceof AppError) {
    return sendError(res, err.statusCode, err.code, err.message, err.details);
  }

  // 3. Broken JSON syntax sent by client (e.g. missing closing `}` in Postman)
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return sendError(res, 400, "INVALID_JSON", "Malformed JSON in request body");
  }

  // 4. Request body exceeded express.json({ limit: "1mb" }) -> 413 Payload Too Large
  if (err.type === "entity.too.large") {
    return sendError(res, 413, "PAYLOAD_TOO_LARGE", "Payload exceeds 1MB limit");
  }

  // 5. PostgreSQL error codes (mapped to friendly HTTP statuses):
  //    22P02 = invalid input syntax (e.g. non-UUID passed to a UUID column)
  if (err.code === "22P02") {
    return sendError(res, 400, "INVALID_INPUT", "Invalid database input format");
  }

  //    23505 = unique_violation (duplicate email or slug)
  if (err.code === "23505") {
    return sendError(res, 409, "CONFLICT", "Resource already exists");
  }

  //    ECONNREFUSED / 57P01 = database is offline or shutting down
  if (err.code === "ECONNREFUSED" || err.code === "57P01") {
    return sendError(res, 503, "DATABASE_UNAVAILABLE", "Service Unavailable");
  }

  // 6. Unknown bug: log full error on server for debugging, but hide internals from client!
  console.error("Unhandled Error:", err);
  return sendError(res, 500, "INTERNAL_ERROR", "An unexpected server error occurred");
}
