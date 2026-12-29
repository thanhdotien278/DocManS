import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("trang /intakes chỉ hiển thị bảng quản lý cho TP, CV, TB và PP", () => {
  const page = readFileSync("apps/web/src/app/intakes/page.tsx", "utf8");
  assert.match(page, /ALLOWED_ROLES = \["RESEARCH_MANAGEMENT_HEAD", "RESEARCH_MANAGEMENT_STAFF", "RESEARCH_BOARD_HEAD", "RESEARCH_MANAGEMENT_DEPUTY_HEAD"\];/);
  assert.match(page, /canView \? <ProposalIntakePeriodsPanel \/>/);
});
