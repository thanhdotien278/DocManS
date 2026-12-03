"use client";

import { useEffect, useState } from "react";
import { Briefcase, FileCheck2 } from "lucide-react";
import { useSession } from "@/components/auth/session-provider";
import { ManagementPortfolioPanel } from "@/components/research-proposals/management-portfolio-panel";
import { ResearchProposalsPanel } from "@/components/research-proposals/research-proposals-panel";
import { useI18n } from "@/lib/i18n";

type ReviewTab = "reviews" | "portfolios";

export function ReviewsWorkspace() {
  const { account } = useSession();
  const { t } = useI18n();
  const canManagePortfolios =
    account?.systemRole === "RESEARCH_MANAGEMENT_HEAD" ||
    account?.systemRole === "RESEARCH_BOARD_HEAD";
  const [activeTab, setActiveTab] = useState<ReviewTab>("reviews");

  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab === "portfolios" && canManagePortfolios) setActiveTab("portfolios");
    else if (tab === "reviews") setActiveTab("reviews");
  }, [canManagePortfolios]);

  const effectiveTab: ReviewTab = canManagePortfolios ? activeTab : "reviews";

  return (
    <>
      {canManagePortfolios ? (
        <nav className="tabs-nav" aria-label={t("Phân hệ Đánh giá hồ sơ")} style={{ marginBottom: "20px" }}>
          <button
            type="button"
            className={`tab-btn ${effectiveTab === "reviews" ? "active" : ""}`}
            onClick={() => setActiveTab("reviews")}
          >
            <FileCheck2 size={16} aria-hidden="true" />
            <span>{t("Hồ sơ cần đánh giá")}</span>
          </button>
          <button
            type="button"
            className={`tab-btn ${effectiveTab === "portfolios" ? "active" : ""}`}
            onClick={() => setActiveTab("portfolios")}
          >
            <Briefcase size={16} aria-hidden="true" />
            <span>{t("Mảng phụ trách của chuyên viên")}</span>
          </button>
        </nav>
      ) : null}

      {effectiveTab === "portfolios" ? (
        <ManagementPortfolioPanel />
      ) : (
        <ResearchProposalsPanel allowCreate={false} initialReviewQueue="recheck" />
      )}
    </>
  );
}
