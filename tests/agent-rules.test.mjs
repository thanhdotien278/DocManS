// Các quy ước trước đây chỉ ghi trong CLAUDE.md, nay được kiểm tra tự động.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

function files(directory, pattern) {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return files(path, pattern);
    return pattern.test(path) ? [path] : [];
  });
}

function offenders(paths, regex) {
  return paths.filter((path) => regex.test(readFileSync(path, "utf8")));
}

const apiSources = files("apps/api/src", /\.ts$/);
const webSources = files("apps/web/src", /\.(ts|tsx|css)$/);

describe("agent rules", () => {
  it("API relative imports carry an explicit .js extension", () => {
    const bad = offenders(apiSources, /from\s+["']\.{1,2}\/[^"']*(?<!\.js)["']/);
    assert.deepEqual(bad, [], "Import tương đối trong apps/api phải có đuôi .js (vd. ./auth.service.js) để chạy được sau khi build.");
  });

  it("API validation uses hand-written pipes, not class-validator", () => {
    const bad = offenders(apiSources, /from\s+["']class-(validator|transformer)["']/);
    assert.deepEqual(bad, [], "Không dùng class-validator; viết PipeTransform với helper trong proposals-shared/proposal-validation.ts.");
  });

  it("every API controller except health is guarded by SessionAuthGuard", () => {
    const controllers = apiSources.filter((path) => path.endsWith(".controller.ts") && !path.includes("infrastructure/health/"));
    const bad = controllers.filter((path) => !readFileSync(path, "utf8").includes("@UseGuards(SessionAuthGuard)"));
    assert.deepEqual(bad, [], "Controller mới phải gắn @UseGuards(SessionAuthGuard) và truyền request.currentUser! vào service.");
  });

  it("web styling stays in globals.css (no Tailwind or CSS-in-JS)", () => {
    const bad = offenders(webSources, /@tailwind|from\s+["'](tailwindcss|styled-components|@emotion\/[^"']+)["']/);
    assert.deepEqual(bad, [], "Không dùng Tailwind/CSS-in-JS; dùng className với class toàn cục và biến CSS trong apps/web/src/app/globals.css.");
  });
});
