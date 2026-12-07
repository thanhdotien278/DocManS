"use client";

import { OfficialDocumentDialog } from "@/components/research-proposals/official-document-dialog";
import { buildDecisionHtml } from "@/lib/decision-document";
import { INSTITUTION_NAME } from "@/lib/institution";
import { useI18n } from "@/lib/i18n";
import { councilDecisionDocument, type CouncilDecisionInput } from "@/lib/decision-templates";
import { exportCouncilDecisionWord } from "@/lib/word-export";

export interface OfficialCouncilDecisionModalProps {
  isOpen: boolean;
  onClose: () => void;
  proposal: CouncilDecisionInput;
}

/** Xem trước, in/PDF và xuất Word Quyết định thành lập Hội đồng xét duyệt thuyết minh. */
export function OfficialCouncilDecisionModal({ isOpen, onClose, proposal }: OfficialCouncilDecisionModalProps) {
  const { tf } = useI18n();
  if (!isOpen) return null;

  const html = buildDecisionHtml(councilDecisionDocument(proposal));

  return (
    <OfficialDocumentDialog
      isOpen={isOpen}
      onClose={onClose}
      title="Quyết định thành lập Hội đồng xét duyệt thuyết minh"
      subtitle={tf("Quyết định thành lập Hội đồng xét duyệt - {name}", { name: INSTITUTION_NAME })}
      html={html}
      onDownloadWord={() => exportCouncilDecisionWord(proposal)}
    />
  );
}
