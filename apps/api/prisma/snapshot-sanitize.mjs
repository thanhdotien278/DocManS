// Bỏ dữ liệu cá nhân và file thật trước khi snapshot được ghi vào repo (repo có thể công khai).
import { scryptSync } from "node:crypto";

const DEMO_PASSWORD = "1234"; // docs/development/auth-seed-users.md
const CV_SECRETS = ["avatarUrl", "bankAccount", "bankBranch", "bankName", "birthDate", "birthPlace", "contactAddress", "idIssueDate", "idIssuePlace", "idNumber", "smartCaSerial"];
const SAFE_EMAIL = /@(example\.(com|invalid|test)|[\w.-]+\.(invalid|test))$/i;

const pdf = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const placeholder = (contentType) => contentType.includes("pdf") ? pdf : contentType.includes("png") ? png : Buffer.from("Tệp mẫu DocManS\n");

const FILE_NAMES = [["file_records", "original_file_name", "size_bytes"], ["scientific_documents", "file_name", "file_size"]];

// Tên file gốc cũng nằm trong khoá lưu trữ, nên gói MinIO và DB phải đổi theo cùng một bảng tên.
function renamesOf(payload) {
  const renames = new Map();
  for (const [table, column] of FILE_NAMES) {
    for (const row of payload.tables[table]?.rows ?? []) {
      const name = row[column];
      if (name && !renames.has(name)) renames.set(name, `tai-lieu-mau-${renames.size + 1}${/\.\w{1,5}$/.exec(name)?.[0] ?? ""}`);
    }
  }
  return [...renames].sort((a, b) => b[0].length - a[0].length);
}

const applyRenames = (text, renames) => renames.reduce((out, [from, to]) => out.replaceAll(from, to), text);

export function sanitizeObjects(items, payload) {
  const renames = renamesOf(payload);
  return items.map((item) => ({ ...item, key: applyRenames(item.key, renames), buffer: placeholder(item.contentType) }));
}

export function sanitizeSnapshot(payload) {
  const data = structuredClone(payload);
  const rows = (table) => data.tables[table]?.rows ?? [];
  const email = (value, id) => !value || SAFE_EMAIL.test(value) ? value : `${id}@example.invalid`;

  for (const [table, , size] of FILE_NAMES) {
    for (const row of rows(table)) if (row[size] != null) row[size] = placeholder(row.mime_type ?? "").length;
  }
  for (const user of rows("users")) {
    const salt = user.id;
    user.password_hash = `scrypt:${salt}:${scryptSync(DEMO_PASSWORD, salt, 64).toString("hex")}`;
    user.credential_email = email(user.credential_email, user.id);
  }
  rows("researcher_profiles").forEach((row, index) => {
    row.contact_email = email(row.contact_email, row.id);
    row.contact_email_key = row.contact_email?.toLowerCase() ?? row.contact_email_key;
    if (row.contact_phone) row.contact_phone = row.contact_phone_key = `09000000${String(index).padStart(2, "0")}`;
    row.contact_note = null;
    if (row.curriculum_vitae) {
      const isText = typeof row.curriculum_vitae === "string";
      const cv = isText ? JSON.parse(row.curriculum_vitae) : row.curriculum_vitae;
      for (const key of CV_SECRETS) if (cv.personalInfo?.[key]) cv.personalInfo[key] = "";
      if (cv.note) cv.note = "";
      row.curriculum_vitae = isText ? JSON.stringify(cv) : cv;
    }
  });
  for (const row of rows("student_profiles")) if (row.phone) row.phone = "0900000000";
  for (const row of rows("student_research_topic_members")) row.invited_email = email(row.invited_email, row.id);
  // Nhật ký và lịch sử hồ sơ chép nguyên giá trị cá nhân cũ.
  for (const table of ["audit_logs", "researcher_profile_history"]) if (data.tables[table]) data.tables[table].rows = [];

  const jsonText = (value) => JSON.stringify(value).slice(1, -1);
  return JSON.parse(applyRenames(JSON.stringify(data), renamesOf(payload).map(([from, to]) => [jsonText(from), to])));
}
