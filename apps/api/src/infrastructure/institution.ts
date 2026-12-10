/**
 * Nhận diện đơn vị triển khai, đọc từ biến môi trường khi gọi (để test ghi đè được). Không đặt thì dùng tên trung tính; mỗi
 * bản triển khai phải đặt INSTITUTION_* trong .env. Web đọc cùng giá trị qua NEXT_PUBLIC_INSTITUTION_* (apps/web/src/lib/institution.ts).
 */
const read = (key: string, fallback: string) => process.env[key]?.trim() || fallback;

/** Tên đầy đủ, vd. "DocManS Research Institute". */
export const institutionName = () => read("INSTITUTION_NAME", "DocManS Research Institute");
/** Ký hiệu viết tắt trong số văn bản, vd. "DOCMANS" trong "012/QĐ-DOCMANS/2026". */
export const institutionShortName = () => read("INSTITUTION_SHORT_NAME", "DOCMANS");
/** Cơ quan quản lý khoa học gửi thư và đứng tên báo cáo, vd. "Phòng Khoa học quân sự". */
export const researchOfficeName = () => read("INSTITUTION_OFFICE_NAME", "Research Management Office");
