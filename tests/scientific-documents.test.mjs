import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { BadRequestException } from "@nestjs/common";
import { ScientificDocumentsService } from "../dist/apps/api/scientific-documents/scientific-documents.service.js";
import { createScientificDocumentPipe, queryScientificDocumentsPipe, updateScientificDocumentPipe } from "../dist/apps/api/scientific-documents/scientific-documents.dto.js";

// Nội dung tệp thử mang đúng chữ ký đầu tệp theo đuôi (PDF hoặc ZIP của docx/xlsx).
const fileBytes = (name, size) => Buffer.concat([name.endsWith(".pdf") ? Buffer.from("%PDF") : Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(size - 4, "x")]);

describe("ScientificDocumentsService", () => {
  const researcherActor = {
    id: "user-pi",
    username: "pi1",
    displayName: "TS. Phạm Văn Dũng",
    systemRole: "RESEARCHER_INTERNAL_USER"
  };

  const staffActor = {
    id: "user-staff",
    username: "rmhead",
    displayName: "TS. Trần Thị Mai",
    systemRole: "RESEARCH_MANAGEMENT_STAFF"
  };

  const adminActor = {
    id: "user-admin",
    username: "admin",
    displayName: "TS. Bùi Văn Khánh",
    systemRole: "SYSTEM_ADMIN"
  };

  const sampleDoc = {
    id: "doc-1",
    documentNumber: "05/2023/TT-BKHCN",
    title: "Thông tư 05/2023/TT-BKHCN",
    category: "LEGAL_DOCUMENT",
    issuingAuthority: "Bộ KH&CN",
    issuedDate: new Date("2023-05-25"),
    effectiveDate: new Date("2023-07-09"),
    expiryDate: null,
    planYear: null,
    version: 1,
    organizationUnitId: null,
    replacedByDocumentId: null,
    description: "Quy định quản lý nhiệm vụ KH&CN",
    status: "ACTIVE",
    fileName: "tt05.pdf",
    fileSize: 1024,
    mimeType: "application/pdf",
    storageObjectKey: "scientific-documents/doc-1/tt05.pdf",
    createdById: staffActor.id,
    deletedAt: null
  };

  it("allows all authenticated users (including researchers) to list documents", async () => {
    const prisma = {
      scientificDocument: {
        findMany: async (args) => {
          assert.equal(args.where.deletedAt, null);
          return [sampleDoc];
        }
      }
    };

    const auditLog = { record: async () => {} };
    const service = new ScientificDocumentsService(prisma, auditLog, {});

    const docs = await service.listDocuments(researcherActor, {});
    assert.equal(docs.length, 1);
    assert.equal(docs[0].documentNumber, "05/2023/TT-BKHCN");
  });

  it("filters documents by category and search keyword", async () => {
    let capturedWhere = null;
    const prisma = {
      scientificDocument: {
        findMany: async (args) => {
          capturedWhere = args.where;
          return [sampleDoc];
        }
      }
    };

    const auditLog = { record: async () => {} };
    const service = new ScientificDocumentsService(prisma, auditLog, {});

    await service.listDocuments(researcherActor, {
      category: "LEGAL_DOCUMENT",
      search: "Thông tư"
    });

    assert.equal(capturedWhere.category, "LEGAL_DOCUMENT");
    assert.ok(capturedWhere.OR);
    assert.equal(capturedWhere.OR.length, 4);
  });

  it("denies researchers from creating documents with 403 Forbidden", async () => {
    const service = new ScientificDocumentsService({}, {}, {});

    await assert.rejects(
      async () => {
        await service.createDocument(
          researcherActor,
          {
            documentNumber: "QC-01",
            title: "Quy chế mới",
            category: "LEGAL_DOCUMENT"
          },
          {
            originalname: "qc.pdf",
            mimetype: "application/pdf",
            size: 100,
            buffer: Buffer.from("test")
          }
        );
      },
      (err) => {
        assert.equal(err.status, 403);
        assert.match(err.message, /Chỉ nhà quản lý khoa học/);
        return true;
      }
    );
  });

  it("allows management staff to create documents and stores file", async () => {
    let putObjectArgs = null;
    let createArgs = null;
    let versionCreateArgs = null;

    const storage = {
      putObject: async (args) => {
        putObjectArgs = args;
      }
    };

    const prisma = {
      $transaction: async (work) => work(prisma),
      scientificDocument: {
        create: async (args) => {
          createArgs = args;
          return { id: args.data.id ?? "new-doc-id", ...args.data };
        }
      },
      scientificDocumentVersion: {
        create: async (args) => {
          versionCreateArgs = args;
          return { id: "ver-1", ...args.data };
        }
      }
    };

    let audited = false;
    const auditLog = {
      record: async () => {
        audited = true;
      }
    };

    const service = new ScientificDocumentsService(prisma, auditLog, storage);

    const result = await service.createDocument(
      staffActor,
      {
        documentNumber: "BM-01/NCKH",
        title: "Thuyết minh đề tài",
        category: "FORM_TEMPLATE",
        issuingAuthority: "Phòng KHQS"
      },
      {
        originalname: "thuyetminh.docx",
        mimetype: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        size: 500,
        buffer: fileBytes("thuyetminh.docx", 500)
      }
    );

    assert.ok(result.id);
    assert.equal(createArgs.data.documentNumber, "BM-01/NCKH");
    assert.equal(createArgs.data.category, "FORM_TEMPLATE");
    assert.equal(versionCreateArgs.data.versionNumber, 1);
    assert.ok(putObjectArgs);
    assert.equal(putObjectArgs.sizeBytes, 500);
    assert.equal(audited, true);
  });

  it("allows the research board head (Trưởng ban QLKH) to create documents", async () => {
    let created = null;
    const prisma = {
      $transaction: async (work) => work(prisma),
      scientificDocument: { create: async (args) => { created = args; return { id: "board-doc", ...args.data }; } },
      scientificDocumentVersion: { create: async (args) => ({ id: "ver-1", ...args.data }) }
    };
    const service = new ScientificDocumentsService(prisma, { record: async () => {} }, { putObject: async () => {} });
    const boardHead = { ...staffActor, id: "user-board-head", systemRole: "RESEARCH_BOARD_HEAD" };

    const result = await service.createDocument(boardHead, { documentNumber: "BM-02/NCKH", title: "Dự toán kinh phí", category: "FORM_TEMPLATE" }, { originalname: "dutoan.pdf", mimetype: "application/pdf", size: 100, buffer: fileBytes("dutoan.pdf", 100) });

    assert.ok(result.id);
    assert.equal(created.data.documentNumber, "BM-02/NCKH");
  });

  it("allows admin to delete documents and denies researchers", async () => {
    let updatedWhere = null;
    let updatedData = null;

    const prisma = {
      scientificDocument: {
        findFirst: async (args) => {
          if (args.where.id === "doc-1") return sampleDoc;
          return null;
        },
        update: async (args) => {
          updatedWhere = args.where;
          updatedData = args.data;
          return { ...sampleDoc, ...args.data };
        }
      }
    };

    const auditLog = { record: async () => {} };
    const service = new ScientificDocumentsService(prisma, auditLog, {});

    // Denied for researcher
    await assert.rejects(
      async () => {
        await service.deleteDocument(researcherActor, "doc-1");
      },
      (err) => err.status === 403
    );

    // Allowed for admin
    const result = await service.deleteDocument(adminActor, "doc-1");
    assert.equal(result.success, true);
    assert.equal(updatedWhere.id, "doc-1");
    assert.equal(updatedData.status, "DELETED");
    assert.ok(updatedData.deletedAt instanceof Date);
  });

  it("downloads file stream and records audit log", async () => {
    const dummyBuffer = Buffer.from("pdf-content");
    const storage = {
      getObject: async (key) => {
        assert.equal(key, sampleDoc.storageObjectKey);
        return dummyBuffer;
      }
    };

    const prisma = {
      scientificDocument: {
        findFirst: async (args) => {
          if (args.where.id === sampleDoc.id) return sampleDoc;
          return null;
        }
      }
    };

    let audited = false;
    const auditLog = {
      record: async (event) => {
        assert.equal(event.action, "download-scientific-document");
        audited = true;
      }
    };

    const service = new ScientificDocumentsService(prisma, auditLog, storage);
    const download = await service.downloadDocument(researcherActor, sampleDoc.id);

    assert.equal(download.fileName, sampleDoc.fileName);
    assert.equal(download.mimeType, sampleDoc.mimeType);
    assert.equal(audited, true);
  });

  const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const upload = (name, mimetype = docx, size = 64) => ({ originalname: name, mimetype, size, buffer: fileBytes(name, size) });
  const fileConfig = { allowedExtensions: [".doc", ".docx", ".pdf", ".xls", ".xlsx"], maxFileSizeBytes: 1024 * 1024 };

  it("rejects a file whose type is not allowed or whose MIME does not match, before storing it", async () => {
    const puts = [];
    const service = new ScientificDocumentsService({ scientificDocument: { create: async () => assert.fail("no record") } }, { record: async () => {} }, { putObject: async (args) => puts.push(args) }, fileConfig);
    const dto = { documentNumber: "BM-02", title: "Biểu mẫu", category: "FORM_TEMPLATE" };
    await assert.rejects(() => service.createDocument(staffActor, dto, upload("macro.exe", "application/octet-stream")), /Định dạng tệp/);
    await assert.rejects(() => service.createDocument(staffActor, dto, upload("bieumau.docx", "application/pdf")), /MIME/);
    await assert.rejects(() => service.createDocument(staffActor, dto, { originalname: "gia.pdf", mimetype: "application/pdf", size: 64, buffer: Buffer.alloc(64, "x") }), /Nội dung tệp/);
    assert.equal(puts.length, 0);
  });

  it("replacing a file never overwrites the previous object, even with the same file name", async () => {
    const puts = [];
    const deletes = [];
    const versions = [];
    let stored = { ...sampleDoc, version: 1, storageObjectKey: "scientific-documents/doc-1/old.pdf" };
    const prisma = {
      $transaction: async (work) => work(prisma),
      scientificDocument: {
        findFirst: async () => stored,
        update: async ({ data }) => {
          const next = { ...stored };
          for (const [k, v] of Object.entries(data)) {
            next[k] = v && typeof v === "object" && "increment" in v ? (next[k] ?? 0) + v.increment : v;
          }
          stored = next;
          return stored;
        }
      },
      scientificDocumentVersion: {
        create: async ({ data }) => {
          const row = { id: `ver-${data.versionNumber}`, ...data };
          versions.push(row);
          return row;
        }
      }
    };
    const service = new ScientificDocumentsService(prisma, { record: async () => {} }, { putObject: async (args) => puts.push(args), deleteObject: async (key) => deletes.push(key) }, fileConfig);
    await service.updateDocument(staffActor, "doc-1", {}, upload("thong-tu.pdf", "application/pdf"));
    await service.updateDocument(staffActor, "doc-1", {}, upload("thong-tu.pdf", "application/pdf"));
    assert.equal(puts.length, 2);
    assert.notEqual(puts[0].objectKey, puts[1].objectKey, "same file name, different object keys");
    assert.ok(puts.every((put) => put.objectKey.startsWith("scientific-documents/doc-1/") && !put.objectKey.includes("thong-tu")));
    assert.equal(stored.fileName, "thong-tu.pdf");
    assert.equal(stored.version, 3);
    assert.deepEqual(versions.map((v) => v.versionNumber), [2, 3]);
    assert.equal(deletes.length, 0, "earlier versions stay in storage");
  });

  it("removes the uploaded object when the database write fails", async () => {
    const deletes = [];
    let putKey = null;
    const prisma = {
      $transaction: async (work) => work(prisma),
      scientificDocument: { create: async () => { throw new Error("db down"); } }
    };
    const service = new ScientificDocumentsService(prisma, { record: async () => {} }, { putObject: async ({ objectKey }) => { putKey = objectKey; }, deleteObject: async (key) => deletes.push(key) }, fileConfig);
    await assert.rejects(() => service.createDocument(staffActor, { documentNumber: "BM-03", title: "Mẫu", category: "FORM_TEMPLATE" }, upload("mau.docx")), /db down/);
    assert.deepEqual(deletes, [putKey]);
  });

  it("only managers can list documents that are no longer in force", async () => {
    const seen = [];
    const prisma = { scientificDocument: { findMany: async ({ where }) => { seen.push(where.status); return []; } } };
    const service = new ScientificDocumentsService(prisma, { record: async () => {} }, {}, fileConfig);
    await service.listDocuments(researcherActor, { status: "INACTIVE" });
    await service.listDocuments(staffActor, { status: "INACTIVE" });
    assert.deepEqual(seen, ["ACTIVE", "INACTIVE"]);
  });

  it("validates category, status, dates and lengths; an empty date clears it", () => {
    const valid = { documentNumber: "BM-04", title: "Mẫu", category: "GUIDELINE" };
    assert.throws(() => createScientificDocumentPipe.transform({ ...valid, category: "ANYTHING" }), BadRequestException);
    assert.throws(() => createScientificDocumentPipe.transform({ ...valid, issuedDate: "31/12/2026" }), BadRequestException);
    assert.throws(() => createScientificDocumentPipe.transform({ ...valid, title: "x".repeat(501) }), BadRequestException);
    assert.throws(() => updateScientificDocumentPipe.transform({ status: "DELETED" }), BadRequestException);
    assert.throws(() => queryScientificDocumentsPipe.transform({ status: "DELETED" }), BadRequestException);
    assert.deepEqual(updateScientificDocumentPipe.transform({ issuedDate: "", status: "INACTIVE" }), { issuedDate: "", status: "INACTIVE" });
    assert.equal(createScientificDocumentPipe.transform({ ...valid, issuedDate: "2026-05-01" }).issuedDate, "2026-05-01");
  });

  it("blocks non-managers with 404 on INACTIVE getDocument, downloadDocument, and downloadVersion while managers succeed", async () => {
    const inactiveDoc = {
      ...sampleDoc,
      id: "doc-inactive",
      status: "INACTIVE",
      deletedAt: null,
      storageObjectKey: "scientific-documents/doc-inactive/v1.pdf",
      versions: [
        {
          id: "ver-inactive-1",
          versionNumber: 1,
          fileName: "v1.pdf",
          fileSize: 64,
          mimeType: "application/pdf",
          changeNote: null,
          uploadedAt: new Date("2026-01-01"),
          uploadedBy: { id: staffActor.id, displayName: staffActor.displayName, username: staffActor.username }
        }
      ]
    };
    const versionRow = {
      id: "ver-inactive-1",
      documentId: inactiveDoc.id,
      versionNumber: 1,
      fileName: "v1.pdf",
      fileSize: 64,
      mimeType: "application/pdf",
      storageObjectKey: "scientific-documents/doc-inactive/v1.pdf"
    };

    const getObjectCalls = [];
    const prisma = {
      scientificDocument: {
        findFirst: async ({ where }) => {
          if (where.id !== inactiveDoc.id) return null;
          if (where.deletedAt !== inactiveDoc.deletedAt) return null;
          if (where.status && where.status !== inactiveDoc.status) return null;
          return inactiveDoc;
        }
      },
      scientificDocumentVersion: {
        findFirst: async ({ where }) => (where.id === versionRow.id && where.documentId === versionRow.documentId ? versionRow : null)
      }
    };
    const storage = {
      getObject: async (key) => {
        getObjectCalls.push(key);
        return Buffer.from("pdf-data");
      }
    };

    const service = new ScientificDocumentsService(prisma, { record: async () => {} }, storage, fileConfig);

    await assert.rejects(() => service.getDocument(researcherActor, inactiveDoc.id), (err) => err.status === 404);
    await assert.rejects(() => service.downloadDocument(researcherActor, inactiveDoc.id), (err) => err.status === 404);
    await assert.rejects(() => service.downloadVersion(researcherActor, inactiveDoc.id, versionRow.id), (err) => err.status === 404);
    assert.equal(getObjectCalls.length, 0);

    const detail = await service.getDocument(staffActor, inactiveDoc.id);
    assert.equal(detail.id, inactiveDoc.id);
    assert.equal(detail.versions.length, 1);

    const dlDoc = await service.downloadDocument(staffActor, inactiveDoc.id);
    assert.equal(dlDoc.fileName, inactiveDoc.fileName);

    const dlVer = await service.downloadVersion(adminActor, inactiveDoc.id, versionRow.id);
    assert.equal(dlVer.fileName, versionRow.fileName);
    assert.equal(getObjectCalls.length, 2);

    // Cross-document version ID is also rejected with 404
    await assert.rejects(() => service.downloadVersion(staffActor, inactiveDoc.id, "ver-other-doc"), (err) => err.status === 404);
  });

  it("creates PLAN document with planYear, expiryDate, organizationUnitId, replacedByDocumentId and v1 in $transaction", async () => {
    const docs = new Map([
      ["doc-old", { ...sampleDoc, id: "doc-old", deletedAt: null }]
    ]);
    const versions = [];
    const units = new Map([["unit-1", { id: "unit-1", code: "KHQS", name: "Phòng KHQS" }]]);
    const puts = [];
    let txCalls = 0;

    const prisma = {
      $transaction: async (work) => {
        txCalls += 1;
        return work(prisma);
      },
      organizationUnit: {
        findUnique: async ({ where }) => units.get(where.id) ?? null
      },
      scientificDocument: {
        findFirst: async ({ where }) => {
          const found = docs.get(where.id);
          return found && found.deletedAt === null ? found : null;
        },
        create: async ({ data }) => {
          const row = {
            ...data,
            createdAt: new Date(),
            updatedAt: new Date(),
            deletedAt: null,
            organizationUnit: data.organizationUnitId ? units.get(data.organizationUnitId) : null
          };
          docs.set(row.id, row);
          return row;
        }
      },
      scientificDocumentVersion: {
        create: async ({ data }) => {
          const row = { id: `ver-${versions.length + 1}`, ...data, uploadedAt: new Date() };
          versions.push(row);
          return row;
        }
      }
    };

    const service = new ScientificDocumentsService(
      prisma,
      { record: async () => {} },
      { putObject: async (args) => puts.push(args) },
      fileConfig
    );

    // Reject unknown organizationUnitId and missing replacement before storing file
    await assert.rejects(
      () => service.createDocument(staffActor, {
        documentNumber: "KH-ERR-1",
        title: "Kế hoạch lỗi đơn vị",
        category: "PLAN",
        organizationUnitId: "missing-unit"
      }, upload("kh.pdf", "application/pdf")),
      (err) => err.status === 400
    );
    await assert.rejects(
      () => service.createDocument(staffActor, {
        documentNumber: "KH-ERR-2",
        title: "Kế hoạch lỗi thay thế",
        category: "PLAN",
        replacedByDocumentId: "missing-doc"
      }, upload("kh.pdf", "application/pdf")),
      (err) => err.status === 400
    );
    assert.equal(puts.length, 0);

    const created = await service.createDocument(
      staffActor,
      {
        documentNumber: "12/KH-HVQY",
        title: "Kế hoạch KH&CN năm 2026",
        category: "PLAN",
        planYear: 2026,
        expiryDate: "2026-12-31",
        organizationUnitId: "unit-1",
        replacedByDocumentId: "doc-old",
        changeNote: "Ban hành lần đầu"
      },
      upload("ke-hoach-2026.pdf", "application/pdf")
    );

    assert.equal(txCalls, 1);
    assert.equal(created.category, "PLAN");
    assert.equal(created.planYear, 2026);
    assert.equal(created.expiryDate.toISOString().slice(0, 10), "2026-12-31");
    assert.equal(created.organizationUnitId, "unit-1");
    assert.equal(created.replacedByDocumentId, "doc-old");
    assert.equal(created.version, 1);
    assert.equal(created.versionCount, 1);
    assert.equal(versions.length, 1);
    assert.equal(versions[0].versionNumber, 1);
    assert.equal(versions[0].changeNote, "Ban hành lần đầu");
    assert.equal(versions[0].uploadedById, staffActor.id);
  });

  it("updates file to v2 with changeNote, preserves v1, downloads each version and records AuditLog", async () => {
    const v1Key = "scientific-documents/doc-plan/v1.pdf";
    const storageMap = new Map([[v1Key, Buffer.from("%PDF-v1-content")]]);
    const deletes = [];
    const audits = [];
    const doc = {
      ...sampleDoc,
      id: "doc-plan",
      category: "PLAN",
      planYear: 2026,
      version: 1,
      fileName: "plan-v1.pdf",
      fileSize: 15,
      mimeType: "application/pdf",
      storageObjectKey: v1Key
    };
    const versions = [
      {
        id: "ver-1",
        documentId: doc.id,
        versionNumber: 1,
        fileName: "plan-v1.pdf",
        fileSize: 15,
        mimeType: "application/pdf",
        storageObjectKey: v1Key,
        changeNote: null,
        uploadedById: staffActor.id,
        uploadedAt: new Date("2026-01-01")
      }
    ];

    const prisma = {
      $transaction: async (work) => work(prisma),
      scientificDocument: {
        findFirst: async ({ where }) => {
          if (where.id !== doc.id || doc.deletedAt !== null) return null;
          if (where.status && where.status !== doc.status) return null;
          return {
            ...doc,
            versions: [...versions].sort((a, b) => b.versionNumber - a.versionNumber)
          };
        },
        update: async ({ data }) => {
          for (const [k, v] of Object.entries(data)) {
            doc[k] = v && typeof v === "object" && "increment" in v ? (doc[k] ?? 0) + v.increment : v;
          }
          return { ...doc };
        }
      },
      scientificDocumentVersion: {
        create: async ({ data }) => {
          const row = { id: `ver-${data.versionNumber}`, ...data, uploadedAt: new Date("2026-02-01") };
          versions.push(row);
          return row;
        },
        findFirst: async ({ where }) => versions.find((v) => v.id === where.id && v.documentId === where.documentId) ?? null
      }
    };

    const storage = {
      putObject: async ({ objectKey, content }) => {
        storageMap.set(objectKey, content);
      },
      getObject: async (objectKey) => {
        const buf = storageMap.get(objectKey);
        if (!buf) throw new Error("missing object");
        return buf;
      },
      deleteObject: async (objectKey) => {
        deletes.push(objectKey);
        storageMap.delete(objectKey);
      }
    };

    const service = new ScientificDocumentsService(
      prisma,
      { record: async (event) => audits.push(event) },
      storage,
      fileConfig
    );

    // Reject self-replacement before uploading
    await assert.rejects(
      () => service.updateDocument(staffActor, doc.id, { replacedByDocumentId: doc.id }, upload("plan-v2.pdf", "application/pdf")),
      (err) => err.status === 400
    );
    assert.equal(storageMap.size, 1);

    const v2Upload = upload("plan-v2.pdf", "application/pdf", 80);
    const updated = await service.updateDocument(staffActor, doc.id, { changeNote: "Cập nhật ngân sách quý II", expiryDate: "2026-12-31" }, v2Upload);

    assert.equal(updated.version, 2);
    assert.equal(updated.versionCount, 2);
    assert.equal(versions.length, 2);
    assert.equal(versions[1].versionNumber, 2);
    assert.equal(versions[1].changeNote, "Cập nhật ngân sách quý II");
    assert.equal(storageMap.size, 2);
    assert.equal(deletes.length, 0);

    const detail = await service.getDocument(researcherActor, doc.id);
    assert.deepEqual(detail.versions.map((v) => v.versionNumber), [2, 1]);

    const dl1 = await service.downloadVersion(researcherActor, doc.id, "ver-1");
    assert.equal(dl1.fileName, "plan-v1.pdf");
    assert.deepEqual(dl1.stream, Buffer.from("%PDF-v1-content"));

    const dl2 = await service.downloadVersion(researcherActor, doc.id, "ver-2");
    assert.equal(dl2.fileName, "plan-v2.pdf");
    assert.deepEqual(dl2.stream, v2Upload.buffer);

    const downloadAudits = audits.filter((a) => a.action === "download-scientific-document");
    assert.equal(downloadAudits.length, 2);
    assert.equal(downloadAudits[0].afterFacts.versionNumber, 1);
    assert.equal(downloadAudits[1].afterFacts.versionNumber, 2);
  });

  it("filters listDocuments by category=PLAN, planYear, issuingAuthority, organizationUnitId, status and excludes DELETED", async () => {
    const captured = [];
    const prisma = {
      scientificDocument: {
        findMany: async ({ where }) => {
          captured.push(where);
          return [{ ...sampleDoc, category: "PLAN", planYear: 2026, version: 2, _count: { versions: 2 } }];
        }
      }
    };
    const service = new ScientificDocumentsService(prisma, { record: async () => {} }, {}, fileConfig);

    const managerResults = await service.listDocuments(staffActor, {
      category: "PLAN",
      planYear: 2026,
      issuingAuthority: "Học viện",
      organizationUnitId: "unit-1",
      status: "INACTIVE",
      search: "kế hoạch"
    });
    assert.equal(managerResults[0].versionCount, 2);
    assert.equal(managerResults[0]._count, undefined);
    assert.equal(captured[0].deletedAt, null);
    assert.equal(captured[0].category, "PLAN");
    assert.equal(captured[0].planYear, 2026);
    assert.equal(captured[0].organizationUnitId, "unit-1");
    assert.deepEqual(captured[0].issuingAuthority, { contains: "Học viện", mode: "insensitive" });
    assert.equal(captured[0].status, "INACTIVE");
    assert.equal(captured[0].OR.length, 4);

    // Non-manager requesting status=INACTIVE is still constrained to ACTIVE
    await service.listDocuments(researcherActor, { category: "PLAN", status: "INACTIVE" });
    assert.equal(captured[1].status, "ACTIVE");
    assert.equal(captured[1].deletedAt, null);
  });

  it("validates new DTO fields (category=PLAN, planYear, expiryDate, changeNote, organizationUnitId, replacedByDocumentId)", () => {
    const valid = { documentNumber: "KH-01", title: "Kế hoạch 2026", category: "PLAN" };

    const created = createScientificDocumentPipe.transform({
      ...valid,
      planYear: "2026",
      expiryDate: "2026-12-31",
      organizationUnitId: " unit-1 ",
      replacedByDocumentId: "",
      changeNote: "  Phiên bản đầu  "
    });
    assert.equal(created.category, "PLAN");
    assert.equal(created.planYear, 2026);
    assert.equal(created.expiryDate, "2026-12-31");
    assert.equal(created.organizationUnitId, "unit-1");
    assert.equal(created.replacedByDocumentId, null);
    assert.equal(created.changeNote, "Phiên bản đầu");

    assert.equal(createScientificDocumentPipe.transform({ ...valid, planYear: 2000 }).planYear, 2000);
    assert.equal(createScientificDocumentPipe.transform({ ...valid, planYear: 2100 }).planYear, 2100);
    assert.equal(createScientificDocumentPipe.transform({ ...valid, planYear: "" }).planYear, null);

    assert.throws(() => createScientificDocumentPipe.transform({ ...valid, planYear: 1999 }), BadRequestException);
    assert.throws(() => createScientificDocumentPipe.transform({ ...valid, planYear: 2101 }), BadRequestException);
    assert.throws(() => createScientificDocumentPipe.transform({ ...valid, planYear: "2026.5" }), BadRequestException);
    assert.throws(() => createScientificDocumentPipe.transform({ ...valid, planYear: "abc" }), BadRequestException);
    assert.throws(() => createScientificDocumentPipe.transform({ ...valid, expiryDate: "31-12-2026" }), BadRequestException);
    assert.throws(() => createScientificDocumentPipe.transform({ ...valid, changeNote: "c".repeat(501) }), BadRequestException);

    const updated = updateScientificDocumentPipe.transform({
      planYear: "",
      expiryDate: "",
      organizationUnitId: null,
      changeNote: "Bổ sung"
    });
    assert.deepEqual(updated, {
      planYear: null,
      expiryDate: "",
      organizationUnitId: null,
      changeNote: "Bổ sung"
    });

    const query = queryScientificDocumentsPipe.transform({
      category: "PLAN",
      planYear: "2026",
      issuingAuthority: "  Bộ KH&CN ",
      organizationUnitId: " unit-1 ",
      status: "INACTIVE"
    });
    assert.deepEqual(query, {
      category: "PLAN",
      search: undefined,
      status: "INACTIVE",
      planYear: 2026,
      issuingAuthority: "Bộ KH&CN",
      organizationUnitId: "unit-1"
    });
    assert.equal(queryScientificDocumentsPipe.transform({ planYear: "" }).planYear, undefined);
    assert.throws(() => queryScientificDocumentsPipe.transform({ planYear: "1999" }), BadRequestException);
  });
});
