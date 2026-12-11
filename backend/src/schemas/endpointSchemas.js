import z from "zod";

export const idParamSchema = z.object({
    id: z.uuid({ error: "Invalid UUID format" })
});

export const createEndpointSchema = z.object({
  name: z
    .string({ error: (issue) => issue.input === undefined ? "Endpoint name is required" : "Name must be a string" })
    .trim()
    .min(1, "Name cannot be empty")
    .max(100, "Name cannot exceed 100 character"),
    expiresInMinutes: z
    .number({ error: "expiresInMinutes must be a number" })
    .int("expiresInMinutes must be a whole number")
    .min(1, "Minimum expiry is 1 minute")
    .max(43200, "Maximum expiry is 30 days (43200 minutes)")
    .optional(),
})