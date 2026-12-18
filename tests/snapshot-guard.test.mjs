import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { applySnapshotIfAvailable, assertSnapshotRestoreAllowed } from "../apps/api/prisma/snapshot.mjs";

test("assertSnapshotRestoreAllowed chặn tuyệt đối khi NODE_ENV=production", () => {
  assert.throws(
    () => assertSnapshotRestoreAllowed({ nodeEnv: "production", hasUsers: false, alreadySeeded: false, resetAll: false }),
    /NODE_ENV=production/
  );
  assert.throws(
    () => assertSnapshotRestoreAllowed({ nodeEnv: " PRODUCTION ", hasUsers: true, alreadySeeded: true, resetAll: true }),
    /NODE_ENV=production/
  );
});

test("assertSnapshotRestoreAllowed chặn truncate khi CSDL non-production đã có users và không có marker/SEED_RESET", () => {
  assert.throws(
    () => assertSnapshotRestoreAllowed({ nodeEnv: "development", hasUsers: true, alreadySeeded: false, resetAll: false }),
    /SEED_RESET=true/
  );
  assert.doesNotThrow(() =>
    assertSnapshotRestoreAllowed({ nodeEnv: "development", hasUsers: false, alreadySeeded: false, resetAll: false })
  );
  assert.doesNotThrow(() =>
    assertSnapshotRestoreAllowed({ nodeEnv: "development", hasUsers: true, alreadySeeded: true, resetAll: false })
  );
  assert.doesNotThrow(() =>
    assertSnapshotRestoreAllowed({ nodeEnv: "development", hasUsers: true, alreadySeeded: false, resetAll: true })
  );
});

test("applySnapshotIfAvailable từ chối ngay khi NODE_ENV=production dù bật SEED_RESET và SEED_DEMO_ACCOUNTS", async () => {
  const savedEnv = {
    NODE_ENV: process.env.NODE_ENV,
    SEED_RESET: process.env.SEED_RESET,
    SEED_DEMO_ACCOUNTS: process.env.SEED_DEMO_ACCOUNTS
  };
  try {
    process.env.NODE_ENV = "production";
    process.env.SEED_RESET = "true";
    process.env.SEED_DEMO_ACCOUNTS = "true";
    await assert.rejects(
      () => applySnapshotIfAvailable({ databaseUrl: "postgresql://invalid:invalid@127.0.0.1:1/none" }),
      /NODE_ENV=production/
    );
  } finally {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("seed.mjs thoát lỗi khi chạy SEED_RESET=true ở NODE_ENV=production", () => {
  const result = spawnSync(process.execPath, ["apps/api/prisma/seed.mjs"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      SEED_RESET: "true",
      DATABASE_URL: "postgresql://invalid:invalid@127.0.0.1:1/none"
    },
    encoding: "utf8"
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SEED_RESET=true/);
});
