import { getApiBaseUrl } from "@/lib/session";

export const CSRF_HEADER = "X-CSRF-Token";

let csrfToken: string | null = null;

export function setCsrfToken(token: unknown) {
  csrfToken = typeof token === "string" && token ? token : null;
}

function isUnsafe(method: string | undefined) {
  return ["POST", "PUT", "PATCH", "DELETE"].includes((method ?? "GET").toUpperCase());
}

export async function refreshCsrfToken() {
  try {
    const response = await fetch(`${getApiBaseUrl()}/auth/me`, { credentials: "include", cache: "no-store" });
    if (!response.ok) return false;
    setCsrfToken(((await response.json()) as { csrfToken?: unknown }).csrfToken);
    return Boolean(csrfToken);
  } catch {
    return false;
  }
}

export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  if (!isUnsafe(init?.method)) return fetch(input, init);
  if (!csrfToken) await refreshCsrfToken();
  const send = () => {
    const headers = new Headers(init?.headers);
    if (csrfToken) headers.set(CSRF_HEADER, csrfToken);
    return fetch(input, { ...init, headers });
  };
  const response = await send();
  if (response.status !== 403) return response;
  const body = (await response.clone().json().catch(() => ({}))) as { code?: unknown };
  return body.code === "CSRF_TOKEN_INVALID" && (await refreshCsrfToken()) ? send() : response;
}
