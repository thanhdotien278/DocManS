import type { Prisma } from "@prisma/client";

export type NotificationSourceType =
  | "approval"
  | "proposal"
  | "review_assignment"
  | "ethics_dossier"
  | "acceptance_dossier"
  | "acceptance_council"
  | "irb_council"
  | "irb_certificate"
  | "registration_request"
  | "project_funding"
  | "project_liquidation"
  | "conference"
  | "conference_management"
  | "scientific_document"
  | "related_document";

export function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

/**
 * Liên kết tuyệt đối cho email. Gốc lấy từ APP_BASE_URL, nếu không có thì từ ACCOUNT_LOGIN_URL.
 * Chỉ nhận đường dẫn nội bộ bắt đầu bằng "/"; thiếu cấu hình thì trả chuỗi rỗng.
 */
export function absoluteLink(link: string | undefined, env: Record<string, string | undefined> = process.env) {
  if (!link || !link.startsWith("/") || link.startsWith("//")) return "";
  const bases: string[] = [];
  if (env.APP_BASE_URL) bases.push(env.APP_BASE_URL.replace(/\/+$/, "") + "/");
  if (env.ACCOUNT_LOGIN_URL) bases.push(env.ACCOUNT_LOGIN_URL.replace(/[^/]*$/, ""));
  for (const base of bases) {
    try {
      const url = new URL(base);
      if (url.protocol !== "https:" && url.protocol !== "http:") continue;
      return new URL(link.slice(1), url).toString();
    } catch {
      continue;
    }
  }
  return "";
}

export type NotificationEvent = {
  userIds: Array<string | null | undefined>;
  /** Người thực hiện và người không được nhận (tác giả, người xung đột...). */
  exclude?: Array<string | null | undefined>;
  type: string;
  title: string;
  body: string;
  link?: string;
  sourceType: NotificationSourceType;
  sourceId: string;
  idempotencyKey: string;
};

/**
 * Ghi thông báo trong transaction nghiệp vụ của caller (Story 11.1): lỗi ở đây rollback cả thao tác.
 * Chỉ tài khoản đang hoạt động; trùng `(userId, idempotencyKey)` bị bỏ qua.
 */
export async function notifyUsers(tx: Prisma.TransactionClient, event: NotificationEvent) {
  const excluded = new Set(event.exclude?.filter(Boolean));
  const ids = [...new Set(event.userIds.filter((id): id is string => Boolean(id) && !excluded.has(id!)))];
  if (!ids.length) return 0;
  const active = await tx.user.findMany({ where: { id: { in: ids }, status: "active" }, select: { id: true } });
  if (!active.length) return 0;
  const { userIds: _userIds, exclude: _exclude, ...data } = event;
  const result = await tx.userNotification.createMany({ data: active.map((user) => ({ ...data, userId: user.id, link: data.link ?? null })), skipDuplicates: true });
  return result.count;
}
