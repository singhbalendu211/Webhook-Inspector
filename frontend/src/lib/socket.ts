import { io, type Socket } from "socket.io-client";
import { getAuthToken } from "../api/webhookApi";

const SOCKET_URL = import.meta.env.VITE_API_BASE_URL || undefined;

export const socket: Socket = io(SOCKET_URL, {
  autoConnect: false,
  // Function callback reads the latest JWT on every connect/reconnect (e.g. after switching accounts).
  auth: (cb) => {
    cb({ token: getAuthToken() });
  },
});