import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("historical projects import page follows Breadcrumb + PageHeader + client panel convention", () => {
  const page = readFileSync("apps/web/src/app/projects/import/page.tsx", "utf8");
  assert.match(page, /Breadcrumb/);
  assert.match(page, /PageHeader/);
  assert.match(page, /HistoricalProjectImportPanel/);
});

test("project detail handles historical projects safely without broken proposal links and renders archive section", () => {
  const detail = readFileSync("apps/web/src/components/projects/project-detail.tsx", "utf8");
  assert.match(detail, /project\.proposalId\s*\?/);
  assert.match(detail, /origin === "historical_import"/);
  assert.match(detail, /HISTORICAL_ARCHIVE/);
  assert.match(detail, /Hồ sơ lưu trữ các năm trước/);
});

test("project list exposes historical import link and origin/year filters", () => {
  const list = readFileSync("apps/web/src/components/projects/project-list.tsx", "utf8");
  assert.match(list, /\/projects\/import/);
  assert.match(list, /historical_import/);
  assert.match(list, /Năm thực hiện/);
});
