ALTER TABLE "approved_projects"
  ALTER COLUMN "proposal_id" DROP NOT NULL,
  ALTER COLUMN "source_submission_event_id" DROP NOT NULL,
  ALTER COLUMN "source_decision_id" DROP NOT NULL,
  ADD COLUMN "origin" TEXT NOT NULL DEFAULT 'proposal',
  ADD COLUMN "historical_year" INTEGER,
  ADD COLUMN "import_batch_id" TEXT;

CREATE INDEX "approved_projects_origin_historical_year_idx" ON "approved_projects"("origin", "historical_year");
CREATE INDEX "approved_projects_import_batch_id_idx" ON "approved_projects"("import_batch_id");
