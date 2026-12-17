import "dotenv/config";
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { json, Router } from "express";
import { AppModule } from "./app.module.js";
import { assertCsrfConfigured, csrfProtection } from "./auth/csrf.js";
import { readSessionCookie } from "./auth/session-cookie.js";
import { requestContextMiddleware } from "./infrastructure/observability/request-context.js";
import { CSP_REPORT_PATH, cspReportHandler } from "./security/csp-report.js";
import { mountApiDocs, swaggerEnabled } from "./swagger.js";

const DOCS_PATH = "/api/docs";
const DOCS_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'";

async function bootstrap() {
  assertCsrfConfigured();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.disable("x-powered-by");
  app.use(requestContextMiddleware());
  const docsEnabled = swaggerEnabled();
  app.use((request: any, response: any, next: () => void) => {
    const isDocs = docsEnabled && typeof request.path === "string" && request.path.startsWith(DOCS_PATH);
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Security-Policy", isDocs ? DOCS_CSP : "default-src 'none'; frame-ancestors 'none'");
    if (process.env.NODE_ENV === "production") response.setHeader("Strict-Transport-Security", "max-age=31536000");
    next();
  });
  app.set("trust proxy", process.env.TRUST_PROXY ?? "loopback, linklocal, uniquelocal");

  const allowedOrigins = (process.env.WEB_ORIGIN ?? "http://localhost:3000")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.enableCors({
    origin: allowedOrigins,
    credentials: true
  });

  app.getHttpAdapter().getInstance().post(CSP_REPORT_PATH, ...cspReportHandler());

  app.use(csrfProtection(allowedOrigins));

  const profileJson = Router().use(json({ limit: "4mb" }));
  app.use("/api/v1/researcher-profiles", (request: any, response: any, next: () => void) => (readSessionCookie(request.headers.cookie) ? profileJson(request, response, next) : next()));

  mountApiDocs(app);

  app.enableShutdownHooks();

  const port = Number(process.env.API_PORT ?? 4000);
  await app.listen(port);
}

void bootstrap();
