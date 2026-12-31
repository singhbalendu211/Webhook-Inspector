import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import dns from "node:dns/promises";
import https from "node:https";
import request from "supertest";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Set test JWT secret before signing/verifying tokens
process.env.JWT_SECRET = "test-jwt-secret-for-vitest-only";

vi.mock("../../src/db.js", () => ({
  query: vi.fn(),
}));

import { query } from "../../src/db.js";
import { app } from "../../src/app.js";
import { signAuthToken } from "../../src/middleware/auth.js";

// Strict RFC 4122 UUID v4 IDs so Zod idParamSchema accepts them
const USER_A_ID = "11111111-1111-4111-8111-111111111111";
const USER_B_ID = "22222222-2222-4222-8222-222222222222";
const ENDPOINT_ID = "33333333-3333-4333-8333-333333333333";
const REQUEST_ID = "44444444-4444-4444-8444-444444444444";
const REPLAY_ID = "55555555-5555-4555-8555-555555555555";

const userAToken = signAuthToken({ id: USER_A_ID, email: "alice@test.com" });
const userBToken = signAuthToken({ id: USER_B_ID, email: "bob@test.com" });

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Endpoint Generation & Validation", () => {
  it("POST /api/endpoints creates an endpoint for the authenticated user", async () => {
    query.mockResolvedValueOnce({
      rows: [
        {
          id: ENDPOINT_ID,
          slug: "wh_abcdef123456abcdef123456",
          name: "Stripe Orders",
          created_at: "2026-12-12T10:00:00.000Z",
          expires_at: null,
        },
      ],
      rowCount: 1,
    });

    const res = await request(app)
      .post("/api/endpoints")
      .set("Authorization", `Bearer ${userAToken}`)
      .send({ name: "Stripe Orders" });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.name).toBe("Stripe Orders");
    expect(res.body.data.url).toMatch(/^\/webhook\/wh_/);

    // Confirm user_id came from JWT (USER_A_ID)
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1][0]).toBe(USER_A_ID);
  });

  it("POST /api/endpoints rejects missing name with 400 VALIDATION_ERROR", async () => {
    const res = await request(app)
      .post("/api/endpoints")
      .set("Authorization", `Bearer ${userAToken}`)
      .send({});

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(query).not.toHaveBeenCalled();
  });
});

describe("Invalid Endpoint IDs & Webhook Ingestion", () => {
  it("GET /api/endpoints/:id rejects malformed UUIDs with 400", async () => {
    const res = await request(app)
      .get("/api/endpoints/not-a-valid-uuid")
      .set("Authorization", `Bearer ${userAToken}`);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("GET /api/endpoints/:id returns 404 when endpoint does not exist", async () => {
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .get(`/api/endpoints/${ENDPOINT_ID}`)
      .set("Authorization", `Bearer ${userAToken}`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("ENDPOINT_NOT_FOUND");
  });

  it("POST /webhook/:slug captures valid requests and redacts secrets", async () => {
    query
      .mockResolvedValueOnce({
        rows: [{ id: ENDPOINT_ID, expires_at: null }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: REQUEST_ID,
            endpoint_id: ENDPOINT_ID,
            method: "POST",
            headers: {},
            query_params: {},
            body: { event: "order.paid" },
            content_type: "application/json",
            received_at: "2026-12-12T10:05:00.000Z",
          },
        ],
        rowCount: 1,
      });

    const res = await request(app)
      .post("/webhook/wh_validslug123?api_key=leak123&source=stripe")
      .set("Authorization", "Bearer top_secret")
      .send({ event: "order.paid", password: "myPassword123" });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.requestId).toBe(REQUEST_ID);

    // Inspect the values passed into INSERT INTO webhook_requests
    const insertValues = query.mock.calls[1][1];
    const savedHeaders = JSON.parse(insertValues[2]);
    const savedQuery = JSON.parse(insertValues[3]);
    const savedBody = JSON.parse(insertValues[4]);

    expect(savedHeaders.authorization).toBe("[REDACTED]");
    expect(savedQuery.api_key).toBe("[REDACTED]");
    expect(savedQuery.source).toBe("stripe");
    expect(savedBody.password).toBe("[REDACTED]");
    expect(savedBody.event).toBe("order.paid");
  });

  it("POST /webhook/:slug returns 410 Gone for expired endpoints", async () => {
    query.mockResolvedValueOnce({
      rows: [{ id: ENDPOINT_ID, expires_at: "2020-01-01T00:00:00.000Z" }],
      rowCount: 1,
    });

    const res = await request(app)
      .post("/webhook/wh_expired123")
      .send({ ping: true });

    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe("ENDPOINT_EXPIRED");
  });
});

describe("Pagination", () => {
  it("GET /api/endpoints/:id/requests returns correct pagination metadata", async () => {
    query
      // 1st query: ownership check
      .mockResolvedValueOnce({ rows: [{ id: ENDPOINT_ID }], rowCount: 1 })
      // 2nd query: COUNT(*) total = 12
      .mockResolvedValueOnce({ rows: [{ total: 12 }], rowCount: 1 })
      // 3rd query: page 2 rows (limit 5 -> offset 5)
      .mockResolvedValueOnce({
        rows: [
          {
            id: REQUEST_ID,
            endpoint_id: ENDPOINT_ID,
            method: "POST",
            headers: {},
            query_params: {},
            body: {},
            content_type: "application/json",
            received_at: "2026-12-12T10:00:00.000Z",
          },
        ],
        rowCount: 1,
      });

    const res = await request(app)
      .get(`/api/endpoints/${ENDPOINT_ID}/requests?page=2&limit=5`)
      .set("Authorization", `Bearer ${userAToken}`);

    expect(res.status).toBe(200);
    expect(res.body.pagination).toEqual({
      total: 12,
      page: 2,
      limit: 5,
      totalPages: 3,
      hasNextPage: true,
      hasPrevPage: true,
    });

    // Verify LIMIT=5 and OFFSET=5 were passed to SQL
    const selectParams = query.mock.calls[2][1];
    expect(selectParams.slice(-2)).toEqual([5, 5]);
  });
});

describe("Authorization Boundaries", () => {
  it("blocks unauthenticated requests with 401 UNAUTHORIZED", async () => {
    const res = await request(app).get("/api/endpoints");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHORIZED");
  });

  it("prevents User B from accessing or replaying User A's endpoint/request", async () => {
    // DB query with (id, USER_B_ID) returns 0 rows
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .get(`/api/endpoints/${ENDPOINT_ID}/requests`)
      .set("Authorization", `Bearer ${userBToken}`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("ENDPOINT_NOT_FOUND");
    expect(query.mock.calls[0][1]).toEqual([ENDPOINT_ID, USER_B_ID]);
  });
});

describe("Replay Failures", () => {
  it("returns 404 when request does not exist or belongs to another user", async () => {
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await request(app)
      .post(`/api/requests/${REQUEST_ID}/replay`)
      .set("Authorization", `Bearer ${userAToken}`)
      .send({ destinationUrl: "https://example.com/hook" });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("REQUEST_NOT_FOUND");
  });

  it("blocks SSRF private targets with 403 SSRF_BLOCKED", async () => {
    query.mockResolvedValueOnce({
      rows: [
        {
          id: REQUEST_ID,
          endpoint_id: ENDPOINT_ID,
          method: "POST",
          headers: {},
          query_params: {},
          body: { hello: "world" },
        },
      ],
      rowCount: 1,
    });

    const res = await request(app)
      .post(`/api/requests/${REQUEST_ID}/replay`)
      .set("Authorization", `Bearer ${userAToken}`)
      .send({ destinationUrl: "http://127.0.0.1:5000/api/endpoints" });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("SSRF_BLOCKED");
  });

  it("records failed status when target times out (mocked timeout)", async () => {
    vi.spyOn(dns, "lookup").mockResolvedValueOnce([
      { address: "93.184.216.34", family: 4 },
    ]);

    vi.spyOn(https, "request").mockImplementationOnce(() => {
      const fakeReq = new EventEmitter();
      fakeReq.write = vi.fn();
      fakeReq.end = vi.fn(() => {
        const timeoutErr = new Error("Request aborted due to timeout");
        timeoutErr.name = "TimeoutError";
        fakeReq.emit("error", timeoutErr);
      });
      return fakeReq;
    });

    query
      // 1st query: fetch owned request
      .mockResolvedValueOnce({
        rows: [
          {
            id: REQUEST_ID,
            endpoint_id: ENDPOINT_ID,
            method: "POST",
            headers: { "content-type": "application/json" },
            query_params: {},
            body: { event: "test" },
          },
        ],
        rowCount: 1,
      })
      // 2nd query: insert failed replay row
      .mockResolvedValueOnce({
        rows: [
          {
            id: REPLAY_ID,
            request_id: REQUEST_ID,
            destination_url: "https://example.com/hook",
            status: "failed",
            response_status: null,
            response_body: null,
            duration_ms: 2,
            error_message: "Request timed out after 5000ms",
            replayed_at: "2026-12-12T10:10:00.000Z",
          },
        ],
        rowCount: 1,
      });

    const res = await request(app)
      .post(`/api/requests/${REQUEST_ID}/replay`)
      .set("Authorization", `Bearer ${userAToken}`)
      .send({ destinationUrl: "https://example.com/hook" });

    expect(res.status).toBe(201);
    expect(res.body.data.replay.status).toBe("failed");
    expect(res.body.data.replay.error_message).toBe("Request timed out after 5000ms");
  });
});

describe("Webhook Signature Verification & Replay Re-signing", () => {
  it("verifies valid Stripe-Signature on capture before payload redaction", async () => {
    const secret = "whsec_endpoint_secret";
    const payload = { event: "invoice.paid", password: "raw_secret_value" };
    const rawJson = JSON.stringify(payload);
    const now = Math.floor(Date.now() / 1000);
    const sig = crypto
      .createHmac("sha256", secret)
      .update(`${now}.${rawJson}`)
      .digest("hex");

    query
      .mockResolvedValueOnce({
        rows: [{ id: ENDPOINT_ID, expires_at: null, signing_secret: secret }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: REQUEST_ID,
            endpoint_id: ENDPOINT_ID,
            method: "POST",
            headers: {},
            query_params: {},
            body: { event: "invoice.paid", password: "[REDACTED]" },
            content_type: "application/json",
            signature_status: "verified",
            signature_detail: "Valid Stripe-Signature (HMAC-SHA256)",
            received_at: "2026-12-30T10:00:00.000Z",
          },
        ],
        rowCount: 1,
      });

    const res = await request(app)
      .post("/webhook/wh_signed123")
      .set("Content-Type", "application/json")
      .set("Stripe-Signature", `t=${now},v1=${sig}`)
      .send(rawJson);

    expect(res.status).toBe(200);
    expect(res.body.data.signatureStatus).toBe("verified");

    const insertValues = query.mock.calls[1][1];
    expect(insertValues[6]).toBe("verified");
    expect(JSON.parse(insertValues[4]).password).toBe("[REDACTED]");
  });

  it("re-signs delayed replay requests with fresh timestamp when reSignSecret is provided", async () => {
    vi.spyOn(dns, "lookup").mockResolvedValueOnce([
      { address: "93.184.216.34", family: 4 },
    ]);

    let capturedOutgoingOptions = null;
    vi.spyOn(https, "request").mockImplementationOnce((_url, opts, cb) => {
      capturedOutgoingOptions = opts;
      const fakeRes = new EventEmitter();
      fakeRes.statusCode = 200;
      const fakeReq = new EventEmitter();
      fakeReq.write = vi.fn();
      fakeReq.end = vi.fn(() => {
        cb(fakeRes);
        fakeRes.emit("data", Buffer.from("ok"));
        fakeRes.emit("end");
      });
      return fakeReq;
    });

    query
      .mockResolvedValueOnce({
        rows: [
          {
            id: REQUEST_ID,
            endpoint_id: ENDPOINT_ID,
            method: "POST",
            headers: {
              "content-type": "application/json",
              "stripe-signature": "t=1000000000,v1=stale_old_sig",
            },
            query_params: {},
            body: { event: "invoice.paid" },
          },
        ],
        rowCount: 1,
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: REPLAY_ID,
            request_id: REQUEST_ID,
            destination_url: "https://example.com/hook",
            status: "success",
            response_status: 200,
            response_body: "ok",
            duration_ms: 10,
            error_message: null,
            replayed_at: "2026-12-30T10:05:00.000Z",
          },
        ],
        rowCount: 1,
      });

    const res = await request(app)
      .post(`/api/requests/${REQUEST_ID}/replay`)
      .set("Authorization", `Bearer ${userAToken}`)
      .send({
        destinationUrl: "https://example.com/hook",
        reSignSecret: "whsec_local_c",
      });

    expect(res.status).toBe(201);
    expect(res.body.data.replay.status).toBe("success");
    expect(capturedOutgoingOptions.headers["stripe-signature"]).not.toBe(
      "t=1000000000,v1=stale_old_sig"
    );
    expect(capturedOutgoingOptions.headers["stripe-signature"]).toMatch(
      /^t=\d+,v1=[a-f0-9]{64}$/
    );
  });

  it("PATCH /api/endpoints/:id sets, clears, and isolates endpoint signing secrets", async () => {
    query.mockResolvedValueOnce({
      rows: [
        {
          id: ENDPOINT_ID,
          slug: "wh_stripe123",
          name: "Stripe Prod",
          created_at: "2026-12-30T10:00:00.000Z",
          expires_at: null,
          has_signing_secret: true,
        },
      ],
      rowCount: 1,
    });

    const setRes = await request(app)
      .patch(`/api/endpoints/${ENDPOINT_ID}`)
      .set("Authorization", `Bearer ${userAToken}`)
      .send({ signingSecret: "whsec_from_stripe" });

    expect(setRes.status).toBe(200);
    expect(setRes.body.data.endpoint.has_signing_secret).toBe(true);
    expect(setRes.body.data.endpoint.signing_secret).toBeUndefined();
    expect(query.mock.calls[0][1]).toEqual(["whsec_from_stripe", ENDPOINT_ID, USER_A_ID]);

    // Clearing secret with empty string sets DB value to null
    query.mockResolvedValueOnce({
      rows: [
        {
          id: ENDPOINT_ID,
          slug: "wh_stripe123",
          name: "Stripe Prod",
          created_at: "2026-12-30T10:00:00.000Z",
          expires_at: null,
          has_signing_secret: false,
        },
      ],
      rowCount: 1,
    });

    const clearRes = await request(app)
      .patch(`/api/endpoints/${ENDPOINT_ID}`)
      .set("Authorization", `Bearer ${userAToken}`)
      .send({ signingSecret: "" });

    expect(clearRes.status).toBe(200);
    expect(clearRes.body.data.endpoint.has_signing_secret).toBe(false);
    expect(query.mock.calls[1][1]).toEqual([null, ENDPOINT_ID, USER_A_ID]);

    // Another user gets 404
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const otherRes = await request(app)
      .patch(`/api/endpoints/${ENDPOINT_ID}`)
      .set("Authorization", `Bearer ${userBToken}`)
      .send({ signingSecret: "whsec_hack" });

    expect(otherRes.status).toBe(404);
    expect(otherRes.body.error.code).toBe("ENDPOINT_NOT_FOUND");
  });
});