# Phần dùng chung của backup-pm2.sh và restore-pm2.sh (máy chủ chạy pm2, không Docker). Chỉ `source`, không chạy trực tiếp.

# cron không có PATH của người dùng.
export PATH="$HOME/opt/node/bin:$HOME/opt/infra/bin:$HOME/opt/bin:$PATH"
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ECOSYSTEM="${ECOSYSTEM:-$HOME/ops/ecosystem.config.cjs}"
MINIO_DATA="${MINIO_DATA:-/data/minio}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/backups}"

log() { echo "[$(date '+%F %T')] $*"; }

if [[ -z "${DATABASE_URL:-}" ]]; then
  DATABASE_URL="$(node -e 'const app = require(process.argv[1]).apps.find((a) => a.name === "docmans-api"); process.stdout.write(app.env.DATABASE_URL)' "$ECOSYSTEM")" \
    || { log "Không đọc được DATABASE_URL từ $ECOSYSTEM"; exit 1; }
fi
export DATABASE_URL

# Tách thành biến PG*: pg_dump/psql không hiểu ?schema= của Prisma, và mật khẩu không lộ trong `ps`.
pg_env="$(node -e '
  const u = new URL(process.env.DATABASE_URL);
  const vars = { PGHOST: u.hostname, PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: decodeURIComponent(u.pathname.slice(1)) };
  const q = String.fromCharCode(39);
  for (const [k, v] of Object.entries(vars)) console.log("export " + k + "=" + q + v.split(q).join(q + "\\" + q + q) + q);
')" || { log "DATABASE_URL không hợp lệ"; exit 1; }
eval "$pg_env"

require_minio_data() {
  [[ -d "$MINIO_DATA/.minio.sys" ]] || { log "$MINIO_DATA không phải thư mục dữ liệu MinIO (thiếu .minio.sys). Đặt MINIO_DATA cho đúng."; exit 1; }
}
