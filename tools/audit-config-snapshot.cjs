#!/usr/bin/env node
/**
 * 配置快照契约审计（2026-12-01 起 `server/data/config-sync.sql` 入库）
 *
 * ===========================================================================
 * 这个文件为什么需要守点
 * ===========================================================================
 * 快照是**纯配置的 SQL 文本**，跟着 git 走（多端协作的版本基线）。它能入库的前提只有一条：
 * 里面**只有配置表**。而这个前提完全依赖导出白名单（`server/scripts/lib/config-tables.cjs`）
 * 不出错 —— 一旦有人手工编辑这份 SQL（改个数、补一行），或者导出脚本被改坏，
 * `accounts` / `admins`（scrypt 哈希）/ `audit_logs` 就可能跟着 commit 进 PUBLIC 仓库，
 * **推上去就收不回来**。这类事故没有"运行时表现"，只能静态守。
 *
 * 四条规则（全部静态可判，不需要库、不需要起服务）：
 *
 * 1. **文件必须在**：入库了就得有，删掉等于协作基线消失（多端各自为政）。
 * 2. **头部声明的表集合 ⊆ `CONFIG_TABLES`**：`-- tables:` 那行是导出脚本自己写的清单，
 *    它比正文好读，但正因为是手写的摘要，更可能和正文不一致。
 * 3. **正文里每一条 `INSERT INTO` / `DELETE FROM` 的目标表都必须是配置表**
 *    （且不在 `RUNTIME_TABLES` 里）—— 这是**反向守**：不是"配置表都导了吗"，
 *    而是"有没有不该来的表混进来"。前者漏了只是少数据，后者漏了是泄漏。
 * 4. **`-- counts:` 的每表行数 == 文件里实际的 INSERT 条数**：手改 SQL 时最容易
 *    删一行忘了改计数（或反过来），头尾不一致会让人误判"这份快照是完整的"。
 *
 * 用法：node tools/audit-config-snapshot.cjs
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const SNAPSHOT = path.join(ROOT, "server", "data", "config-sync.sql");
const REL = "server/data/config-sync.sql";

const { CONFIG_TABLES, RUNTIME_TABLES } = require(path.join(ROOT, "server", "scripts", "lib", "config-tables.cjs"));

const configSet = new Set(CONFIG_TABLES);
const runtimeSet = new Set(RUNTIME_TABLES);

const failures = [];

function fail(line, message) {
  failures.push(line ? `${REL}:${line}  ${message}` : `${REL}  ${message}`);
}

if (!fs.existsSync(SNAPSHOT)) {
  fail(0, "文件不存在 —— 配置快照是入库的协作基线，删掉等于各机器各自为政（导出走管理端「系统信息」页）");
  report();
  process.exit(1);
}

const text = fs.readFileSync(SNAPSHOT, "utf8");
const lines = text.split(/\r?\n/);

/** 头部摘要行：`-- tables: a,b,c` / `-- counts: a=1,b=2` / `-- config-version: 698` */
function header(prefix) {
  const line = lines.find((ln) => ln.startsWith(prefix));
  return line ? { line: lines.indexOf(line) + 1, value: line.slice(prefix.length).trim() } : null;
}

// ---- 1. 版本号（缺了说明不是导出脚本的产物，是手搓的）
const version = header("-- config-version:");
if (!version) {
  fail(0, "缺少 `-- config-version:` 头 —— 不像 config-export 的产物（手搓的快照无法判断新旧）");
} else if (!/^\d+$/.test(version.value)) {
  fail(version.line, `config-version 不是正整数：${version.value}`);
}

// ---- 2. 头部声明的表集合
const declared = header("-- tables:");
const declaredTables = declared ? declared.value.split(",").map((s) => s.trim()).filter(Boolean) : [];
if (!declared) {
  fail(0, "缺少 `-- tables:` 头 —— 无法核对这份快照声称包含哪些表");
} else {
  for (const table of declaredTables) {
    if (!configSet.has(table)) {
      fail(
        declared.line,
        `头部声明了非配置表 "${table}"${runtimeSet.has(table) ? "（运行时表，绝不许进仓库）" : "（不在 CONFIG_TABLES 白名单里）"}`,
      );
    }
  }
}

// ---- 3. 正文的实际语句（反向守：不许出现运行时表）
const insertCount = new Map();
const INSERT = /^INSERT INTO "([^"]+)"/;
const DELETE = /^DELETE FROM "([^"]+)"/;
const touched = new Set();

lines.forEach((line, index) => {
  const at = index + 1;
  const insert = INSERT.exec(line);
  const del = DELETE.exec(line);
  const table = insert?.[1] ?? del?.[1];
  if (!table) return;
  touched.add(table);
  if (insert) insertCount.set(table, (insertCount.get(table) ?? 0) + 1);
  if (runtimeSet.has(table)) {
    fail(at, `出现了运行时表 "${table}" —— 账号 / 存档 / 审计绝不能进 PUBLIC 仓库，删掉这一行并检查导出白名单`);
  } else if (!configSet.has(table)) {
    fail(at, `出现了不在配置白名单里的表 "${table}" —— 新表要先在 server/scripts/lib/config-tables.cjs 归类`);
  }
});

if (touched.size === 0) {
  fail(0, "一条 INSERT/DELETE 都没有 —— 这份快照是空的，导入会把正常配置清空");
}

// 头部声明了、正文却没有的表（导出脚本不会这样，手改会）
for (const table of declaredTables) {
  if (!touched.has(table)) fail(declared.line, `头部声明了 "${table}"，但正文里没有任何该表的语句`);
}

// ---- 4. counts 与正文自洽
const counts = header("-- counts:");
if (!counts) {
  fail(0, "缺少 `-- counts:` 头 —— 无法核对每表行数是否与正文一致");
} else {
  const claimed = new Map();
  for (const pair of counts.value.split(",")) {
    const [name, value] = pair.split("=").map((s) => s.trim());
    if (!name || value === undefined) continue;
    claimed.set(name, Number(value));
  }
  for (const [table, claimedRows] of claimed) {
    const actual = insertCount.get(table) ?? 0;
    if (!Number.isFinite(claimedRows)) {
      fail(counts.line, `"${table}" 的行数不是数字：${claimedRows}`);
    } else if (actual !== claimedRows) {
      fail(counts.line, `"${table}" 头部声明 ${claimedRows} 行，正文实际 ${actual} 条 INSERT（手改 SQL 后忘了同步 counts）`);
    }
  }
  for (const table of insertCount.keys()) {
    if (!claimed.has(table)) fail(0, `正文有 "${table}" 的 INSERT，但 counts 里没登记`);
  }
}

report();

function report() {
  if (failures.length === 0) {
    console.log(
      `配置快照：${touched.size} 张配置表 / ${[...insertCount.values()].reduce((a, b) => a + b, 0)} 行 / 第 ${version?.value ?? "?"} 版`,
    );
    console.log("PASS：只有配置表，无运行时表混入，头部计数与正文自洽");
    return;
  }
  console.log(`配置快照审计失败：${failures.length} 项`);
  for (const item of failures) console.log(`  ${item}`);
  process.exitCode = 1;
}
