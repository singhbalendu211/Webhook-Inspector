export interface Endpoint{
  id: string;
  name: string;
  slug: string;
  created_at: string;
  expires_at?: string | null;
  url?: string;
}

export interface CapturedRequest {
   id: string;
   endpoint_id?: string;
   method: HttpMethod;
   headers: Record<string, string>;
   query_params: Record<string, string>;
   body: Record<string, unknown> | string | null;
   content_type: string;
   received_at: string;
  }

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | (string & {});

export interface PaginationMeta {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPrevPage: boolean;
}

export interface ApiErrorDetail {
    field: string;
    message: string;   
}

export interface ApiError {
    code: string; 
    message: string; 
    details?: ApiErrorDetail[];
}

export type ApiResponse<T> =
 | { success: true; 
 count?: number;
 pagination?: PaginationMeta;
 data: T    
 }
 | { 
    success: false; 
    error: ApiError 
};

export interface RequestQueryParams {
  method?: string;
  search?: string;
  order?: "asc" | "desc";
  page?: number;
  limit?: number;
}