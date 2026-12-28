# Sao lưu và khôi phục máy chủ

Áp dụng cho bản triển khai `docker-compose.prod.yml`; máy chủ chạy pm2 (không Docker) xem [mục cuối](#máy-chủ-chạy-pm2-không-docker). Các lệnh chạy tại thư mục dự án (ví dụ `/opt/docmans`).

## Bản sao lưu gồm những gì

Mỗi lần chạy tạo một thư mục `backups/<YYYYMMDD_HHMMSS>/`:

- `postgres.dump`: toàn bộ cơ sở dữ liệu.
- `minio-data.tar.gz`: toàn bộ tệp đính kèm.
- `SHA256SUMS`: dùng để phát hiện tệp hỏng.

**Không gồm tệp cấu hình `.env.prod`.** Cất riêng một bản ở nơi an toàn (trình quản lý mật khẩu, két nội bộ); thiếu nó thì phải đặt lại mọi khoá và mật khẩu khi dựng máy mới.

## Sao lưu

Chạy tay:

```bash
./scripts/backup.sh
```

Đặt lịch 01:30 hằng ngày (`crontab -e`, dùng cùng tài khoản với cron deploy):

```cron
30 1 * * * cd /opt/docmans && ./scripts/backup.sh >> /var/log/docmans-backup.log 2>&1
```

Biến tuỳ chọn, đặt trước lệnh chứ không ghi trong tệp env: `ENV_FILE` (mặc định `.env.prod`, `.env.production` hoặc `.env`), `BACKUP_DIR` (mặc định `./backups`), `RETENTION_DAYS` (mặc định 30; bản cũ hơn bị xoá sau mỗi lần sao lưu thành công).

### Đưa bản sao ra khỏi máy chủ

Mặc định bản sao nằm cùng ổ đĩa với dữ liệu, hỏng máy là mất cả hai. Chọn một trong hai cách:

- Đặt `BACKUP_DIR` vào ổ đĩa hoặc thư mục mạng đã gắn (mount).
- Thêm một dòng cron chép sang máy khác (cần đăng nhập SSH bằng khoá):

```cron
30 2 * * * rsync -a /opt/docmans/backups/ <user>@<may-luu-tru>:/du-lieu/docmans-backups/
```

Bản sao chứa dữ liệu thật và không được mã hoá: chỉ lưu ở nơi giới hạn người truy cập.

## Khôi phục

**Ghi đè toàn bộ dữ liệu hiện tại.** Ứng dụng ngừng phục vụ trong lúc chạy.

```bash
./scripts/restore.sh backups/<YYYYMMDD_HHMMSS>
```

Chạy bằng đúng tài khoản chạy cron deploy (hai bên dùng chung một tệp khoá trong `/tmp`).

Script kiểm tra checksum, yêu cầu gõ `KHOI PHUC`, tự sao lưu dữ liệu hiện tại, khôi phục rồi khởi động lại. Cron deploy tự động bị chặn trong lúc khôi phục.

Sau đó kiểm tra: đăng nhập, mở một hồ sơ, tải xuống một tệp đính kèm.

Nếu script báo `LỖI`: đừng tự mở lại ứng dụng, và **tạm tắt dòng cron deploy** (`crontab -e`, thêm `#` đầu dòng), vì commit mới trên `main` sẽ khởi động lại ứng dụng trên dữ liệu dở. Sửa nguyên nhân, chạy lại với `SKIP_SAFETY_BACKUP=1`, rồi bật lại cron.

## Dựng lại trên máy chủ mới

1. Cài Docker, clone mã nguồn (phiên bản bằng hoặc mới hơn bản đã sao lưu).
2. Chép tệp `.env.prod` đã cất và thư mục bản sao lưu vào dự án.
3. Chạy, không cần khởi động stack trước:

```bash
SKIP_SAFETY_BACKUP=1 ./scripts/restore.sh backups/<YYYYMMDD_HHMMSS>
```

4. **Không chạy `prisma:seed`**: dữ liệu đã có trong bản sao.
5. Đặt lại cron sao lưu và cron deploy.

## Diễn tập định kỳ

Bản sao chưa khôi phục thử thì chưa chắc dùng được. Mỗi quý, dựng một máy thử theo mục trên và kiểm tra dữ liệu. Trên máy thử, đặt `CLOUDFLARE_TUNNEL_TOKEN` thành một giá trị giả (dùng token thật thì người dùng có thể bị chuyển vào máy thử) và để trống `SMTP_HOST`.

## Máy chủ chạy pm2 (không Docker)

Dành cho máy chủ có PostgreSQL, MinIO và ứng dụng chạy bằng pm2. Dùng tài khoản đang chạy pm2 và cron. Định dạng bản sao giống phần trên, lưu ở `~/backups/<YYYYMMDD_HHMMSS>/`.

Script đọc `DATABASE_URL` của `docmans-api` trong `~/ops/ecosystem.config.cjs`. Đổi đường dẫn bằng biến đặt trước lệnh: `ECOSYSTEM`, `MINIO_DATA` (mặc định `/data/minio`), `BACKUP_DIR`, `RETENTION_DAYS`, `DATABASE_URL`.

```bash
./scripts/backup-pm2.sh
```

Đặt lịch (`crontab -e`):

```cron
30 1 * * * $HOME/DocManS/scripts/backup-pm2.sh >> $HOME/ops/logs/backup.log 2>&1
```

Khôi phục (**ghi đè toàn bộ dữ liệu**):

```bash
./scripts/restore-pm2.sh ~/backups/<YYYYMMDD_HHMMSS>
```

Script tạm gỡ hai dòng cron `ensure-running.sh` và `auto-update.sh` (chúng sẽ tự mở lại ứng dụng giữa chừng), dừng ứng dụng, sao lưu dữ liệu hiện tại, khôi phục, chạy `prisma:deploy`, mở lại ứng dụng và trả lại crontab.

Nếu script báo `LỖI` hoặc bị ngắt: ứng dụng và hai tác vụ cron vẫn tắt. Sửa nguyên nhân rồi chạy lại; nếu script báo dữ liệu đang khôi phục dở, thêm `SKIP_SAFETY_BACKUP=1` (tệp `~/backups/restore.unfinished` đánh dấu trạng thái này). Crontab cũ nằm ở `~/backups/crontab.before-restore`.

Lưu ý:

- **Không gồm `~/ops/ecosystem.config.cjs` và `.env.prod`**: cất riêng ở nơi an toàn.
- `~/backups` thường cùng ổ đĩa với dữ liệu: chép thêm ra máy khác (xem "Đưa bản sao ra khỏi máy chủ").
- Máy chủ mới: cài đủ PostgreSQL (cùng phiên bản lớn hoặc mới hơn), MinIO, Node, pm2; clone mã nguồn (bản bằng hoặc mới hơn bản đã sao lưu), chạy `npm ci`, `npm run build`; tạo cơ sở dữ liệu trống; đặt lại `ecosystem.config.cjs` cũ (giữ nguyên khoá MinIO), chạy `pm2 start` cho tệp đó một lần, rồi khôi phục với `SKIP_SAFETY_BACKUP=1`.
