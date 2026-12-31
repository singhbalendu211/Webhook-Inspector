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
import { idParamSchema, createEndpointSchema, updateEndpointSecretSchema } from "./schemas/endpointSchemas.js";
import { replayRequestSchema } from "./schemas/requestSchemas.js";
import { getReplaysByRequestId, replayCapturedRequest } from "./services/replayService.js";
import cors from "cors";
import helmet from "helmet";
import { sanitizeHeaders, sanitizePayload } from "./utils/sanitize.js";
import { verifyIncomingSignature } from "./utils/signature.js";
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
// Trust one reverse-proxy hop (Nginx / Render) so express-rate-limit uses the real client IP.
app.set("trust proxy", 1);
const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
    methods: ["GET", "POST"],
  },
});

const getEndpointRoom = (endpointId) => `endpoint:${endpointId}`;
const getUserRoom = (userId) => `user:${userId}`;

// Authenticate Socket.IO handshakes so unauthenticated clients cannot join user or endpoint rooms.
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
    socket.join(getUserRoom(socket.user.id));
    socket.on("join:endpoint", async (endpointId) => {
    if (typeof endpointId !== "string" || !endpointId.trim()) return;
    try {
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
// Capture exact raw request bytes before body parsers deserialize JSON/text so HMAC verification stays byte-accurate.
const captureRawBody = (req, _res, buf) => {
  req.rawBody = buf;
};
app.use(express.json({ limit: "1mb", verify: captureRawBody }));
app.use(express.text({ type: ["text/*", "application/xml"], limit: "1mb", verify: captureRawBody }));

app.use("/api", apiLimiter);
app.use("/webhook", webhookLimiter);

const PORT= process.env.PORT || 5000;

// Lightweight keep-alive probe for Render/Docker healthchecks & UptimeRobot (Express handles GET + HEAD).
app.get("/health", (_req, res) => {
  return sendSuccess(res, 200, { status: "ok" });
});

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
      const { name, expiresInMinutes, signingSecret } = req.body;
       const slug= generateSlug();
       const expiresAt= expiresInMinutes? new Date(Date.now()+ expiresInMinutes * 60 * 1000): null;
       const sql= "INSERT INTO webhook_endpoints ( user_id, slug, name, expires_at, signing_secret) VALUES ($1, $2, $3, $4, $5) RETURNING id, slug, name, created_at, expires_at, (signing_secret IS NOT NULL) AS has_signing_secret;";
       const values=[req.user.id, slug, name, expiresAt, signingSecret ?? null];

       const result= await query(sql, values);

      const createdEndpoint = {
        id: result.rows[0].id,
        slug: result.rows[0].slug,
        name: result.rows[0].name,
        url: "/webhook/" + result.rows[0].slug,
        created_at: result.rows[0].created_at,
        expires_at: result.rows[0].expires_at,
        has_signing_secret: Boolean(result.rows[0].has_signing_secret),
      };

      io.to(getUserRoom(req.user.id)).emit("endpoint:created", createdEndpoint)

      return sendSuccess(res, 201, createdEndpoint);
 
    } catch (error) {
        next(error);
    }

});

app.get("/api/endpoints", requireAuth, async (req, res, next) => {
  try {
    const sql = "SELECT id, slug, name, created_at, expires_at, (signing_secret IS NOT NULL) AS has_signing_secret FROM webhook_endpoints WHERE user_id= $1 AND (expires_at IS NULL OR expires_at > NOW()) ORDER BY created_at DESC;";
    const result = await query(sql, [req.user.id]);

    return sendSuccess(res, 200, { endpoints: result.rows }, { count: result.rowCount });
  } catch (error) {
    next(error);
  }
});

app.get("/api/endpoints/:id", requireAuth, validateParams(idParamSchema), async (req, res, next) => {
  try {
    const { id } = req.params;
    const result = await query(
      "SELECT id, slug, name, created_at, expires_at, (signing_secret IS NOT NULL) AS has_signing_secret FROM webhook_endpoints WHERE id = $1 AND user_id=$2;",
      [id, req.user.id]
    );

    if (result.rows.length === 0) {
      throw new AppError(404, "ENDPOINT_NOT_FOUND", "Endpoint not found");
    }

    return sendSuccess(res, 200, { endpoint: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

// Scenario 1 (e.g. Stripe): create endpoint URL first, then paste signing secret afterward (or clear with null/"").
app.patch("/api/endpoints/:id", requireAuth, validateParams(idParamSchema), validateBody(updateEndpointSecretSchema), async (req, res, next) => {
  try {
    const { id } = req.params;
    const rawSecret = req.body.signingSecret;
    const nextSecret = typeof rawSecret === "string" && rawSecret.trim() !== "" ? rawSecret.trim() : null;

    const sql = `
      UPDATE webhook_endpoints
      SET signing_secret = $1
      WHERE id = $2 AND user_id = $3
      RETURNING id, slug, name, created_at, expires_at, (signing_secret IS NOT NULL) AS has_signing_secret;
    `;
    const result = await query(sql, [nextSecret, id, req.user.id]);

    if (result.rowCount === 0) {
      throw new AppError(404, "ENDPOINT_NOT_FOUND", "Endpoint not found");
    }

    const row = result.rows[0];
    const updatedEndpoint = {
      id: row.id,
      slug: row.slug,
      name: row.name,
      url: "/webhook/" + row.slug,
      created_at: row.created_at,
      expires_at: row.expires_at,
      has_signing_secret: Boolean(row.has_signing_secret),
    };

    io.to(getUserRoom(req.user.id)).emit("endpoint:updated", updatedEndpoint);

    return sendSuccess(res, 200, { endpoint: updatedEndpoint });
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

// Intentionally public (no JWT) so external providers like Stripe/GitHub can deliver webhooks;
// access relies on 96-bit random slugs, rate limits, and optional TTL expiry.
app.all("/webhook/:slug", async (req, res, next) => {
  try {
    const { slug } = req.params;

    // 1. Look up the endpoint by its slug
    const endpointQuery = "SELECT id, expires_at, signing_secret FROM webhook_endpoints WHERE slug = $1;";
    const endpointResult = await query(endpointQuery, [slug]);

    if (endpointResult.rows.length === 0) {
      throw new AppError(404, "ENDPOINT_NOT_FOUND", "Webhook endpoint not found");
    }

    const {
      id: endpointId,
      expires_at: expiresAt,
      signing_secret: signingSecret,
    } = endpointResult.rows[0];
    if (expiresAt && new Date(expiresAt) <= new Date()) {
      throw new AppError(410, "ENDPOINT_EXPIRED", "This temporary webhook endpoint has expired");
    }

    // 2. Verify HMAC signature against raw wire bytes BEFORE sanitizing/redacting payload
    const signatureCheck = verifyIncomingSignature({
      headers: req.headers,
      rawBody: req.rawBody ?? Buffer.alloc(0),
      signingSecret: signingSecret || null,
    });

    // 3. Prepare metadata
    const method = req.method;
    const sanitizedHeaders = sanitizeHeaders(req.headers);
    const queryParams = sanitizePayload(req.query ?? {});
    const body = sanitizePayload(req.body ?? null);
    const contentType = req.headers["content-type"] || "none";

    // 4. Insert into webhook_requests
    const insertSql = `
      INSERT INTO webhook_requests 
        (endpoint_id, method, headers, query_params, body, content_type, signature_status, signature_detail)
      VALUES 
        ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING id, endpoint_id, method, headers, query_params, body, content_type, signature_status, signature_detail, received_at;
    `;

    const values = [
      endpointId,
      method,
      JSON.stringify(sanitizedHeaders),
      JSON.stringify(queryParams),
      JSON.stringify(body),
      contentType,
      signatureCheck.status,
      signatureCheck.detail,
    ];

    const result = await query(insertSql, values);
    const capturedRequest = result.rows[0];
    io.to(getEndpointRoom(endpointId)).emit("request:captured", capturedRequest);

    // 4. Return 200 OK to the webhook sender
    return sendSuccess(res, 200, {
        requestId: capturedRequest.id,
        receivedAt: capturedRequest.received_at,
        signatureStatus: capturedRequest.signature_status ?? "none",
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
  const { destinationUrl, reSignSecret } = req.body;
  const replay = await replayCapturedRequest(
    id,
    destinationUrl,
    req.user.id,
    (createdReplay, endpointId) => {
      io.to(getEndpointRoom(endpointId)).emit("replay:created", createdReplay);
    },
    reSignSecret ?? null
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