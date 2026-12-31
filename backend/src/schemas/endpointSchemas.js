import z from "zod";

export const idParamSchema = z.object({
    id: z.uuid({ error: "Invalid UUID format" })
});

const emptyToUndefined = (val) =>
  typeof val === "string" && val.trim() === "" ? undefined : val;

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
  signingSecret: z
    .preprocess(
      emptyToUndefined,
      z
        .string({ error: "signingSecret must be a string" })
        .trim()
        .min(1, "Signing secret cannot be empty")
        .max(255, "Signing secret cannot exceed 255 characters")
        .optional()
    ),
})

export const updateEndpointSecretSchema = z.object({
  signingSecret: z
    .string({ error: "signingSecret must be a string" })
    .trim()
    .max(255, "Signing secret cannot exceed 255 characters")
    .nullable()
    .optional(),
});