import assert from "node:assert/strict";
import { test } from "node:test";

// Module web chỉ import kiểu nên Node nạp thẳng file .ts; Node cũ không bỏ được kiểu thì bỏ qua.
const skip = !process.features.typescript && "Node này không nạp được TypeScript";
const now = new Date("2026-11-15T06:00:00.000Z");

test("dashboard CV tổng hợp đúng số backend trả, chỉ trong phạm vi", { skip }, async () => {
  const { summarizeManagement } = await import("../apps/web/src/lib/management-dashboard.ts");
  const proposal = (status, extra = {}) => ({ id: `p-${status}-${Math.random()}`, title: status, status, proposalNatureCode: "military", intakePeriodId: "open-1", ...extra });
  const summary = summarizeManagement({
    now,
    proposals: [
      proposal("draft"),
      proposal("submitted", { managementOfficer: { resolved: true, current: { officerUserId: "cv-1", officerDisplayName: "CV Một" } } }),
      proposal("supplement_requested", { proposalNatureCode: "" }),
      // 7 ghế nhưng 1 ghế không chấm: chưa nộp phải là 6 theo backend, không phải 7 - 0.
      proposal("under_review", { reviewWorkflow: { completenessChecked: true, submittedCount: 0, assignmentCount: 7, pendingCount: 6, overdueCount: 2, readyForSynthesis: false } }),
      proposal("approved", { managementOfficer: { resolved: true, current: { officerUserId: "cv-1", officerDisplayName: "CV Một" } }, intakePeriodId: "closed-1", intakePeriodTitle: "Đợt đóng", proposalNatureCode: "civil" })
    ],
    projects: [
      {
        id: "pr-1", title: "Đề tài A", overdue: true, approaching: false, nearestDeadline: "2026-11-10T00:00:00.000Z",
        requests: [
          { id: "rq-1", requestType: "extension", status: "under_staff_review", allowedActions: ["project.request.review"], responseDeadline: "2026-11-14T00:00:00.000Z" },
          { id: "rq-2", requestType: "adjustment", status: "under_staff_review", allowedActions: [] }
        ],
        reports: [{ id: "rp-1", awaitingAction: "officer", allowedActions: ["project.report.review"], responseOverdue: false }],
        ethicsDossier: { id: "ed-1", status: "submitted", version: 1, submittedAt: "2026-11-10T00:00:00.000Z" },
        irbSummary: null,
        viewerAuthorization: { allowedActions: ["irb-council.invite"] }
      },
      {
        id: "pr-2", title: "Đề tài B", overdue: false, approaching: false, nearestDeadline: null,
        requests: [],
        reports: [],
        ethicsDossier: { id: "ed-2", status: "submitted", version: 1, submittedAt: "2026-11-10T00:00:00.000Z" },
        irbSummary: { councilId: "c-2", roundNumber: 1, status: "established", plannedMeetingDate: null, establishedAt: "2026-11-12T00:00:00.000Z", establishmentDecisionNumber: null, finalizedConclusion: { revision: 1, decision: "approved", finalizedAt: "2026-11-13T00:00:00.000Z" }, certificate: null, pendingApproval: null },
        viewerAuthorization: { allowedActions: ["irb-council.submit-certificate"] }
      },
      {
        id: "pr-3", title: "Đề tài C (bổ sung sau kết luận có điều kiện)", overdue: false, approaching: false, nearestDeadline: null,
        requests: [],
        reports: [],
        ethicsDossier: { id: "ed-3", status: "supplement_requested", version: 1, submittedAt: "2026-11-10T00:00:00.000Z" },
        irbSummary: { councilId: "c-3", roundNumber: 1, status: "established", plannedMeetingDate: null, establishedAt: "2026-11-12T00:00:00.000Z", establishmentDecisionNumber: null, finalizedConclusion: { revision: 1, decision: "approved_with_conditions", finalizedAt: "2026-11-13T00:00:00.000Z" }, certificate: null, pendingApproval: null },
        viewerAuthorization: { allowedActions: [] }
      },
      {
        id: "pr-4", title: "Đề tài D (đã cấp giấy)", overdue: false, approaching: false, nearestDeadline: null,
        requests: [],
        reports: [],
        ethicsDossier: { id: "ed-4", status: "submitted", version: 1, submittedAt: "2026-11-10T00:00:00.000Z" },
        irbSummary: { councilId: "c-4", roundNumber: 1, status: "established", plannedMeetingDate: null, establishedAt: "2026-11-12T00:00:00.000Z", establishmentDecisionNumber: "QĐ-01", finalizedConclusion: { revision: 1, decision: "approved", finalizedAt: "2026-11-13T00:00:00.000Z" }, certificate: { id: "cert-4", certificateNumber: "IRB-DOCMANS-2026-001", issuedAt: "2026-11-14T00:00:00.000Z", validFrom: "2026-11-14T00:00:00.000Z", validUntil: "2027-11-14T00:00:00.000Z" }, pendingApproval: null },
        viewerAuthorization: { allowedActions: [] }
      }
    ],
    intakePeriods: [
      { id: "open-1", title: "Đợt mở", status: "open", startsAt: "2026-11-01T00:00:00.000Z", endsAt: "2026-11-21T00:00:00.000Z", capabilities: { canOpen: false } },
      { id: "closed-1", title: "Đợt đóng", status: "closed", startsAt: "2026-01-01T00:00:00.000Z", endsAt: "2026-02-01T00:00:00.000Z", capabilities: {} }
    ]
  });

  assert.equal(summary.total, 4, "hồ sơ nháp không tính");
  assert.deepEqual(summary.phases.map((phase) => phase.count), [2, 1, 0, 1, 0]);
  assert.deepEqual(summary.natures, [{ code: "military", count: 2 }, { code: "", count: 1 }, { code: "civil", count: 1 }]);
  assert.deepEqual(summary.byIntake.map((row) => [row.title, row.count]), [["Đợt không xác định", 3], ["Đợt đóng", 1]]);
  // Đang xử lý = chưa có kết quả duyệt; hồ sơ chưa có CV gom vào nhóm riêng.
  assert.deepEqual(summary.officers.map((row) => [row.name, row.inProgress, row.total]), [["Chưa có CV phụ trách", 2, 2], ["CV Một", 1, 2]]);
  assert.equal(summary.unassigned, 2);
  assert.equal(summary.pendingReviews, 6);
  assert.equal(summary.overdueReviews, 2);
  // Chỉ là việc của CV khi backend cho phép hành động.
  assert.deepEqual(summary.projectTasks.map((task) => [task.key, task.waiting, task.overdue, task.href, task.action]), [
    ["request-rq-1", "Xem xét đề nghị gia hạn", true, undefined, undefined],
    ["report-rp-1", "Xem xét báo cáo tiến độ", false, undefined, undefined],
    ["irb-form-pr-1", "Lập thành phần hội đồng IRB", false, "/projects/pr-1/irb-council", "Mở hội đồng IRB"],
    ["irb-cert-pr-2", "Trình cấp Giấy chứng nhận IRB", false, "/projects/pr-2/irb-council", "Mở hội đồng IRB"]
  ]);
  assert.deepEqual(summary.irb, { pendingFormation: 1, inProgress: 1, certified: 1, supplementRequested: 1 });
  assert.equal(summary.intakes.length, 1);
  assert.equal(summary.intakes[0].daysLeft, 6);
  assert.equal(summary.intakes[0].proposals, 3);
  assert.ok(Math.abs(summary.intakes[0].elapsed - 0.7125) < 1e-9);
  assert.deepEqual([summary.projects.total, summary.projects.overdue], [4, 1]);

  // Kiểm chứng helper approvalSubmissionHref & WorkspaceHome IRB items (Story 22.7 [P8], [P18])
  const { readFile } = await import("node:fs/promises");
  const ts = await import("typescript");
  const vm = await import("node:vm");
  const apiSource = await readFile(new URL("../apps/web/src/lib/approval-routing-api.ts", import.meta.url), "utf8");
  const apiTranspiled = ts.default.transpileModule(apiSource, { compilerOptions: { module: ts.default.ModuleKind.CommonJS } }).outputText;
  const apiExports = {};
  vm.default.runInNewContext(apiTranspiled, {
    exports: apiExports,
    require: (name) => {
      if (name === "@/lib/csrf") return { apiFetch: async () => ({}) };
      if (name === "@/lib/session") return { getApiBaseUrl: () => "" };
      throw new Error(`Unexpected import: ${name}`);
    }
  });
  assert.equal(apiExports.approvalSubmissionHref({ kind: "IRB_COUNCIL", subjectType: "project", subjectId: "p-1" }), "/projects/p-1/irb-council");
  assert.equal(apiExports.approvalSubmissionHref({ kind: "IRB_CERTIFICATE", subjectType: "project", subjectId: "p-1" }), "/projects/p-1/irb-council");
  assert.equal(apiExports.approvalSubmissionHref({ kind: "ACCEPTANCE_COUNCIL", subjectType: "project", subjectId: "p-1" }), "/projects/p-1/acceptance-council");
  assert.equal(apiExports.approvalSubmissionHref({ kind: "DECISION_PACKAGE", subjectType: "proposal", subjectId: "pr-9" }), "/proposals/pr-9");

  // Kiểm chứng logic WorkspaceHome, ManagementDashboardPanel và ProjectDetail (Story 22.7 [P8], [P18], [R9], [R10], [R12])
  const react = await import("react");
  const jsxRuntime = await import("react/jsx-runtime");
  const { renderToStaticMarkup } = await import("react-dom/server");

  const createCursorHookRunner = (initialOverrides = []) => {
    const states = [];
    const effects = [];
    let stateIdx = 0;
    let refIdx = 0;
    const refs = [];
    const hookStub = {
      ...react,
      useCallback: (fn) => fn,
      useMemo: (fn) => fn(),
      useRef: (init) => {
        const idx = refIdx++;
        if (!(idx in refs)) refs[idx] = { current: init };
        return refs[idx];
      },
      useState: (init) => {
        const idx = stateIdx++;
        if (!(idx in states)) states[idx] = initialOverrides[idx] !== undefined ? initialOverrides[idx] : (typeof init === "function" ? init() : init);
        const setter = (next) => {
          states[idx] = typeof next === "function" ? next(states[idx]) : next;
        };
        return [states[idx], setter];
      },
      useEffect: (fn) => {
        effects.push(fn);
      }
    };
    const resetCursors = () => {
      stateIdx = 0;
      refIdx = 0;
    };
    const flush = async () => {
      for (let round = 0; round < 3; round++) {
        while (effects.length) {
          const fn = effects.shift();
          fn();
        }
        for (let t = 0; t < 8; t++) await Promise.resolve();
      }
    };
    return { hookStub, resetCursors, flush, getState: (idx) => states[idx] };
  };

  const whRunner = createCursorHookRunner();
  const whSource = await readFile(new URL("../apps/web/src/components/layout/workspace-home.tsx", import.meta.url), "utf8");
  const whTranspiled = ts.default.transpileModule(whSource, {
    fileName: "workspace-home.tsx",
    compilerOptions: { module: ts.default.ModuleKind.CommonJS, jsx: ts.default.JsxEmit.ReactJSX }
  }).outputText;
  const whExports = {};
  const todayUtcMidnight = new Date().toISOString().slice(0, 10) + "T00:00:00.000Z";
  const overdueUtcMidnight = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10) + "T00:00:00.000Z";
  vm.default.runInNewContext(whTranspiled, {
    exports: whExports,
    Date,
    Intl,
    Promise,
    Object,
    Array,
    String,
    Number,
    require: (name) => {
      if (name === "react") return whRunner.hookStub;
      if (name === "react/jsx-runtime") return jsxRuntime;
      if (name === "next/link") return { __esModule: true, default: ({ href, children, ...rest }) => jsxRuntime.jsx("a", { href, ...rest, children }) };
      if (name === "@/lib/i18n") return { useI18n: () => ({ lang: "vi", t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => String(v?.[k] ?? "")) }) };
      if (name === "@/components/layout/notification-bell") return { NotificationItem: () => null, useOpenNotification: () => () => {} };
      if (name === "@/components/auth/session-provider") return { useSession: () => ({ account: { displayName: "Tester", systemRoleLabel: "Giám đốc" } }) };
      if (name === "@/components/ui/empty-state") return { EmptyState: () => null };
      if (name === "@/components/ui/page-header") return { PageHeader: () => null };
      if (name === "@/components/ui/section-card") return { SectionCard: ({ children }) => jsxRuntime.jsx("section", { children }) };
      if (name === "@/lib/approval-routing-api") {
        return {
          approvalSubmissionHref: apiExports.approvalSubmissionHref,
          loadApprovalQueue: async () => ({
            submissions: [
              { id: "sub-irb", kind: "IRB_COUNCIL", kindLabel: "Thành lập hội đồng IRB", subjectType: "project", subjectId: "pj-1", title: "Tờ trình IRB pj-1", stageLabel: "Chờ Ban giám đốc ký", submittedByName: "CV A", actions: { advance: false, return: false, sign: true } },
              { id: "sub-pkg", kind: "DECISION_PACKAGE", kindLabel: "Phê duyệt đề tài", subjectType: "proposal", subjectId: "pp-1", title: "Tờ trình ĐX pp-1", stageLabel: "Chờ Ban giám đốc ký", submittedByName: "CV A", actions: { advance: false, return: false, sign: true } }
            ]
          })
        };
      }
      if (name === "@/lib/irb-council-api") {
        return {
          listMyIrbSeats: async () => [
            { memberId: "m-1", councilId: "c-1", roundNumber: 1, councilStatus: "draft", projectId: "pj-1", projectCode: "PJ-1", projectTitle: "Đề tài IRB", projectStatus: null, councilRole: "reviewer", councilRoleLabel: "Phản biện", invitationStatus: "invited", canRespond: true, invitedAt: "2026-11-01T00:00:00.000Z", plannedMeetingDate: null, establishedAt: null, myReviewStatus: null, latestConclusionStatus: null, reviewsLocked: false, hasCertificate: false },
            { memberId: "m-2", councilId: "c-2", roundNumber: 1, councilStatus: "established", projectId: "pj-2", projectCode: "PJ-2", projectTitle: "Đề tài rev 2 draft", projectStatus: "executing", councilRole: "council_chair", councilRoleLabel: "Chủ tịch", invitationStatus: "accepted", canRespond: false, invitedAt: "2026-11-01T00:00:00.000Z", plannedMeetingDate: null, establishedAt: "2026-11-02T00:00:00.000Z", myReviewStatus: "pending", latestConclusionStatus: "draft", reviewsLocked: true, hasCertificate: false },
            { memberId: "m-3", councilId: "c-3", roundNumber: 1, councilStatus: "draft", projectId: "pj-3", projectCode: "PJ-3", projectTitle: "Lời mời chưa mở", projectStatus: null, councilRole: "committee_member", councilRoleLabel: "Ủy viên", invitationStatus: "invited", canRespond: false, invitedAt: "2026-11-01T00:00:00.000Z", plannedMeetingDate: null, establishedAt: null, myReviewStatus: null, latestConclusionStatus: null, reviewsLocked: false, hasCertificate: false }
          ]
        };
      }
      if (name === "@/lib/notifications-api") return { loadNotifications: async () => ({ notifications: [] }) };
      if (name === "@/lib/projects-api") {
        return {
          listProjects: async () => [
            {
              id: "pj-1", title: "Đề tài trễ mốc + IRB", overdue: true, approaching: false, nearestDeadline: "2026-11-10T00:00:00.000Z",
              reports: [],
              ethicsDossier: { id: "ed-wh", status: "supplement_requested", version: 1, submittedAt: null, supplementDeadline: todayUtcMidnight },
              viewerAuthorization: { viewerRelationships: [{ type: "TOPIC_PI", status: "ACTIVE" }], allowedActions: ["ethics-dossier.submit"] }
            },
            {
              id: "pj-late", title: "Đề tài quá hạn bổ sung", overdue: false, approaching: false, nearestDeadline: null,
              reports: [],
              ethicsDossier: { id: "ed-wh2", status: "supplement_requested", version: 1, submittedAt: null, supplementDeadline: overdueUtcMidnight },
              viewerAuthorization: { viewerRelationships: [{ type: "TOPIC_PI", status: "ACTIVE" }], allowedActions: ["ethics-dossier.submit"] }
            }
          ]
        };
      }
      if (name === "@/lib/proposal-next-step") return { proposalNextStep: () => null };
      if (name === "@/lib/proposal-evaluations-api") return { loadMyReviewAssignments: async () => [] };
      if (name === "@/lib/registration-api") return { listRegistrationRequests: async () => ({ requests: [] }) };
      if (name === "@/lib/research-proposals-api") {
        return {
          loadDecisionQueue: async () => [{ id: "pp-1", code: "DX-1", title: "Đề xuất 1", status: "ready_for_approval", statusLabel: "Chờ phê duyệt" }],
          loadResearchProposals: async () => []
        };
      }
      throw new Error(`Unexpected import: ${name}`);
    }
  });
  renderToStaticMarkup(jsxRuntime.jsx(whExports.WorkspaceHome, {}));
  await whRunner.flush();
  const whData = whRunner.getState(0);
  assert.ok(whData, "WorkspaceHome loaded state");
  const keys = whData.items.map((row) => row.key);
  assert.ok(keys.includes("submission-sub-irb"), "Giữ IRB_COUNCIL dù cùng project có project-pj-1");
  assert.equal(keys.includes("submission-sub-pkg"), false, "Loại DECISION_PACKAGE trùng proposal-pp-1");
  assert.ok(keys.includes("irb-invite-m-1"), "Giữ ghế invited có canRespond=true");
  assert.equal(keys.includes("irb-invite-m-3"), false, "Loại ghế invited có canRespond=false");
  assert.equal(keys.includes("irb-review-m-2"), false, "reviewsLocked=true không tạo việc Gửi nhận xét");
  const supItem = whData.items.find((row) => row.key === "ethics-supplement-pj-1");
  const supLateItem = whData.items.find((row) => row.key === "ethics-supplement-pj-late");
  assert.equal(supItem?.overdue, false, "Hạn bổ sung đúng ngày UTC hôm nay chưa bị tính quá hạn sớm");
  assert.equal(supLateItem?.overdue, true, "Hạn bổ sung đã qua hết ngày UTC phải đánh dấu quá hạn");

  // [R9] ManagementDashboardPanel lọc đúng canRespond=false & reviewsLocked=true, không tăng actionCount
  const mdRunner = createCursorHookRunner();
  const mdSource = await readFile(new URL("../apps/web/src/components/research-proposals/management-dashboard-panel.tsx", import.meta.url), "utf8");
  const mdTranspiled = ts.default.transpileModule(mdSource, {
    fileName: "management-dashboard-panel.tsx",
    compilerOptions: { module: ts.default.ModuleKind.CommonJS, jsx: ts.default.JsxEmit.ReactJSX }
  }).outputText;
  const mdExports = {};
  vm.default.runInNewContext(mdTranspiled, {
    exports: mdExports,
    Date,
    Intl,
    Promise,
    Object,
    Array,
    Map,
    Math,
    Number,
    String,
    require: (name) => {
      if (name === "react") return mdRunner.hookStub;
      if (name === "react/jsx-runtime") return jsxRuntime;
      if (name === "next/link") return { __esModule: true, default: ({ href, children, ...rest }) => jsxRuntime.jsx("a", { href, ...rest, children }) };
      if (name === "lucide-react") return new Proxy({}, { get: () => () => null });
      if (name === "@/lib/i18n") return { useI18n: () => ({ t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => String(v?.[k] ?? "")) }) };
      if (name === "@/components/auth/session-provider") return { useSession: () => ({ account: { systemRole: "RESEARCH_MANAGEMENT_HEAD", systemRoleLabel: "Trưởng phòng" } }) };
      if (name === "@/components/ui/breadcrumb") return { Breadcrumb: () => null };
      if (name === "@/components/ui/empty-state") return { EmptyState: () => null };
      if (name === "@/components/ui/page-header") return { PageHeader: () => null };
      if (name === "@/components/ui/section-card") return { SectionCard: ({ children }) => jsxRuntime.jsx("section", { children }) };
      if (name === "@/components/ui/ops-dash") return { RankedBars: () => null, dateTime: new Intl.DateTimeFormat("vi-VN"), fullDate: new Intl.DateTimeFormat("vi-VN"), number: new Intl.NumberFormat("vi-VN") };
      if (name === "@/lib/approval-routing-api") return { approvalSubmissionHref: apiExports.approvalSubmissionHref, loadApprovalQueue: async () => ({ submissions: [], pendingByStage: {} }) };
      if (name === "@/lib/irb-council-api") {
        return {
          listMyIrbSeats: async () => [
            { memberId: "md-1", councilId: "c-1", roundNumber: 1, councilStatus: "draft", projectId: "pj-1", projectCode: "PJ-1", projectTitle: "Lời mời hợp lệ MD", projectStatus: null, councilRole: "reviewer", councilRoleLabel: "Phản biện", invitationStatus: "invited", canRespond: true, invitedAt: "2026-11-01T00:00:00.000Z", plannedMeetingDate: null, establishedAt: null, myReviewStatus: null, latestConclusionStatus: null, reviewsLocked: false, hasCertificate: false },
            { memberId: "md-2", councilId: "c-2", roundNumber: 1, councilStatus: "draft", projectId: "pj-2", projectCode: "PJ-2", projectTitle: "Lời mời khóa MD", projectStatus: null, councilRole: "committee_member", councilRoleLabel: "Ủy viên", invitationStatus: "invited", canRespond: false, invitedAt: "2026-11-01T00:00:00.000Z", plannedMeetingDate: null, establishedAt: null, myReviewStatus: null, latestConclusionStatus: null, reviewsLocked: false, hasCertificate: false },
            { memberId: "md-3", councilId: "c-3", roundNumber: 1, councilStatus: "established", projectId: "pj-3", projectCode: "PJ-3", projectTitle: "Nhận xét đã khóa MD", projectStatus: "executing", councilRole: "council_chair", councilRoleLabel: "Chủ tịch", invitationStatus: "accepted", canRespond: false, invitedAt: "2026-11-01T00:00:00.000Z", plannedMeetingDate: null, establishedAt: "2026-11-02T00:00:00.000Z", myReviewStatus: "pending", latestConclusionStatus: "draft", reviewsLocked: true, hasCertificate: false }
          ]
        };
      }
      if (name === "@/lib/management-dashboard") return { summarizeManagement };
      if (name === "@/lib/projects-api") return { listProjects: async () => [] };
      if (name === "@/lib/proposal-intake-periods-api") return { loadProposalIntakePeriods: async () => [] };
      if (name === "@/lib/proposal-next-step") return { proposalNextStep: () => null };
      if (name === "@/lib/registration-api") return { listRegistrationRequests: async () => ({ requests: [] }) };
      if (name === "@/lib/research-proposals-api") return { loadProposalCatalogs: async () => [], loadResearchProposals: async () => [] };
      throw new Error(`Unexpected import: ${name}`);
    }
  });
  renderToStaticMarkup(jsxRuntime.jsx(mdExports.ManagementDashboardPanel, { variant: "lead" }));
  await mdRunner.flush();
  mdRunner.resetCursors();
  const mdHtml = renderToStaticMarkup(jsxRuntime.jsx(mdExports.ManagementDashboardPanel, { variant: "lead" }));
  assert.match(mdHtml, /Lời mời hợp lệ MD/);
  assert.doesNotMatch(mdHtml, /Lời mời khóa MD/);
  assert.doesNotMatch(mdHtml, /Nhận xét đã khóa MD/);
  assert.match(mdHtml, /<dt>Việc chờ bạn xử lý<\/dt><dd>1<\/dd>/);

  // [R10] & [R12] SSR render ProjectDetail kiểm tra 3 trạng thái thẻ IRB
  const pdSource = await readFile(new URL("../apps/web/src/components/projects/project-detail.tsx", import.meta.url), "utf8");
  const pdTranspiled = ts.default.transpileModule(pdSource, {
    fileName: "project-detail.tsx",
    compilerOptions: { module: ts.default.ModuleKind.CommonJS, jsx: ts.default.JsxEmit.ReactJSX }
  }).outputText;
  const renderProjectDetailHtml = (projectRecord) => {
    const pdRunner = createCursorHookRunner([projectRecord, false]);
    const pdExports = {};
    vm.default.runInNewContext(pdTranspiled, {
      exports: pdExports,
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
        if (name === "react") return pdRunner.hookStub;
        if (name === "react/jsx-runtime") return jsxRuntime;
        if (name === "next/link") return { __esModule: true, default: ({ href, children, ...rest }) => jsxRuntime.jsx("a", { href, ...rest, children }) };
        if (name === "@/components/approvals/routing-status") return { RoutingStatus: () => null };
        if (name === "@/components/documents/related-documents-section") return { RelatedDocumentsSection: () => null };
        if (name === "@/components/projects/project-funding-section") return { ProjectFundingSection: () => null };
        if (name === "@/components/projects/project-plan-section") return { ProjectPlanSection: () => null };
        if (name === "@/components/ui/section-card") return { SectionCard: ({ title, children }) => jsxRuntime.jsxs("section", { children: [jsxRuntime.jsx("h2", { children: title }), children] }) };
        if (name === "@/lib/i18n") return { useI18n: () => ({ t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => String(v?.[k] ?? "")) }) };
        if (name === "@/lib/irb-council-api") {
          return {
            IRB_COUNCIL_STATUS_LABELS: { draft: "Đang lập thành phần", established: "Đã thành lập" },
            IRB_RECOMMENDATION_LABELS: { approved: "Đồng ý thông qua", rejected: "Không thông qua" }
          };
        }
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
            listProjectFiles: async () => [],
            projectAction: async () => ({}),
            projectCapability: (proj) => proj.viewerAuthorization,
            projectDenial: () => "",
            projectFileUrl: (id) => id,
            projectOfficerCandidates: async () => [],
            uploadProjectFile: async () => ({})
          };
        }
        throw new Error(`Unexpected import: ${name}`);
      }
    });
    return renderToStaticMarkup(jsxRuntime.jsx(pdExports.ProjectDetail, { id: projectRecord.id }));
  };
  const baseProjectRecord = {
    id: "pj-pd-1",
    proposalId: "pp-pd-1",
    title: "Đề tài kiểm thử IRB UI",
    status: "executing",
    scope: {},
    members: [],
    milestones: [],
    checkpoints: [],
    reports: [],
    requests: [],
    history: [],
    viewerAuthorization: { viewerRelationships: [], allowedActions: ["project.read", "ethics-dossier.read", "irb-council.read"] }
  };
  // 1) Vòng 1 chốt rejected + irbRejection vòng 1: không lặp dòng "Kết luận đã chốt:"
  const pdRejectedR1 = renderProjectDetailHtml({
    ...baseProjectRecord,
    irbSummary: { councilId: "c1", roundNumber: 1, status: "established", finalizedConclusion: { revision: 1, decision: "rejected", finalizedAt: "2026-11-12T00:00:00.000Z" }, certificate: null, pendingApproval: null },
    irbRejection: { conclusionId: "con1", roundNumber: 1, dossierVersion: 1, reason: "Thiếu quy trình bảo mật", supplementDeadline: "2026-12-30T00:00:00.000Z" }
  });
  assert.match(pdRejectedR1, /Kết luận IRB vòng 1: Không thông qua/);
  assert.doesNotMatch(pdRejectedR1, /Kết luận đã chốt:/);
  // 2) Vòng 2 chốt approved + vẫn còn irbRejection vòng 1: hiển thị cả hai
  const pdApprovedR2 = renderProjectDetailHtml({
    ...baseProjectRecord,
    irbSummary: { councilId: "c2", roundNumber: 2, status: "established", finalizedConclusion: { revision: 1, decision: "approved", finalizedAt: "2026-11-20T00:00:00.000Z" }, certificate: null, pendingApproval: null },
    irbRejection: { conclusionId: "con1", roundNumber: 1, dossierVersion: 1, reason: "Thiếu quy trình bảo mật", supplementDeadline: "2026-12-30T00:00:00.000Z" }
  });
  assert.match(pdApprovedR2, /Kết luận đã chốt:/);
  assert.match(pdApprovedR2, /Đồng ý thông qua/);
  assert.match(pdApprovedR2, /Kết luận IRB vòng 1: Không thông qua/);
  // 3) supplement_requested khi chưa có hội đồng IRB: hiển thị đúng câu yêu cầu bổ sung
  const pdSupplementPreCouncil = renderProjectDetailHtml({
    ...baseProjectRecord,
    ethicsDossier: { id: "ed-1", status: "supplement_requested", version: 1, submittedAt: "2026-11-01T00:00:00.000Z", supplementDeadline: "2026-12-20T00:00:00.000Z" },
    irbSummary: null,
    irbRejection: null
  });
  assert.match(pdSupplementPreCouncil, /Hồ sơ y đức đang yêu cầu bổ sung trước khi lập hội đồng IRB\./);
  assert.doesNotMatch(pdSupplementPreCouncil, /Hồ sơ y đức đã nộp; chưa lập hội đồng IRB cho vòng hiện tại\./);
});
