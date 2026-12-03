import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const apiPath = new URL("../apps/web/src/lib/management-portfolios-api.ts", import.meta.url);
const panelPath = new URL("../apps/web/src/components/research-proposals/management-portfolio-panel.tsx", import.meta.url);
const workspacePath = new URL("../apps/web/src/components/research-proposals/reviews-workspace.tsx", import.meta.url);
const reviewsPagePath = new URL("../apps/web/src/app/reviews/page.tsx", import.meta.url);

describe("Story 15.3 management portfolio UI source contract", () => {
  it("exposes the specialist portfolio tab only for RESEARCH_MANAGEMENT_HEAD and RESEARCH_BOARD_HEAD", async () => {
    const [workspaceSource, pageSource] = await Promise.all([
      readFile(workspacePath, "utf8"),
      readFile(reviewsPagePath, "utf8")
    ]);

    assert.match(pageSource, /<ReviewsWorkspace\b/);
    assert.match(workspaceSource, /useSession/);
    assert.match(workspaceSource, /RESEARCH_MANAGEMENT_HEAD/);
    assert.match(workspaceSource, /RESEARCH_BOARD_HEAD/);
    assert.match(workspaceSource, /canManagePortfolios \?/);
    assert.match(workspaceSource, /Hồ sơ cần đánh giá/);
    assert.match(workspaceSource, /Mảng phụ trách của chuyên viên/);
    assert.match(workspaceSource, /effectiveTab === "portfolios"/);
    assert.match(workspaceSource, /tab === "portfolios" && canManagePortfolios/);
    assert.match(workspaceSource, /<ResearchProposalsPanel allowCreate=\{false\} initialReviewQueue="recheck" \/>/);
    assert.match(workspaceSource, /<ManagementPortfolioPanel \/>/);
  });

  it("renders ManagementPortfolioPanel with API operations, confirmation, desktop table, and mobile cards", async () => {
    const source = await readFile(panelPath, "utf8");

    assert.match(source, /loadManagementPortfolios/);
    assert.match(source, /createManagementPortfolio/);
    assert.match(source, /revokeManagementPortfolio/);
    assert.match(source, /assignUnassignedProposals/);
    assert.match(source, /useConfirm/);
    assert.match(source, /className="data-table"/);
    assert.match(source, /className="mobile-list"/);
    assert.match(source, /Giao các hồ sơ chưa có người phụ trách/);
  });

  it("targets management-portfolios endpoints using apiFetch and getApiBaseUrl", async () => {
    const source = await readFile(apiPath, "utf8");

    assert.match(source, /apiFetch/);
    assert.match(source, /getApiBaseUrl/);
    assert.match(source, /"\/management-portfolios"/);
    assert.match(source, /"\/management-portfolios\/assign-unassigned"/);
    assert.match(source, /\/management-portfolios\/\$\{encodeURIComponent\(id\)\}/);
    assert.doesNotMatch(source, /getApiBaseUrl\(\)\}\/api\/v1/);
  });
});
