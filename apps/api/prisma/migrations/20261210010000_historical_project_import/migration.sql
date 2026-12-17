ALTER TABLE "approved_projects"
  ALTER COLUMN "proposal_id" DROP NOT NULL,
  ALTER COLUMN "source_submission_event_id" DROP NOT NULL,
  ALTER COLUMN "source_decision_id" DROP NOT NULL,
  ADD COLUMN "origin" TEXT NOT NULL DEFAULT 'proposal',
  ADD COLUMN "historical_year" INTEGER,
  ADD COLUMN "import_batch_id" TEXT;

CREATE INDEX "approved_projects_origin_historical_year_idx" ON "approved_projects"("origin", "historical_year");
CREATE INDEX "approved_projects_import_batch_id_idx" ON "approved_projects"("import_batch_id");

ALTER TABLE "approved_projects"
  ADD CONSTRAINT "approved_projects_origin_check"
    CHECK ("origin" IN ('proposal', 'historical_import')),
  ADD CONSTRAINT "approved_projects_origin_proposal_check"
    CHECK ("origin" <> 'proposal' OR ("proposal_id" IS NOT NULL AND "source_submission_event_id" IS NOT NULL AND "source_decision_id" IS NOT NULL)),
  ADD CONSTRAINT "approved_projects_origin_historical_year_check"
    CHECK ("origin" <> 'historical_import' OR "historical_year" IS NOT NULL);
