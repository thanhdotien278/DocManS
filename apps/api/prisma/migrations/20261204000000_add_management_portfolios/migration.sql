-- CreateTable
CREATE TABLE "management_portfolios" (
    "id" TEXT NOT NULL,
    "officer_user_id" TEXT NOT NULL,
    "proposal_type_code" TEXT,
    "proposal_nature_code" TEXT,
    "assigned_by_id" TEXT NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "revoked_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "management_portfolios_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "management_portfolios_officer_user_id_revoked_at_idx" ON "management_portfolios"("officer_user_id", "revoked_at");

-- CreateIndex
CREATE INDEX "management_portfolios_proposal_type_code_proposal_nature_co_idx" ON "management_portfolios"("proposal_type_code", "proposal_nature_code", "revoked_at");

-- Partial unique index: không cho phép 2 mảng đang hiệu lực trùng (officer, proposalTypeCode, proposalNatureCode) kể cả khi có cột NULL.
CREATE UNIQUE INDEX "management_portfolios_active_unique"
  ON "management_portfolios" ("officer_user_id", COALESCE("proposal_type_code", ''), COALESCE("proposal_nature_code", ''))
  WHERE "revoked_at" IS NULL;

-- AddForeignKey
ALTER TABLE "management_portfolios" ADD CONSTRAINT "management_portfolios_officer_user_id_fkey" FOREIGN KEY ("officer_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "management_portfolios" ADD CONSTRAINT "management_portfolios_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "management_portfolios" ADD CONSTRAINT "management_portfolios_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
