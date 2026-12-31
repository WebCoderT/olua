#!/usr/bin/env node
/**
 * 生成 electron/pack：Electron 安装包的运行时资源根目录。
 *
 * 目录布局与仓库保持一致，scripts/local-all-in-one.cjs 在包内零改动即可运行：
 *   pack/node.exe
 *   pack/scripts/local-all-in-one.cjs
 *   pack/server/{dist,node_modules,data/olua.db}
 *   pack/admin/dist
 *   pack/client/build/web-desktop
 *   pack/client/assets/resources
 *
 * 初始库只保留配置表与区服/世界初始状态，清空所有账号、角色、管理员、日志等运行时数据。
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { DatabaseSync } = require("node:sqlite");

const ROOT = path.resolve(__dirname, "..");
const PACK = path.join(__dirname, "pack");

/**
 * 完整素材功能开关：唯一来源是管理端 `.env.production` 的 `VITE_FULL_PACK`（默认 true）。
 * false 时：管理端以精简构建产出 dist（剔除素材工作台/预览模块、图标手填、图片占位「无图」），
 * 安装包不附 `client/assets/resources`，启动器把 OLUA_FULL_PACK=false 传给本机网关。
 */
function readFullPack() {
  const envFile = path.join(ROOT, "admin", ".env.production");
  if (!fs.existsSync(envFile)) return true;
  const line = fs.readFileSync(envFile, "utf8").split(/\r?\n/)
    .find((s) => /^\s*VITE_FULL_PACK\s*=/.test(s));
  return !line || line.split("=")[1].trim().toLowerCase() !== "false";
}

const FULL_PACK = process.env.OLUA_FULL_PACK
  ? process.env.OLUA_FULL_PACK !== "false"
  : readFullPack();

/** 必须清空的运行时/测试数据；不在此列的表（配置表 + 区服/世界初始状态）保留 */
const RESET_TABLES = [
  "accounts", "roles", "admins", "audit_logs", "event_logs",
  "announcements", "announcement_playbacks", "mail_queue", "mail_broadcasts",
  "map_monitor_state", "map_monitor_events", "world_drops", "role_positions",
  "mall_sales", "mall_stock",
  "guilds", "guild_members", "guild_applications",
  "role_friends", "role_enemies", "role_blocks", "role_reports",
  "parties", "party_members", "quest_progress", "role_achievements",
  "role_mails", "role_status", "role_cards", "map_instances",
  "drop_records", "drop_clear_requests", "world_reload_requests",
  "lottery_daily", "dungeon_daily",
];

function copy(src, dest, filter) {
  if (!fs.existsSync(src)) throw new Error(`缺少 ${path.relative(ROOT, src)}，先完成对应构建`);
  const stat = fs.statSync(src);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (stat.isDirectory()) {
    fs.cpSync(src, dest, { recursive: true, force: true, filter });
  } else {
    fs.copyFileSync(src, dest);
  }
  console.log(`[pack] ${path.relative(PACK, dest)}`);
}

function cleanInitialDb() {
  const src = path.join(ROOT, "server", "data", "olua.db");
  const dest = path.join(PACK, "server", "data", "olua.db");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  const db = new DatabaseSync(dest);
  const existing = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
  let cleared = 0;
  for (const table of RESET_TABLES) {
    if (!existing.has(table)) continue;
    db.prepare(`DELETE FROM "${table}"`).run();
    cleared++;
  }
  db.exec("VACUUM");
  db.close();
  console.log(`[pack] server/data/olua.db（清空 ${cleared} 张运行时表，保留配置/区服/世界初始数据）`);
}

function main() {
  if (fs.existsSync(PACK)) fs.rmSync(PACK, { recursive: true, force: true });
  fs.mkdirSync(PACK, { recursive: true });
  copy(process.env.OLUA_NODE_BIN || process.execPath, path.join(PACK, "node.exe"));
  copy(path.join(ROOT, "scripts", "local-all-in-one.cjs"), path.join(PACK, "scripts", "local-all-in-one.cjs"));
  // 服务端运行时与管理端配置快照导入导出依赖的脚本（相对 server/ 目录）
  copy(path.join(ROOT, "server", "scripts", "lib"), path.join(PACK, "server", "scripts", "lib"));
  for (const name of ["config-export.cjs", "config-import.cjs"]) {
    copy(path.join(ROOT, "server", "scripts", name), path.join(PACK, "server", "scripts", name));
  }
  copy(path.join(ROOT, "server", "dist"), path.join(PACK, "server", "dist"));
  copy(path.join(ROOT, "server", "node_modules"), path.join(PACK, "server", "node_modules"));
  cleanInitialDb();
  // 管理端 dist 必须与 VITE_FULL_PACK 一致，切换开关后重新打包即自动重建
  const adminDir = path.join(ROOT, "admin");
  console.log(`[pack] 构建 admin/dist（VITE_FULL_PACK=${FULL_PACK}）`);
  const build = spawnSync("npm", ["run", "build"], {
    cwd: adminDir,
    env: { ...process.env, VITE_FULL_PACK: String(FULL_PACK) },
    shell: process.platform === "win32",
    stdio: "inherit",
  });
  if (build.status !== 0) throw new Error(`admin/dist 构建失败（exit=${build.status}）`);
  copy(path.join(adminDir, "dist"), path.join(PACK, "admin", "dist"));
  copy(path.join(ROOT, "client", "build", "web-desktop"), path.join(PACK, "client", "build", "web-desktop"));
  if (FULL_PACK) {
    copy(path.join(ROOT, "client", "assets", "resources"), path.join(PACK, "client", "assets", "resources"),
      (src) => !src.endsWith(".meta"));
  } else {
    console.log("[pack] 精简包：跳过 client/assets/resources");
  }
  fs.writeFileSync(
    path.join(PACK, "pack-config.json"),
    JSON.stringify({ fullPack: FULL_PACK, source: "admin/.env.production" }, null, 2) + "\n",
  );
  console.log("[pack] 完成");
}

main();
