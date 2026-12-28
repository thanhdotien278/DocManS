import type { PrismaService } from "../infrastructure/prisma/prisma.service.js";

// Hai tuỳ chọn của admin cho người đang giữ ghế hội đồng IRB; chưa lưu hoặc đọc lỗi thì chặn.
export const IRB_SEAT_SIGNER_KEY = "irb_member_can_sign_own_project";
export const IRB_SEAT_OBSERVER_KEY = "irb_observer_can_read_ethics_dossier";

export const IRB_CONFLICT_PARAMETER_LABELS = {
  [IRB_SEAT_SIGNER_KEY]: "Cho phép Giám đốc/PGĐ ký đề tài mà mình giữ ghế hội đồng IRB",
  [IRB_SEAT_OBSERVER_KEY]: "Cho phép Phó phòng/PGĐ theo dõi giữ ghế hội đồng IRB đọc hồ sơ đạo đức"
} as const;

export async function irbConflictOptionEnabled(prisma: Pick<PrismaService, "systemParameter">, key: keyof typeof IRB_CONFLICT_PARAMETER_LABELS) {
  try {
    return (await prisma.systemParameter.findUnique({ where: { key } }))?.value === "true";
  } catch {
    return false;
  }
}
