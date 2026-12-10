# OpenAPI (Swagger) cho API

API có đặc tả OpenAPI 3 sinh tự động từ mã nguồn. Mặc định **tắt**; bật khi cần tra cứu hoặc tích hợp.

## Bật trang tài liệu tương tác

Đặt biến môi trường `SWAGGER_ENABLED=true` rồi khởi động lại API. Tài liệu hiện tại `/api/docs` (JSON tại `/api/docs-json`).

- Chỉ bật khi cần; **không** bật lâu dài trên production. Nếu `NODE_ENV=production` mà vẫn bật, server ghi một cảnh báo lúc boot.
- CSP cho `/api/docs` được nới riêng (`script-src 'self' 'unsafe-inline'`); các route khác giữ `default-src 'none'` như cũ.
- Nút "Try it out" trong Swagger gọi trực tiếp API: các request ghi cần cookie phiên `rtms_session` và header `x-csrf-token` (lấy được sau khi đăng nhập). Nếu docs nằm trên host khác origin với giao diện web, thêm origin đó vào `WEB_ORIGIN` để CSRF không chặn.

## Xuất file đặc tả (không cần DB)

```bash
npm run openapi:export          # ghi ./openapi.json
OPENAPI_OUTPUT=out.json npm run openapi:export
```

Lệnh build API rồi tạo document từ metadata của các controller — không khởi động server, không kết nối PostgreSQL/MinIO (dùng `DATABASE_URL` giả nếu chưa đặt).

## Lưu ý khi mở rộng

- Các controller gắn `@ApiTags` để nhóm route; Phase 2 (issue #85) sẽ bổ sung `@ApiProperty`/schema cho DTO từng module.
- `/api/docs` **không** thay thế health check và không có quyền truy cập đặc biệt: ai xem được trang là tự chịu trách nhiệm; production nên để mặc định (tắt).
