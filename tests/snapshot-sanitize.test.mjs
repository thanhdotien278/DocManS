import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { sanitizeSnapshot } from "../apps/api/prisma/snapshot-sanitize.mjs";

test("snapshot trong repo đã được làm sạch: chạy lại bộ lọc không đổi gì", () => {
  const data = JSON.parse(gunzipSync(readFileSync("apps/api/prisma/snapshot/demo-data.json.gz")));
  assert.deepEqual(sanitizeSnapshot(data).tables.users, data.tables.users);
  assert.deepEqual(sanitizeSnapshot(data).tables.researcher_profiles, data.tables.researcher_profiles);
  assert.equal(data.tables.audit_logs.rows.length, 0);
  assert.equal(data.tables.researcher_profile_history.rows.length, 0);
});
