/**
 * Nhận diện đơn vị triển khai, đọc từ biến môi trường khi gọi (để test ghi đè được). Mặc định giữ giá trị gốc để bản
 * triển khai hiện có không đổi. Web đọc cùng giá trị qua NEXT_PUBLIC_INSTITUTION_* (apps/web/src/lib/institution.ts).
 */
const read = (key: string, fallback: string) => process.env[key]?.trim() || fallback;

/** Tên đầy đủ, vd. "Học viện Quân y". */
export const institutionName = () => read("INSTITUTION_NAME", "Học viện Quân y");
/** Ký hiệu viết tắt trong số văn bản, vd. "HVQY" trong "012/QĐ-HVQY/2026". */
export const institutionShortName = () => read("INSTITUTION_SHORT_NAME", "HVQY");
/** Cơ quan quản lý khoa học gửi thư và đứng tên báo cáo, vd. "Phòng Khoa học quân sự". */
export const researchOfficeName = () => read("INSTITUTION_OFFICE_NAME", "Phòng Khoa học quân sự");
