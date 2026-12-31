#!/usr/bin/env node
/**
 * 唯一发布配置来源：根目录 release.json（name / slug / version）。
 *
 * 所有打包入口（Electron 完整包/精简包、管理端、客户端 web-desktop 外壳、
 * 原生 Windows 安装包、本机一键包启动器）统一从这里读取，改一次名称/版本，
 * 跑 `node scripts/repack-all.cjs` 即可同步并重新打包。
 *
 * 用法：
 *   node scripts/release-config.cjs              # 仅同步各入口文件
 *   node scripts/release-config.cjs --print      # 打印当前配置
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const CONFIG_FILE = path.join(ROOT, "release.json");

function loadReleaseConfig() {
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
  } catch (err) {
    throw new Error(`读取 ${CONFIG_FILE} 失败：${err.message}`);
  }
  if (!cfg.name || !cfg.version) throw new Error("release.json 必须包含 name 与 version");
  return {
    name: String(cfg.name),
    slug: String(cfg.slug || "molongjue"),
    version: String(cfg.version),
  };
}

function readText(rel) {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) return null;
  return fs.readFileSync(file, "utf8");
}

function writeText(rel, text) {
  const file = path.join(ROOT, rel);
  fs.writeFileSync(file, text, "utf8");
}

function replaceOne(text, pattern, replacement, label) {
  // 幂等：字段已等于目标值时 next === text 是正常的，只有「字段不存在」才算失败
  const matched = pattern.global ? text.match(pattern) : pattern.test(text);
  if (!matched) throw new Error(`同步失败：${label} 未匹配到预期字段`);
  return text.replace(pattern, replacement);
}

function syncReleaseFiles(cfg) {
  const written = [];
  const syncText = (rel, fn) => {
    const src = readText(rel);
    if (src === null) return; // 文件不存在时跳过（例如尚未初始化）
    const eol = src.includes("\r\n") ? "\r\n" : "\n";
    const lf = src.replace(/\r\n/g, "\n");
    const out = fn(lf, cfg);
    if (out !== lf) {
      writeText(rel, out.split("\n").join(eol));
      written.push(rel);
    }
  };

  // 1. Electron 打包配置（版本号 / 产品名 / 快捷方式名 / 安装包文件名）
  // 注意：electron-builder 读的是 build.productName 与 build.nsis.shortcutName，
  // 顶层 productName 只供 npm/开发态使用，不决定安装后的显示名。
  const pkgRel = "electron/package.json";
  const pkg = JSON.parse(readText(pkgRel));
  pkg.version = cfg.version;
  pkg.productName = cfg.name;
  pkg.description = `${cfg.name} Windows 一键包（Electron 壳 + 本机三端服务）`;
  pkg.build.productName = cfg.name;
  pkg.build.nsis.shortcutName = cfg.name;
  pkg.build.artifactName = `${cfg.name}-setup-\${version}.\${ext}`;
  const pkgOut = JSON.stringify(pkg, null, 2) + "\n";
  if (pkgOut !== readText(pkgRel).replace(/\r\n/g, "\n")) {
    writeText(pkgRel, pkgOut);
    written.push(pkgRel);
  }

  // 2. Electron 内嵌配置（随 app.asar 一起打包，主进程/启动器据此显示名称与版本）
  const genRel = "electron/release.generated.json";
  const genOut = JSON.stringify({ name: cfg.name, slug: cfg.slug, version: cfg.version }, null, 2) + "\n";
  if (readText(genRel) !== genOut) {
    writeText(genRel, genOut);
    written.push(genRel);
  }
  // 包内运行时资源也带一份，供 scripts/local-all-in-one.cjs 读取
  const packRel = "electron/pack/release.json";
  if (fs.existsSync(path.join(ROOT, "electron", "pack"))) {
    fs.mkdirSync(path.dirname(path.join(ROOT, packRel)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, packRel), genOut, "utf8");
  }

  // 3. 原生 Windows 安装包（Inno Setup）
  syncText("client/build/installer/installer.iss", (s) => {
    let out = s;
    out = replaceOne(out, /^; .* Windows 安装包脚本.*$/m, `; ${cfg.name} Windows 安装包脚本（make client-installer 的实现输入）`, "installer.iss 注释");
    out = replaceOne(out, /^#define MyAppName ".*"$/m, `#define MyAppName "${cfg.name}"`, "installer.iss MyAppName");
    out = replaceOne(out, /^#define MyAppVersion ".*"$/m, `#define MyAppVersion "${cfg.version}"`, "installer.iss MyAppVersion");
    out = replaceOne(out, /^#define MyAppPublisher ".*"$/m, `#define MyAppPublisher "${cfg.name}"`, "installer.iss MyAppPublisher");
    out = replaceOne(out, /^OutputBaseFilename=.*$/m, `OutputBaseFilename=${cfg.name}-setup-{#MyAppVersion}`, "installer.iss OutputBaseFilename");
    out = replaceOne(out, /^DefaultDirName=\{userpf\}\\.*$/m, `DefaultDirName={userpf}\\${cfg.slug}`, "installer.iss DefaultDirName");
    return out;
  });

  // 4. 管理端标题
  syncText("admin/index.html", (s) => replaceOne(s, /<title>.*?<\/title>/, `<title>${cfg.name} 管理端</title>`, "admin/index.html title"));
  syncText("admin/src/api/config.ts", (s) => replaceOne(
    s, /readEnv\("VITE_APP_TITLE",\s*"[^"]*"\)/,
    `readEnv("VITE_APP_TITLE", "${cfg.name} 管理端")`, "admin APP_TITLE",
  ));

  // 5. 客户端网页外壳（标题 + 启动遮罩）
  syncText("client/build-templates/web-desktop/index.ejs", (s) => {
    let out = s;
    out = replaceOne(out, /<title>.*?<\/title>/, `<title>${cfg.name}</title>`, "web-desktop title");
    out = replaceOne(out, /aria-label="[^"]* 启动画面"/, `aria-label="${cfg.name} 启动画面"`, "web-desktop aria-label");
    out = replaceOne(out, /alt="[^"]* logo"/, `alt="${cfg.name} logo"`, "web-desktop alt");
    out = replaceOne(out, /<div class="oluaBoot__name">[^<]*<\/div>/, `<div class="oluaBoot__name">${cfg.name}</div>`, "web-desktop boot name");
    return out;
  });

  // 6. Electron 启动器标题与标题栏
  syncText("electron/launcher.html", (s) => {
    let out = s;
    out = replaceOne(out, /<title>.*?<\/title>/, `<title>${cfg.name} 一键启动</title>`, "launcher title");
    out = replaceOne(out, /<h1>.*?<\/h1>/, `<h1>${cfg.name}</h1>`, "launcher h1");
    return out;
  });

  // 7. 一键包脚本提示名（日志/文案；环境变量 OLUA_* 与数据路径保持兼容不变）
  syncText("scripts/local-all-in-one.cjs", (s) => replaceOne(
    s, /[^\n"`]* 本地一键包 \| gateway=/,
    `${cfg.name} 本地一键包 | gateway=`, "local-all-in-one 启动横幅",
  ));

  return written;
}

if (require.main === module) {
  const cfg = loadReleaseConfig();
  if (process.argv.includes("--print")) {
    console.log(JSON.stringify(cfg, null, 2));
  } else {
    const written = syncReleaseFiles(cfg);
    console.log(`[release] ${cfg.name} v${cfg.version}（slug=${cfg.slug}）`);
    console.log(written.length ? `[release] 已同步 ${written.length} 个打包入口：\n  ${written.join("\n  ")}` : "[release] 各入口已是最新，无需同步");
  }
}

module.exports = { loadReleaseConfig, syncReleaseFiles, CONFIG_FILE };
