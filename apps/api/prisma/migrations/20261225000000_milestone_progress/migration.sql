-- Story 16.1: phần trăm hoàn thành mốc do chủ nhiệm hoặc thành viên phụ trách ghi.
ALTER TABLE "project_milestones"
  ADD COLUMN "progress_percent" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "progress_updated_by_id" TEXT,
  ADD COLUMN "progress_updated_at" TIMESTAMP(3);
