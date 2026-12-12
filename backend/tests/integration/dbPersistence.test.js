import request from "supertest";
import { describe, it, expect, afterAll } from "vitest";

// 1. Load backend/.env FIRST
try {
  process.loadEnvFile();
} catch {
  // Ignore if no .env file (e.g. CI without DB)
}

const hasDbConfig = Boolean(
  process.env.DB_NAME && process.env.DB_USER && process.env.JWT_SECRET
);

// 2. Dynamically import AFTER .env is loaded so db.js Pool gets real credentials!
const { app } = await import("../../src/app.js");
const { query, closePool } = await import("../../src/db.js");

describe.skipIf(!hasDbConfig)("PostgreSQL Persistence (Real DB)", () => {
  const createdUserIds = [];
  const uniqueSuffix = Date.now();

  let userAToken = "";
  let userBToken = "";
  let endpointId = "";
  let endpointSlug = "";
  let capturedRequestId = "";

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await query("DELETE FROM users WHERE id = ANY($1::uuid[]);", [
        createdUserIds,
      ]);
    }
    await closePool();
  });

  it("persists users, endpoints, and captured webhooks end-to-end in PostgreSQL", async () => {
    // 1. Register User A
    const regA = await request(app).post("/api/auth/register").send({
      name: "Test Alice",
      email: `alice_${uniqueSuffix}@test.local`,
      password: "Password123",
    });
    expect(regA.status).toBe(201);
    userAToken = regA.body.data.token;
    createdUserIds.push(regA.body.data.user.id);

    // 2. Register User B
    const regB = await request(app).post("/api/auth/register").send({
      name: "Test Bob",
      email: `bob_${uniqueSuffix}@test.local`,
      password: "Password123",
    });
    expect(regB.status).toBe(201);
    userBToken = regB.body.data.token;
    createdUserIds.push(regB.body.data.user.id);

    // 3. User A creates a temporary endpoint
    const createRes = await request(app)
      .post("/api/endpoints")
      .set("Authorization", `Bearer ${userAToken}`)
      .send({ name: "DB Persistence Hook", expiresInMinutes: 10 });

    expect(createRes.status).toBe(201);
    endpointId = createRes.body.data.id;
    endpointSlug = createRes.body.data.slug;

    // 4. Public webhook hits the endpoint (with secrets in header, query & body)
    const hookRes = await request(app)
      .post(`/webhook/${endpointSlug}?token=secret_q&env=test`)
      .set("X-Api-Key", "secret_header_key")
      .send({ event: "db.verified", password: "secret_password" });

    expect(hookRes.status).toBe(200);
    capturedRequestId = hookRes.body.data.requestId;

    // 5. Read back from PostgreSQL via API and verify real persistence + redaction
    const listRes = await request(app)
      .get(`/api/endpoints/${endpointId}/requests`)
      .set("Authorization", `Bearer ${userAToken}`);

    expect(listRes.status).toBe(200);
    expect(listRes.body.count).toBe(1);

    const saved = listRes.body.data.requests[0];
    expect(saved.id).toBe(capturedRequestId);
    expect(saved.headers["x-api-key"]).toBe("[REDACTED]");
    expect(saved.query_params.token).toBe("[REDACTED]");
    expect(saved.query_params.env).toBe("test");
    expect(saved.body.password).toBe("[REDACTED]");
    expect(saved.body.event).toBe("db.verified");

    // 6. Verify real PostgreSQL cross-user isolation (User B gets 404)
    const bobRes = await request(app)
      .get(`/api/endpoints/${endpointId}/requests`)
      .set("Authorization", `Bearer ${userBToken}`);

    expect(bobRes.status).toBe(404);
  });
});