import dns from "node:dns/promises";
import net from "node:net";
import { AppError } from "./AppError.js";

function isPrivateIPv4(ip) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some(Number.isNaN)) return true;

    const [a, b] = parts;
    if (a === 10) return true;                          // 10.0.0.0/8 (Private LAN)
    if (a === 127) return true;                         // 127.0.0.0/8 (Loopback)
    if (a === 0) return true;                           // 0.0.0.0/8 ("This network")
    if (a === 169 && b === 254) return true;            // 169.254.0.0/16 (AWS/Cloud Metadata!)
    if (a === 172 && b >= 16 && b <= 31) return true;   // 172.16.0.0/12 (Docker/Private)
    if (a === 192 && b === 168) return true;            // 192.168.0.0/16 (Home/Office LAN)
    return false;
}

function isPrivateIPv6(ip) {
  const normalized = ip.toLowerCase();
  if (normalized === "::1" || normalized === "::") return true; // Loopback / unspecified
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // Unique local
  if (normalized.startsWith("fe80:")) return true; // Link-local
  if (normalized.startsWith("::ffff:")) {
    return isPrivateIPv4(normalized.replace("::ffff:", "")); // IPv4-mapped IPv6
  }
  return false;
}

function isPrivateIP(ip) {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateIPv4(ip);
  if (version === 6) return isPrivateIPv6(ip);
  return true;
}

export async function assertSafeDestinationUrl(rawUrl) {

    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch {
        throw new AppError(400, "INVALID_URL", "Invalid destination URL");
    }

    if (!["http:", "https:"].includes(parsed.protocol)) throw new AppError(400, "INVALID_URL", "Invalid destination URL");
    const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();

    if (hostname === "localhost" || hostname.endsWith(".local") || hostname.endsWith(".internal")) throw new AppError(403, "SSRF_BLOCKED", "Private or internal destinations are not allowed");

    const ipVersion = net.isIP(hostname);

    if (ipVersion) {
        if (isPrivateIP(hostname)) {
            throw new AppError(403, "SSRF_BLOCKED", "Private or internal destinations are not allowed")
        }
    } else {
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

        if (records.some((record) => isPrivateIP(record.address))) {
            throw new AppError(403, "SSRF_BLOCKED", "Private or internal destinations are not allowed")
        }

    }

    return parsed.toString();
}
