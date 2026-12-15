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
import helmet from "helmet";
import { sanitizeHeaders, sanitizePayload } from "./utils/sanitize.js";
import {
  apiLimiter,
  authLimiter,
  replayLimiter,
  webhookLimiter,
} from "./middleware/rateLimiter.js";
import { startEndpointCleanupJob } from "./services/cleanupService.js";
import bcrypt from "bcryptjs";
import { getJwtSecret, requireAuth, signAuthToken } from "./middleware/auth.js";
import { registerSchema, loginSchema } from "./schemas/authSchemas.js";
import jwt from "jsonwebtoken";


const app = express();
// WHY "trust proxy = 1":
// In production (Render / Nginx), our Express app sits BEHIND a reverse proxy.
// Without `trust proxy = 1`, Express thinks every single user shares the proxy's IP!
// Enabling it tells Express to read the real user IP from `X-Forwarded-For` so rate limiting works per user.
app.set("trust proxy", 1);

// Wrap Express inside a Node HTTP server so BOTH normal HTTP APIs AND real-time Socket.IO
// WebSockets share the exact same port (e.g., 5000).
const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
    methods: ["GET", "POST"],
  },
});

// Socket.IO "Rooms" act like private chat channels so events only go to the right listener:
//   - "user:<id>"     -> receives account-wide events (endpoint created/deleted/expired)
//   - "endpoint:<id>" -> receives webhook events ONLY while the user is viewing that endpoint
const getEndpointRoom = (endpointId) => `endpoint:${endpointId}`;
const getUserRoom = (userId) => `user:${userId}`;

// Socket.IO Handshake Middleware: runs ONCE before a browser's WebSocket is allowed to connect.
// Rejects anyone without a valid JWT so strangers cannot eavesdrop on other users' webhooks.
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    return next(new Error("Authentication required"));
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret());
    socket.user = { id: decoded.userId, email: decoded.email };
    next();
  } catch {
    next(new Error("Invalid or expired token"));
  }
});

io.on("connection", (socket) => {
  // Automatically put this socket into its owner's private room ("user:123").
  socket.join(getUserRoom(socket.user.id));

  // When the user clicks an endpoint in the UI, the frontend emits "join:endpoint".
  socket.on("join:endpoint", async (endpointId) => {
    if (typeof endpointId !== "string" || !endpointId.trim()) return;
    try {
      // Security check (IDOR protection): confirm this user actually OWNS the endpoint
      // before letting their WebSocket join its live room!
      const check = await query(
      "SELECT id FROM webhook_endpoints WHERE id = $1 AND user_id = $2;",
      [endpointId, socket.user.id]
      );
      if (check.rows.length === 0) return; // Not found or belongs to another user

      const room = getEndpointRoom(endpointId);
      socket.join(room);
      console.log(`Socket ${socket.id} joined ${room}`);


    } catch (error) {
      console.error("Failed to join endpoint room:", error.message);
    }
  });

  // When the user switches to a different endpoint, leave the old room so they don't keep
  // receiving events from the old endpoint.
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

app.use(helmet());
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


app.post("/api/auth/register", authLimiter, validateBody(registerSchema), async (req, res, next) => {
  try {
    const { name, email, password } = req.body;

    const existing = await query("SELECT id FROM users WHERE email = $1;", [email]);
    if (existing.rows.length > 0) {
      throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists");
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const sql = `
      INSERT INTO users (name, email, password_hash)
      VALUES ($1, $2, $3)
      RETURNING id, name, email, created_at;
    `;
    const result = await query(sql, [name, email, passwordHash]);
    const user = result.rows[0];
    const token = signAuthToken(user);

    return sendSuccess(res, 201, { user, token });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/login", authLimiter, validateBody(loginSchema), async (req, res, next) => {
  try {
    const { email, password } = req.body;

    const result = await query(
      "SELECT id, name, email, password_hash, created_at FROM users WHERE email = $1;",
      [email]
    );

    if (result.rows.length === 0) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }

    const row = result.rows[0];
    const isMatch = await bcrypt.compare(password, row.password_hash);
    if (!isMatch) {
      throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }

    const user = {
      id: row.id,
      name: row.name,
      email: row.email,
      created_at: row.created_at,
    };
    const token = signAuthToken(user);

    return sendSuccess(res, 200, { user, token });
  } catch (error) {
    next(error);
  }
});

app.get("/api/auth/me", requireAuth, async (req, res, next) => {
  try {
    const result = await query(
      "SELECT id, name, email, created_at FROM users WHERE id = $1;",
      [req.user.id]
    );

    if (result.rows.length === 0) {
      throw new AppError(401, "UNAUTHORIZED", "User no longer exists");
    }

    return sendSuccess(res, 200, { user: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

app.post("/api/endpoints", requireAuth, validateBody(createEndpointSchema), async (req, res, next)=>{
    try {
      const { name, expiresInMinutes } = req.body;
       const slug= generateSlug();
       const expiresAt= expiresInMinutes? new Date(Date.now()+ expiresInMinutes * 60 * 1000): null;
       const sql= "INSERT INTO webhook_endpoints ( user_id, slug, name, expires_at) VALUES ($1, $2, $3, $4) RETURNING id, slug, name, created_at, expires_at;";
       const values=[req.user.id, slug, name, expiresAt];

       const result= await query(sql, values);

      const createdEndpoint = {
        id: result.rows[0].id,
        slug: result.rows[0].slug,
        name: result.rows[0].name,
        url: "/webhook/" + result.rows[0].slug,
        created_at: result.rows[0].created_at,
        expires_at: result.rows[0].expires_at,
      };

      io.to(getUserRoom(req.user.id)).emit("endpoint:created", createdEndpoint)

      return sendSuccess(res, 201, createdEndpoint);
 
    } catch (error) {
        next(error);
    }

});

app.get("/api/endpoints", requireAuth, async (req, res, next) => {
  try {
    const sql = "SELECT id, slug, name, created_at, expires_at FROM webhook_endpoints WHERE user_id= $1 AND (expires_at IS NULL OR expires_at > NOW()) ORDER BY created_at DESC;";
    const result = await query(sql, [req.user.id]);

    return sendSuccess(res, 200, { endpoints: result.rows }, { count: result.rowCount });
  } catch (error) {
    next(error);
  }
});

app.get("/api/endpoints/:id", requireAuth, validateParams(idParamSchema), async (req, res, next) => {
  try {
    const { id } = req.params;
    const result = await query("SELECT * FROM webhook_endpoints WHERE id = $1 AND user_id=$2;", [id, req.user.id]);

    if (result.rows.length === 0) {
      throw new AppError(404, "ENDPOINT_NOT_FOUND", "Endpoint not found");
    }

    return sendSuccess(res, 200, { endpoint: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/endpoints/:id", requireAuth, validateParams(idParamSchema), async (req, res, next)=>{
  try {
  const {id}= req.params;
  const result= await query("DELETE FROM webhook_endpoints WHERE id = $1 AND user_id=$2 RETURNING id;", [id, req.user.id]);

  if(result.rowCount===0){
    throw new AppError(404, "ENDPOINT_NOT_FOUND", "Endpoint not found");
  }

  const deletedId = result.rows[0].id;
  io.to(getUserRoom(req.user.id)).emit("endpoint:deleted", { id: deletedId });

  return sendSuccess(res, 200, {"message": "Endpoint deleted"}, {deletedId});
  } catch (error) {
    next(error)
  }
});

// ============================================================================
// PUBLIC WEBHOOK INGESTION ROUTE (`app.all` catches GET, POST, PUT, DELETE...)
// ============================================================================
// WHY NO `requireAuth` HERE:
// External apps like Stripe, GitHub, or Postman don't have your user JWT login!
// They just POST webhooks to `https://our-server.com/webhook/wh_abc123...`.
// Security here relies on unguessable 96-bit random slugs, rate limiting, and TTL expiry.
app.all("/webhook/:slug", async (req, res, next) => {
  try {
    const { slug } = req.params;

    // 1. Look up the endpoint by its slug
    const endpointQuery = "SELECT id, expires_at FROM webhook_endpoints WHERE slug = $1;";
    const endpointResult = await query(endpointQuery, [slug]);

    if (endpointResult.rows.length === 0) {
      throw new AppError(404, "ENDPOINT_NOT_FOUND", "Webhook endpoint not found");
    }

    // Check TTL expiration: HTTP 410 Gone means "this temporary URL existed, but expired".
    const { id: endpointId, expires_at: expiresAt } = endpointResult.rows[0];
    if (expiresAt && new Date(expiresAt) <= new Date()) {
      throw new AppError(410, "ENDPOINT_EXPIRED", "This temporary webhook endpoint has expired");
    }

    // 2. Scrub any secrets (Authorization header, passwords, API keys) BEFORE saving!
    const method = req.method;
    const sanitizedHeaders = sanitizeHeaders(req.headers);
    const queryParams = sanitizePayload(req.query ?? {});
    const body = sanitizePayload(req.body ?? null);
    const contentType = req.headers["content-type"] || "none";

    // 3. Insert into webhook_requests (`RETURNING` gives us the generated id & timestamp in 1 query)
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
    // Push the newly saved webhook over WebSockets ONLY to clients watching this endpoint room.
    io.to(getEndpointRoom(endpointId)).emit("request:captured", capturedRequest);

    // 4. Return 200 OK quickly so the external provider (Stripe/GitHub) knows delivery succeeded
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

app.get("/api/endpoints/:id/requests", requireAuth, validateParams(idParamSchema), async (req, res, next) => {
  try {
    const {id}= req.params;
    const endpointResult = await query(
      "SELECT id FROM webhook_endpoints WHERE id = $1 AND user_id=$2",
      [id, req.user.id]
    );

    if (endpointResult.rows.length === 0) {
      throw new AppError(404, "ENDPOINT_NOT_FOUND", "Endpoint not found");
    }

    const data = await findRequests(req.query, id, req.user.id);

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

app.get("/api/requests", requireAuth, async (req, res, next) => {
  try {
    const data = await findRequests(req.query, null, req.user.id);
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

app.get("/api/requests/:id", requireAuth, validateParams(idParamSchema), async (req, res, next)=>{
  try {
    const {id} = req.params;
    const sql=`SELECT wr.*
    FROM webhook_requests wr
    JOIN webhook_endpoints we ON wr.endpoint_id = we.id
    WHERE wr.id = $1 AND we.user_id = $2;`;
    const result= await query(sql,[id, req.user.id]);

    if(result.rows.length===0){
      throw new AppError(404, "REQUEST_NOT_FOUND", "Request not found");
    }

    return sendSuccess(res, 200,{"request": result.rows[0]});
    
  } catch (error) {
    next(error);
  }
});


app.delete("/api/requests/:id", requireAuth, validateParams(idParamSchema), async (req, res, next)=>{
  try {
    const {id} = req.params;
    // PostgreSQL `DELETE ... USING` lets us JOIN another table inside a DELETE statement.
    // `webhook_requests` doesn't have a `user_id` column directly, so we join `webhook_endpoints`
    // to verify `we.user_id = $2` in ONE atomic database query (prevents deleting another user's request!).
    const sql=`DELETE FROM webhook_requests wr
    USING webhook_endpoints we
    WHERE wr.endpoint_id = we.id AND wr.id = $1 AND we.user_id = $2
    RETURNING wr.id, wr.endpoint_id;`;
    const result= await query(sql, [id, req.user.id]);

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

app.post("/api/requests/:id/replay", requireAuth, replayLimiter, validateParams(idParamSchema), validateBody(replayRequestSchema), async(req, res, next)=>{
  try {
  const {id} = req.params;
  const{ destinationUrl} = req.body;
  // Pass a callback function as the 4th argument instead of importing `io` inside `replayService.js`.
  // That keeps `replayService.js` decoupled from Socket.IO and much easier to unit-test!
  const replay = await replayCapturedRequest(
    id,
    destinationUrl,
    req.user.id,
    (createdReplay, endpointId) => {
      io.to(getEndpointRoom(endpointId)).emit("replay:created", createdReplay);
    }
  );
  return sendSuccess(res, 201, { replay });
  } catch (error) {
    next(error);
  }
});

app.get("/api/requests/:id/replays", requireAuth, validateParams(idParamSchema), async (req, res, next)=>{

  try {
    const {id} = req.params;
    const replays= await getReplaysByRequestId(id, req.user.id);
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

export { app, httpServer, io, getUserRoom, getEndpointRoom };