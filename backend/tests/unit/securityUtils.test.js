import { describe, it, expect, vi, afterEach } from "vitest";
import dns from "node:dns/promises";
import { generateSlug } from "../../src/utils/token.js";
import { sanitizeHeaders, sanitizePayload } from "../../src/utils/sanitize.js";
import { assertSafeDestinationUrl } from "../../src/utils/ssrfGuard.js";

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