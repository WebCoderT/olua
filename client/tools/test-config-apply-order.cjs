#!/usr/bin/env node
/**
 * 配置落库顺序守点（#2091）：几何必须盖在快照之后
 *
 * 背景：`loadGameConfig` 四个请求并行，几何（外观 / 内观 / 显示效果）原先在各自的 `.then`
 * 里就地覆写。`equip-align` 只有几十行、快照是几 MB，并行时几何几乎必然先到 ——
 * 接着快照落库走 `applyContentSnapshot` → `rebuildItemIndex()` **整表清空重建**物品对象，
 * 刚写进去的几何随旧对象一起被丢掉（首个 `items` 为空时连目标都找不到，静默跳过）。
 * 症状：管理端「装备对齐」工作台调好并保存，进游戏外观纹丝不动、日志干净。
 *
 * 守四件事：
 * 1. **顺序**：`loadGameConfig` 里三处 apply 都排在 `await Promise.all(...)` 之后；
 * 2. **职责**：三个 fetch 函数体里不许出现 apply（避免又挪回 `.then`）；
 * 3. **内观弹窗路径不受影响**：`refreshInAlign` 仍然当场覆写（那条路径物品总表早已就位）；
 * 4. **反证**：把 apply 挪回 fetch 的假源码必须被判红 —— 否则本守点只是「永远绿」。
 *
 * 只守接线与顺序（关系），不锁注释文案。用法：node client/tools/test-config-apply-order.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const LOADER = path.join(ROOT, "assets/ui/utils/net/ConfigLoader.ts");

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) {
    console.log(`  [OK] ${label}`);
    return true;
  }
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
  return false;
};

/** 取一个函数的函数体（按花括号配平；找不到返回空串 —— 由调用方判红） */
function bodyOf(source, name) {
  const head = source.indexOf(`function ${name}(`);
  if (head < 0) return "";
  const open = source.indexOf("{", head);
  if (open < 0) return "";
  let depth = 0;
  for (let index = open; index < source.length; index++) {
    const char = source[index];
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, index + 1);
    }
  }
  return "";
}

/** 顺序 + 职责两件事对一份源码成立与否（反证也复用这一份判断） */
function audit(source) {
  const problems = [];
  const loadBody = bodyOf(source, "loadGameConfig");
  if (!loadBody) problems.push("找不到 loadGameConfig 函数体");

  const allAt = loadBody.indexOf("await Promise.all(");
  if (allAt < 0) problems.push("loadGameConfig 里没有 await Promise.all(（并行拉取不见了？）");

  const applies = ["applyEquipAlignRows(", "applyEquipInAlignRows(", "applyAppearanceSection("];
  for (const call of applies) {
    const at = loadBody.indexOf(call);
    if (at < 0) {
      problems.push(`loadGameConfig 里没有 ${call.slice(0, -1)}（几何根本没落库）`);
      continue;
    }
    if (allAt >= 0 && at < allAt) problems.push(`${call.slice(0, -1)} 排在 await Promise.all 之前（可能被重建冲掉）`);
  }

  for (const name of ["fetchAlignRows", "fetchInAlignRows", "fetchAppearanceRows", "fetchInAlignGeometry"]) {
    const body = bodyOf(source, name);
    if (!body) problems.push(`找不到 ${name} 函数体`);
    else if (/apply\w+\(/.test(body)) problems.push(`${name} 里出现了 apply（职责该只在 loadGameConfig / refreshInAlign）`);
  }

  return problems;
}

const source = fs.readFileSync(LOADER, "utf8");

console.log("— 顺序：几何盖在快照之后 —");
const problems = audit(source);
check(problems.length === 0, "loadGameConfig 先落快照、再落三份几何", problems.join("；"));

console.log("— 并行：四个请求仍然同时发出 —");
const loadBody = bodyOf(source, "loadGameConfig");
const promiseAll = loadBody.slice(loadBody.indexOf("await Promise.all("), loadBody.indexOf("]);"));
for (const name of ["loadSnapshotOnce()", "fetchAlignRows()", "fetchInAlignRows()", "fetchAppearanceRows()"]) {
  check(promiseAll.includes(name), `Promise.all 里仍然带 ${name}`);
}

console.log("— 内观弹窗路径：refreshInAlign 仍然当场覆写 —");
const refreshBody = bodyOf(source, "refreshInAlign");
check(/applyEquipInAlignRows\(/.test(refreshBody), "refreshInAlign 自己 apply（开弹窗就见效）");

console.log("— 反证：把 apply 挪回 fetch 必须判红 —");
const broken = source
  .replace("if (alignRows) applyEquipAlignRows(alignRows);", "")
  .replace(".then((list) => list.list)", ".then((list) => { applyEquipAlignRows(list.list); return list.list; })");
const brokenProblems = audit(broken);
check(brokenProblems.length > 0, "反证源码被判红（守点不是永远绿）", brokenProblems.join("；") || "没判红");

console.log(failures === 0 ? "  == 全部通过" : `  == ${failures} 项失败`);
process.exit(failures === 0 ? 0 : 1);
