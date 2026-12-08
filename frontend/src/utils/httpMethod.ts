export function getMethodBadgeClass(method: string): string {
  const normalized = method.toUpperCase();
  if (normalized === "GET") return "method-badge method-get";
  if (normalized === "POST") return "method-badge method-post";
  if (normalized === "PUT") return "method-badge method-put";
  if (normalized === "PATCH") return "method-badge method-patch";
  if (normalized === "DELETE") return "method-badge method-delete";
  return "method-badge method-default";
}
