#!/usr/bin/env bash
# Sao lưu PostgreSQL và MinIO của máy chủ chạy pm2.
#
#   ./scripts/backup-pm2.sh
#   BACKUP_DIR=/mnt/backup ./scripts/backup-pm2.sh
#
# Đặt lịch (cron, 01:30 hằng ngày):
#   30 1 * * * $HOME/DocManS/scripts/backup-pm2.sh >> $HOME/ops/logs/backup.log 2>&1
set -Eeuo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/pm2-common.sh"

RETENTION_DAYS="${RETENTION_DAYS:-30}"
TARGET="$BACKUP_DIR/$(date +%Y%m%d_%H%M%S)"

require_minio_data
# Tên theo giây: không ghi đè bản đã có (có thể chính là bản đang được khôi phục).
[[ ! -e "$TARGET" ]] || { log "$TARGET đã tồn tại, thử lại sau một giây"; exit 1; }
mkdir -p "$TARGET"
trap 'log "LỖI: sao lưu thất bại ở dòng $LINENO"; rm -rf "$TARGET"' ERR

log "Sao lưu PostgreSQL..."
pg_dump -Fc --no-owner -f "$TARGET/postgres.dump"
pg_restore --list "$TARGET/postgres.dump" > /dev/null

log "Sao lưu MinIO..."
# tar trả 1 khi tệp đổi trong lúc đọc (MinIO đang chạy): bản sao vẫn dùng được; từ 2 trở lên là lỗi thật.
status=0
tar -czf "$TARGET/minio-data.tar.gz" --exclude=./.minio.sys/tmp --exclude=./.restore -C "$MINIO_DATA" . || status=$?
(( status <= 1 ))
tar -tzf "$TARGET/minio-data.tar.gz" > /dev/null

( cd "$TARGET" && sha256sum postgres.dump minio-data.tar.gz > SHA256SUMS )

log "Hoàn tất: $TARGET ($(du -sh "$TARGET" | cut -f1))"

find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*_[0-9]*' -mtime +"$RETENTION_DAYS" -print -exec rm -rf {} +
