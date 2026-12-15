/**
 * ============================================================================
 * SSRF GUARD — Server-Side Request Forgery Protection (utils/ssrfGuard.js)
 * ============================================================================
 * WHY THIS FILE EXISTS:
 * Our "Replay Request" feature makes our backend server send an HTTP request to
 * whatever URL the user types in.
 *
 * Without protection, an attacker could enter internal URLs like:
 *   - http://localhost:5000/api/...       (attack our own server!)
 *   - http://127.0.0.1:5432               (probe our PostgreSQL database!)
 *   - http://169.254.169.254/latest/meta-data/  (steal AWS/cloud secret keys!)
 *   - http://192.168.1.1                  (scan private home/office/Docker network!)
 *
 * That attack is called SSRF (tricking a server into calling its own private network).
 * This file blocks all private/local IP addresses and prevents DNS Rebinding attacks.
 */

import dns from "node:dns/promises";
import net from "node:net";
import { AppError } from "./AppError.js";

/**
 * Checks whether an IPv4 address (like "192.168.1.5" or "8.8.8.8") belongs to a
 * private/reserved network rather than the public internet.
 *
 * Example:
 *   isPrivateIPv4("127.0.0.1")   -> true  (BLOCKED: loopback)
 *   isPrivateIPv4("10.0.0.4")    -> true  (BLOCKED: private cloud/LAN)
 *   isPrivateIPv4("142.250.1.1") -> false (ALLOWED: public internet IP)
 */
function isPrivateIPv4(ip) {
  const parts = ip.split(".").map(Number);
  // "Fail closed" = if anything looks weird/malformed (e.g., "127.0.1" or "abc.1.2.3"),
  // treat it as private/unsafe so weird parser tricks can never slip past.
  if (parts.length !== 4 || parts.some(Number.isNaN)) return true;

  const [a, b] = parts;
  if (a === 10) return true;                          // 10.0.0.0/8 (Private LAN)
  if (a === 127) return true;                         // 127.0.0.0/8 (Loopback / this machine)
  if (a === 0) return true;                           // 0.0.0.0/8 ("This network")
  if (a === 100 && b >= 64 && b <= 127) return true;  // 100.64.0.0/10 (CGNAT / internal clouds)
  if (a === 169 && b === 254) return true;            // 169.254.0.0/16 (Link-local / Cloud Metadata!)
  if (a === 172 && b >= 16 && b <= 31) return true;   // 172.16.0.0/12 (Docker / Private)
  if (a === 192 && b === 168) return true;            // 192.168.0.0/16 (Home / Office LAN)
  if (a >= 224) return true;                          // 224.0.0.0/4 Multicast & 240.0.0.0/4 Reserved
  return false;
}

/**
 * Checks whether an IPv6 address is private/local.
 * Notice `::ffff:127.0.0.1`! That's an IPv4 address disguised inside an IPv6 wrapper.
 * Hackers use `http://[::ffff:127.0.0.1]` to bypass naive filters that only check IPv4.
 */
function isPrivateIPv6(ip) {
  const normalized = ip.toLowerCase();
  if (normalized === "::1" || normalized === "::") return true; // Loopback / unspecified
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // Unique local
  if (normalized.startsWith("fe80:")) return true; // Link-local
  if (normalized.startsWith("ff")) return true; // Multicast (ff00::/8)
  if (normalized.startsWith("::ffff:")) {
    // Unwrap the "::ffff:" prefix and check the inner IPv4 address!
    return isPrivateIPv4(normalized.replace("::ffff:", "")); // IPv4-mapped IPv6
  }
  return false;
}

function isPrivateIP(ip) {
  const version = net.isIP(ip); // Returns 4 for IPv4, 6 for IPv6, or 0 if invalid.
  if (version === 4) return isPrivateIPv4(ip);
  if (version === 6) return isPrivateIPv6(ip);
  return true; // Unknown IP format -> fail closed (block it).
}

/**
 * Validates an outbound replay URL against SSRF targets and returns the resolved IP
 * so the caller (`replayService.js`) can pin the socket connection.
 *
 * WHY RETURN `pinnedAddress` (DNS Rebinding Protection):
 * Imagine a clever attacker owns `evil.com`:
 *   1. At 12:00:00.000 our guard asks DNS: "What IP is evil.com?" -> DNS says "1.2.3.4" (safe!).
 *   2. At 12:00:00.050 the attacker's DNS switches `evil.com` to "127.0.0.1" (private!).
 *   3. At 12:00:00.060 `fetch()` asks DNS again and hits "127.0.0.1"! (TOCTOU = Time-Of-Check to Time-Of-Use).
 *
 * By resolving DNS ONCE right here and returning `pinnedAddress`, `replayService.js`
 * forces Node's HTTP client to connect straight to that verified IP — never re-querying DNS!
 */
export async function assertSafeDestinationUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AppError(400, "INVALID_URL", "Invalid destination URL");
  }

  // Block dangerous schemes like `file:///etc/passwd`, `ftp://`, or `javascript:`.
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new AppError(400, "INVALID_URL", "Invalid destination URL");
  }

  // Block URLs with embedded passwords like `http://admin:pass@example.com` (confusion attacks).
  if (parsed.username || parsed.password) {
    throw new AppError(400, "INVALID_URL", "Destination URL cannot contain credentials");
  }

  // IPv6 hostnames in URLs come wrapped in brackets like `[::1]`; strip `[` and `]`.
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();

  // Fast-block obvious local hostnames before even doing a DNS lookup.
  if (
    hostname === "localhost" ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new AppError(
      403,
      "SSRF_BLOCKED",
      "Private or internal destinations are not allowed"
    );
  }

  // Case A: User entered a raw IP directly (e.g., "https://127.0.0.1/hook" or "https://8.8.8.8/hook").
  const ipVersion = net.isIP(hostname);

  if (ipVersion) {
    if (isPrivateIP(hostname)) {
      throw new AppError(
        403,
        "SSRF_BLOCKED",
        "Private or internal destinations are not allowed"
      );
    }

    return {
      url: parsed.toString(),
      pinnedAddress: hostname,
      pinnedFamily: ipVersion,
    };
  }

  // Case B: User entered a domain name (e.g., "https://webhook.site/abc").
  // Look up ALL IP addresses (IPv4 + IPv6) the domain resolves to.
  let records;
  try {
    records = await dns.lookup(hostname, { all: true });
  } catch {
    throw new AppError(
      400,
      "DNS_LOOKUP_FAILED",
      "Could not resolve destination hostname"
    );
  }

  if (records.length === 0) {
    throw new AppError(
      400,
      "DNS_LOOKUP_FAILED",
      "Could not resolve destination hostname"
    );
  }

  // If ANY returned IP is private (e.g., a domain returning both a public IP and 127.0.0.1), block it!
  if (records.some((record) => isPrivateIP(record.address))) {
    throw new AppError(
      403,
      "SSRF_BLOCKED",
      "Private or internal destinations are not allowed"
    );
  }

  // All checks passed! Pin to the first verified public IP address.
  return {
    url: parsed.toString(),
    pinnedAddress: records[0].address,
    pinnedFamily: records[0].family,
  };
}
