/**
 * ============================================================================
 * REQUEST QUERY & PAGINATION SERVICE (services/requestService.js)
 * ============================================================================
 * WHY THIS FILE EXISTS:
 * In the dashboard, a user can combine multiple optional filters at once:
 *   - Filter by endpointId, HTTP method ("POST"), contentType, search text, date range
 *   - Sort by timestamp or method (ASC/DESC)
 *   - Paginate (?page=2&limit=20)
 *
 * This service builds ONE dynamic, SQL-injection-safe parameterized query
 * matching whichever filters the user actually supplied.
 */

import { query } from "../db.js";
import { listRequestsQuerySchema } from "../schemas/requestSchemas.js";

export async function findRequests(queryParams, fixedEndpointID = null, userId= null) {
    // We store WHERE fragments in `conditions` and their values in `values`.
    // Example:
    //   conditions = ["wr.endpoint_id = $1", "method = $2"]
    //   values     = ["uuid-123", "POST"]
    // PostgreSQL fills $1 and $2 safely — user input is NEVER glued into the SQL string!
    const conditions = [];
    const values = [];
    // Zod validates & applies defaults (e.g. page=1, limit=20, sortBy="received_at").
    const parsed = listRequestsQuerySchema.parse(queryParams);
    const targetEndpointId = fixedEndpointID || parsed.endpointId;
    if (targetEndpointId) {
     values.push(targetEndpointId);
    conditions.push(`wr.endpoint_id = $${values.length}`);
    }

    // Ownership check: JOIN with webhook_endpoints ensures users only see THEIR own data.
    if (userId) {
    values.push(userId);
    conditions.push(`we.user_id = $${values.length}`);
    }
   
    // Note: sortColumn and sortOrder are safe to interpolate ONLY because Zod already
    // restricted them to a strict allowlist (enum) in `requestSchemas.js`!
    const sortColumn = parsed.sortBy;
    const sortOrder = parsed.order.toUpperCase();

    if (parsed.method) {
    values.push(parsed.method);
    conditions.push(`method = $${values.length}`);
    }

    if (parsed.contentType) {
    values.push(`%${parsed.contentType}%`);
    conditions.push(`content_type ILIKE $${values.length}`);
    }

    // Case-insensitive search (ILIKE) across body JSON, query params JSON, and content-type.
    // `body::text` casts PostgreSQL JSONB into searchable text. Notice all 3 lines reuse `$idx`.
    if (parsed.search) {
    values.push(`%${parsed.search}%`);
    const idx = values.length;
    conditions.push(`(
        body::text ILIKE $${idx}
        OR query_params::text ILIKE $${idx}
        OR content_type ILIKE $${idx}
    )`);
    }

    if (parsed.from) {
        values.push(new Date(parsed.from).toISOString());
        conditions.push(`received_at >= $${values.length}`);
    }

    if (parsed.to) {
        // Expand date-only YYYY-MM-DD filters (e.g. "2026-12-14") to end-of-day UTC
        // ("2026-12-14T23:59:59.999Z") so requests sent during that day are included, not cut off at 00:00!
        const normalizedTo = /^\d{4}-\d{2}-\d{2}$/.test(parsed.to) ? `${parsed.to}T23:59:59.999Z` : parsed.to;
        values.push(new Date(normalizedTo).toISOString());
        conditions.push(`received_at<=$${values.length}`);
    }

    // If no filters were active, "TRUE" keeps `WHERE TRUE` valid SQL instead of an empty WHERE!
    const whereClause = conditions.length > 0 ? conditions.join(" AND ") : "TRUE";

   // Pagination math:
   //   Page 1, limit 20 -> offset = 0  (skip 0, show rows 1..20)
   //   Page 2, limit 20 -> offset = 20 (skip 20, show rows 21..40)
   const { page, limit } = parsed;
    const offset = (page - 1) * limit;

    const fromClause = `
    FROM webhook_requests wr
    JOIN webhook_endpoints we ON wr.endpoint_id = we.id
    `;

    // Query #1: Count TOTAL matching rows BEFORE adding LIMIT/OFFSET,
    // so the UI knows total pages even though we only fetch 1 page of rows.
    const countSql = `SELECT COUNT(*)::int as total ${fromClause} where ${whereClause}`;
    const countResult = await query(countSql, values);
    const total = countResult.rows[0].total;
    const totalPages = Math.ceil(total / limit);

    // Query #2: Fetch only the requested page's slice.
    // `wr.id DESC` acts as a tie-breaker when two webhooks arrive in the exact same millisecond,
    // guaranteeing no row jumps between pages (stable pagination).
    const paginatedValues = [...values, limit, offset];
    const orderByClause =
        sortColumn === "received_at"
            ? `ORDER BY received_at ${sortOrder}, wr.id DESC`
            : `ORDER BY ${sortColumn} ${sortOrder}, received_at DESC, wr.id DESC`;

    const sql = `
      SELECT wr.id, wr.endpoint_id, wr.method, wr.headers, wr.query_params, wr.body, wr.content_type, wr.received_at
      ${fromClause}
      WHERE ${whereClause}
      ${orderByClause}
      LIMIT $${values.length + 1} OFFSET $${values.length + 2};`;
    const result = await query(sql, paginatedValues);

    return {
        rows: result.rows,
        count: result.rowCount,
        pagination: {
            total,
            page,
            limit,
            totalPages,
            hasNextPage: page < totalPages,
            hasPrevPage: page > 1
        }
    };

}