import "dotenv/config";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import { ConflictException } from "@nestjs/common";
import {
  allocateIrbCertificateNumber,
  allocateLiquidationNumber,
  allocateProposalCode,
  formatAcademicTitleFromProfile,
  formatIrbCertificateNumber,
  formatProposalCode,
  nextDocumentSequence,
  resolveDecisionNumber
} from "../dist/apps/api/proposals-shared/document-number.js";
import { PrismaService } from "../dist/apps/api/infrastructure/prisma/prisma.service.js";
import { createMigratedDatabase } from "./helpers/disposable-database.mjs";

function compileTsModule(source, filename, mocks) {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  });
  const mod = { exports: {} };
  const fn = vm.runInThisContext(`(function(exports, require, module) { ${outputText}\n})`, { filename });
  fn(mod.exports, (spec) => {
    if (spec in mocks) return mocks[spec];
    throw new Error(`Unexpected import ${spec} in ${filename}`);
  }, mod);
  return mod.exports;
}

describe("Automatic document numbering", () => {
  it("formats and allocates sequential proposal codes, decision numbers, and liquidation numbers with duplicate checks", async () => {
    const previous = process.env.INSTITUTION_SHORT_NAME;
    delete process.env.INSTITUTION_SHORT_NAME;
    try {
      assert.equal(formatProposalCode(2026, "KHTH", 7), "2026-KHTH-007");

      const counters = new Map();
      const takenDecisions = new Set(["001/QĐ-DOCMANS/2026", "105/QĐ-DOCMANS"]);
      const takenProposals = new Set(["2026-KHTH-001"]);
      const takenLiquidations = new Set();
      const takenCertificates = new Set(["IRB-DOCMANS-2026-001"]);

      const tx = {
        $queryRaw: async (_strings, ...values) => {
          const key = `${values[0]}:${values[1]}`;
          const next = (counters.get(key) ?? 0) + 1;
          counters.set(key, next);
          return [{ value: next }];
        },
        researchProposal: {
          findFirst: async ({ where }) => (takenProposals.has(where.code) ? { id: "existing" } : null)
        },
        proposalDecision: {
          findFirst: async ({ where }) => (takenDecisions.has(where.decisionNumber) ? { id: "d1" } : null)
        },
        approvalSubmission: {
          findFirst: async ({ where }) => (where?.decisionNumber === "IRB-DOCMANS-2026-002" ? { id: "a1" } : null)
        },
        projectLiquidation: {
          findFirst: async ({ where }) => (takenLiquidations.has(where.liquidationNumber) ? { id: "l1" } : null)
        },
        irbCertificate: {
          findFirst: async ({ where }) => (takenCertificates.has(where.certificateNumber) ? { id: "c1" } : null)
        }
      };

      // Skips existing 2026-KHTH-001 and returns 002
      assert.equal(await allocateProposalCode(tx, "KHTH", new Date("2026-05-01T00:00:00Z")), "2026-KHTH-002");

      // Skips taken 001/QĐ-DOCMANS/2026 and returns 002/QĐ-DOCMANS/2026
      assert.equal(await resolveDecisionNumber(tx, { year: 2026 }), "002/QĐ-DOCMANS/2026");

      // Duplicate manual decision number rejects with 409 DECISION_NUMBER_TAKEN
      await assert.rejects(
        () => resolveDecisionNumber(tx, { requested: "105/QĐ-DOCMANS", year: 2026 }),
        (err) => err instanceof ConflictException && err.getResponse().code === "DECISION_NUMBER_TAKEN"
      );

      // Explicit unused number is preserved without advancing counter
      assert.equal(await resolveDecisionNumber(tx, { requested: " 208/QĐ-DOCMANS ", year: 2026 }), "208/QĐ-DOCMANS");

      assert.equal(await allocateLiquidationNumber(tx, 2026), "1/BBTL-DOCMANS/2026");
      assert.equal(formatIrbCertificateNumber(2026, 3), "IRB-DOCMANS-2026-003");
      assert.equal(await allocateIrbCertificateNumber(tx, 2026), "IRB-DOCMANS-2026-003");
      assert.equal(
        formatAcademicTitleFromProfile({
          academicRankCatalogItem: { code: "associate-professor", name: "PGS" },
          academicDegreeCatalogItem: { code: "doctor", name: "TS" }
        }),
        "PGS. TS."
      );
    } finally {
      if (previous === undefined) delete process.env.INSTITUTION_SHORT_NAME;
      else process.env.INSTITUTION_SHORT_NAME = previous;
    }
  });

  it("uses INSTITUTION_SHORT_NAME as the document number suffix", async () => {
    const previous = process.env.INSTITUTION_SHORT_NAME;
    process.env.INSTITUTION_SHORT_NAME = "DHX";
    try {
      const tx = { $queryRaw: async () => [{ value: 7 }] };
      assert.equal(await resolveDecisionNumber(tx, { year: 2027 }), "007/QĐ-DHX/2027");
      assert.equal(await allocateLiquidationNumber(tx, 2027), "7/BBTL-DHX/2027");
      assert.equal(await allocateIrbCertificateNumber(tx, 2027), "IRB-DHX-2027-007");
    } finally {
      if (previous === undefined) delete process.env.INSTITUTION_SHORT_NAME;
      else process.env.INSTITUTION_SHORT_NAME = previous;
    }
  });

  it("atomically increments PostgreSQL document_number_counters under concurrent calls", async () => {
    const prevUrl = process.env.DATABASE_URL;
    const prevShort = process.env.INSTITUTION_SHORT_NAME;
    delete process.env.INSTITUTION_SHORT_NAME;
    const database = await createMigratedDatabase("doc_counters");
    process.env.DATABASE_URL = database.url;
    const prisma = new PrismaService();
    try {
      const results = await Promise.all(
        Array.from({ length: 6 }, () => prisma.$transaction((tx) => nextDocumentSequence(tx, "qd-hvqy", 2026)))
      );
      assert.deepEqual([...results].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);
      const certNumbers = await Promise.all(
        Array.from({ length: 4 }, () => prisma.$transaction((tx) => allocateIrbCertificateNumber(tx, 2026)))
      );
      assert.deepEqual(
        [...certNumbers].sort(),
        ["IRB-DOCMANS-2026-001", "IRB-DOCMANS-2026-002", "IRB-DOCMANS-2026-003", "IRB-DOCMANS-2026-004"]
      );
    } finally {
      await prisma.$disconnect();
      process.env.DATABASE_URL = prevUrl;
      if (prevShort === undefined) delete process.env.INSTITUTION_SHORT_NAME;
      else process.env.INSTITUTION_SHORT_NAME = prevShort;
      await database.drop();
    }
  });
});

describe("Official decision document templates (QĐ 1273, QĐ 4626, TT 14/2022/TT-BQP)", () => {
  it("renders valid, XSS-safe official HTML with KT. GIÁM ĐỐC for PGĐ-KH, TT 14/2022/TT-BQP, and blank unsigned placeholders", async () => {
    const [instSrc, docSrc, tplSrc, clsSrc, vndSrc] = await Promise.all([
      readFile("apps/web/src/lib/institution.ts", "utf8"),
      readFile("apps/web/src/lib/decision-document.ts", "utf8"),
      readFile("apps/web/src/lib/decision-templates.ts", "utf8"),
      readFile("apps/web/src/lib/proposal-classification.ts", "utf8"),
      readFile("apps/web/src/lib/vietnamese-currency.ts", "utf8")
    ]);

    const instMod = compileTsModule(instSrc, "institution.ts", {});
    const docMod = compileTsModule(docSrc, "decision-document.ts", { "@/lib/institution": instMod });
    const clsMod = compileTsModule(clsSrc, "proposal-classification.ts", {});
    const vndMod = compileTsModule(vndSrc, "vietnamese-currency.ts", {});
    const tplMod = compileTsModule(tplSrc, "decision-templates.ts", {
      "@/lib/decision-document": docMod,
      "@/lib/institution": instMod,
      "@/lib/proposal-classification": clsMod,
      "@/lib/vietnamese-currency": vndMod
    });

    const councilHtml = docMod.buildDecisionHtml(
      tplMod.councilDecisionDocument({
        code: "2026-KHTH-001",
        title: "Nghiên cứu <script>alert(1)</script> y học",
        ownerDisplayName: "Thượng tá, TS. Phạm Văn Dũng",
        hostOrganizationUnitName: "Khoa Toán - Tin học",
        proposalTypeCode: "academy-level",
        councilMetadata: {
          decisionNumber: "1273/QĐ-DOCMANS",
          decidedAt: "2026-05-15T03:00:00.000Z",
          decidedByName: "Thiếu tướng, PGS. TS. Lê Quang Khải",
          decidedByRole: "SCIENCE_DEPUTY_DIRECTOR",
          members: [
            { displayName: "GS. TS. Trần A", assignmentRole: "council_chair", academicTitle: "GS. TS.", unit: "Bộ môn Nội" },
            { displayName: "TS. Nguyễn B", assignmentRole: "council_secretary", unit: "Phòng KHQS" }
          ]
        }
      })
    );

    assert.match(councilHtml, /1273\/QĐ-DOCMANS/);
    assert.match(councilHtml, /Thông tư 14\/2022\/TT-BQP/);
    assert.match(councilHtml, /KT\. GIÁM ĐỐC/);
    assert.match(councilHtml, /PHÓ GIÁM ĐỐC/);
    assert.match(councilHtml, /Thiếu tướng Lê Quang Khải/);
    assert.doesNotMatch(councilHtml, /<script>/);
    assert.match(councilHtml, /&lt;script&gt;/);
    assert.doesNotMatch(councilHtml, /57\/2021/);

    const approvalDraftHtml = docMod.buildDecisionHtml(
      tplMod.approvalDecisionDocument({
        code: "2026-KHTH-002",
        title: "Đề tài cấp Học viện",
        ownerDisplayName: "TS. Nguyễn Văn A",
        hostOrganizationUnitName: "Viện Nghiên cứu Y học quân sự",
        budgetMetadata: { approvedAmount: 150_000_000 },
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        decisions: []
      })
    );
    assert.match(approvalDraftHtml, /Số:.*\/QĐ-DOCMANS/);
    assert.match(approvalDraftHtml, /150\.000\.000 đồng/);
    assert.match(approvalDraftHtml, /Thông tư 14\/2022\/TT-BQP/);

    const acceptanceHtml = docMod.buildDecisionHtml(
      tplMod.acceptanceCouncilDecisionDocument({
        project: { code: "2026-KHTH-003", title: "Đề tài nghiệm thu", piName: "TS. Lê C", unitName: "Khoa Ngoại" },
        decisionNumber: "4626/QĐ-DOCMANS",
        decidedAt: "2026-11-20T00:00:00Z",
        decidedByName: "Trung tướng Nguyễn Văn Bảo",
        decidedByRole: "LEADERSHIP_APPROVAL_AUTHORITY",
        members: [{ displayName: "PGS. TS. Hoàng D", councilRole: "council_chair", unit: "DocManS Research Institute" }],
        products: [{ title: "Quy trình chẩn đoán", type: "Quy trình", description: "Đạt chuẩn" }]
      })
    );
    assert.match(acceptanceHtml, /4626\/QĐ-DOCMANS/);
    assert.match(acceptanceHtml, /Phụ lục I/);
    assert.match(acceptanceHtml, /Phụ lục II/);
    assert.match(acceptanceHtml, /Quy trình chẩn đoán/);

    const panelHtml = docMod.buildDecisionHtml(
      tplMod.productPanelDecisionDocument({
        project: { code: "2026-KHTH-003", title: "Đề tài nghiệm thu", piName: "TS. Lê C", unitName: "Khoa Ngoại" },
        products: [{ title: "Phần mềm xử lý ảnh", productForm: 1, requirements: "Độ chính xác cao" }],
        members: [{ fullName: "TS. Đỗ E", academicTitle: "TS.", unit: "Khoa CNTT", role: "LEADER" }]
      })
    );
    assert.match(panelHtml, /Tổ thẩm định, đánh giá sản phẩm KH&amp;CN/);
    assert.match(panelHtml, /Tổ trưởng/);

    const irbCertHtml = tplMod.buildIrbCertificateHtml({
      certificateNumber: "IRB-DOCMANS-2026-001",
      project: {
        code: "2026-KHTH-004",
        title: "Nghiên cứu <img src=x onerror=alert(1)> lâm sàng",
        piName: "Thượng tá, TS. Phạm Văn Dũng",
        unitName: "Khoa Nội"
      },
      establishmentDecisionNumber: "001/QĐ-DOCMANS/2026",
      dossierVersion: 1,
      researchSubjects: "Bệnh nhân điều trị nội trú",
      riskLevelLabel: "Tối thiểu",
      meetingDate: "2026-12-20",
      decisionLabel: "Đồng ý thông qua",
      summaryComment: "Đảm bảo an toàn và quyền riêng tư đối tượng.",
      issuedAt: "2026-12-22T03:00:00.000Z",
      validFrom: "2026-12-22T03:00:00.000Z",
      validUntil: "2028-12-31T00:00:00.000Z",
      issuedByName: "Thiếu tướng, PGS. TS. Lê Quang Khải",
      issuedByRole: "SCIENCE_DEPUTY_DIRECTOR"
    });
    assert.match(irbCertHtml, /GIẤY CHỨNG NHẬN/);
    assert.match(irbCertHtml, /IRB-DOCMANS-2026-001/);
    assert.match(irbCertHtml, /KT\. GIÁM ĐỐC/);
    assert.match(irbCertHtml, /PHÓ GIÁM ĐỐC/);
    assert.match(irbCertHtml, /Thiếu tướng Lê Quang Khải/);
    assert.match(irbCertHtml, /Tối thiểu/);
    assert.match(irbCertHtml, /Từ ngày .* đến ngày/);
    assert.doesNotMatch(irbCertHtml, /<img/);
    assert.match(irbCertHtml, /&lt;img/);

    const irbCouncilHtml = docMod.buildDecisionHtml(
      tplMod.irbCouncilDecisionDocument({
        project: {
          code: "2026-KHTH-005",
          title: "Thử nghiệm <script>alert(2)</script> lâm sàng",
          piName: "TS. Lê Văn A",
          unitName: "Khoa Nội",
          startDate: "2026-01-01",
          endDate: "2027-12-31"
        },
        decisionNumber: "007/QĐ-DOCMANS/2026",
        decidedAt: "2026-12-10T03:00:00.000Z",
        decidedByName: "Thiếu tướng, PGS. TS. Lê Quang Khải",
        decidedByRole: "SCIENCE_DEPUTY_DIRECTOR",
        plannedMeetingDate: "2026-12-28",
        members: [
          { displayName: "ThS. Thư ký", councilRole: "council_secretary", unit: "Phòng KHQS" },
          { displayName: "TS. Phản biện 1", councilRole: "reviewer", unit: "Khoa A" },
          { displayName: "GS. Chủ tịch", councilRole: "council_chair", unit: "Khoa B" },
          { displayName: "TS. Ủy viên", councilRole: "committee_member", unit: "Khoa C" }
        ]
      })
    );
    assert.match(irbCouncilHtml, /007\/QĐ-DOCMANS\/2026/);
    assert.match(irbCouncilHtml, /Hội đồng Đạo đức trong nghiên cứu Y sinh học/);
    assert.match(irbCouncilHtml, /KT\. GIÁM ĐỐC/);
    assert.match(irbCouncilHtml, /PHÓ GIÁM ĐỐC/);
    assert.match(irbCouncilHtml, /Ngày họp dự kiến: 28\/12\/2026/);
    assert.doesNotMatch(irbCouncilHtml, /<script>/);
    assert.match(irbCouncilHtml, /&lt;script&gt;/);
    const chairPos = irbCouncilHtml.indexOf("Chủ tịch Hội đồng");
    const revPos = irbCouncilHtml.indexOf("Ủy viên phản biện");
    const memPos = irbCouncilHtml.indexOf(">Ủy viên<");
    const secPos = irbCouncilHtml.indexOf("Ủy viên, Thư ký");
    assert.ok(chairPos > 0 && chairPos < revPos && revPos < memPos && memPos < secPos);
  });

  it("generated decisions contain no legacy academy names with default settings", async () => {
    const [instSrc, docSrc, tplSrc, clsSrc, vndSrc] = await Promise.all([
      readFile("apps/web/src/lib/institution.ts", "utf8"),
      readFile("apps/web/src/lib/decision-document.ts", "utf8"),
      readFile("apps/web/src/lib/decision-templates.ts", "utf8"),
      readFile("apps/web/src/lib/proposal-classification.ts", "utf8"),
      readFile("apps/web/src/lib/vietnamese-currency.ts", "utf8")
    ]);

    const instMod = compileTsModule(instSrc, "institution.ts", {});
    const docMod = compileTsModule(docSrc, "decision-document.ts", { "@/lib/institution": instMod });
    const clsMod = compileTsModule(clsSrc, "proposal-classification.ts", {});
    const vndMod = compileTsModule(vndSrc, "vietnamese-currency.ts", {});
    const tplMod = compileTsModule(tplSrc, "decision-templates.ts", {
      "@/lib/decision-document": docMod,
      "@/lib/institution": instMod,
      "@/lib/proposal-classification": clsMod,
      "@/lib/vietnamese-currency": vndMod
    });

    const documents = [
      tplMod.councilDecisionDocument({
        code: "2026-KHTH-001",
        title: "Nghiên cứu thử nghiệm",
        ownerDisplayName: "TS. Nguyễn Văn A",
        hostOrganizationUnitName: "Khoa Toán - Tin học",
        proposalTypeCode: "academy-level",
        councilMetadata: {
          decisionNumber: "1273/QĐ-2026",
          decidedAt: "2026-05-15T03:00:00.000Z",
          decidedByName: "Thiếu tướng, PGS. TS. Lê Quang Khải",
          decidedByRole: "SCIENCE_DEPUTY_DIRECTOR",
          members: [
            { displayName: "GS. TS. Trần A", assignmentRole: "council_chair", academicTitle: "GS. TS.", unit: "Bộ môn Nội" }
          ]
        }
      }),
      tplMod.approvalDecisionDocument({
        code: "2026-KHTH-002",
        title: "Đề tài thử nghiệm",
        ownerDisplayName: "TS. Nguyễn Văn A",
        hostOrganizationUnitName: "Viện Nghiên cứu",
        budgetMetadata: { approvedAmount: 150_000_000 },
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        decisions: []
      }),
      tplMod.productPanelDecisionDocument({
        project: { code: "2026-KHTH-003", title: "Đề tài nghiệm thu", piName: "TS. Lê C", unitName: "Khoa Ngoại" },
        products: [{ title: "Phần mềm xử lý ảnh", productForm: 1, requirements: "Đạt chuẩn" }],
        members: [{ fullName: "TS. Đỗ E", academicTitle: "TS.", unit: "Khoa CNTT", role: "LEADER" }]
      }),
      tplMod.acceptanceCouncilDecisionDocument({
        project: { code: "2026-KHTH-003", title: "Đề tài nghiệm thu", piName: "TS. Lê C", unitName: "Khoa Ngoại", startDate: "2026-01-01", endDate: "2026-12-31" },
        decisionNumber: "4626/QĐ-2026",
        decidedAt: "2026-11-20T00:00:00Z",
        decidedByName: "Trung tướng Nguyễn Văn Bảo",
        decidedByRole: "LEADERSHIP_APPROVAL_AUTHORITY",
        members: [{ displayName: "PGS. TS. Hoàng D", councilRole: "council_chair", unit: "Bộ môn Ngoại" }]
      }),
      tplMod.irbCouncilDecisionDocument({
        project: { code: "2026-KHTH-005", title: "Đề tài IRB", piName: "TS. Lê A", unitName: "Khoa Nội", startDate: "2026-01-01", endDate: "2027-12-31" },
        decisionNumber: "007/QĐ-DOCMANS/2026",
        decidedAt: "2026-12-10T00:00:00Z",
        decidedByName: "Trung tướng Nguyễn Văn Bảo",
        decidedByRole: "LEADERSHIP_APPROVAL_AUTHORITY",
        plannedMeetingDate: "2026-12-28",
        members: [{ displayName: "GS. TS. Trần A", councilRole: "council_chair", unit: "Bộ môn Nội" }]
      })
    ].map((doc) => docMod.buildDecisionHtml(doc));
    documents.push(
      tplMod.buildIrbCertificateHtml({
        certificateNumber: "IRB-DOCMANS-2026-009",
        project: { code: "2026-KHTH-004", title: "Đề tài IRB", piName: "TS. Nguyễn Văn A", unitName: "Khoa Nội" },
        establishmentDecisionNumber: "001/QĐ-2026",
        dossierVersion: 1,
        researchSubjects: "Bệnh nhân",
        riskLevelLabel: "Tối thiểu",
        meetingDate: "2026-12-20",
        decisionLabel: "Đồng ý thông qua",
        summaryComment: "Đạt yêu cầu đạo đức.",
        issuedAt: "2026-12-22T00:00:00Z",
        validFrom: "2026-12-22T00:00:00Z",
        validUntil: "2027-12-31T00:00:00Z",
        issuedByName: "Trung tướng Nguyễn Văn Bảo",
        issuedByRole: "LEADERSHIP_APPROVAL_AUTHORITY"
      })
    );

    for (const html of documents) {
      assert.doesNotMatch(html, /Học viện Quân y/i);
      assert.doesNotMatch(html, /(Phòng|phòng) Khoa học Quân sự/i);
      assert.doesNotMatch(html, /5379\/QC-?HVQY/i);
      assert.doesNotMatch(html, /HVQY/);
      assert.doesNotMatch(html, /ngày 23\/12\/2023/);
    }
    // The requesting office and the closing articles name the configured office, not a legacy one.
    assert.match(documents.join("\n"), new RegExp(instMod.RESEARCH_OFFICE_NAME));
  });
});
