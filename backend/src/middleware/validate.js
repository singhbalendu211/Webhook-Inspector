/*
 * ============================================================================
 * ZOD VALIDATION MIDDLEWARE: src/middleware/validate.js
 * ============================================================================
 * Middlewares are functions that run BEFORE your route handler.
 * `schema.parse(...)` checks types, trims whitespace, and strips unknown fields.
 * If validation fails, `schema.parse` throws a `ZodError`, which Express sends
 * straight to `errorHandler.js` -> returning a clean 400 JSON response!
 */
export function validateBody(schema) {
  return (req, res, next) => {
    // Reassign req.body with Zod's cleaned/trimmed output (e.g. lowercased email)
    req.body = schema.parse(req.body ?? {});
    next();
  };
}

export function validateParams(schema) {
  return (req, res, next) => {
    // Example: checks `:id` in `/api/endpoints/:id` is a valid UUID before querying PostgreSQL
    schema.parse(req.params);
    next();
  };
}
