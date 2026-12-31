import { query } from "../db.js";
import { listRequestsQuerySchema } from "../schemas/requestSchemas.js";

export async function findRequests(queryParams, fixedEndpointID = null, userId= null) {
    const conditions = [];
    const values = [];
    const parsed = listRequestsQuerySchema.parse(queryParams);
    const targetEndpointId = fixedEndpointID || parsed.endpointId;
    if (targetEndpointId) {
     values.push(targetEndpointId);
    conditions.push(`wr.endpoint_id = $${values.length}`);
    }

    if (userId) {
    values.push(userId);
    conditions.push(`we.user_id = $${values.length}`);
    }
   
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
        // Expand date-only YYYY-MM-DD filters to end-of-day UTC so the full target day is included.
        const normalizedTo = /^\d{4}-\d{2}-\d{2}$/.test(parsed.to) ? `${parsed.to}T23:59:59.999Z` : parsed.to;
        values.push(new Date(normalizedTo).toISOString());
        conditions.push(`received_at<=$${values.length}`);
    }

    const whereClause = conditions.length > 0 ? conditions.join(" AND ") : "TRUE";

   const { page, limit } = parsed;
    const offset = (page - 1) * limit;

    const fromClause = `
    FROM webhook_requests wr
    JOIN webhook_endpoints we ON wr.endpoint_id = we.id
    `;

    // Count total matching rows BEFORE adding LIMIT/OFFSET
    const countSql = `SELECT COUNT(*)::int as total ${fromClause} where ${whereClause}`;
    const countResult = await query(countSql, values);
    const total = countResult.rows[0].total;
    const totalPages = Math.ceil(total / limit);

    //Fetch only this page's rows; wr.id DESC breaks ties when timestamps match so pagination stays stable.
    const paginatedValues = [...values, limit, offset];
    const orderByClause =
        sortColumn === "received_at"
            ? `ORDER BY received_at ${sortOrder}, wr.id DESC`
            : `ORDER BY ${sortColumn} ${sortOrder}, received_at DESC, wr.id DESC`;

    const sql = `
      SELECT wr.id, wr.endpoint_id, wr.method, wr.headers, wr.query_params, wr.body, wr.content_type, wr.signature_status, wr.signature_detail, wr.received_at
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