/**
 * Nhận diện đơn vị triển khai. NEXT_PUBLIC_* được Next.js nhúng lúc build (phải đọc đúng dạng
 * `process.env.NEXT_PUBLIC_X`), nên đổi giá trị cần build lại web. Mặc định trùng apps/api/src/infrastructure/institution.ts.
 */
export const INSTITUTION_NAME = process.env.NEXT_PUBLIC_INSTITUTION_NAME?.trim() || "DocManS Research Institute";
export const INSTITUTION_SHORT_NAME = process.env.NEXT_PUBLIC_INSTITUTION_SHORT_NAME?.trim() || "DOCMANS";
export const RESEARCH_OFFICE_NAME = process.env.NEXT_PUBLIC_INSTITUTION_OFFICE_NAME?.trim() || "Research Management Office";

/** Dạng in hoa cho tiêu đề văn bản: "DOCMANS RESEARCH INSTITUTE". */
export const INSTITUTION_NAME_UPPER = INSTITUTION_NAME.toLocaleUpperCase("vi");
export const RESEARCH_OFFICE_NAME_UPPER = RESEARCH_OFFICE_NAME.toLocaleUpperCase("vi");

/** So khớp không phân biệt hoa thường, không dựng RegExp từ giá trị cấu hình. */
export function mentionsInstitution(value: string) {
  return value.toLocaleLowerCase("vi").includes(INSTITUTION_NAME.toLocaleLowerCase("vi"));
}
