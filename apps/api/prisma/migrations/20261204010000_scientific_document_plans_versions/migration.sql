-- AlterTable
ALTER TABLE "scientific_documents"
  ADD COLUMN "plan_year" INTEGER,
  ADD COLUMN "expiry_date" TIMESTAMP(3),
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "organization_unit_id" TEXT,
  ADD COLUMN "replaced_by_document_id" TEXT;

-- CreateTable
CREATE TABLE "scientific_document_versions" (
  "id" TEXT NOT NULL,
  "document_id" TEXT NOT NULL,
  "version_number" INTEGER NOT NULL,
  "file_name" TEXT NOT NULL,
  "file_size" INTEGER NOT NULL,
  "mime_type" TEXT NOT NULL,
  "storage_object_key" TEXT NOT NULL,
  "change_note" TEXT,
  "uploaded_by_id" TEXT NOT NULL,
  "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "scientific_document_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "scientific_documents_plan_year_idx" ON "scientific_documents"("plan_year");
CREATE INDEX "scientific_documents_organization_unit_id_idx" ON "scientific_documents"("organization_unit_id");
CREATE UNIQUE INDEX "scientific_document_versions_document_id_version_number_key" ON "scientific_document_versions"("document_id", "version_number");
CREATE INDEX "scientific_document_versions_document_id_uploaded_at_idx" ON "scientific_document_versions"("document_id", "uploaded_at");

-- AddForeignKey
ALTER TABLE "scientific_documents" ADD CONSTRAINT "scientific_documents_organization_unit_id_fkey" FOREIGN KEY ("organization_unit_id") REFERENCES "organization_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "scientific_documents" ADD CONSTRAINT "scientific_documents_replaced_by_document_id_fkey" FOREIGN KEY ("replaced_by_document_id") REFERENCES "scientific_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "scientific_document_versions" ADD CONSTRAINT "scientific_document_versions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "scientific_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scientific_document_versions" ADD CONSTRAINT "scientific_document_versions_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill version 1 for existing scientific documents
INSERT INTO "scientific_document_versions" (
  "id",
  "document_id",
  "version_number",
  "file_name",
  "file_size",
  "mime_type",
  "storage_object_key",
  "change_note",
  "uploaded_by_id",
  "uploaded_at"
)
SELECT
  gen_random_uuid()::text,
  "id",
  1,
  "file_name",
  "file_size",
  "mime_type",
  "storage_object_key",
  NULL,
  "created_by_id",
  "created_at"
FROM "scientific_documents";
