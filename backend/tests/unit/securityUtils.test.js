import crypto from "node:crypto";
import { describe, it, expect, vi, afterEach } from "vitest";
import dns from "node:dns/promises";
import { generateSlug } from "../../src/utils/token.js";
import { sanitizeHeaders, sanitizePayload } from "../../src/utils/sanitize.js";
import { assertSafeDestinationUrl } from "../../src/utils/ssrfGuard.js";
import {
  verifyIncomingSignature,
  buildReplaySignatureHeaders,
} from "../../src/utils/signature.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("generateSlug()", () => {
  it("generates a wh_ prefixed 24-hex-char token", () => {
    const slug = generateSlug();
    expect(slug).toMatch(/^wh_[a-f0-9]{24}$/);
  });

  it("generates unique slugs across calls", () => {
    expect(generateSlug()).not.toBe(generateSlug());
  });
});

describe("sanitizeHeaders() & sanitizePayload()", () => {
  it("redacts sensitive headers case-insensitively", () => {
    const clean = sanitizeHeaders({
      Authorization: "Bearer secret123",
      Cookie: "session=abc",
      "X-Api-Key": "key_999",
      "Content-Type": "application/json",
    });

    expect(clean.Authorization).toBe("[REDACTED]");
    expect(clean.Cookie).toBe("[REDACTED]");
    expect(clean["X-Api-Key"]).toBe("[REDACTED]");
    expect(clean["Content-Type"]).toBe("application/json");
  });

  it("recursively redacts sensitive keys in nested payloads and arrays", () => {
    const clean = sanitizePayload({
      event: "user.signup",
      user: { email: "a@b.com", password: "Password123" },
      tokens: [{ access_token: "tok_123", label: "primary" }],
    });

    expect(clean.event).toBe("user.signup");
    expect(clean.user.email).toBe("a@b.com");
    expect(clean.user.password).toBe("[REDACTED]");
    expect(clean.tokens[0].access_token).toBe("[REDACTED]");
    expect(clean.tokens[0].label).toBe("primary");
  });
});

describe("assertSafeDestinationUrl()", () => {
  it("blocks private, loopback, CGNAT, and credentialed URLs", async () => {
    await expect(assertSafeDestinationUrl("http://127.0.0.1:5000/api")).rejects.toThrow(
      "Private or internal destinations are not allowed"
    );
    await expect(assertSafeDestinationUrl("http://100.64.0.1/internal")).rejects.toThrow(
      "Private or internal destinations are not allowed"
    );
    await expect(assertSafeDestinationUrl("http://localhost:3000")).rejects.toThrow(
      "Private or internal destinations are not allowed"
    );
    await expect(assertSafeDestinationUrl("https://user:pass@example.com")).rejects.toThrow(
      "Destination URL cannot contain credentials"
    );
  });

  it("pins safe resolved public IP when DNS lookup succeeds (mocked DNS)", async () => {
    vi.spyOn(dns, "lookup").mockResolvedValueOnce([
      { address: "93.184.216.34", family: 4 },
    ]);

    const result = await assertSafeDestinationUrl("https://example.com/webhook");
    expect(result).toEqual({
      url: "https://example.com/webhook",
      pinnedAddress: "93.184.216.34",
      pinnedFamily: 4,
    });
  });

  it("blocks hostnames whose DNS resolves to a private IP", async () => {
    vi.spyOn(dns, "lookup").mockResolvedValueOnce([
      { address: "169.254.169.254", family: 4 },
    ]);

    await expect(assertSafeDestinationUrl("https://rebind.attacker.test")).rejects.toThrow(
      "Private or internal destinations are not allowed"
    );
  });
});

describe("verifyIncomingSignature() & buildReplaySignatureHeaders()", () => {
  const secret = "whsec_test_secret_123";
  const rawBody = Buffer.from('{"event":"payment.succeeded","amount":4900}', "utf8");

  it("verifies valid Stripe-Signature within 5-minute tolerance", () => {
    const now = 1735550000;
    const sig = crypto
      .createHmac("sha256", secret)
      .update(`${now}.`)
      .update(rawBody)
      .digest("hex");

    const result = verifyIncomingSignature({
      headers: { "Stripe-Signature": `t=${now},v1=${sig}` },
      rawBody,
      signingSecret: secret,
      nowSeconds: now + 60,
    });

    expect(result.status).toBe("verified");
  });

  it("fails Stripe-Signature when timestamp is older than 5 minutes", () => {
    const sentAt = 1735550000;
    const sig = crypto
      .createHmac("sha256", secret)
      .update(`${sentAt}.`)
      .update(rawBody)
      .digest("hex");

    const result = verifyIncomingSignature({
      headers: { "stripe-signature": `t=${sentAt},v1=${sig}` },
      rawBody,
      signingSecret: secret,
      nowSeconds: sentAt + 301,
    });

    expect(result.status).toBe("failed");
    expect(result.detail).toContain("300s tolerance");
  });

  it("fails when body is tampered or secret mismatches", () => {
    const now = 1735550000;
    const sig = crypto
      .createHmac("sha256", secret)
      .update(`${now}.`)
      .update(rawBody)
      .digest("hex");

    const result = verifyIncomingSignature({
      headers: { "stripe-signature": `t=${now},v1=${sig}` },
      rawBody: Buffer.from('{"event":"payment.succeeded","amount":99999}', "utf8"),
      signingSecret: secret,
      nowSeconds: now,
    });

    expect(result.status).toBe("failed");
    expect(result.detail).toBe("Stripe-Signature mismatch");
  });

  it("verifies GitHub X-Hub-Signature-256 and handles missing headers", () => {
    const ghSig = crypto
      .createHmac("sha256", secret)
      .update(rawBody)
      .digest("hex");

    expect(
      verifyIncomingSignature({
        headers: { "x-hub-signature-256": `sha256=${ghSig}` },
        rawBody,
        signingSecret: secret,
      }).status
    ).toBe("verified");

    expect(
      verifyIncomingSignature({
        headers: {},
        rawBody,
        signingSecret: secret,
      })
    ).toEqual({ status: "failed", detail: "Missing signature header" });

    expect(
      verifyIncomingSignature({
        headers: {},
        rawBody,
        signingSecret: null,
      })
    ).toEqual({ status: "none", detail: null });
  });

  it("re-signs delayed replay payload with a fresh verifiable timestamp", () => {
    const replayNow = 1735565000;
    const reSigned = buildReplaySignatureHeaders({
      bodyString: rawBody.toString("utf8"),
      reSignSecret: secret,
      originalHeaders: { "x-hub-signature-256": "sha256=old" },
      nowSeconds: replayNow,
    });

    expect(reSigned["stripe-signature"]).toMatch(new RegExp(`^t=${replayNow},v1=[a-f0-9]{64}$`));
    expect(reSigned["x-hub-signature-256"]).toMatch(/^sha256=[a-f0-9]{64}$/);

    const verified = verifyIncomingSignature({
      headers: reSigned,
      rawBody,
      signingSecret: secret,
      nowSeconds: replayNow + 5,
    });
    expect(verified.status).toBe("verified");
  });
});