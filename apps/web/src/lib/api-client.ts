import { apiFetch } from "@/lib/csrf";
import { getApiBaseUrl } from "@/lib/session";

export type ApiError = Error & { status: number } & Record<string, unknown>;

export async function apiRequest<T>(path: string, init: RequestInit | undefined, fallbackMessage: string): Promise<T> {
  let response: Response;
  try {
    response = await apiFetch(`${getApiBaseUrl()}${path}`, {
      ...init,
      credentials: "include",
      headers: {
        ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
        ...init?.headers
      }
    });
  } catch (cause) {
    if ((cause as Error)?.name === "AbortError") throw cause;
    throw Object.assign(new Error("Không kết nối được tới máy chủ. Kiểm tra kết nối và thử lại."), { status: 0 }) as ApiError;
  }

  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const { message, ...details } = body;
    const text = typeof message === "string"
      ? message
      : Array.isArray(message) && message.every((item) => typeof item === "string")
        ? message.join(" ")
        : response.status === 413
          ? "Tệp vượt quá dung lượng cho phép."
          : fallbackMessage;
    throw Object.assign(new Error(text), details, { status: response.status }) as ApiError;
  }

  return body as T;
}
