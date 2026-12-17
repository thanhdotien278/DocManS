import { randomUUID } from "node:crypto";
import { logJson } from "./log.js";

type RequestLike = {
  headers: Record<string, string | string[] | undefined>;
  method: string;
  originalUrl?: string;
  url?: string;
  requestId?: string;
  currentUser?: { id?: string };
};

type ResponseLike = {
  statusCode: number;
  setHeader(name: string, value: string): void;
  on(event: "finish", listener: () => void): void;
};

const REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;
const SLOW_REQUEST_MS = 1000;
const SSE_STREAM_PATH = "/api/v1/documents/stream";

export function readRequestId(header: string | string[] | undefined) {
  const value = Array.isArray(header) ? header[0] : header;
  return value && REQUEST_ID.test(value) ? value : randomUUID();
}

export function shouldLogRequest(mode: string | undefined, status: number, durationMs: number, path?: string) {
  if (mode === "off") return false;
  if (mode === "all") return true;
  if (status >= 500) return true;
  const normalizedPath = path && path.length > 1 ? path.replace(/\/+$/, "") : path;
  if (normalizedPath === SSE_STREAM_PATH) return false;
  return durationMs >= SLOW_REQUEST_MS;
}

export function requestContextMiddleware(mode = process.env.LOG_REQUESTS) {
  return (req: RequestLike, res: ResponseLike, next: () => void) => {
    const requestId = readRequestId(req.headers["x-request-id"]);
    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    const started = process.hrtime.bigint();
    res.on("finish", () => {
      const durationMs = Number((process.hrtime.bigint() - started) / 1_000_000n);
      const path = (req.originalUrl ?? req.url ?? "").split("?")[0];
      if (!shouldLogRequest(mode, res.statusCode, durationMs, path)) return;
      logJson(res.statusCode >= 500 ? "error" : "info", "request", {
        requestId,
        method: req.method,
        path,
        status: res.statusCode,
        durationMs,
        userId: req.currentUser?.id
      });
    });
    next();
  };
}
