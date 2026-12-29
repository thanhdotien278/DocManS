"use client";

import { Download } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { getProposalAttachmentDownloadUrl } from "@/lib/research-proposals-api";

export type AttachmentListItem = { id: string; fileName: string; sizeBytes: number; createdAt: string; note?: string };

const formatSize = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`);

/** Ô tệp của theme Workbench: loại tệp, tên, dung lượng, ngày, nút tải về. */
export function AttachmentList({ files }: { files: AttachmentListItem[] }) {
  const { t, tf } = useI18n();
  return (
    <ul className="inst-files">
      {files.map((file) => (
        <li key={file.id}>
          <span className="inst-file-type" aria-hidden="true">{file.fileName.includes(".") ? file.fileName.split(".").pop()!.slice(0, 4).toUpperCase() : "TỆP"}</span>
          <div>
            <span className="record-title">{file.fileName}</span>
            <span className="record-meta">
              {[file.note, formatSize(file.sizeBytes), file.createdAt ? tf("Tải lên {date}", { date: new Date(file.createdAt).toLocaleDateString("vi-VN") }) : ""].filter(Boolean).join(" · ")}
            </span>
          </div>
          <div className="button-row">
            <a className="button" href={getProposalAttachmentDownloadUrl(file.id)}>
              <Download size={15} aria-hidden="true" />
              {t("Tải về")}<span className="sr-only"> {file.fileName}</span>
            </a>
          </div>
        </li>
      ))}
    </ul>
  );
}
