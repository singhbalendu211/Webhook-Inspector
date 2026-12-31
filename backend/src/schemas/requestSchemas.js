import {z} from "zod";
const emptyToUndefined = (val) =>
  typeof val === "string" && val.trim() === "" ? undefined : val;

export const listRequestsQuerySchema = z.object({
  endpointId: z.preprocess(emptyToUndefined, z.uuid({ error: "Invalid UUID format" })).optional(),
  method: z.string().trim().toUpperCase().optional(),
  contentType: z.string().trim().optional(),
  search: z.string().trim().optional(),
  sortBy: z.enum(["received_at", "method", "content_type"]).optional().default("received_at"),
  order: z.preprocess(
    (val) => (typeof val === "string" ? val.trim().toLowerCase() : val),
    z.enum(["asc", "desc"]).optional().default("desc")),

  from: z.preprocess(
    emptyToUndefined,
    z.string().trim().refine((val)=>!isNaN(Date.parse(val)), {error: "Invalid 'from' date"}).optional()),
  to: z.preprocess(
    emptyToUndefined,
    z.string().trim().refine((val)=>!isNaN(Date.parse(val)), {error: "Invalid 'to' date"}).optional()),

  page: z.coerce
    .number({ error: "Page must be a number" })
    .int("Page must be an integer")
    .min(1, "Page must be at least 1")
    .default(1),

  limit: z.coerce
    .number({ error: "Limit must be a number" })
    .int("Limit must be an integer")
    .min(1, "Limit must be at least 1")
    .max(100, "Limit cannot exceed 100")
    .default(20),

});

export const replayRequestSchema = z.object({
  destinationUrl: z
    .string({
      error: (issue) =>
        issue.input === undefined
          ? "Destination URL is required"
          : "Destination URL must be a string",
    })
    .trim()
    .min(1, "Destination URL cannot be empty")
    .max(2048, "Destination URL cannot exceed 2048 characters"),
  reSignSecret: z
    .preprocess(
      emptyToUndefined,
      z
        .string({ error: "Re-sign secret must be a string" })
        .trim()
        .min(1, "Re-sign secret cannot be empty")
        .max(255, "Re-sign secret cannot exceed 255 characters")
        .optional()
    ),
});