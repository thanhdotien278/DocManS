import { INestApplication } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from "@nestjs/swagger";

/** Swagger is off unless explicitly enabled, and never exposed in production by accident. */
export function swaggerEnabled() {
  return process.env.SWAGGER_ENABLED === "true";
}

/** Build the OpenAPI document for the app (paths, tags and the session security schemes). */
export function createApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle("DocManS API")
    .setDescription(
      [
        "REST API for the DocManS research-management platform.",
        "",
        "**Authentication**: all endpoints except `POST /api/v1/auth/login` (and the other unauthenticated auth flows, registration, health checks and the public invitation routes) require the session cookie `rtms_session`.",
        "**CSRF**: mutating requests (POST/PUT/PATCH/DELETE) must also send the `x-csrf-token` header; its value is bound to the session cookie and is returned by `POST /api/v1/auth/login` and `GET /api/v1/auth/me` as `csrfToken`.",
        "",
        "**Errors**: JSON `{ message, ... }` with an appropriate HTTP status code. Auth failures return `401` (with a generic body) or `403` for CSRF rejection.",
      ].join("\n")
    )
    .setVersion("1.0")
    .addCookieAuth("rtms_session", {
      type: "apiKey",
      in: "cookie",
      name: "rtms_session",
      description: "Session cookie set by POST /api/v1/auth/login. Required for authenticated endpoints."
    })
    .addApiKey(
      {
        type: "apiKey",
        in: "header",
        name: "x-csrf-token",
        description: "CSRF token bound to the session cookie (HMAC of the cookie value). Required on mutating requests (POST/PUT/PATCH/DELETE). Returned by POST /api/v1/auth/login and GET /api/v1/auth/me as `csrfToken`."
      },
      "csrf-token"
    )
    // Security is intentionally not applied globally: auth endpoints, registration, health checks and the public
    // invitation routes are reachable without a session. The schemes are declared here so integrators can see them;
    // the per-operation requirements are documented in the description and in docs/openapi.md.
    .build();
  return SwaggerModule.createDocument(app, config);
}

/**
 * Mount the interactive docs at /api/docs when SWAGGER_ENABLED=true.
 * Off by default; in production an explicit opt-in still logs a loud warning at boot.
 * Returns true when the docs were mounted.
 */
export function mountApiDocs(app: INestApplication): boolean {
  if (!swaggerEnabled()) return false;
  if (process.env.NODE_ENV === "production") {
    console.warn("WARNING: SWAGGER_ENABLED=true in production; the API docs will be reachable at /api/docs. Disable it unless this is intentional.");
  }
  const document = createApiDocument(app);
  SwaggerModule.setup("api/docs", app, document, {
    jsonDocumentUrl: "api/docs-json",
    swaggerOptions: { persistAuthorization: true }
  });
  return true;
}
