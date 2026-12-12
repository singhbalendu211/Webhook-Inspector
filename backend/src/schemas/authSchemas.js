import { z } from "zod";

export const registerSchema = z.object({
  name: z
    .string({
      error: (issue) =>
        issue.input === undefined ? "Name is required" : "Name must be a string",
    })
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(100, "Name cannot exceed 100 characters"),

  email: z
    .string({
      error: (issue) =>
        issue.input === undefined ? "Email is required" : "Email must be a string",
    })
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: "Invalid email address" })),

  password: z
    .string({
      error: (issue) =>
        issue.input === undefined ? "Password is required" : "Password must be a string",
    })
    .min(8, "Password must be at least 8 characters")
    .max(100, "Password cannot exceed 100 characters"),
});

export const loginSchema = z.object({
  email: z
    .string({
      error: (issue) =>
        issue.input === undefined ? "Email is required" : "Email must be a string",
    })
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: "Invalid email address" })),

  password: z
    .string({
      error: (issue) =>
        issue.input === undefined ? "Password is required" : "Password must be a string",
    })
    .min(1, "Password cannot be empty"),
});