import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const rtmsConf = readFileSync(new URL("../nginx/conf.d/rtms.conf", import.meta.url), "utf8");
const prodCompose = readFileSync(new URL("../docker-compose.prod.yml", import.meta.url), "utf8");

test("nginx tin CF-Connecting-IP chỉ từ dải loopback/private nội bộ và ghi đè X-Forwarded-For bằng $remote_addr", () => {
  const realIpSources = [...rtmsConf.matchAll(/^\s*set_real_ip_from\s+([^;\s]+);/gm)].map((m) => m[1]);
  assert.ok(realIpSources.length > 0, "cần ít nhất một chỉ thị set_real_ip_from");

  const allowedPrivateCidrs = new Set([
    "127.0.0.0/8",
    "10.0.0.0/8",
    "172.16.0.0/12",
    "192.168.0.0/16",
    "::1/128",
    "fc00::/7"
  ]);
  for (const cidr of realIpSources) {
    assert.ok(allowedPrivateCidrs.has(cidr), `set_real_ip_from không được tin dải ngoài nội bộ: ${cidr}`);
  }

  assert.match(rtmsConf, /^\s*real_ip_header\s+CF-Connecting-IP;/m);
  assert.match(rtmsConf, /^\s*real_ip_recursive\s+on;/m);
  assert.doesNotMatch(rtmsConf, /proxy_set_header\s+X-Forwarded-For\s+\$proxy_add_x_forwarded_for;/);
  assert.doesNotMatch(rtmsConf, /proxy_set_header\s+X-Forwarded-For\s+\$http_cf_connecting_ip;/);

  const xffLines = [...rtmsConf.matchAll(/^\s*proxy_set_header\s+X-Forwarded-For\s+([^;]+);/gm)].map((m) => m[1].trim());
  assert.equal(xffLines.length, 3);
  assert.ok(xffLines.every((v) => v === "$remote_addr"));
});

test("docker-compose.prod.yml chỉ bind cổng nginx vào loopback 127.0.0.1", () => {
  assert.match(prodCompose, /^\s*-\s*"127\.0\.0\.1:8080:80"\s*$/m);
});
