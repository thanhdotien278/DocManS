import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { UI_THEMES } from "../dist/apps/api/admin/admin-config.service.js";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const ALL_ROLES = [
  "SYSTEM_ADMIN",
  "LEADERSHIP_APPROVAL_AUTHORITY",
  "SCIENCE_DEPUTY_DIRECTOR",
  "RESEARCH_OVERSIGHT_AUTHORITY",
  "RESEARCH_MANAGEMENT_HEAD",
  "RESEARCH_MANAGEMENT_DEPUTY_HEAD",
  "RESEARCH_BOARD_HEAD",
  "RESEARCH_MANAGEMENT_STAFF",
  "RESEARCHER_INTERNAL_USER",
  "EXTERNAL_RESEARCHER_USER",
  "STUDENT_USER"
];

describe("clarity theme integration", () => {
  it("registers clarity in API UI_THEMES and SSR layout", async () => {
    assert.ok(UI_THEMES.includes("clarity"), "UI_THEMES should include clarity");
    const layout = await read("apps/web/src/app/layout.tsx");
    assert.match(layout, /theme === "clarity"/);
    assert.match(layout, /data-scroll-behavior="smooth"/);
  });

  it("defines grouped clarity navigation for all 11 roles with required routes", async () => {
    const navigation = await read("apps/web/src/lib/navigation.ts");
    assert.match(navigation, /theme === "clarity"\) return getClarityNavigation\(role\)/);
    for (const role of ALL_ROLES) {
      assert.match(navigation, new RegExp(`${role}:`), `CLARITY_NAVIGATION must cover ${role}`);
    }
    const clarityBlock = navigation.slice(navigation.indexOf("const CLARITY_NAVIGATION"));
    assert.match(clarityBlock, /RESEARCH_MANAGEMENT_HEAD:[\s\S]*?"\/approvals"/);
    assert.match(clarityBlock, /RESEARCH_BOARD_HEAD:[\s\S]*?"\/approvals"/);
    assert.doesNotMatch(clarityBlock, /\/system-logs/);
  });

  it("exposes clarity theme preview and explicit apply action in admin settings", async () => {
    const [configPanel, css] = await Promise.all([
      read("apps/web/src/components/admin/admin-config-panel.tsx"),
      read("apps/web/src/app/globals.css")
    ]);
    assert.match(configPanel, /value: "clarity"/);
    assert.match(configPanel, /Chính quy — Trực quan/);
    assert.match(configPanel, /Áp dụng giao diện/);
    assert.match(configPanel, /Hủy xem trước/);
    assert.match(css, /:root\[data-theme="clarity"\]/);
    assert.doesNotMatch(css.slice(css.indexOf(':root[data-theme="clarity"]')), /\b(demo|mock|mô phỏng|giả lập|test data)\b/i);
  });
});
