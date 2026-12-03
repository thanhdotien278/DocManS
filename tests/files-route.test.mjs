import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import filesControllerModule from "../dist/apps/api/modules/files/files.controller.js";
import filesDtoModule from "../dist/apps/api/modules/files/files.dto.js";
import filesServiceModule from "../dist/apps/api/modules/files/files.service.js";

const { buildContentDisposition } = filesControllerModule;
const { SCIENTIFIC_CONFERENCE_ENTITY_TYPE, listFilesPipe } = filesDtoModule;
const { readMaxUploadBytes } = filesServiceModule;

describe("upload size limit", () => {
  it("uses the administrator's value in MB and never exceeds the deployment ceiling", async () => {
    const MB = 1024 * 1024;
    const withValue = (value) => ({ systemParameter: { findUnique: async () => (value === null ? null : { value }) } });
    assert.equal(await readMaxUploadBytes(withValue("5"), 10 * MB), 5 * MB);
    assert.equal(await readMaxUploadBytes(withValue("50"), 10 * MB), 10 * MB);
    for (const value of [null, "0", "abc", "2.5"]) assert.equal(await readMaxUploadBytes(withValue(value), 10 * MB), 10 * MB);
  });
});

describe("ST-2.3A files route registration source checks", () => {
  it("registers POST /api/v1/files through FilesModule without relying on a missing global prefix", () => {
    const mainSource = readFileSync("apps/api/src/main.ts", "utf8");
    const appModuleSource = readFileSync("apps/api/src/app.module.ts", "utf8");
    const controllerSource = readFileSync("apps/api/src/modules/files/files.controller.ts", "utf8");

    assert.equal(/setGlobalPrefix\(/.test(mainSource), false);
    assert.match(appModuleSource, /import \{ FilesModule \}/);
    assert.match(appModuleSource, /imports:\s*\[[^\]]*FilesModule/s);
    assert.match(controllerSource, /@Controller\("api\/v1\/files"\)/);
    assert.match(controllerSource, /@UseGuards\(SessionAuthGuard\)/);
    assert.match(controllerSource, /@Post\(\)/);
  });

  it("download endpoint is file-id based and frontend targets the API base URL files route", () => {
    const controllerSource = readFileSync("apps/api/src/modules/files/files.controller.ts", "utf8");
    const apiClientSource = readFileSync("apps/web/src/lib/research-proposals-api.ts", "utf8");
    const downloadMethodSource = controllerSource.slice(controllerSource.indexOf("async downloadFile"));

    assert.match(controllerSource, /@Get\(":id\/download"\)/);
    assert.match(controllerSource, /downloadFile\(@Req\(\)[\s\S]*@Param\("id"\) id: string/);
    assert.equal(/@Query\(/.test(downloadMethodSource), false);
    assert.match(apiClientSource, /apiFetch\(`\$\{getApiBaseUrl\(\)\}\/files`/);
    assert.match(apiClientSource, /`\$\{getApiBaseUrl\(\)\}\/files\/\$\{attachmentId\}\/download`/);
  });

  it("download content disposition uses ASCII fallback and UTF-8 filename encoding", () => {
    const header = buildContentDisposition("Chỉ số Glucose.docx");

    assert.equal(header, "attachment; filename=\"Chi so Glucose.docx\"; filename*=UTF-8''Ch%E1%BB%89%20s%E1%BB%91%20Glucose.docx");
    assert.doesNotThrow(() => {
      for (const char of header) {
        assert.equal(char.charCodeAt(0) <= 255, true);
      }
    });
  });

  it("upload sends a Unicode-safe originalFileName field instead of trusting multipart filename decoding", () => {
    const controllerSource = readFileSync("apps/api/src/modules/files/files.controller.ts", "utf8");
    const apiClientSource = readFileSync("apps/web/src/lib/research-proposals-api.ts", "utf8");

    assert.match(apiClientSource, /formData\.set\("originalFileName", input\.file\.name\)/);
    assert.match(apiClientSource, /formData\.set\("description", input\.description\)/);
    assert.match(controllerSource, /originalFileName: body\.originalFileName \?\? file\.originalname/);
  });

  it("registers file metadata edit and delete endpoints without client storage keys", () => {
    const controllerSource = readFileSync("apps/api/src/modules/files/files.controller.ts", "utf8");
    const apiClientSource = readFileSync("apps/web/src/lib/research-proposals-api.ts", "utf8");

    assert.match(controllerSource, /@Patch\(":id"\)/);
    assert.match(controllerSource, /@Delete\(":id"\)/);
    assert.match(apiClientSource, /apiFetch\(`\$\{getApiBaseUrl\(\)\}\/files\/\$\{attachmentId\}`/);
    assert.equal(/objectKey|bucketName|storagePath|minioKey/.test(apiClientSource), false);
  });

  it("proposal upload UI uses the MIME types of each required document", () => {
    const componentSource = readFileSync("apps/web/src/components/research-proposals/proposal-detail-workspace.tsx", "utf8");

    assert.match(componentSource, /accept=\{group\.allowedMimeTypes\.join\(","\)\}/);
  });

  it("proposal file list UI supports description metadata and edit/delete actions", () => {
    const componentSource = readFileSync("apps/web/src/components/research-proposals/proposal-detail-workspace.tsx", "utf8");

    assert.match(componentSource, /uploadDescription/);
    assert.match(componentSource, /description: uploadDescription/);
    assert.match(componentSource, /handleUpdateAttachmentDescription/);
    assert.match(componentSource, /handleDeleteAttachment/);
    assert.match(componentSource, /aria-label=\{`Chỉnh sửa mô tả/);
    assert.match(componentSource, /aria-label=\{`Xóa tài liệu/);
    assert.match(componentSource, /attachment\.description/);
  });

  it("proposal detail UI groups required documents and avoids raw technical actor labels", () => {
    const componentSource = readFileSync("apps/web/src/components/research-proposals/proposal-detail-workspace.tsx", "utf8");

    assert.match(componentSource, /DOCUMENT_TYPE_LABELS/);
    assert.match(componentSource, /"proposal-form": "Thuyết minh đề tài"/);
    assert.match(componentSource, /"budget-form": "Dự toán kinh phí"/);
    assert.match(componentSource, /document-groups/);
    assert.match(componentSource, /uploaderDisplayName/);
    assert.match(componentSource, /function getAttachmentUploaderName/);
    assert.match(componentSource, /account\?\.id === attachment\.uploadedById/);
    assert.match(componentSource, /getAttachmentUploaderName\(attachment\)/);
    assert.match(componentSource, /Người tải lên/);
    assert.match(componentSource, /Thời gian nộp/);
    assert.equal(/người tải \{attachment\.uploadedById\}/.test(componentSource), false);
  });

  it("proposal detail UI formats VND input", () => {
    const componentSource = readFileSync("apps/web/src/components/research-proposals/proposal-detail-workspace.tsx", "utf8");

    assert.match(componentSource, /formatVndNumber/);
    assert.match(componentSource, /parseVndNumber/);
    assert.match(componentSource, /numberToVietnameseWords/);
    assert.match(componentSource, /Bằng chữ:/);
    assert.equal(/actor \{event\.actorId\}/.test(componentSource), false);
  });

  it("proposal history shows the actor and time for each event", () => {
    const componentSource = readFileSync("apps/web/src/components/research-proposals/proposal-detail-workspace.tsx", "utf8");

    assert.match(componentSource, /className="data-table timeline-table"/);
    assert.match(componentSource, /<th>\s*Người thực hiện\s*<\/th>/);
    assert.match(componentSource, /<th>\s*Thời gian\s*<\/th>/);
    assert.match(componentSource, /function getSubmissionActorName/);
    assert.match(componentSource, /event\.actorDisplayName/);
    assert.match(componentSource, /account\?\.id === proposal\.submittedById/);
    assert.match(componentSource, /getSubmissionActorName\(event\)/);
    assert.match(componentSource, /formatDate\(event\.submittedAt\)/);
  });

  it("proposal draft creation budget field can be cleared instead of forcing zero", () => {
    const componentSource = readFileSync("apps/web/src/components/research-proposals/research-proposals-panel.tsx", "utf8");

    assert.match(componentSource, /formatVndNumber/);
    assert.match(componentSource, /parseVndNumber/);
    assert.match(componentSource, /budgetMetadata: \{ currency: "VND" \}/);
    assert.match(componentSource, /value=\{formatVndNumber\(form\.budgetMetadata\?\.amount\)\}/);
    assert.equal(/type="number"[\s\S]*value=\{form\.budgetMetadata\?\.amount \?\? 0\}/.test(componentSource), false);
  });

  it("proposal detail side cards keep content height instead of stretching", () => {
    const cssSource = readFileSync("apps/web/src/app/globals.css", "utf8");

    assert.match(cssSource, /\.detail-grid\s*\{[^}]*align-items:\s*start;/s);
  });

  it("proposal detail UI supports ST-3.1 supplement request and resubmission affordances", () => {
    const componentSource = readFileSync("apps/web/src/components/research-proposals/proposal-detail-workspace.tsx", "utf8");
    const apiClientSource = readFileSync("apps/web/src/lib/research-proposals-api.ts", "utf8");
    const controllerSource = readFileSync("apps/api/src/research-proposals/research-proposals.controller.ts", "utf8");

    assert.match(controllerSource, /@Post\(":id\/supplement-requests"\)/);
    assert.match(controllerSource, /@Post\(":id\/resubmit"\)/);
    assert.match(apiClientSource, /requestProposalSupplement/);
    assert.match(apiClientSource, /resubmitResearchProposal/);
    assert.match(componentSource, /Yêu cầu bổ sung/);
    assert.match(componentSource, /supplementReason/);
    assert.match(componentSource, /supplementDueDate/);
    assert.match(componentSource, /handleRequestSupplement/);
    assert.match(componentSource, /handleResubmit/);
    assert.match(componentSource, /Nộp lại hồ sơ/);
    assert.match(componentSource, /supplementRequests/);
    assert.match(componentSource, /Hạn phản hồi/);
  });

  it("supports scientific_conference in files.dto.ts and registers RelatedDocumentsModule", () => {
    const appModuleSource = readFileSync("apps/api/src/app.module.ts", "utf8");
    assert.equal(SCIENTIFIC_CONFERENCE_ENTITY_TYPE, "scientific_conference");
    assert.deepEqual(listFilesPipe.transform({ relatedEntityType: "scientific_conference", relatedEntityId: "conf-1" }), {
      relatedEntityType: "scientific_conference",
      relatedEntityId: "conf-1"
    });
    assert.match(appModuleSource, /import \{ RelatedDocumentsModule \}/);
    assert.match(appModuleSource, /imports:\s*\[[^\]]*RelatedDocumentsModule/s);
  });
});
