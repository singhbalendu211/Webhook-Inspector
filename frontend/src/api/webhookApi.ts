import type { ApiResponse, CapturedRequest, Endpoint, PaginationMeta, RequestQueryParams, WebhookReplay } from "../types/webhook";
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "";

async function requestJson<T>(
  url: string,
  options?: RequestInit
): Promise<{ data: T; count?: number; pagination?: PaginationMeta }>{

  const res = await fetch(`${API_BASE_URL}${url}`, {
    headers: {
      "Content-Type": "application/json",
      ...(options?.headers || {}),
    },
    ...options,
  });

const json = (await res.json()) as ApiResponse<T>;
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