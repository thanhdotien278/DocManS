import { test } from "node:test";
import assert from "node:assert/strict";
import { AcceptanceDossiersService } from "../dist/apps/api/approved-projects/acceptance-dossiers.service.js";

test("getDossier bù khoá còn thiếu trong sections (hồ sơ cũ/seed)", async () => {
  const stored = { summary: "Tóm tắt" };
  const prisma = {
    acceptanceDossier: { findUnique: async () => ({ id: "d1", projectId: "p1", status: "draft", version: 1, sections: stored, createdAt: new Date(), submissions: [] }) },
    fileRecord: { findMany: async () => [] }
  };
  const projects = { loadAuthorized: async () => ({ project: { id: "p1", milestones: [], aggregateVersion: 1 }, capability: { allowedActions: ["acceptance-dossier.read"], blockedActions: [] } }) };

  const { dossier } = await new AcceptanceDossiersService(prisma, projects).getDossier({ id: "u1" }, "p1");

  assert.deepEqual(dossier.sections, { results: "", products: [], summary: "Tóm tắt", milestoneNotes: {} });
  assert.deepEqual(stored, { summary: "Tóm tắt" }, "chỉ đọc, không sửa dữ liệu đã lưu");
});
