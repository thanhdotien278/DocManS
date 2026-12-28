#!/usr/bin/env bash
# Khôi phục một bản sao lưu do scripts/backup-pm2.sh tạo ra, trên máy chủ chạy pm2.
#
#   ./scripts/restore-pm2.sh ~/backups/20261009_013000
#   SKIP_SAFETY_BACKUP=1 ./scripts/restore-pm2.sh <thư mục>
#
# CẢNH BÁO: GHI ĐÈ toàn bộ cơ sở dữ liệu và tệp hiện tại.
set -Eeuo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/pm2-common.sh"

SOURCE="${1:?Cách dùng: $0 <thư mục backup>}"
SOURCE="$(cd "$SOURCE" && pwd)"
CRON_SAVE="$BACKUP_DIR/crontab.before-restore"
# Hai tác vụ này tự khởi động lại ứng dụng (ensure-running 5 phút một lần, auto-update khi có commit mới).
CRON_JOBS='ensure-running\.sh|auto-update\.sh'
APPS=(docmans-web docmans-api)
# Có tệp này nghĩa là một lần khôi phục đã ghi đè dở: không được mở ứng dụng cho tới khi có lần chạy xong trọn vẹn.
UNFINISHED="$BACKUP_DIR/restore.unfinished"

# 9>&-: tiến trình nền pm2 không được giữ khoá deploy.
pm() { pm2 "$@" 9>&- > /dev/null; }

resume() {
  pm start minio
  pm start "${APPS[1]}"
  pm start "${APPS[0]}"
  if [[ -f "$CRON_SAVE" ]]; then
    crontab "$CRON_SAVE"
    rm -f "$CRON_SAVE"
  fi
}

# Lần trước dừng giữa chừng thì .minio.sys có thể đã mất; đường dẫn đã được kiểm ở lần đó.
[[ -f "$UNFINISHED" ]] || require_minio_data
log "Kiểm tra bản sao lưu..."
( cd "$SOURCE" && sha256sum -c SHA256SUMS )
pg_restore --list "$SOURCE/postgres.dump" > /dev/null
tar -tzf "$SOURCE/minio-data.tar.gz" > /dev/null

read -r -p "Ghi đè dữ liệu hiện tại bằng bản $SOURCE? Gõ 'KHOI PHUC' để tiếp tục: " answer
[[ "$answer" == "KHOI PHUC" ]] || { log "Đã huỷ."; exit 1; }

exec 9>"${LOCK_FILE:-/tmp/docmans-auto-update.lock}"
flock -n 9 || { log "Đang có tiến trình deploy chạy, thử lại sau ít phút."; exit 1; }

mkdir -p "$BACKUP_DIR"
trap 'if [[ -f "$UNFINISHED" ]]; then log "LỖI: dữ liệu đang khôi phục DỞ. Ứng dụng và cron tự khởi động đang TẮT: sửa lỗi rồi chạy lại với SKIP_SAFETY_BACKUP=1."; else log "LỖI trước khi ghi đè: dữ liệu còn nguyên. Ứng dụng hoặc cron tự khởi động có thể đang TẮT: sửa lỗi rồi chạy lại (xong sẽ tự bật lại cron từ $CRON_SAVE)."; fi' ERR
log "Tạm gỡ tác vụ cron tự khởi động ứng dụng..."
if crontab -l 2>/dev/null | grep -qE "$CRON_JOBS"; then
  crontab -l > "$CRON_SAVE"
  { grep -vE "$CRON_JOBS" "$CRON_SAVE" || true; } | crontab -
fi

log "Dừng ứng dụng..."
pm stop "${APPS[@]}"
pg_isready -q || pm start postgres
for _ in {1..30}; do pg_isready -q && break; sleep 1; done

if [[ "${SKIP_SAFETY_BACKUP:-}" != "1" ]]; then
  log "Sao lưu dữ liệu hiện tại trước khi ghi đè..."
  if ! RETENTION_DAYS=36500 "$SCRIPT_DIR/backup-pm2.sh" 9>&-; then
    if [[ -f "$UNFINISHED" ]]; then
      log "Lần khôi phục trước chưa xong nên ứng dụng và cron vẫn TẮT. Chạy lại với SKIP_SAFETY_BACKUP=1."
      exit 1
    fi
    log "Không sao lưu được dữ liệu hiện tại nên chưa ghi đè gì; mở lại ứng dụng. Muốn bỏ qua: SKIP_SAFETY_BACKUP=1."
    resume
    exit 1
  fi
fi

WORK="$(mktemp -d "$BACKUP_DIR/.restore.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

log "Khôi phục PostgreSQL (xoá schema + nạp lại trong cùng một transaction)..."
pg_restore --no-owner --no-acl -f "$WORK/body.sql" "$SOURCE/postgres.dump"
{
  # Bản sao chứa mọi schema, nên phải xoá hết schema hiện có chứ không riêng public.
  cat <<"SQL"
DO $do$ DECLARE s text; BEGIN
  FOR s IN SELECT nspname FROM pg_namespace WHERE nspname !~ $r$^pg_$r$ AND nspname <> $r$information_schema$r$ LOOP
    EXECUTE format($f$DROP SCHEMA %I CASCADE$f$, s);
  END LOOP;
END $do$;
CREATE SCHEMA public;
SQL
  cat "$WORK/body.sql"
} > "$WORK/restore.sql"
touch "$UNFINISHED"
psql -v ON_ERROR_STOP=1 --single-transaction -q -f "$WORK/restore.sql"

log "Khôi phục MinIO..."
pm stop minio
# Thay nội dung bên trong thư mục (thư mục cha có thể không ghi được); giải nén xong mới xoá dữ liệu cũ.
rm -rf "$MINIO_DATA/.restore"
mkdir "$MINIO_DATA/.restore"
tar -xzf "$SOURCE/minio-data.tar.gz" -C "$MINIO_DATA/.restore"
find "$MINIO_DATA" -mindepth 1 -maxdepth 1 ! -name .restore -exec rm -rf {} +
find "$MINIO_DATA/.restore" -mindepth 1 -maxdepth 1 -exec mv {} "$MINIO_DATA/" \;
rmdir "$MINIO_DATA/.restore"

log "Áp dụng migration còn thiếu (bản sao có thể cũ hơn mã đang chạy)..."
( cd "$PROJECT_DIR" && npm run prisma:deploy 9>&- )

rm -f "$UNFINISHED"
log "Khởi động lại..."
resume
log "Hoàn tất. Kiểm tra: đăng nhập, mở một hồ sơ, tải xuống một tệp đính kèm."
