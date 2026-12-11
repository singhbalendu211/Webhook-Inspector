import express from "express";
import http from "node:http";
import { Server } from "socket.io";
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
import cors from "cors";
import { sanitizeHeaders, sanitizePayload } from "./utils/sanitize.js";
import { apiLimiter, webhookLimiter } from "./middleware/rateLimiter.js";
import { startEndpointCleanupJob } from "./services/cleanupService.js";


const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
    methods: ["GET", "POST"],
  },
});

const getEndpointRoom = (endpointId) => `endpoint:${endpointId}`;
io.on("connection", (socket) => {
    socket.on("join:endpoint", (endpointId) => {
    if (typeof endpointId !== "string" || !endpointId.trim()) return;
    const room = getEndpointRoom(endpointId);
    socket.join(room);
    console.log(`Socket ${socket.id} joined ${room}`);
  });

  socket.on("leave:endpoint", (endpointId) => {
    if (typeof endpointId !== "string" || !endpointId.trim()) return;
    const room = getEndpointRoom(endpointId);
    socket.leave(room);
    console.log(`Socket ${socket.id} left ${room}`);
  });
  console.log(`Socket connected: ${socket.id}`);

  socket.on("disconnect", (reason) => {
    console.log(`Socket disconnected: ${socket.id} (${reason})`);
  });
});

app.use(
  cors({
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
    credentials: true,
  })
);
app.use(express.json({ limit: "1mb" }));
app.use(express.text({ type: ["text/*", "application/xml"], limit: "1mb" }));

app.use("/api", apiLimiter);
app.use("/webhook", webhookLimiter);

const PORT= process.env.PORT || 5000;


app.post("/api/endpoints", validateBody(createEndpointSchema), async (req, res, next)=>{
    try {
      const { name, expiresInMinutes } = req.body;
       const slug= generateSlug();
       const expiresAt= expiresInMinutes? new Date(Date.now()+ expiresInMinutes * 60 * 1000): null;
       const sql= "INSERT INTO webhook_endpoints (slug, name, expires_at) VALUES ($1, $2, $3) RETURNING id, slug, name, created_at, expires_at;";
       const values=[slug, name, expiresAt];

       const result= await query(sql, values);

      const createdEndpoint = {
        id: result.rows[0].id,
        slug: result.rows[0].slug,
        name: result.rows[0].name,
        url: "/webhook/" + result.rows[0].slug,
        created_at: result.rows[0].created_at,
        expires_at: result.rows[0].expires_at,
      };

      io.emit("endpoint:created", createdEndpoint);

      return sendSuccess(res, 201, createdEndpoint);
 
    } catch (error) {
        next(error);
    }

});

app.get("/api/endpoints", async (req, res, next) => {
  try {
    const sql = "SELECT id, slug, name, created_at, expires_at FROM webhook_endpoints WHERE expires_at IS NULL OR expires_at > NOW() ORDER BY created_at DESC;";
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

  const deletedId = result.rows[0].id;
  io.emit("endpoint:deleted", { id: deletedId });

  return sendSuccess(res, 200, {"message": "Endpoint deleted"}, {deletedId});
  } catch (error) {
    next(error)
  }
});

app.all("/webhook/:slug", async (req, res, next) => {
  try {
    const { slug } = req.params;

    // 1. Look up the endpoint by its slug
    const endpointQuery = "SELECT id, expires_at FROM webhook_endpoints WHERE slug = $1;";
    const endpointResult = await query(endpointQuery, [slug]);

    if (endpointResult.rows.length === 0) {
      throw new AppError(404, "ENDPOINT_NOT_FOUND", "Webhook endpoint not found");
    }

    const { id: endpointId, expires_at: expiresAt } = endpointResult.rows[0];
    if (expiresAt && new Date(expiresAt) <= new Date()) {
      throw new AppError(410, "ENDPOINT_EXPIRED", "This temporary webhook endpoint has expired");
    }

    // 2. Prepare metadata
    const method = req.method;
    const sanitizedHeaders = sanitizeHeaders(req.headers);
    const queryParams = req.query;
    const body = sanitizePayload(req.body ?? null);
    const contentType = req.headers["content-type"] || "none";

    // 3. Insert into webhook_requests
    const insertSql = `
      INSERT INTO webhook_requests 
        (endpoint_id, method, headers, query_params, body, content_type)
      VALUES 
        ($1, $2, $3, $4, $5, $6)
      RETURNING id, endpoint_id, method, headers, query_params, body, content_type, received_at;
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
    const capturedRequest = result.rows[0];
    io.to(getEndpointRoom(endpointId)).emit("request:captured", capturedRequest);

    // 4. Return 200 OK to the webhook sender
    return sendSuccess(res, 200, {
        requestId: capturedRequest.id,
        receivedAt: capturedRequest.received_at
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
    const sql="DELETE FROM webhook_requests WHERE id = $1 RETURNING id, endpoint_id;";
    const result= await query(sql, [id]);

    if(result.rowCount===0){
      throw new AppError(404, "REQUEST_NOT_FOUND", "Request not found");
    }

    const deleted = result.rows[0];
    io.to(getEndpointRoom(deleted.endpoint_id)).emit("request:deleted", {
      id: deleted.id,
      endpoint_id: deleted.endpoint_id,
    });

    return sendSuccess(res, 200, {"message": "Request deleted"});
  } catch (error) {
    next(error)
  }
});

app.post("/api/requests/:id/replay", validateParams(idParamSchema), validateBody(replayRequestSchema), async(req, res, next)=>{
  try {
  const {id} = req.params;
  const{ destinationUrl} = req.body;
  const replay = await replayCapturedRequest(
    id,
    destinationUrl,
    (createdReplay, endpointId) => {
      io.to(getEndpointRoom(endpointId)).emit("replay:created", createdReplay);
    }
  );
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

httpServer.listen(PORT, () => {
  console.log(`Server is running at http://localhost:${PORT}`);
  startEndpointCleanupJob(5 * 1000, (deletedIds) => {
    deletedIds.forEach((id) => io.emit("endpoint:deleted", { id }));
  });
});