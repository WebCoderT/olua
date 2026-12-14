#!/usr/bin/env node
/**
 * 客户端单测统一入口：自动探测本机 tsc 并通过 TSC 环境变量注入，再跑全部 tools/test-*.cjs。
 *
 * 为什么需要它：编译型逻辑守点（纯函数真行为）要现场把 .ts 编成 .js，
 * 而 Windows 开发机通常没有 Cocos 自带的 tsc，也没有 client/node_modules。
 * 脚本自身第一候选就是 process.env.TSC，这里统一提供，避免每个脚本硬编码机器路径。
 *
 * 用法：
 *   node client/tools/run-tests.cjs             # 跑全部 test-*.cjs
 *   node client/tools/run-tests.cjs level-gate cooldown   # 按文件名子串过滤
 *   TSC=/path/to/tsc node client/tools/run-tests.cjs       # 手动指定 tsc 优先
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const CLIENT = path.resolve(__dirname, "..");
const HOME = os.homedir();

/** 按优先级探测可用的 tsc（存在即用），返回绝对路径或 null */
function findTsc() {
  const candidates = [
    process.env.TSC,
    path.join(CLIENT, "node_modules/typescript/bin/tsc"),
    path.join(CLIENT, "../node_modules/typescript/bin/tsc"),
    // WorkBuddy 内置 TypeScript（Windows 用户目录）
    path.join(HOME, ".workbuddy/binaries/node/workspace/node_modules/typescript/bin/tsc"),
    // Cocos Creator macOS 默认安装路径
    "/Applications/Cocos/Creator/3.8.7/CocosCreator.app/Contents/Resources/resources/3d/engine/node_modules/typescript/bin/tsc",
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

const tsc = findTsc();
if (tsc) process.env.TSC = tsc;

const filters = process.argv.slice(2);
const scripts = fs
  .readdirSync(__dirname)
  .filter((f) => /^test-.*\.cjs$/.test(f))
  .filter((f) => (!filters.length || filters.some((s) => f.includes(s))))
  .sort();

let failed = 0;
const failures = [];
for (const name of scripts) {
  const r = spawnSync(process.execPath, [path.join(__dirname, name)], {
    encoding: "utf8",
    env: process.env,
    cwd: CLIENT,
    maxBuffer: 32 * 1024 * 1024,
  });
  const out = (r.stdout || "") + (r.stderr || "");
  if (r.status === 0) {
    console.log(`  [OK]   ${name}`);
  } else {
    failed += 1;
    failures.push(name);
    console.log(`  [FAIL] ${name} (exit ${r.status})`);
    const lines = out.split("\n").filter((l) => /\[!!\]|失败|异常|Error|FAIL|✗|❌/.test(l));
    for (const l of lines.slice(0, 8)) console.log(`         ${l.trim()}`);
  }
}

console.log(`\n[run-tests] ${scripts.length - failed}/${scripts.length} 通过` + (tsc ? ` (TSC=${tsc})` : " (未找到 tsc，编译型测试可能失败)"));
if (failures.length) {
  console.log(`[run-tests] 失败：${failures.join(", ")}`);
  process.exit(1);
}
