/**
 * Export the OpenAPI document without starting the server or touching a database.
 *
 *   npm run openapi:export           # writes ./openapi.json
 *   OPENAPI_OUTPUT=out.json npm run openapi:export
 *
 * The app module is created with a dummy DATABASE_URL (never connected to) so the route
 * metadata is available for SwaggerModule to read. onModuleInit/onModuleDestroy never run.
 */
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { writeFileSync } from "node:fs";
import { AppModule } from "./app.module.js";
import { createApiDocument } from "./swagger.js";

async function main() {
  process.env.DATABASE_URL ??= "postgresql://export:export@127.0.0.1:5432/export";
  const app = await NestFactory.create(AppModule, { logger: false });
  const document = createApiDocument(app);
  const target = process.env.OPENAPI_OUTPUT ?? "openapi.json";
  writeFileSync(target, JSON.stringify(document, null, 2) + "\n");
  await app.close();
  console.log(`OpenAPI document written to ${target}`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
