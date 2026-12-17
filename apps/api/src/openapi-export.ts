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
