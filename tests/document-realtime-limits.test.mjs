import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DocumentRealtimeService } from "../dist/apps/api/document-realtime/document-realtime.service.js";

const makeUser = (id) => ({
  id,
  username: id,
  displayName: id,
  systemRole: "RESEARCHER_INTERNAL_USER",
  unit: "KHQS",
  organizationScopes: []
});

test("DocumentRealtimeService giới hạn kết nối SSE theo userId, toàn cục và dọn bộ đếm khi unsubscribe", () => {
  const savedPerUser = process.env.SSE_MAX_STREAMS_PER_USER;
  const savedTotal = process.env.SSE_MAX_TOTAL_STREAMS;
  const service = new DocumentRealtimeService({});
  const subs = [];

  try {
    process.env.SSE_MAX_STREAMS_PER_USER = "2";
    process.env.SSE_MAX_TOTAL_STREAMS = "3";

    const u1 = makeUser("u1");
    const u2 = makeUser("u2");
    const u3 = makeUser("u3");

    subs.push(service.streamForUser(u1, 0).subscribe());
    subs.push(service.streamForUser(u1, 0).subscribe());
    assert.throws(() => service.streamForUser(u1, 0), (err) => err.getStatus?.() === 429);

    subs.push(service.streamForUser(u2, 0).subscribe());
    assert.throws(() => service.streamForUser(u3, 0), (err) => err.getStatus?.() === 429);

    subs.shift().unsubscribe();
    assert.equal(service.activeStreams, 2);
    assert.equal(service.activeStreamsByUser.get("u1"), 1);

    const reopened = service.streamForUser(u3, 0).subscribe();
    subs.push(reopened);
    assert.equal(service.activeStreams, 3);

    for (const sub of subs) sub.unsubscribe();
    assert.equal(service.activeStreams, 0);
    assert.equal(service.activeStreamsByUser.size, 0);
  } finally {
    for (const sub of subs) sub.unsubscribe();
    if (savedPerUser === undefined) delete process.env.SSE_MAX_STREAMS_PER_USER;
    else process.env.SSE_MAX_STREAMS_PER_USER = savedPerUser;
    if (savedTotal === undefined) delete process.env.SSE_MAX_TOTAL_STREAMS;
    else process.env.SSE_MAX_TOTAL_STREAMS = savedTotal;
  }
});

test("DocumentRealtimeService chặn race khi tạo nhiều Observable trước khi subscribe và dọn bộ đếm khi onModuleDestroy", () => {
  const savedPerUser = process.env.SSE_MAX_STREAMS_PER_USER;
  const service = new DocumentRealtimeService({});
  try {
    process.env.SSE_MAX_STREAMS_PER_USER = "1";
    const u1 = makeUser("u-race");
    const obsA = service.streamForUser(u1, 0);
    const obsB = service.streamForUser(u1, 0);
    obsA.subscribe();
    let subscribeErr = null;
    obsB.subscribe({ error: (err) => { subscribeErr = err; } });
    assert.equal(subscribeErr?.getStatus?.(), 429);
    assert.equal(service.activeStreams, 1);

    service.onModuleDestroy();
    assert.equal(service.activeStreams, 0);
    assert.equal(service.activeStreamsByUser.size, 0);
  } finally {
    if (savedPerUser === undefined) delete process.env.SSE_MAX_STREAMS_PER_USER;
    else process.env.SSE_MAX_STREAMS_PER_USER = savedPerUser;
  }
});

test("DocumentRealtimeService dọn bộ đếm khi session không còn hợp lệ", async () => {
  const authService = { getUserForSession: async () => null };
  const service = new DocumentRealtimeService({}, undefined, undefined, undefined, undefined, authService);
  let completed = false;
  service.streamForUser(makeUser("u-expired"), 15, "stale-token").subscribe({
    complete: () => { completed = true; }
  });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(completed, true);
  assert.equal(service.activeStreams, 0);
  assert.equal(service.activeStreamsByUser.size, 0);
});

test("nginx cấu hình limit_conn và trả 429 cho /api/v1/documents/stream", () => {
  const rtmsConf = readFileSync(new URL("../nginx/conf.d/rtms.conf", import.meta.url), "utf8");
  assert.match(rtmsConf, /^\s*limit_conn_zone\s+\$binary_remote_addr\s+zone=sse_per_ip:10m;/m);
  assert.match(rtmsConf, /location\s*=\s*\/api\/v1\/documents\/stream\s*\{[^}]*limit_conn\s+sse_per_ip\s+\d+;/s);
  assert.match(rtmsConf, /location\s*=\s*\/api\/v1\/documents\/stream\s*\{[^}]*limit_conn_status\s+429;/s);
});
