
export const CSP_REPORT_PATH = "/api/v1/security/csp-report";

export type CspMode = "enforce" | "report-only" | "off";

export function cspMode(value = process.env.CSP_MODE): CspMode {
  const mode = value?.trim().toLowerCase();
  return mode === "report-only" || mode === "off" ? mode : "enforce";
}

export function cspHeaderName(mode: CspMode) {
  return mode === "report-only" ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy";
}

export function apiOrigin(apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL) {
  if (!apiBaseUrl || !/^https?:\/\//i.test(apiBaseUrl)) return null;
  try {
    return new URL(apiBaseUrl).origin;
  } catch {
    return null;
  }
}

function serialize(directives: Record<string, string[]>) {
  return Object.entries(directives)
    .map(([name, values]) => (values.length ? `${name} ${values.join(" ")}` : name))
    .join("; ");
}

export function pageCsp({ nonce, isDev, apiBaseUrl }: { nonce: string; isDev: boolean; apiBaseUrl?: string }) {
  const api = apiOrigin(apiBaseUrl);
  const reportUri = api ? `${api}${CSP_REPORT_PATH}` : CSP_REPORT_PATH;
  return serialize({
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(isDev ? ["'unsafe-eval'"] : [])],
    "style-src": isDev ? ["'self'", "'unsafe-inline'"] : ["'self'", `'nonce-${nonce}'`],
    "style-src-attr": ["'unsafe-inline'"],
    "img-src": ["'self'", "blob:", "data:", ...(api ? [api] : [])],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...(api ? [api] : [])],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
    ...(isDev ? {} : { "upgrade-insecure-requests": [] }),
    "report-uri": [reportUri]
  });
}

export function staticHtmlCsp({ isDev, apiBaseUrl }: { isDev: boolean; apiBaseUrl?: string }) {
  const api = apiOrigin(apiBaseUrl);
  return serialize({
    "default-src": ["'self'"],
    "script-src": ["'self'"],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:"],
    "font-src": ["'self'"],
    "connect-src": ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'none'"],
    "frame-ancestors": ["'none'"],
    ...(isDev ? {} : { "upgrade-insecure-requests": [] }),
    "report-uri": [api ? `${api}${CSP_REPORT_PATH}` : CSP_REPORT_PATH]
  });
}

export function isStaticHtmlPath(pathname: string) {
  return /^\/[\w.-]+\.html$/.test(pathname);
}

export function createNonce() {
  return Buffer.from(crypto.randomUUID()).toString("base64");
}
