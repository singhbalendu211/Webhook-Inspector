import {rateLimit} from "express-rate-limit";

const createLimiter = (windowMs, limit, message) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        success: false,
        error: {
          code: "RATE_LIMIT_EXCEEDED",
          message,
        },
      });
    },
  });

export const apiLimiter = createLimiter(
  15 * 60 * 1000,
  200,
  "Too many API requests, please try again later."
);

export const webhookLimiter = createLimiter(
  60 * 1000,
  60,
  "Webhook rate limit exceeded for this IP."
);

export const authLimiter = createLimiter(
  15 * 60 * 1000,
  20,
  "Too many authentication attempts, please try again later."
);

export const replayLimiter = createLimiter(
  60 * 1000,
  20,
  "Replay rate limit exceeded, please wait a moment."
);