#!/usr/bin/env node
/* Điều khiển bộ Docker của Aegis cho người không quen dòng lệnh Docker.
   npm run stack:init  – tạo .env với bí mật ngẫu nhiên (chỉ khi chưa có)
   npm run stack:up    – build + chạy, chờ hệ thống sẵn sàng, in link https cho điện thoại
   npm run stack:url   – in lại link tunnel hiện tại
   npm run stack:down  – tắt (dữ liệu Postgres vẫn giữ trong volume)
   npm run stack:logs  – xem log */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execSync, spawnSync } from "node:child_process";

const ENV = ".env";
const cmd = process.argv[2] ?? "up";
const hex = (n) => randomBytes(n).toString("hex");
const sh = (c) => execSync(c, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const run = (args) => {
  const r = spawnSync("docker", args, { stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

function readEnv() {
  return Object.fromEntries(readFileSync(ENV, "utf8").split("\n").filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
}

function init() {
  if (existsSync(ENV)) { console.log("Đã có .env – giữ nguyên các bí mật hiện tại."); return; }
  const tpl = readFileSync(".env.example", "utf8");
  const words = ["sen", "mai", "lan", "cuc", "dao", "tre", "sao", "may"];
  const demo = words[randomBytes(1)[0] % words.length] + "-" + hex(3);
  const out = tpl
    .replace(/^POSTGRES_PASSWORD=$/m, "POSTGRES_PASSWORD=" + hex(16))
    .replace(/^GATEWAY_SHARED_SECRET=$/m, "GATEWAY_SHARED_SECRET=" + hex(24))
    .replace(/^ID_HASH_SALT=$/m, "ID_HASH_SALT=" + hex(16))
    .replace(/^DEMO_PASSWORD=$/m, "DEMO_PASSWORD=" + demo);
  writeFileSync(ENV, out, { mode: 0o600 });
  console.log("Đã tạo .env với mật khẩu ngẫu nhiên.");
}

function tunnelUrl() {
  try {
    const logs = sh("docker compose logs tunnel --no-color 2>&1");
    const all = logs.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/g);
    return all ? all[all.length - 1] : null;
  } catch { return null; }
}

async function waitFor(fn, seconds) {
  for (let i = 0; i < seconds; i++) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return null;
}

function printAccess(url) {
  const env = readEnv();
  console.log("\n=== Aegis đang chạy ===");
  console.log(`Trên máy này : http://localhost:${env.WEB_PORT || 8080}/`);
  if (url) console.log(`Điện thoại   : ${url}/app/   (mạng nào cũng được)`);
  else if ((env.COMPOSE_PROFILES ?? "").includes("quick-tunnel")) console.log("Điện thoại   : chưa lấy được link tunnel, thử lại: npm run stack:url");
  console.log(`Đăng nhập    : ${env.DEMO_USER || "aegis"} / ${env.DEMO_PASSWORD}`);
  console.log("Nhân viên    : /compliance/ · /account-opening/ · /reconciliation/ · /credit-limit/");
  console.log("Dữ liệu      : Postgres ở 127.0.0.1:" + (env.POSTGRES_PORT || 5432) + ", user aegis, mật khẩu trong .env\n");
}

if (cmd === "init") init();
else if (cmd === "up") {
  init();
  run(["compose", "up", "-d", "--build", "--wait", "db", "ekyc", "rec", "web"]);
  const env = readEnv();
  if ((env.COMPOSE_PROFILES ?? "").split(",").some((p) => p.trim())) run(["compose", "up", "-d"]);
  const url = (env.COMPOSE_PROFILES ?? "").includes("quick-tunnel") ? await waitFor(tunnelUrl, 45) : null;
  printAccess(url);
} else if (cmd === "url") printAccess(tunnelUrl());
else if (cmd === "down") run(["compose", "down"]);
else if (cmd === "logs") run(["compose", "logs", "-f", "--tail", "100"]);
else { console.error("Lệnh: init | up | url | down | logs"); process.exit(1); }
