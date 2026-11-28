import Image from "next/image";
import { INSTITUTION_NAME } from "@/lib/institution";

// Thanh đầu trang xanh dùng chung cho các trang công khai, cùng nhận diện với topbar sau đăng nhập.
export function PublicHeader() {
  return (
    <header className="public-header">
      <div className="brand-mark"><Image src="/logo.png" alt={INSTITUTION_NAME} width={42} height={43} priority /></div>
      <div>
        <strong>HỆ THỐNG QUẢN LÝ NGHIÊN CỨU KHOA HỌC, CÔNG NGHỆ VÀ ĐỔI MỚI SÁNG TẠO</strong>
        <span>{INSTITUTION_NAME}</span>
      </div>
    </header>
  );
}
