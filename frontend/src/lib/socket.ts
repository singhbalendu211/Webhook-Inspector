/**
 * ============================================================================
 * REAL-TIME SOCKET.IO CLIENT (frontend/src/lib/socket.ts)
 * ============================================================================
 * WHY `autoConnect: false`:
 * When the landing/login page first loads, the user hasn't signed in yet and
 * has NO JWT token. If Socket.IO connected automatically on import, the backend's
 * `io.use()` guard would immediately reject it!
 * Instead, we wait until the user logs in, and `Dashboard.tsx` calls `socket.connect()`.
 */

import { io, type Socket } from "socket.io-client";
import { getAuthToken } from "../api/webhookApi";

// In local dev, `undefined` tells Socket.IO to connect to the same Vite origin (which proxies to :5000).
// In production (Vercel -> Render), VITE_API_BASE_URL points to the Render backend URL.
const SOCKET_URL = import.meta.env.VITE_API_BASE_URL || undefined;

export const socket: Socket = io(SOCKET_URL, {
  autoConnect: false,
  // WHY A FUNCTION `(cb) => ...` INSTEAD OF A STATIC OBJECT `{ token: getAuthToken() }`?
  // Because this file is imported ONCE when the app starts (when token might still be null!).
  // Passing a function tells Socket.IO: "Re-read localStorage right before EVERY connect/reconnect",
  // so it always uses the latest JWT even after signing out and switching accounts.
  auth: (cb) => {
    cb({ token: getAuthToken() });
  },
});