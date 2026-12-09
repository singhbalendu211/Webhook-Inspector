import express from "express";
import {query} from "./db.js";
import { generateSlug } from "./utils/token.js";
import { sendSuccess } from "./utils/response.js";
import { findRequests } from "./services/requestService.js";
import { AppError } from "./utils/AppError.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { validateBody, validateParams } from "./middleware/validate.js";
import { idParamSchema ,createEndpointSchema } from "./schemas/endpointSchemas.js";
import { replayRequestSchema } from "./schemas/requestSchemas.js";
import { getReplaysByRequestId, replayCapturedRequest } from "./services/replayService.js";


const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.text({ type: ["text/*", "application/xml"], limit: "1mb" }));

const PORT= process.env.PORT || 5000;

function sanitizeHeaders(headers) {
  const sanitized = { ...headers };
  
  if (sanitized["authorization"]) {
    sanitized["authorization"] = "[REDACTED]";
  }
  if (sanitized["cookie"]) {
    sanitized["cookie"] = "[REDACTED]";
  }
  
  return sanitized;
}

app.post("/api/endpoints", validateBody(createEndpointSchema), async (req, res, next)=>{
    try {
      const { name } = req.body;
       const slug= generateSlug();
       const sql= "INSERT INTO webhook_endpoints (slug, name) VALUES ($1, $2) RETURNING id, slug, name, created_at;";
       const values=[slug, name];

       const result= await query(sql, values);

      return sendSuccess(res, 201, {
      id: result.rows[0].id,
      slug: result.rows[0].slug,
      name: result.rows[0].name,
      url: "/webhook/" + result.rows[0].slug,
      created_at: result.rows[0].created_at
      });
 
    } catch (error) {
        next(error);
    }

});

app.get("/api/endpoints", async (req, res, next) => {
  try {
    const sql = "SELECT id, slug, name, created_at FROM webhook_endpoints ORDER BY created_at DESC;";
    const result = await query(sql);

    return sendSuccess(res, 200, { endpoints: result.rows }, { count: result.rowCount });
  } catch (error) {
    next(error);
  }
});

app.get("/api/endpoints/:id", validateParams(idParamSchema), async (req, res, next) => {
  try {
    const { id } = req.params;
    const result = await query("SELECT * FROM webhook_endpoints WHERE id = $1;", [id]);

    if (result.rows.length === 0) {
      throw new AppError(404, "ENDPOINT_NOT_FOUND", "Endpoint not found");
    }

    return sendSuccess(res, 200, { endpoint: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/endpoints/:id", validateParams(idParamSchema), async (req, res, next)=>{
  try {
  const {id}= req.params;
  const result= await query("DELETE FROM webhook_endpoints WHERE id = $1 RETURNING id;", [id]);

  if(result.rowCount===0){
    throw new AppError(404, "ENDPOINT_NOT_FOUND", "Endpoint not found");
  }

  return sendSuccess(res, 200, {"message": "Endpoint deleted"}, {deletedId: result.rows[0].id});
  } catch (error) {
    next(error)
  }
});

app.all("/webhook/:slug", async (req, res, next) => {
  try {
    const { slug } = req.params;

    // 1. Look up the endpoint by its slug
    const endpointQuery = "SELECT id FROM webhook_endpoints WHERE slug = $1;";
    const endpointResult = await query(endpointQuery, [slug]);

    if (endpointResult.rows.length === 0) {
      throw new AppError(404, "ENDPOINT_NOT_FOUND", "Webhook endpoint not found");
    }

    const endpointId = endpointResult.rows[0].id;

    // 2. Prepare metadata
    const method = req.method;
    const sanitizedHeaders = sanitizeHeaders(req.headers);
    const queryParams = req.query;
    const body =  req.body ?? null;
    const contentType = req.headers["content-type"] || "unknown";

    // 3. Insert into webhook_requests
    const insertSql = `
      INSERT INTO webhook_requests 
        (endpoint_id, method, headers, query_params, body, content_type)
      VALUES 
        ($1, $2, $3, $4, $5, $6)
      RETURNING id, received_at;
    `;

    const values = [
      endpointId,
      method,
      JSON.stringify(sanitizedHeaders),
      JSON.stringify(queryParams),
      JSON.stringify(body),
      contentType
    ];

    const result = await query(insertSql, values);

    // 4. Return 200 OK to the webhook sender
    return sendSuccess(res, 200, {
        requestId: result.rows[0].id,
        receivedAt: result.rows[0].received_at
    }, {
        message: "Webhook captured successfully"
    });

  } catch (error) {
    next(error);
  }
});

app.get("/api/endpoints/:id/requests", validateParams(idParamSchema), async (req, res, next) => {
  try {
    const {id}= req.params;
    const endpointResult = await query(
      "SELECT id FROM webhook_endpoints WHERE id = $1",
      [id]
    );

    if (endpointResult.rows.length === 0) {
      throw new AppError(404, "ENDPOINT_NOT_FOUND", "Endpoint not found");
    }

    const data = await findRequests(req.query, id);

    return sendSuccess(
      res,
      200,
      { requests: data.rows },
      { count: data.count, pagination: data.pagination }
    );

  } catch (error) {
    next(error);
  }
});

app.get("/api/requests", async (req, res, next) => {
  try {
    const data = await findRequests(req.query);

    return sendSuccess(
      res,
      200,
      { requests: data.rows },
      { count: data.count, pagination: data.pagination }
    );
  } catch (error) {
    next(error);
  }
});

app.get("/api/requests/:id", validateParams(idParamSchema), async (req, res, next)=>{
  try {
    const {id} = req.params;
    const sql="SELECT * FROM webhook_requests WHERE id = $1;";
    const result= await query(sql,[id]);

    if(result.rows.length===0){
      throw new AppError(404, "REQUEST_NOT_FOUND", "Request not found");
    }

    return sendSuccess(res, 200,{"request": result.rows[0]});
    
  } catch (error) {
    next(error);
  }
});


app.delete("/api/requests/:id", validateParams(idParamSchema), async (req, res, next)=>{
  try {
    const {id} = req.params;
    const sql="DELETE FROM webhook_requests WHERE id = $1 RETURNING id;";
    const result= await query(sql, [id]);

    if(result.rowCount===0){
      throw new AppError(404, "REQUEST_NOT_FOUND", "Request not found");
    }

    return sendSuccess(res, 200, {"message": "Request deleted"});
  } catch (error) {
    next(error)
  }
});

app.post("/api/requests/:id/replay", validateParams(idParamSchema), validateBody(replayRequestSchema), async(req, res, next)=>{
  try {
  const {id} = req.params;
  const{ destinationUrl} = req.body;
  const replay= await replayCapturedRequest(id, destinationUrl);
  return sendSuccess(res, 201, { replay });
  } catch (error) {
    next(error);
  }
});

app.get("/api/requests/:id/replays", validateParams(idParamSchema), async (req, res, next)=>{

  try {
    const {id} = req.params;
    const replays= await getReplaysByRequestId(id);
    return sendSuccess(res, 200, { replays }, { count: replays.length });
  } catch (error) {
    next(error);
    
  }
});

app.use((req, res, next) => {
  next(
    new AppError(404, "ROUTE_NOT_FOUND", `Route ${req.method} ${req.originalUrl} not found`)
  );
});

app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`Server is running at http://localhost:${PORT}`);
});