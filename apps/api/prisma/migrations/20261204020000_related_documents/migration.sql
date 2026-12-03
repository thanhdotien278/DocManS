-- CreateTable
CREATE TABLE "related_documents" (
  "id" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "document_kind" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "document_number" TEXT,
  "issuing_authority" TEXT,
  "issued_date" TIMESTAMP(3),
  "note" TEXT,
  "scientific_document_id" TEXT,
  "file_record_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "created_by_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "deleted_at" TIMESTAMP(3),

  CONSTRAINT "related_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "related_documents_entity_type_entity_id_deleted_at_idx" ON "related_documents"("entity_type", "entity_id", "deleted_at");
CREATE INDEX "related_documents_scientific_document_id_idx" ON "related_documents"("scientific_document_id");
CREATE INDEX "related_documents_file_record_id_idx" ON "related_documents"("file_record_id");
CREATE INDEX "related_documents_document_kind_idx" ON "related_documents"("document_kind");

-- AddForeignKey
ALTER TABLE "related_documents" ADD CONSTRAINT "related_documents_scientific_document_id_fkey" FOREIGN KEY ("scientific_document_id") REFERENCES "scientific_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "related_documents" ADD CONSTRAINT "related_documents_file_record_id_fkey" FOREIGN KEY ("file_record_id") REFERENCES "file_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "related_documents" ADD CONSTRAINT "related_documents_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Check constraints
ALTER TABLE "related_documents" ADD CONSTRAINT "related_documents_entity_type_check" CHECK ("entity_type" IN ('research_proposal', 'approved_project', 'scientific_conference'));
ALTER TABLE "related_documents" ADD CONSTRAINT "related_documents_document_kind_check" CHECK ("document_kind" IN ('PLAN', 'DECISION', 'CONTRACT', 'ANNOUNCEMENT', 'MINUTES', 'REPORT', 'OFFICIAL_LETTER', 'LEGAL_REFERENCE', 'OTHER'));
ALTER TABLE "related_documents" ADD CONSTRAINT "related_documents_status_check" CHECK ("status" IN ('ACTIVE', 'ARCHIVED', 'DELETED'));
ALTER TABLE "related_documents" ADD CONSTRAINT "related_documents_source_check" CHECK ("scientific_document_id" IS NOT NULL OR "file_record_id" IS NOT NULL);
