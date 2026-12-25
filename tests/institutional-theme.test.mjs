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

describe("institutional theme (Option A) integration", () => {
  it("registers institutional in API UI_THEMES and SSR layout with fonts", async () => {
    assert.deepEqual([...UI_THEMES], ["classic", "institutional", "workbench"]);
    const layout = await read("apps/web/src/app/layout.tsx");
    assert.match(layout, /theme === "institutional"/);
    assert.match(layout, /Be_Vietnam_Pro/);
    assert.match(layout, /JetBrains_Mono/);
    assert.match(layout, /await readUiTheme\(\)/);
    assert.match(layout, /data-theme=\{theme && "institutional"\}/);
  });

  it("defines grouped institutional navigation covering all 11 roles without dropping routes", async () => {
    const [navigation, shellContext] = await Promise.all([
      read("apps/web/src/lib/navigation.ts"),
      read("apps/web/src/fixtures/shell-context.ts")
    ]);
    assert.match(navigation, /export function getInstitutionalNavigation/);
    for (const role of ALL_ROLES) {
      assert.match(shellContext, new RegExp(`${role}:`), `shell-context must cover ${role}`);
    }
    assert.match(navigation, /Tác nghiệp hàng ngày/);
    assert.match(navigation, /Quản lý nghiên cứu/);
    assert.match(navigation, /Hội nghị & Tài nguyên/);
  });

  it("exposes live theme preview and explicit apply controls in admin settings", async () => {
    const [configPanel, uiThemeLib] = await Promise.all([
      read("apps/web/src/components/admin/admin-config-panel.tsx"),
      read("apps/web/src/lib/ui-theme.ts")
    ]);
    assert.match(uiThemeLib, /value:\s*"institutional"/);
    assert.match(uiThemeLib, /Học viện Tinh lọc \(Bản A\)/);
    assert.match(configPanel, /Giao diện hệ thống/);
    assert.match(configPanel, /Áp dụng giao diện/);
    assert.match(configPanel, /Hủy xem trước/);
    assert.match(configPanel, /applyDomUiTheme/);
  });

  it("renders institutional collapsible left sidebar in AppShell while keeping UX boundaries and stable main slot", async () => {
    const [shell, configPanel] = await Promise.all([
      read("apps/web/src/components/layout/app-shell.tsx"),
      read("apps/web/src/components/admin/admin-config-panel.tsx")
    ]);
    assert.match(shell, /sidebar-toggle/);
    assert.match(shell, /inst-sidebar/);
    assert.match(shell, /classic-app-body/);
    assert.match(shell, /getInstitutionalNavigation\(account\.systemRole\)/);
    assert.doesNotMatch(shell, /<Search|<Bell/);
    const shellBody = shell.slice(shell.indexOf('<div className="app-shell">'));
    const mainMatches = shellBody.match(/<main className="content" id="main-content" tabIndex=\{-1\}>/g) ?? [];
    assert.equal(mainMatches.length, 1, "AppShell must keep a single stable <main> slot so theme preview never unmounts page state");
    assert.match(configPanel, /readDomUiTheme/);
  });

  it("optimizes Dashboard, Proposals, and Proposal Detail for Option A", async () => {
    const [dashPage, mgmtDash, proposals, detail] = await Promise.all([
      read("apps/web/src/app/dashboard/page.tsx"),
      read("apps/web/src/components/research-proposals/management-dashboard-panel.tsx"),
      read("apps/web/src/components/research-proposals/research-proposals-panel.tsx"),
      read("apps/web/src/components/research-proposals/proposal-detail-workspace.tsx")
    ]);
    assert.match(dashPage, /dataset\.theme === "institutional"/);
    assert.match(mgmtDash, /inst-attention-grid/);
    assert.match(mgmtDash, /inst-pipeline/);
    assert.match(proposals, /inst-chip-row/);
    assert.match(proposals, /window\.history\.replaceState/);
    assert.match(proposals, /intakeFilter/);
    assert.match(proposals, /sortBy/);
    assert.match(detail, /inst-stepper/);
    assert.match(detail, /inst-underline-tabs/);
    assert.match(detail, /detail-rail/);
    assert.match(detail, /inst-page-head/);
    assert.match(detail, /inst-next-action-bar/);
    assert.match(detail, /inst-decision-strip/);
    assert.match(detail, /inst-completed-record/);
    assert.match(detail, /inst-v-timeline/);
    assert.doesNotMatch(detail, /account\?\.systemRole/);

    const detailPage = await read("apps/web/src/app/proposals/[id]/page.tsx");
    assert.match(detailPage, /inst-detail-page-header/);
  });

  it("defines Option A tokens, 15.5px typography, and >=12px fonts in globals.css", async () => {
    const css = await read("apps/web/src/app/globals.css");
    const marker = ':root[data-theme="institutional"]';
    const start = css.indexOf(marker);
    assert.notEqual(start, -1, "globals.css must include :root[data-theme=\"institutional\"]");
    const themeCss = css.slice(start);
    assert.match(themeCss, /font-size:\s*15\.5px/);
    assert.match(themeCss, /--header-top:\s*#0e442a/i);
    assert.match(themeCss, /--sidebar-bg:\s*#0b3822/i);
    assert.match(themeCss, /\.inst-facts-list \.record-fact[\s\S]*?background:\s*transparent/);
    assert.match(themeCss, /\.inst-underline-tabs[\s\S]*?overflow-y:\s*hidden/);
    assert.doesNotMatch(themeCss, /font-size:\s*(?:[0-9]|1[01])(?:\.[0-9]+)?px/);
    assert.doesNotMatch(themeCss, /\b(demo|mock|mô phỏng|giả lập|test data)\b/i);
  });

  it("workbench variant keeps the Option A shell and scopes all of its CSS", async () => {
    const [css, layout, lib] = await Promise.all([
      read("apps/web/src/app/workbench-theme.css"),
      read("apps/web/src/app/layout.tsx"),
      read("apps/web/src/lib/ui-theme.ts")
    ]);
    assert.match(lib, /value:\s*"workbench"/);
    assert.match(lib, /themeVariant = "workbench"/);
    assert.match(layout, /data-theme-variant=/);

    // Không quy tắc nào được lọt ra ngoài khối biến thể, nếu không classic và Bản A bị đổi theo.
    const body = css.replace(/\/\*[\s\S]*?\*\//g, "").trim();
    assert.ok(body.startsWith(':root[data-theme-variant="workbench"] {'));
    let depth = 0;
    let closedAt = -1;
    for (let index = 0; index < body.length && closedAt < 0; index += 1) {
      if (body[index] === "{") depth += 1;
      if (body[index] === "}" && --depth === 0) closedAt = index;
    }
    assert.equal(closedAt, body.length - 1, "the variant block must wrap the whole file");
  });
});
