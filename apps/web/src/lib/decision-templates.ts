import {
  academyUnit,
  BLANK,
  DECISION_BASES,
  decisionDateLine,
  decisionRecipients,
  esc,
  memberAppendix,
  officialName,
  officialNameFromDisplay,
  shortDate,
  signerLine,
  topicClause,
  type DecisionDocument
} from "@/lib/decision-document";
import { INSTITUTION_NAME, INSTITUTION_NAME_UPPER, RESEARCH_OFFICE_NAME, mentionsInstitution } from "@/lib/institution";
import { getProposalLevelLabel } from "@/lib/proposal-classification";
import { numberToVietnameseWords } from "@/lib/vietnamese-currency";

/** Nội dung từng loại quyết định theo mẫu Phòng KHQS; thể thức chung ở decision-document.ts. */

/** Chức danh ký thay Giám đốc: Phó GĐ phụ trách Khoa học ký "KT. GIÁM ĐỐC / PHÓ GIÁM ĐỐC". */
export function directorSignatureTitle(signerRole?: string | null) {
  return signerRole === "SCIENCE_DEPUTY_DIRECTOR" ? ["KT. GIÁM ĐỐC", "PHÓ GIÁM ĐỐC"] : ["GIÁM ĐỐC"];
}

type CouncilMemberLike = {
  role?: string | null;
  assignmentRole?: string | null;
  roleLabel?: string | null;
  assignmentRoleLabel?: string | null;
  displayName?: string | null;
  academicTitle?: string | null;
  unit?: string | null;
  organization?: string | null;
  militaryRank?: string | null;
  position?: string | null;
  profileType?: string | null;
};

export type CouncilDecisionInput = {
  code?: string | null;
  title: string;
  ownerDisplayName?: string | null;
  hostOrganizationUnitName?: string | null;
  proposalTypeCode?: string | null;
  startDate?: string | null;
  councilMetadata?: {
    decisionNumber?: string | null;
    decidedAt?: string | null;
    decidedByName?: string | null;
    decidedByRole?: string | null;
    members?: CouncilMemberLike[] | null;
  } | null;
};

/** Vai trò trong Hội đồng xét duyệt và thứ tự ghi trong quyết định (mẫu QĐ 1273/QĐ-HVQY). */
const COUNCIL_ROLE_TEXT: Record<string, string> = {
  chair: "Chủ tịch Hội đồng",
  council_chair: "Chủ tịch Hội đồng",
  vice_chair: "Phó Chủ tịch Hội đồng",
  reviewer_1: "Ủy viên phản biện 1",
  reviewer_2: "Ủy viên phản biện 2",
  reviewer: "Ủy viên phản biện",
  member: "Ủy viên",
  committee_member: "Ủy viên",
  secretary: "Ủy viên, Thư ký khoa học",
  council_secretary: "Ủy viên, Thư ký khoa học"
};

const COUNCIL_ROLE_ORDER = [
  "chair",
  "council_chair",
  "vice_chair",
  "reviewer_1",
  "reviewer_2",
  "reviewer",
  "member",
  "committee_member",
  "secretary",
  "council_secretary"
];

/** "cấp Học viện" trong trích yếu, Điều 1. */
const levelPhrase = (code?: string | null) => {
  const label = code ? getProposalLevelLabel(code) : "";
  return label && label !== "Chưa phân cấp" ? ` ${label.charAt(0).toLocaleLowerCase("vi")}${label.slice(1)}` : "";
};

const vnYear = (value?: string | null) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric" }).format(
    value && !Number.isNaN(new Date(value).valueOf()) ? new Date(value) : new Date()
  );

/**
 * Chức vụ, đơn vị sau họ tên như mẫu: "Phó Giám đốc Học viện"; "Thủ trưởng đơn vị phụ trách khoa học, Học viện"
 * (chức vụ đã nêu đơn vị thì không lặp); "Trưởng ban Công nghệ thông tin, Văn phòng, Học viện"; người ngoài
 * Học viện: chức vụ, cơ quan.
 */
function councilAffiliation(member: CouncilMemberLike) {
  const unit = (member.unit || member.organization || "").trim();
  const position = member.position?.trim() ?? "";
  if (member.profileType === "EXTERNAL") return [position, unit].filter(Boolean).join(", ");
  if (mentionsInstitution(position)) return position;
  const mentionsUnit = !!unit && position.toLocaleLowerCase("vi").includes(unit.toLocaleLowerCase("vi"));
  return [position, mentionsUnit ? "" : unit, INSTITUTION_NAME]
    .filter(Boolean)
    .filter((part, index, parts) => !(part === INSTITUTION_NAME && parts.slice(0, index).some(mentionsInstitution)))
    .join(", ");
}

function memberRoleKey(member: CouncilMemberLike) {
  return (member.role || member.assignmentRole || "").trim();
}

/** "Thiếu tướng, PGS, TS Lê Quang Khải, Phó Giám đốc Học viện: Chủ tịch Hội đồng." */
function councilMemberLine(member: CouncilMemberLike, reviewerNumber?: number) {
  const name = officialName({ militaryRank: member.militaryRank, titles: member.academicTitle, name: member.displayName ?? "" });
  const affiliation = councilAffiliation(member);
  const key = memberRoleKey(member);
  const baseRole = COUNCIL_ROLE_TEXT[key] ?? member.roleLabel ?? member.assignmentRoleLabel ?? "";
  const role = key === "reviewer" && reviewerNumber ? `Ủy viên phản biện ${reviewerNumber}` : baseRole;
  return `${esc(name)}${affiliation ? `, ${esc(affiliation)}` : ""}: ${esc(role)}.`;
}

/** Quyết định thành lập Hội đồng xét duyệt thuyết minh nhiệm vụ KH&CN (mẫu QĐ 1273/QĐ-HVQY). */
export function councilDecisionDocument(proposal: CouncilDecisionInput): DecisionDocument {
  const council = proposal.councilMetadata ?? {};
  const members = [...(Array.isArray(council.members) ? council.members : [])].sort((left, right) => {
    const rank = (member: CouncilMemberLike) => {
      const index = COUNCIL_ROLE_ORDER.indexOf(memberRoleKey(member));
      return index < 0 ? COUNCIL_ROLE_ORDER.length : index;
    };
    return rank(left) - rank(right);
  });
  const genericReviewerCount = members.filter((member) => memberRoleKey(member) === "reviewer").length;
  let reviewerOrdinal = 0;
  const level = levelPhrase(proposal.proposalTypeCode);
  const year = vnYear(proposal.startDate || council.decidedAt);
  const memberLines = members.length
    ? members.map((member, index) => {
        const isGenericReviewer = memberRoleKey(member) === "reviewer";
        if (isGenericReviewer) reviewerOrdinal += 1;
        return `${index + 1}. ${councilMemberLine(member, isGenericReviewer && genericReviewerCount > 1 ? reviewerOrdinal : undefined)}`;
      })
    : [`1. ${BLANK}: Chủ tịch Hội đồng.`];
  return {
    number: council.decisionNumber,
    date: council.decidedAt,
    subjectHtml: `Về việc thành lập Hội đồng xét duyệt thuyết minh nhiệm vụ<br/>khoa học và công nghệ${esc(level)} năm ${esc(year)}`,
    bases: [DECISION_BASES.law, DECISION_BASES.charter, DECISION_BASES.selection, DECISION_BASES.regulation, DECISION_BASES.request],
    articles: [
      [
        `Thành lập Hội đồng xét duyệt thuyết minh nhiệm vụ Khoa học và công nghệ${esc(level)} thực hiện năm ${esc(year)}:`,
        `<b>Tên đề tài:</b> ${esc(proposal.title)}.`,
        `<b>Chủ nhiệm đề tài:</b> ${esc(officialNameFromDisplay(proposal.ownerDisplayName) || BLANK)}.`,
        `<b>Đơn vị:</b> ${esc(academyUnit(proposal.hostOrganizationUnitName))}.`,
        `${esc(INSTITUTION_NAME)} mời và giao nhiệm vụ cho các đồng chí sau tham gia Hội đồng:`,
        ...memberLines
      ].join("\n\n"),
      [
        `Hội đồng có nhiệm vụ đánh giá, xét duyệt thuyết minh các nhiệm vụ Khoa học và công nghệ${esc(level)} thực hiện năm ${esc(year)} theo quy định hiện hành của Nhà nước và Bộ Quốc phòng.`,
        "Đồng chí Chủ tịch Hội đồng được phép ký những văn bản do Hội đồng ban hành và chịu trách nhiệm trước Giám đốc Học viện và pháp luật về những văn bản, tài liệu do mình ký.",
        "Hội đồng tự giải thể sau khi hoàn thành nhiệm vụ."
      ].join("\n\n"),
      `${esc(RESEARCH_OFFICE_NAME)}, các cơ quan đơn vị liên quan, Chủ nhiệm đề tài và các đồng chí có tên tại Điều 1 chịu trách nhiệm thi hành quyết định này./.`
    ],
    recipients: decisionRecipients(),
    signer: { titleLines: directorSignatureTitle(council.decidedByRole), displayName: council.decidedByName }
  };
}

export type ApprovalDecisionInput = {
  code?: string | null;
  title: string;
  ownerDisplayName?: string | null;
  hostOrganizationUnitName?: string | null;
  budgetMetadata?: { amount?: number | string | null; approvedAmount?: number | null } | null;
  startDate?: string | null;
  endDate?: string | null;
  signerName?: string | null;
  decisions?: Array<{ decision: string; decidedAt?: string | null; decisionNumber?: string | null; decidedByDisplayName?: string | null }> | null;
};

/** Quyết định phê duyệt đề tài và kinh phí thực hiện (mẫu QĐ 4626/QĐ-HVQY & Thông tư 14/2022/TT-BQP). */
export function approvalDecisionDocument(proposal: ApprovalDecisionInput): DecisionDocument {
  const approved = proposal.decisions?.find((item) => item.decision === "approved");
  const amount = Number(proposal.budgetMetadata?.approvedAmount || proposal.budgetMetadata?.amount || 0);
  const year = vnYear(approved?.decidedAt);
  const money = amount > 0 ? `${new Intl.NumberFormat("vi-VN").format(amount)} đồng <i>(Bằng chữ: ${esc(numberToVietnameseWords(amount))})</i>` : `${BLANK} đồng`;
  return {
    number: approved?.decisionNumber,
    date: approved?.decidedAt,
    subjectHtml: `Về việc phê duyệt đề tài và kinh phí thực hiện đề tài: “${esc(proposal.title)}”; Mã số: ${esc(proposal.code || BLANK)}`,
    bases: [
      DECISION_BASES.law,
      DECISION_BASES.charter,
      DECISION_BASES.selection,
      DECISION_BASES.regulation,
      DECISION_BASES.proposal(proposal.title),
      "Căn cứ Biên bản họp và Kết luận của Hội đồng xét duyệt thuyết minh đề tài;",
      DECISION_BASES.request
    ],
    articles: [
      `Phê duyệt đề tài: ${topicClause({ title: proposal.title, code: proposal.code, piName: proposal.ownerDisplayName, unitName: proposal.hostOrganizationUnitName })}; Thời gian thực hiện: từ ${esc(shortDate(proposal.startDate))} đến ${esc(shortDate(proposal.endDate))}.`,
      `Kinh phí thực hiện đề tài: ${money}, từ nguồn ngân sách sự nghiệp khoa học quân sự năm ${year}. Việc quản lý, sử dụng và thanh quyết toán kinh phí thực hiện theo quy định hiện hành của Nhà nước và Bộ Quốc phòng.`,
      `Chủ nhiệm đề tài có trách nhiệm tổ chức thực hiện đề tài theo đúng thuyết minh đã được phê duyệt, bảo đảm tiến độ, chất lượng; ${esc(RESEARCH_OFFICE_NAME)}, Phòng Tài chính có trách nhiệm hướng dẫn, theo dõi, kiểm tra việc thực hiện và sử dụng kinh phí của đề tài.`,
      `Quyết định này có hiệu lực kể từ ngày ký.\n\nThủ trưởng ${esc(RESEARCH_OFFICE_NAME)}, Trưởng phòng Tài chính, các cơ quan đơn vị liên quan và Chủ nhiệm đề tài chịu trách nhiệm thi hành quyết định này./.`
    ],
    recipients: decisionRecipients(["Phòng Tài chính;"]),
    signer: { titleLines: ["GIÁM ĐỐC"], displayName: proposal.signerName ?? approved?.decidedByDisplayName }
  };
}

export type ProductPanelDecisionInput = {
  project: { code?: string | null; title: string; piName?: string | null; unitName?: string | null };
  products: Array<{ title: string; productForm: number; requirements?: string | null }>;
  members: Array<{ fullName: string; academicTitle?: string | null; unit?: string | null; role: "LEADER" | "MEMBER" }>;
  reviewDate?: string | null;
  location?: string | null;
};

/** Quyết định thành lập Tổ thẩm định, đánh giá sản phẩm KH&CN của đề tài (mẫu QĐ 4626/QĐ-HVQY). */
export function productPanelDecisionDocument(input: ProductPanelDecisionInput): DecisionDocument {
  const { project } = input;
  const leaderFirst = [...input.members].sort((left, right) => (left.role === "LEADER" ? 0 : 1) - (right.role === "LEADER" ? 0 : 1));
  const meeting =
    input.reviewDate || input.location
      ? `\n\nThời gian, địa điểm thẩm định: ${input.reviewDate ? `ngày ${esc(shortDate(input.reviewDate))}` : BLANK}${input.location ? ` tại ${esc(input.location)}` : ""}.`
      : "";
  return {
    subjectHtml: `Về việc thành lập Tổ thẩm định, đánh giá sản phẩm KH&amp;CN của đề tài: “${esc(project.title)}”; Mã số: ${esc(project.code || BLANK)}`,
    bases: [DECISION_BASES.charter, DECISION_BASES.regulation, DECISION_BASES.proposal(project.title), DECISION_BASES.contract, DECISION_BASES.request],
    articles: [
      `Thành lập Tổ thẩm định, đánh giá sản phẩm KH&amp;CN của đề tài: ${topicClause({ title: project.title, code: project.code, piName: project.piName, unitName: project.unitName })} <i>(Danh sách Phụ lục I kèm theo)</i>.`,
      `Tổ có nhiệm vụ thẩm định, đánh giá sản phẩm KH&amp;CN của đề tài <i>(Danh mục sản phẩm Phụ lục II kèm theo)</i> theo thuyết minh đề cương theo quy định hiện hành của Nhà nước và Bộ Quốc phòng; Tổ tự giải thể sau khi hoàn thành nhiệm vụ.${meeting}\n\nĐồng chí Tổ trưởng chịu trách nhiệm trước Giám đốc Học viện và pháp luật về văn bản, tài liệu do mình ký.`,
      `${esc(RESEARCH_OFFICE_NAME)}, Chủ nhiệm đề tài có trách nhiệm chuẩn bị đầy đủ hồ sơ và các điều kiện để Tổ làm việc đạt kết quả.`,
      `Quyết định này có hiệu lực kể từ ngày ký.\n\nThủ trưởng ${esc(RESEARCH_OFFICE_NAME)}, Chủ nhiệm đề tài và các đồng chí có tên tại Điều 1 chịu trách nhiệm thi hành quyết định này./.`
    ],
    recipients: decisionRecipients(),
    signer: { titleLines: ["GIÁM ĐỐC"] },
    appendices: [
      memberAppendix(
        "Phụ lục I",
        "DANH SÁCH TỔ THẨM ĐỊNH, ĐÁNH GIÁ SẢN PHẨM KH&CN",
        leaderFirst.map((member) => ({
          name: member.fullName,
          academicTitle: member.academicTitle,
          unit: member.unit,
          role: member.role === "LEADER" ? "Tổ trưởng" : "Thành viên"
        })),
        "Nhiệm vụ trong Tổ"
      ),
      {
        label: "Phụ lục II",
        title: "DANH MỤC SẢN PHẨM KH&CN CỦA ĐỀ TÀI",
        headers: [
          { label: "TT", width: 6 },
          { label: "Tên sản phẩm", width: 44 },
          { label: "Dạng sản phẩm", width: 14 },
          { label: "Yêu cầu khoa học", width: 36 }
        ],
        rows: input.products.map((product, index) => [String(index + 1), esc(product.title), `Dạng ${product.productForm}`, esc(product.requirements || "")]),
        emptyText: "Chưa có danh mục sản phẩm."
      }
    ]
  };
}

export type AcceptanceCouncilDecisionInput = {
  project: {
    code?: string | null;
    title: string;
    piName?: string | null;
    unitName?: string | null;
    startDate?: string | null;
    endDate?: string | null;
  };
  decisionNumber?: string | null;
  decidedAt?: string | null;
  decidedByName?: string | null;
  decidedByRole?: string | null;
  members: Array<{
    displayName: string;
    militaryRank?: string | null;
    academicTitle?: string | null;
    unit?: string | null;
    councilRole: string;
    councilRoleLabel?: string | null;
  }>;
  products?: Array<{ title: string; type?: string | null; description?: string | null }>;
};

const ACCEPTANCE_ROLE_ORDER = ["council_chair", "committee_member", "council_secretary"];
const ACCEPTANCE_ROLE_LABELS: Record<string, string> = {
  council_chair: "Chủ tịch Hội đồng",
  committee_member: "Ủy viên",
  council_secretary: "Ủy viên, Thư ký"
};

/** Quyết định thành lập Hội đồng đánh giá, nghiệm thu kết quả đề tài KH&CN (mẫu QĐ 4626/QĐ-HVQY). */
export function acceptanceCouncilDecisionDocument(input: AcceptanceCouncilDecisionInput): DecisionDocument {
  const { project } = input;
  const sortedMembers = [...input.members].sort((left, right) => {
    const rank = (role: string) => {
      const idx = ACCEPTANCE_ROLE_ORDER.indexOf(role);
      return idx < 0 ? ACCEPTANCE_ROLE_ORDER.length : idx;
    };
    return rank(left.councilRole) - rank(right.councilRole);
  });

  const appendices = [
    memberAppendix(
      "Phụ lục I",
      "DANH SÁCH HỘI ĐỒNG ĐÁNH GIÁ, NGHIỆM THU KẾT QUẢ ĐỀ TÀI KH&CN",
      sortedMembers.map((member) => ({
        name: officialName({ militaryRank: member.militaryRank, name: member.displayName }),
        academicTitle: member.academicTitle,
        unit: member.unit,
        role: ACCEPTANCE_ROLE_LABELS[member.councilRole] ?? member.councilRoleLabel ?? member.councilRole
      })),
      "Chức danh trong HĐ"
    )
  ];

  if (input.products && input.products.length > 0) {
    appendices.push({
      label: "Phụ lục II",
      title: "DANH MỤC SẢN PHẨM KH&CN ĐỀ NGHỊ NGHIỆM THU",
      headers: [
        { label: "TT", width: 6 },
        { label: "Tên sản phẩm", width: 42 },
        { label: "Loại sản phẩm", width: 20 },
        { label: "Mô tả / Yêu cầu", width: 32 }
      ],
      rows: input.products.map((product, index) => [String(index + 1), esc(product.title), esc(product.type || "—"), esc(product.description || "")]),
      emptyText: "Chưa có danh mục sản phẩm."
    });
  }

  return {
    number: input.decisionNumber,
    date: input.decidedAt,
    subjectHtml: `Về việc thành lập Hội đồng đánh giá, nghiệm thu kết quả thực hiện đề tài KH&amp;CN: “${esc(project.title)}”; Mã số: ${esc(project.code || BLANK)}`,
    bases: [
      DECISION_BASES.law,
      DECISION_BASES.charter,
      DECISION_BASES.regulation,
      DECISION_BASES.proposal(project.title),
      DECISION_BASES.contract,
      DECISION_BASES.request
    ],
    articles: [
      `Thành lập Hội đồng đánh giá, nghiệm thu kết quả thực hiện đề tài: ${topicClause({ title: project.title, code: project.code, piName: project.piName, unitName: project.unitName })}; Thời gian thực hiện: từ ${esc(shortDate(project.startDate))} đến ${esc(shortDate(project.endDate))} <i>(Danh sách thành viên Hội đồng tại Phụ lục I kèm theo)</i>.`,
      `Hội đồng có nhiệm vụ đánh giá, nghiệm thu kết quả thực hiện đề tài theo thuyết minh đề cương và hợp đồng đã ký kết theo quy định hiện hành của Nhà nước và Bộ Quốc phòng; Hội đồng tự giải thể sau khi hoàn thành nhiệm vụ.\n\nĐồng chí Chủ tịch Hội đồng chịu trách nhiệm trước Giám đốc Học viện và pháp luật về văn bản, tài liệu do mình ký.`,
      `${esc(RESEARCH_OFFICE_NAME)}, Chủ nhiệm đề tài và các cơ quan, đơn vị liên quan có trách nhiệm chuẩn bị đầy đủ hồ sơ và điều kiện cần thiết để Hội đồng làm việc đạt kết quả.`,
      `Quyết định này có hiệu lực kể từ ngày ký.\n\nThủ trưởng ${esc(RESEARCH_OFFICE_NAME)}, Chủ nhiệm đề tài và các đồng chí có tên tại Điều 1 chịu trách nhiệm thi hành quyết định này./.`
    ],
    recipients: decisionRecipients(),
    signer: { titleLines: directorSignatureTitle(input.decidedByRole), displayName: input.decidedByName },
    appendices
  };
}

export type IrbCouncilDecisionInput = {
  project: {
    code?: string | null;
    title: string;
    piName?: string | null;
    unitName?: string | null;
    startDate?: string | null;
    endDate?: string | null;
  };
  decisionNumber?: string | null;
  decidedAt?: string | null;
  decidedByName?: string | null;
  decidedByRole?: string | null;
  plannedMeetingDate?: string | null;
  members: Array<{
    displayName: string;
    militaryRank?: string | null;
    academicTitle?: string | null;
    unit?: string | null;
    councilRole: string;
    councilRoleLabel?: string | null;
  }>;
};

const IRB_ROLE_ORDER = ["council_chair", "reviewer", "committee_member", "council_secretary"];
const IRB_DECISION_ROLE_LABELS: Record<string, string> = {
  council_chair: "Chủ tịch Hội đồng",
  reviewer: "Ủy viên phản biện",
  committee_member: "Ủy viên",
  council_secretary: "Ủy viên, Thư ký"
};

/** Quyết định thành lập Hội đồng Đạo đức trong nghiên cứu Y sinh học (IRB). */
export function irbCouncilDecisionDocument(input: IrbCouncilDecisionInput): DecisionDocument {
  const { project } = input;
  const sortedMembers = [...input.members].sort((left, right) => {
    const rank = (role: string) => {
      const idx = IRB_ROLE_ORDER.indexOf(role);
      return idx < 0 ? IRB_ROLE_ORDER.length : idx;
    };
    return rank(left.councilRole) - rank(right.councilRole);
  });

  const appendices = [
    memberAppendix(
      "Phụ lục",
      "DANH SÁCH HỘI ĐỒNG ĐẠO ĐỨC TRONG NGHIÊN CỨU Y SINH HỌC (IRB)",
      sortedMembers.map((member) => ({
        name: officialName({ militaryRank: member.militaryRank, name: member.displayName }),
        academicTitle: member.academicTitle,
        unit: member.unit,
        role: IRB_DECISION_ROLE_LABELS[member.councilRole] ?? member.councilRoleLabel ?? member.councilRole
      })),
      "Chức danh trong HĐ"
    )
  ];

  const meetingClause = input.plannedMeetingDate
    ? `; Ngày họp dự kiến: ${esc(shortDate(input.plannedMeetingDate))}`
    : "";

  return {
    number: input.decisionNumber,
    date: input.decidedAt,
    subjectHtml: `Về việc thành lập Hội đồng Đạo đức trong nghiên cứu Y sinh học thẩm định đề tài: “${esc(project.title)}”; Mã số: ${esc(project.code || BLANK)}`,
    bases: [
      DECISION_BASES.law,
      DECISION_BASES.charter,
      DECISION_BASES.regulation,
      DECISION_BASES.proposal(project.title),
      DECISION_BASES.contract,
      DECISION_BASES.request
    ],
    articles: [
      `Thành lập Hội đồng Đạo đức trong nghiên cứu Y sinh học (IRB) thẩm định hồ sơ đạo đức của đề tài: ${topicClause({ title: project.title, code: project.code, piName: project.piName, unitName: project.unitName })}; Thời gian thực hiện đề tài: từ ${esc(shortDate(project.startDate))} đến ${esc(shortDate(project.endDate))}${meetingClause} <i>(Danh sách thành viên Hội đồng tại Phụ lục kèm theo)</i>.`,
      `Hội đồng có nhiệm vụ thẩm định khía cạnh đạo đức trong nghiên cứu Y sinh học đối với hồ sơ của đề tài theo quy định hiện hành của Bộ Y tế, Bộ Quốc phòng và Học viện; Hội đồng tự giải thể sau khi hoàn thành nhiệm vụ.\n\nĐồng chí Chủ tịch Hội đồng và Thư ký Hội đồng chịu trách nhiệm trước Giám đốc Học viện và pháp luật về nội dung kết luận thẩm định đạo đức.`,
      `${esc(RESEARCH_OFFICE_NAME)}, Chủ nhiệm đề tài và các cơ quan, đơn vị liên quan có trách nhiệm chuẩn bị đầy đủ hồ sơ y đức và điều kiện cần thiết để Hội đồng làm việc đạt kết quả.`,
      `Quyết định này có hiệu lực kể từ ngày ký.\n\nThủ trưởng ${esc(RESEARCH_OFFICE_NAME)}, Chủ nhiệm đề tài và các đồng chí có tên tại Điều 1 chịu trách nhiệm thi hành quyết định này./.`
    ],
    recipients: decisionRecipients(),
    signer: { titleLines: directorSignatureTitle(input.decidedByRole), displayName: input.decidedByName },
    appendices
  };
}

export type IrbCertificateDocumentInput = {
  certificateNumber: string;
  project: {
    code?: string | null;
    title: string;
    piName?: string | null;
    unitName?: string | null;
  };
  establishmentDecisionNumber?: string | null;
  dossierVersion: number;
  researchSubjects: string;
  riskLevelLabel: string;
  meetingDate?: string | null;
  decisionLabel: string;
  summaryComment: string;
  conditionsOrRequirements?: string | null;
  issuedAt?: string | null;
  validFrom?: string | null;
  validUntil?: string | null;
  issuedByName?: string | null;
  issuedByRole?: string | null;
};

/** Giấy chứng nhận chấp thuận về đạo đức trong nghiên cứu Y sinh học (IRB) theo thể thức Nghị định 30/2020/NĐ-CP. */
export function buildIrbCertificateHtml(input: IrbCertificateDocumentInput): string {
  const { project } = input;
  const signerTitles = directorSignatureTitle(input.issuedByRole);
  const signer = signerLine(input.issuedByName);
  const p = (html: string) => `<p style="margin: 0 0 6pt 0; text-indent: 1cm; text-align: justify;">${html}</p>`;
  const bullet = (html: string) => `<p style="margin: 0 0 4pt 0; padding-left: 18pt; text-align: justify;">${html}</p>`;
  const recipients = [
    `${RESEARCH_OFFICE_NAME};`,
    "Chủ nhiệm đề tài;",
    "Lưu: VT, Hội đồng IRB."
  ];

  return `
    <table class="header-table" style="width: 100%; margin-bottom: 12pt;">
      <tr>
        <td style="width: 45%; text-align: center;">
          <p style="margin: 0; font-size: 12pt;">BỘ QUỐC PHÒNG</p>
          <p style="margin: 0; font-size: 13pt; font-weight: bold;">${esc(INSTITUTION_NAME_UPPER)}</p>
          <p style="margin: 2pt 0 0 0; font-size: 11pt; font-weight: bold; text-decoration: underline;">HỘI ĐỒNG ĐẠO ĐỨC TRONG NGHIÊN CỨU Y SINH HỌC</p>
          <p style="margin: 6pt 0 0 0; font-size: 12pt;">Số: <b>${esc(input.certificateNumber || BLANK)}</b></p>
        </td>
        <td style="width: 55%; text-align: center;">
          <p style="margin: 0; font-size: 12pt; font-weight: bold;">CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM</p>
          <p style="margin: 0; font-size: 13pt; font-weight: bold; text-decoration: underline;">Độc lập - Tự do - Hạnh phúc</p>
          <p style="margin: 6pt 0 0 0; font-size: 13pt; font-style: italic;">${decisionDateLine(input.issuedAt)}</p>
        </td>
      </tr>
    </table>

    <div style="text-align: center; margin: 14pt 0 12pt 0;">
      <p style="margin: 0; font-size: 15pt; font-weight: bold;">GIẤY CHỨNG NHẬN</p>
      <p style="margin: 4pt 0 0 0; font-size: 13pt; font-weight: bold;">CHẤP THUẬN VỀ ĐẠO ĐỨC TRONG NGHIÊN CỨU Y SINH HỌC</p>
    </div>

    ${p(
      `Căn cứ kết quả thẩm định hồ sơ đạo đức (phiên bản ${esc(input.dossierVersion)}) tại phiên họp ngày ${esc(shortDate(input.meetingDate))} của Hội đồng Đạo đức trong nghiên cứu Y sinh học (${input.establishmentDecisionNumber ? `Quyết định thành lập số ${esc(input.establishmentDecisionNumber)}` : "theo quyết định thành lập của Thủ trưởng Học viện"}),`
    )}
    ${p(`${esc(INSTITUTION_NAME)} chứng nhận chấp thuận về khía cạnh đạo đức trong nghiên cứu Y sinh học đối với đề tài sau:`)}

    ${bullet(`- Tên đề tài: <b>${esc(project.title)}</b>`)}
    ${bullet(`- Mã số đề tài: <b>${esc(project.code || BLANK)}</b>`)}
    ${bullet(`- Chủ nhiệm đề tài: <b>${esc(officialNameFromDisplay(project.piName) || project.piName || BLANK)}</b>`)}
    ${bullet(`- Đơn vị chủ trì: <b>${esc(academyUnit(project.unitName))}</b>`)}
    ${bullet(`- Đối tượng nghiên cứu: ${esc(input.researchSubjects || BLANK)}`)}
    ${bullet(`- Mức độ rủi ro: <b>${esc(input.riskLevelLabel || BLANK)}</b>`)}
    ${bullet(`- Ngày họp Hội đồng IRB: <b>${esc(shortDate(input.meetingDate))}</b>`)}
    ${bullet(`- Kết luận của Hội đồng: <b>${esc(input.decisionLabel)}</b>`)}
    ${bullet(`- Ý kiến kết luận chuyên môn: <i>${esc(input.summaryComment || BLANK)}</i>`)}
    ${input.conditionsOrRequirements ? bullet(`- Ghi chú / yêu cầu kèm theo: ${esc(input.conditionsOrRequirements)}`) : ""}
    ${bullet(`- Thời hạn hiệu lực Giấy chứng nhận: <b>Từ ngày ${esc(shortDate(input.validFrom))} đến ngày ${esc(shortDate(input.validUntil))}</b>`)}

    ${p(
      "Chủ nhiệm đề tài và nhóm nghiên cứu có trách nhiệm thực hiện nghiên cứu đúng đề cương, hồ sơ đạo đức đã được phê duyệt, tuân thủ đầy đủ quy trình chấp thuận tham gia nghiên cứu, bảo mật thông tin đối tượng nghiên cứu và báo cáo kịp thời các biến cố bất lợi (nếu có) theo quy định."
    )}

    <table class="footer-table" style="width: 100%; margin-top: 18pt;">
      <tr>
        <td style="width: 45%; text-align: left;">
          <p style="margin: 0; font-size: 12pt; font-weight: bold; font-style: italic;">Nơi nhận:</p>
          ${recipients.map((line) => `<p style="margin: 0; font-size: 11pt;">- ${esc(line)}</p>`).join("")}
        </td>
        <td style="width: 55%; text-align: center;">
          ${signerTitles.map((line) => `<p style="margin: 0; font-size: 13pt; font-weight: bold;">${esc(line)}</p>`).join("")}
          <p style="margin: 0;">&nbsp;</p><p style="margin: 0;">&nbsp;</p><p style="margin: 0;">&nbsp;</p><p style="margin: 0;">&nbsp;</p>
          <p style="margin: 0; font-size: 13pt; font-weight: bold;">${signer ? esc(signer) : "&nbsp;"}</p>
        </td>
      </tr>
    </table>
  `;
}
