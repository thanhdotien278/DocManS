-- AlterTable
ALTER TABLE "ethics_dossiers" ADD COLUMN "supplement_deadline" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ethics_dossier_supplement_requests" (
    "id" TEXT NOT NULL,
    "dossier_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "conclusion_id" TEXT,
    "requested_by_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "deadline" TIMESTAMP(3) NOT NULL,
    "resolved_at" TIMESTAMP(3),
    "resolved_version" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ethics_dossier_supplement_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ethics_dossier_supplement_requests_source_check" CHECK ("source" IN ('staff_check', 'irb_conditional', 'irb_rejected'))
);

-- CreateTable
CREATE TABLE "irb_councils" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "round_number" INTEGER NOT NULL DEFAULT 1,
    "dossier_version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "planned_meeting_date" DATE,
    "established_at" TIMESTAMP(3),
    "establishment_decision_number" TEXT,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "irb_councils_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "irb_councils_status_check" CHECK ("status" IN ('draft', 'in_approval', 'established', 'superseded'))
);

-- CreateTable
CREATE TABLE "irb_council_members" (
    "id" TEXT NOT NULL,
    "council_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "council_role" TEXT NOT NULL,
    "invitation_status" TEXT NOT NULL DEFAULT 'invited',
    "decline_reason" TEXT,
    "revoke_reason" TEXT,
    "invited_by_id" TEXT NOT NULL,
    "invited_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "responded_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "council_established_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "irb_council_members_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "irb_council_members_role_check" CHECK ("council_role" IN ('council_chair', 'council_secretary', 'reviewer', 'committee_member')),
    CONSTRAINT "irb_council_members_invitation_status_check" CHECK ("invitation_status" IN ('invited', 'accepted', 'declined', 'revoked'))
);

-- CreateTable
CREATE TABLE "irb_reviews" (
    "id" TEXT NOT NULL,
    "council_id" TEXT NOT NULL,
    "member_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "reviewer_user_id" TEXT NOT NULL,
    "dossier_version" INTEGER NOT NULL DEFAULT 1,
    "recommendation" TEXT,
    "comment" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "submitted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "irb_reviews_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "irb_reviews_status_check" CHECK ("status" IN ('draft', 'submitted')),
    CONSTRAINT "irb_reviews_recommendation_check" CHECK ("recommendation" IS NULL OR "recommendation" IN ('approved', 'approved_with_conditions', 'rejected'))
);

-- CreateTable
CREATE TABLE "irb_conclusions" (
    "id" TEXT NOT NULL,
    "council_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "dossier_version" INTEGER NOT NULL DEFAULT 1,
    "decision" TEXT NOT NULL,
    "risk_level" TEXT NOT NULL,
    "research_subjects" TEXT NOT NULL,
    "meeting_date" DATE NOT NULL,
    "summary_comment" TEXT NOT NULL,
    "conditions_or_requirements" TEXT,
    "supplement_deadline" TIMESTAMP(3),
    "return_reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "created_by_id" TEXT NOT NULL,
    "finalized_by_id" TEXT,
    "finalized_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "irb_conclusions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "irb_conclusions_status_check" CHECK ("status" IN ('draft', 'finalized')),
    CONSTRAINT "irb_conclusions_decision_check" CHECK ("decision" IN ('approved', 'approved_with_conditions', 'rejected')),
    CONSTRAINT "irb_conclusions_risk_level_check" CHECK ("risk_level" IN ('minimal', 'low', 'moderate', 'high'))
);

-- CreateTable
CREATE TABLE "irb_certificates" (
    "id" TEXT NOT NULL,
    "certificate_number" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "council_id" TEXT NOT NULL,
    "conclusion_id" TEXT NOT NULL,
    "approval_submission_id" TEXT,
    "dossier_version" INTEGER NOT NULL DEFAULT 1,
    "issued_by_id" TEXT NOT NULL,
    "signer_title" TEXT NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL,
    "valid_from" TIMESTAMP(3) NOT NULL,
    "valid_until" TIMESTAMP(3) NOT NULL,
    "snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "irb_certificates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ethics_dossier_supplement_requests_dossier_id_idx" ON "ethics_dossier_supplement_requests"("dossier_id");

-- CreateIndex
CREATE INDEX "ethics_dossier_supplement_requests_project_id_idx" ON "ethics_dossier_supplement_requests"("project_id");

-- CreateIndex
CREATE INDEX "irb_councils_project_id_status_idx" ON "irb_councils"("project_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "irb_councils_project_id_round_number_key" ON "irb_councils"("project_id", "round_number");

-- CreateIndex
CREATE INDEX "irb_council_members_council_id_idx" ON "irb_council_members"("council_id");

-- CreateIndex
CREATE INDEX "irb_council_members_project_id_idx" ON "irb_council_members"("project_id");

-- CreateIndex
CREATE INDEX "irb_council_members_user_id_idx" ON "irb_council_members"("user_id");

-- CreateIndex
CREATE INDEX "irb_reviews_council_id_idx" ON "irb_reviews"("council_id");

-- CreateIndex
CREATE INDEX "irb_reviews_project_id_idx" ON "irb_reviews"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "irb_reviews_council_id_member_id_key" ON "irb_reviews"("council_id", "member_id");

-- CreateIndex
CREATE INDEX "irb_conclusions_project_id_idx" ON "irb_conclusions"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "irb_conclusions_council_id_revision_key" ON "irb_conclusions"("council_id", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "irb_certificates_certificate_number_key" ON "irb_certificates"("certificate_number");

-- CreateIndex
CREATE UNIQUE INDEX "irb_certificates_conclusion_id_key" ON "irb_certificates"("conclusion_id");

-- CreateIndex
CREATE INDEX "irb_certificates_project_id_idx" ON "irb_certificates"("project_id");

-- AddForeignKey
ALTER TABLE "ethics_dossier_supplement_requests" ADD CONSTRAINT "ethics_dossier_supplement_requests_dossier_id_fkey" FOREIGN KEY ("dossier_id") REFERENCES "ethics_dossiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ethics_dossier_supplement_requests" ADD CONSTRAINT "ethics_dossier_supplement_requests_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "approved_projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ethics_dossier_supplement_requests" ADD CONSTRAINT "ethics_dossier_supplement_requests_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "irb_councils" ADD CONSTRAINT "irb_councils_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "approved_projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "irb_councils" ADD CONSTRAINT "irb_councils_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "irb_council_members" ADD CONSTRAINT "irb_council_members_council_id_fkey" FOREIGN KEY ("council_id") REFERENCES "irb_councils"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "irb_council_members" ADD CONSTRAINT "irb_council_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "irb_council_members" ADD CONSTRAINT "irb_council_members_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "irb_reviews" ADD CONSTRAINT "irb_reviews_council_id_fkey" FOREIGN KEY ("council_id") REFERENCES "irb_councils"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "irb_reviews" ADD CONSTRAINT "irb_reviews_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "irb_council_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "irb_reviews" ADD CONSTRAINT "irb_reviews_reviewer_user_id_fkey" FOREIGN KEY ("reviewer_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "irb_conclusions" ADD CONSTRAINT "irb_conclusions_council_id_fkey" FOREIGN KEY ("council_id") REFERENCES "irb_councils"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "irb_conclusions" ADD CONSTRAINT "irb_conclusions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "irb_conclusions" ADD CONSTRAINT "irb_conclusions_finalized_by_id_fkey" FOREIGN KEY ("finalized_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "irb_certificates" ADD CONSTRAINT "irb_certificates_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "approved_projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "irb_certificates" ADD CONSTRAINT "irb_certificates_council_id_fkey" FOREIGN KEY ("council_id") REFERENCES "irb_councils"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "irb_certificates" ADD CONSTRAINT "irb_certificates_conclusion_id_fkey" FOREIGN KEY ("conclusion_id") REFERENCES "irb_conclusions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "irb_certificates" ADD CONSTRAINT "irb_certificates_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Bảo vệ bằng chứng: nhận xét IRB đã gửi và kết luận IRB đã chốt là bất biến (tương tự protect_submitted_proposal_review).
CREATE OR REPLACE FUNCTION protect_submitted_irb_review() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'submitted' THEN
      RAISE EXCEPTION 'submitted irb reviews are immutable';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'submitted' AND (
    NEW.council_id IS DISTINCT FROM OLD.council_id OR
    NEW.member_id IS DISTINCT FROM OLD.member_id OR
    NEW.project_id IS DISTINCT FROM OLD.project_id OR
    NEW.reviewer_user_id IS DISTINCT FROM OLD.reviewer_user_id OR
    NEW.dossier_version IS DISTINCT FROM OLD.dossier_version OR
    NEW.recommendation IS DISTINCT FROM OLD.recommendation OR
    NEW.comment IS DISTINCT FROM OLD.comment OR
    NEW.status IS DISTINCT FROM OLD.status OR
    NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
  ) THEN
    RAISE EXCEPTION 'submitted irb reviews are immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER irb_reviews_submitted_immutable
  BEFORE UPDATE ON "irb_reviews"
  FOR EACH ROW EXECUTE FUNCTION protect_submitted_irb_review();

CREATE TRIGGER irb_reviews_submitted_immutable_delete
  BEFORE DELETE ON "irb_reviews"
  FOR EACH ROW EXECUTE FUNCTION protect_submitted_irb_review();

CREATE OR REPLACE FUNCTION protect_finalized_irb_conclusion() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'finalized' THEN
      RAISE EXCEPTION 'finalized irb conclusions are immutable';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'finalized' AND (
    NEW.council_id IS DISTINCT FROM OLD.council_id OR
    NEW.project_id IS DISTINCT FROM OLD.project_id OR
    NEW.revision IS DISTINCT FROM OLD.revision OR
    NEW.dossier_version IS DISTINCT FROM OLD.dossier_version OR
    NEW.decision IS DISTINCT FROM OLD.decision OR
    NEW.risk_level IS DISTINCT FROM OLD.risk_level OR
    NEW.research_subjects IS DISTINCT FROM OLD.research_subjects OR
    NEW.meeting_date IS DISTINCT FROM OLD.meeting_date OR
    NEW.summary_comment IS DISTINCT FROM OLD.summary_comment OR
    NEW.conditions_or_requirements IS DISTINCT FROM OLD.conditions_or_requirements OR
    NEW.supplement_deadline IS DISTINCT FROM OLD.supplement_deadline OR
    NEW.return_reason IS DISTINCT FROM OLD.return_reason OR
    NEW.status IS DISTINCT FROM OLD.status OR
    NEW.created_by_id IS DISTINCT FROM OLD.created_by_id OR
    NEW.finalized_by_id IS DISTINCT FROM OLD.finalized_by_id OR
    NEW.finalized_at IS DISTINCT FROM OLD.finalized_at
  ) THEN
    RAISE EXCEPTION 'finalized irb conclusions are immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER irb_conclusions_finalized_immutable
  BEFORE UPDATE ON "irb_conclusions"
  FOR EACH ROW EXECUTE FUNCTION protect_finalized_irb_conclusion();

CREATE TRIGGER irb_conclusions_finalized_immutable_delete
  BEFORE DELETE ON "irb_conclusions"
  FOR EACH ROW EXECUTE FUNCTION protect_finalized_irb_conclusion();
