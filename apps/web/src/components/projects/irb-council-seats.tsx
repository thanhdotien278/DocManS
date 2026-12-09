"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { SectionCard } from "@/components/ui/section-card";
import { useI18n } from "@/lib/i18n";
import { listMyIrbSeats, type IrbCouncilSeat } from "@/lib/irb-council-api";
import { INVITATION_STATUS_LABELS, projectStatusLabel } from "@/lib/projects-api";

function formatDate(value: string | null) {
  return value ? new Intl.DateTimeFormat("vi-VN", { timeZone: "UTC" }).format(new Date(value)) : "";
}

/** Ghế hội đồng đạo đức (IRB) còn hiệu lực của người xem; rỗng thì ẩn, lỗi thì báo một dòng. */
export function IrbCouncilSeats() {
  const { t, tf } = useI18n();
  const [seats, setSeats] = useState<IrbCouncilSeat[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    listMyIrbSeats().then(setSeats).catch((thrown) => setError(thrown instanceof Error ? thrown.message : t("Không tải được danh sách.")));
  }, []);

  if (error) {
    return <p className="state-message error" role="alert">{tf("Không tải được hội đồng đạo đức (IRB) của bạn: {error}", { error })}</p>;
  }
  if (!seats.length) return null;

  const statusText = (seat: IrbCouncilSeat) => {
    if (seat.invitationStatus === "invited") return t(INVITATION_STATUS_LABELS.invited);
    if (seat.councilStatus === "established") return t("Đã thành lập");
    if (seat.councilStatus === "in_approval") return t("Đã nhận lời · Đang trình thành lập");
    return t("Đã nhận lời · Đang lập");
  };
  const tone = (seat: IrbCouncilSeat) => (seat.invitationStatus === "invited" ? "warning" : "success");
  const href = (seat: IrbCouncilSeat) => `/projects/${seat.projectId}/irb-council`;

  return (
    <SectionCard title="Hội đồng Đạo đức (IRB)" subtitle="Lời mời và vị trí của bạn trong hội đồng đạo đức nghiên cứu y sinh học.">
      <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Hội đồng Đạo đức (IRB) của tôi")}>
        <table className="data-table">
          <thead>
            <tr>
              <th>{t("Đề tài")}</th>
              <th>{t("Vai trò")}</th>
              <th>{t("Trạng thái")}</th>
              <th>{t("Ngày họp dự kiến")}</th>
              <th>{t("Thao tác")}</th>
            </tr>
          </thead>
          <tbody>
            {seats.map((seat) => (
              <tr key={seat.memberId}>
                <td>
                  <span className="record-title">{seat.projectTitle}</span>
                  <span className="record-meta">
                    {[seat.projectCode, tf("Vòng {round}", { round: seat.roundNumber }), seat.projectStatus ? t(projectStatusLabel(seat.projectStatus)) : null].filter(Boolean).join(" · ")}
                  </span>
                </td>
                <td>{t(seat.councilRoleLabel)}</td>
                <td><span className={`status-badge ${tone(seat)}`}>{statusText(seat)}</span></td>
                <td>{formatDate(seat.plannedMeetingDate) || t("Chưa đặt")}</td>
                <td><Link className="button" href={href(seat)}>{seat.invitationStatus === "invited" ? t("Xem lời mời") : t("Mở hội đồng")}</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mobile-list">
        {seats.map((seat) => (
          <article className="list-card" key={seat.memberId}>
            <div className="list-card-header">
              <span className="record-title">{seat.projectTitle}</span>
              <span className={`status-badge ${tone(seat)}`}>{statusText(seat)}</span>
            </div>
            <span className="record-meta">
              {t(seat.councilRoleLabel)} · {tf("Vòng {round}", { round: seat.roundNumber })} · {formatDate(seat.plannedMeetingDate) || t("Chưa đặt ngày họp")}
            </span>
            <Link className="button" href={href(seat)}>{seat.invitationStatus === "invited" ? t("Xem lời mời") : t("Mở hội đồng")}</Link>
          </article>
        ))}
      </div>
    </SectionCard>
  );
}
