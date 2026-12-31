#!/usr/bin/env node
/**
 * 统一重打包入口：只改根目录 release.json（name / version），一条命令重打所有产物。
 *
 * 用法：
 *   node scripts/repack-all.cjs                 # 同步名称/版本并重打全部可用产物
 *   node scripts/repack-all.cjs --only=sync     # 仅同步各入口文件，不打包
 *   node scripts/repack-all.cjs --only=admin    # 仅同步 + 管理端
 *   node scripts/repack-all.cjs --only=electron # 仅同步 + Electron 完整/精简包
 *   node scripts/repack-all.cjs --only=installer# 仅同步 + 原生 Windows 安装包
 *
 * 前置：
 *   - client/build/web-desktop 由 Cocos Creator 编辑器构建并拷入（脚本会检查，不调用编辑器）
 *   - 原生 Windows 安装包还需要 client/build/windows/proj/Release 与 Inno Setup 6
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { loadReleaseConfig, syncReleaseFiles } = require("./release-config.cjs");

const ROOT = path.resolve(__dirname, "..");
const cfg = loadReleaseConfig();
const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const only = onlyArg ? onlyArg.slice("--only=".length) : "all";

/** 宿主注入的 NODE_OPTIONS 删除保护垫片 / ELECTRON_RUN_AS_NODE 会破坏 electron-builder 与 Electron 本体 */
function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.NODE_OPTIONS;
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

function run(label, cmd, args, cwd, extraEnv = {}) {
  console.log(`\n==> [${label}] ${cmd} ${args.join(" ")}`);
  const res = spawnSync(cmd, args, {
    cwd: cwd || ROOT,
    env: cleanEnv(extraEnv),
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (res.error || res.status !== 0) {
    throw new Error(`[${label}] 失败 status=${res.status}${res.error ? " " + res.error.message : ""}`);
  }
}

function requireFile(rel, hint) {
  if (!fs.existsSync(path.join(ROOT, rel))) throw new Error(`缺少 ${rel}，${hint}`);
}

function buildAdmin() {
  run("admin", "npm", ["run", "build"], path.join(ROOT, "admin"), { VITE_FULL_PACK: "true" });
}

function buildElectron() {
  const electronDir = path.join(ROOT, "electron");
  requireFile("client/build/web-desktop/index.html", "先用 Cocos Creator 构建 web-desktop");
  const binName = process.platform === "win32" ? "electron-builder.cmd" : "electron-builder";
  const builder = path.join(electronDir, "node_modules", ".bin", binName);
  requireFile(`electron/node_modules/.bin/${binName}`, "先在 electron/ 执行 npm ci");
  const liteName = `${cfg.name}-lite-setup-\${version}.\${ext}`;

  // 完整包
  run("electron:pack-full", "node", ["prepare-pack.cjs"], electronDir, { OLUA_FULL_PACK: "true" });
  run("electron:build-full", builder, ["--win", "nsis"], electronDir);
  // 精简包（用 --config.artifactName 覆盖产物名，避免覆盖完整包）
  run("electron:pack-lite", "node", ["prepare-pack.cjs"], electronDir, { OLUA_FULL_PACK: "false" });
  run("electron:build-lite", builder, ["--win", "nsis", `--config.artifactName=${liteName}`], electronDir);
  // 恢复默认完整构建，便于本地直接 electron . 运行
  run("electron:restore", "node", ["prepare-pack.cjs"], electronDir, { OLUA_FULL_PACK: "true" });
}

function buildInstaller() {
  requireFile("client/build/windows/proj/Release", "先用 Cocos Creator 构建 Windows 原生包");
  run("client-installer", "node", ["client/tools/make-installer.cjs"], ROOT);
}

function listArtifacts() {
  const files = [
    `electron/dist/${cfg.name}-setup-${cfg.version}.exe`,
    `electron/dist/${cfg.name}-lite-setup-${cfg.version}.exe`,
    `client/build/installer/${cfg.name}-setup-${cfg.version}.exe`,
  ];
  console.log(`\n[release] ${cfg.name} v${cfg.version} 产物清单：`);
  for (const rel of files) {
    const full = path.join(ROOT, rel);
    if (fs.existsSync(full)) {
      console.log(`  ✓ ${rel}  (${(fs.statSync(full).size / 1024 / 1024 / 1024).toFixed(2)} GB)`);
    } else {
      console.log(`  - ${rel}  (未生成)`);
    }
  }
}

function main() {
  console.log(`[release] 名称：${cfg.name} · 版本：${cfg.version} · slug：${cfg.slug}`);
  const written = syncReleaseFiles(cfg);
  console.log(`[release] 已同步 ${written.length} 个打包入口`);
  if (only === "sync") return;
  if (only === "all" || only === "admin") buildAdmin();
  if (only === "all" || only === "electron") buildElectron();
  if (only === "all" || only === "installer") buildInstaller();
  listArtifacts();
}

main();
