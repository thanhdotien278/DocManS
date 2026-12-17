const read = (key: string, fallback: string) => process.env[key]?.trim() || fallback;

export const institutionName = () => read("INSTITUTION_NAME", "DocManS Research Institute");
export const institutionShortName = () => read("INSTITUTION_SHORT_NAME", "DOCMANS");
export const researchOfficeName = () => read("INSTITUTION_OFFICE_NAME", "Research Management Office");
