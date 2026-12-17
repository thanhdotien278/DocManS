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

test("SSR render: ProjectDetail and ProjectList handle historical projects, archive controls, and import CTA", async () => {
  const ts = await import("typescript");
  const vm = await import("node:vm");
  const jsxRuntime = await import("react/jsx-runtime");
  const { renderToStaticMarkup } = await import("react-dom/server");

  const createHookRunner = (stateValues) => {
    let cursor = 0;
    return {
      hookStub: {
        useState(initial) {
          const idx = cursor++;
          const value = idx < stateValues.length ? stateValues[idx] : typeof initial === "function" ? initial() : initial;
          return [value, () => {}];
        },
        useEffect() {},
        useRef(initial) {
          return { current: initial };
        },
        useMemo(fn) {
          return fn();
        }
      }
    };
  };

  const pdSource = readFileSync("apps/web/src/components/projects/project-detail.tsx", "utf8");
  const pdTranspiled = ts.default.transpileModule(pdSource, {
    fileName: "project-detail.tsx",
    compilerOptions: { module: ts.default.ModuleKind.CommonJS, jsx: ts.default.JsxEmit.ReactJSX }
  }).outputText;

  const renderProjectDetail = (projectRecord, fileList = []) => {
    const runner = createHookRunner([projectRecord, false, false, "", [], fileList]);
    const exportsObj = {};
    vm.default.runInNewContext(pdTranspiled, {
      exports: exportsObj,
      Date,
      Intl,
      Promise,
      Object,
      Array,
      Set,
      String,
      Number,
      Error,
      require: (name) => {
        if (name === "react") return runner.hookStub;
        if (name === "react/jsx-runtime") return jsxRuntime;
        if (name === "next/link") return { __esModule: true, default: ({ href, children, ...rest }) => jsxRuntime.jsx("a", { href, ...rest, children }) };
        if (name === "@/components/approvals/routing-status") return { RoutingStatus: () => null };
        if (name === "@/components/documents/related-documents-section") return { RelatedDocumentsSection: () => null };
        if (name === "@/components/projects/project-funding-section") return { ProjectFundingSection: () => null };
        if (name === "@/components/projects/project-plan-section") return { ProjectPlanSection: () => null };
        if (name === "@/components/ui/section-card") return { SectionCard: ({ title, children }) => jsxRuntime.jsxs("section", { children: [jsxRuntime.jsx("h2", { children: title }), children] }) };
        if (name === "@/lib/i18n") return { useI18n: () => ({ t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => String(v?.[k] ?? "")) }) };
        if (name === "@/lib/irb-council-api") return { IRB_COUNCIL_STATUS_LABELS: {}, IRB_RECOMMENDATION_LABELS: {} };
        if (name === "@/lib/projects-api") {
          return {
            vnd: String,
            acceptanceDossierStatusLabel: String,
            ethicsDossierStatusLabel: String,
            historyActionLabel: String,
            memberStatusLabel: String,
            participationRoleLabel: String,
            projectStatusLabel: String,
            reportStatusLabel: String,
            requestStatusLabel: String,
            canItem: () => false,
            canProject: (proj, action) => Boolean(proj.viewerAuthorization?.allowedActions?.includes(action)),
            getProject: async () => projectRecord,
            listProjectFiles: async () => fileList,
            projectAction: async () => ({}),
            projectCapability: (proj) => proj.viewerAuthorization,
            projectDenial: () => "",
            projectFileUrl: (id) => `/api/v1/files/${id}/download`,
            projectOfficerCandidates: async () => [],
            updateProjectFile: async () => ({}),
            deleteProjectFile: async () => ({}),
            uploadProjectFile: async () => ({})
          };
        }
        throw new Error(`Unexpected import: ${name}`);
      }
    });
    return renderToStaticMarkup(jsxRuntime.jsx(exportsObj.ProjectDetail, { id: projectRecord.id }));
  };

  const baseProject = {
    id: "pj-hist-1",
    code: "DT-2019-01",
    origin: "historical_import",
    historicalYear: 2019,
    proposalId: null,
    title: "Đề tài lịch sử SSR",
    status: "executing",
    startDate: "2019-01-01T00:00:00.000Z",
    endDate: "2019-12-31T00:00:00.000Z",
    scope: {
      summary: "Tóm tắt",
      objectives: "Mục tiêu thử nghiệm",
      approvalDecisionNumber: "99/QĐ",
      acceptanceResult: "Xuất sắc",
      archiveNote: "Tủ A"
    },
    plan: null,
    hostOrganizationUnit: { name: "Khoa CNTT" },
    officer: null,
    members: [],
    milestones: [],
    checkpoints: [],
    reports: [],
    requests: [],
    history: [],
    overdue: false,
    approaching: false,
    nearestDeadline: null,
    viewerAuthorization: {
      contextVersion: { domain: "approved-project", recordId: "pj-hist-1" },
      viewerRelationships: [{ type: "TOPIC_MEMBER" }],
      allowedActions: ["project.read", "project.historical-archive.manage", "project.evidence.contribute"],
      blockedActions: []
    }
  };

  const archiveFiles = [
    { id: "f-arch", fileName: "quyet-dinh-cu.pdf", description: "Bản scan", uploadedById: "u1", filePurpose: "HISTORICAL_ARCHIVE", canEdit: true, canDelete: true },
    { id: "f-ev", fileName: "minh-chung.pdf", description: null, uploadedById: "u1", filePurpose: "PROJECT_CONTRIBUTION", canEdit: false, canDelete: false }
  ];

  const htmlWithManage = renderProjectDetail(baseProject, archiveFiles);
  assert.doesNotMatch(htmlWithManage, /\/proposals\/null/);
  assert.match(htmlWithManage, /Đề tài các năm trước \(năm 2019\)/);
  assert.match(htmlWithManage, /Mục tiêu thử nghiệm/);
  assert.match(htmlWithManage, /Hồ sơ lưu trữ các năm trước/);
  assert.match(htmlWithManage, /Tải lên tệp hồ sơ lưu trữ/);
  assert.match(htmlWithManage, /Sửa mô tả/);
  assert.match(htmlWithManage, /Xoá tệp/);
  const contribSection = htmlWithManage.split("Đóng góp minh chứng")[1] ?? "";
  assert.match(contribSection, /minh-chung\.pdf/);
  assert.doesNotMatch(contribSection, /quyet-dinh-cu\.pdf/);

  const htmlReadOnly = renderProjectDetail(
    {
      ...baseProject,
      viewerAuthorization: {
        ...baseProject.viewerAuthorization,
        allowedActions: ["project.read"]
      }
    },
    [{ ...archiveFiles[0], canEdit: false, canDelete: false }]
  );
  assert.doesNotMatch(htmlReadOnly, /Tải lên tệp hồ sơ lưu trữ/);
  assert.doesNotMatch(htmlReadOnly, /Sửa mô tả/);
  assert.doesNotMatch(htmlReadOnly, /Xoá tệp/);

  const plSource = readFileSync("apps/web/src/components/projects/project-list.tsx", "utf8");
  const plTranspiled = ts.default.transpileModule(plSource, {
    fileName: "project-list.tsx",
    compilerOptions: { module: ts.default.ModuleKind.CommonJS, jsx: ts.default.JsxEmit.ReactJSX }
  }).outputText;

  const renderProjectList = (canImportHistorical, mine = false) => {
    const runner = createHookRunner([[baseProject], [], canImportHistorical, "all", "all", "all", "ready", false, ""]);
    const exportsObj = {};
    vm.default.runInNewContext(plTranspiled, {
      exports: exportsObj,
      Date,
      Intl,
      Promise,
      Object,
      Array,
      Set,
      String,
      Number,
      Error,
      require: (name) => {
        if (name === "react") return runner.hookStub;
        if (name === "react/jsx-runtime") return jsxRuntime;
        if (name === "next/link") return { __esModule: true, default: ({ href, children, ...rest }) => jsxRuntime.jsx("a", { href, ...rest, children }) };
        if (name === "next/navigation") return { useRouter: () => ({ push: () => {} }) };
        if (name === "@/components/ui/section-card") return { SectionCard: ({ title, children }) => jsxRuntime.jsxs("section", { children: [jsxRuntime.jsx("h2", { children: title }), children] }) };
        if (name === "@/lib/i18n") return { useI18n: () => ({ t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => String(v?.[k] ?? "")) }) };
        if (name === "@/lib/projects-api") {
          return {
            createProject: async () => ({}),
            listProjectsWithMeta: async () => ({ projects: [], canImportHistorical }),
            projectStatusLabel: String
          };
        }
        if (name === "@/lib/research-proposals-api") return { loadResearchProposal: async () => ({}), loadResearchProposals: async () => [] };
        throw new Error(`Unexpected import: ${name}`);
      }
    });
    return renderToStaticMarkup(jsxRuntime.jsx(exportsObj.ProjectList, { mine }));
  };

  assert.match(renderProjectList(true, false), /href="\/projects\/import"/);
  assert.doesNotMatch(renderProjectList(false, false), /href="\/projects\/import"/);
  assert.doesNotMatch(renderProjectList(true, true), /href="\/projects\/import"/);
});
