import { apiFetch } from "@/lib/csrf";
import { getApiBaseUrl } from "@/lib/session";

export type ManagementPortfolioCatalogOption = {
  code: string;
  name: string;
};

export type ManagementPortfolioItem = {
  id: string;
  proposalTypeCode: string | null;
  proposalTypeLabel: string | null;
  proposalNatureCode: string | null;
  proposalNatureLabel: string | null;
  createdAt: string;
};

export type ManagementPortfolioOfficerSummary = {
  userId: string;
  displayName: string;
  username: string;
  unit: string;
  activeProposalCount: number;
  activeProjectCount: number;
  portfolios: ManagementPortfolioItem[];
};

export type ManagementPortfoliosResponse = {
  officers: ManagementPortfolioOfficerSummary[];
  unassignedCount: number;
  catalogs: {
    levels: ManagementPortfolioCatalogOption[];
    natures: ManagementPortfolioCatalogOption[];
  };
};

export type CreateManagementPortfolioInput = {
  officerUserId: string;
  proposalTypeCode?: string | null;
  proposalNatureCode?: string | null;
};

export type CreateManagementPortfolioResponse = {
  portfolio: {
    id: string;
    officerUserId: string;
    proposalTypeCode: string | null;
    proposalTypeLabel: string | null;
    proposalNatureCode: string | null;
    proposalNatureLabel: string | null;
    assignedById: string;
    createdAt: string;
  };
};

export type AssignUnassignedProposalsResponse = {
  assignedCount: number;
  skippedCount: number;
  assignments: Array<{
    proposalId: string;
    proposalCode: string | null;
    officerUserId: string;
    officerDisplayName: string;
  }>;
};

async function requestJson<T>(path: string, init?: RequestInit, fallbackMessage = "Không thể xử lý yêu cầu mảng phụ trách."): Promise<T> {
  const response = await apiFetch(`${getApiBaseUrl()}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...init?.headers
    }
  });

  const body = (await response.json().catch(() => ({}))) as { message?: string | string[] };
  if (!response.ok) {
    const message = typeof body.message === "string"
      ? body.message
      : Array.isArray(body.message) && body.message.length > 0
        ? body.message.join(" ")
        : fallbackMessage;
    throw new Error(message);
  }

  return body as T;
}

/** Tải danh sách chuyên viên, mảng phụ trách đang hiệu lực và số hồ sơ chưa giao. */
export async function loadManagementPortfolios() {
  return requestJson<ManagementPortfoliosResponse>("/management-portfolios", undefined, "Không thể tải danh sách mảng phụ trách.");
}

/** Thêm mới một mảng phụ trách cho chuyên viên QLKH. */
export async function createManagementPortfolio(input: CreateManagementPortfolioInput) {
  return requestJson<CreateManagementPortfolioResponse>(
    "/management-portfolios",
    {
      method: "POST",
      body: JSON.stringify(input)
    },
    "Không thể thêm mảng phụ trách."
  );
}

/** Gỡ (thu hồi hiệu lực) một mảng phụ trách theo mã bản ghi. */
export async function revokeManagementPortfolio(id: string) {
  return requestJson<{ ok: boolean }>(
    `/management-portfolios/${encodeURIComponent(id)}`,
    { method: "DELETE" },
    "Không thể gỡ mảng phụ trách."
  );
}

/** Giao hàng loạt các hồ sơ chưa có chuyên viên phụ trách theo mảng đã cấu hình. */
export async function assignUnassignedProposals() {
  return requestJson<AssignUnassignedProposalsResponse>(
    "/management-portfolios/assign-unassigned",
    { method: "POST" },
    "Không thể giao các hồ sơ chưa có người phụ trách."
  );
}
