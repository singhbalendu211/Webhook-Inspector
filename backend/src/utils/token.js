import crypto from "node:crypto";

export function generateSlug(prefix = "wh") {
  const token = crypto.randomBytes(12).toString("hex");
  return `${prefix}_${token}`;
}