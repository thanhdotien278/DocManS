export const INSTITUTION_NAME = process.env.NEXT_PUBLIC_INSTITUTION_NAME?.trim() || "DocManS Research Institute";
export const INSTITUTION_SHORT_NAME = process.env.NEXT_PUBLIC_INSTITUTION_SHORT_NAME?.trim() || "DOCMANS";
export const RESEARCH_OFFICE_NAME = process.env.NEXT_PUBLIC_INSTITUTION_OFFICE_NAME?.trim() || "Research Management Office";

export const INSTITUTION_NAME_UPPER = INSTITUTION_NAME.toLocaleUpperCase("vi");
export const RESEARCH_OFFICE_NAME_UPPER = RESEARCH_OFFICE_NAME.toLocaleUpperCase("vi");

export function mentionsInstitution(value: string) {
  return value.toLocaleLowerCase("vi").includes(INSTITUTION_NAME.toLocaleLowerCase("vi"));
}
