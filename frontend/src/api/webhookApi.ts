/**
 * ============================================================================
 * FRONTEND API CLIENT (frontend/src/api/webhookApi.ts)
 * ============================================================================
 * WHY THIS FILE EXISTS:
 * Instead of repeating `fetch(...)`, headers, JWT tokens, and error checking
 * inside every React component, we keep ONE central API helper (`requestJson`).
 * Every backend request flows through here!
 */

import type { ApiResponse, CapturedRequest, Endpoint, PaginationMeta, RequestQueryParams, WebhookReplay, AuthResponseData, User } from "../types/webhook";

// Empty string "" in local dev uses Vite's proxy (vite.config.ts forwards `/api` -> `localhost:5000`).
// In production (Vercel), VITE_API_BASE_URL is set to the Render server URL (e.g. https://...onrender.com).
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "";

const TOKEN_STORAGE_KEY = "webhook_engine_token";

// Save/read/remove the JWT in the browser's localStorage so refreshes don't log the user out.
export function getAuthToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setAuthToken(token: string): void {
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
}

export function clearAuthToken(): void {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
}

/**
 * Generic wrapper around browser `fetch()` (`<T>` = TypeScript generic for the expected response type).
 *
 * Notice the subtle `{ ...options }` ordering below!
 * Wait: `headers` sits BEFORE `...options`, so if a caller passes `options.body` or `options.method`,
 * those work smoothly while `Authorization: Bearer <token>` is automatically injected on every call.
 */
async function requestJson<T>(
  url: string,
  options?: RequestInit
): Promise<{ data: T; count?: number; pagination?: PaginationMeta }>{

  const token= getAuthToken();
  const res = await fetch(`${API_BASE_URL}${url}`, {
    headers: {
      "Content-Type": "application/json",
      // Spread conditionally: only add the Authorization header when a JWT token actually exists.
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options?.headers || {}),
    },
    ...options,
  });

const json = (await res.json()) as ApiResponse<T>;
// Check BOTH HTTP status (!res.ok, e.g. 401/404/500) AND our API envelope's `success` flag.
if (!res.ok || !json.success){
  throw new Error(!json.success ? json.error.message : "Request failed");
}
return { data: json.data, count: json.count, pagination: json.pagination };

}

export async function getEndpoints(): Promise<Endpoint[]> {
  const result = await requestJson<{ endpoints: Endpoint[] }>("/api/endpoints");
  return result.data.endpoints;
}

export async function createEndpoint(name: string): Promise<Endpoint>{
  const result= await requestJson<Endpoint>("/api/endpoints", { method: "POST", body: JSON.stringify({ name }) });
  return result.data;
}

export  async function deleteEndpoint(id: string): Promise<void>{
 await requestJson<{ message: string }>(`/api/endpoints/${id}`, { method: "DELETE" });
}

export async function getEndpointRequests(endpointId: string, filters: RequestQueryParams = {}): Promise<{ requests: CapturedRequest[]; pagination?: PaginationMeta }>{
  const params= new URLSearchParams();
  if (filters.method) params.set("method", filters.method);
  if (filters.search) params.set("search", filters.search);
  if (filters.order) params.set("order", filters.order);
  if (filters.page) params.set("page", String(filters.page));
  if (filters.limit) params.set("limit", String(filters.limit));

  const qs= params.toString();
  const url = `/api/endpoints/${endpointId}/requests${qs ? `?${qs}` : ""}`;
  const result= await requestJson<{requests: CapturedRequest[]}>(url);
  return { requests: result.data.requests, pagination: result.pagination};
}

export async function replayRequest(requestId: string, destinationUrl: string): Promise<WebhookReplay>{
  const result= await requestJson<{ replay: WebhookReplay }>(`/api/requests/${requestId}/replay`, { method: "POST", body: JSON.stringify({ destinationUrl }) });
  return result.data.replay;
}

export async function getRequestReplays(requestId: string): Promise<WebhookReplay[]>{
  const result= await requestJson<{ replays: WebhookReplay[] }>(`/api/requests/${requestId}/replays`);
  return result.data.replays;
}

export async function registerUser(
  name: string,
  email: string,
  password: string
): Promise<AuthResponseData> {
  const result = await requestJson<AuthResponseData>("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ name, email, password }),
  });
  return result.data;
}

export async function loginUser(
  email: string,
  password: string
): Promise<AuthResponseData> {
  const result = await requestJson<AuthResponseData>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  return result.data;
}

export async function getCurrentUser(): Promise<User> {
  const result = await requestJson<{ user: User }>("/api/auth/me");
  return result.data.user;
}