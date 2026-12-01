#!/usr/bin/env node
/**
 * 修 #1686：`nestedPrefabInstanceRoots` 必须登记在「根节点 `_prefab` 指向的那份 PrefabInfo」上
 *
 * 引擎只在一处读它（`cocos/scene-graph/prefab/utils.ts` 的 `expandNestedPrefabInstanceNode`）：
 *
 *     const prefabInfo = node.prefab;   // node = prefab.data，也就是根节点
 *     if (prefabInfo && prefabInfo.nestedPrefabInstanceRoots) { …展开… }
 *
 * 写到别的 PrefabInfo 上 = 引擎当「这份 prefab 没有嵌套实例」→ `instantiate()` 之后占位节点
 * 只剩 `_name/_parent/_prefab` 三个键，`getComponent(Label)` 一律 null：
 * HUD 文字全丢、`MessageLog.render()` 直接抛 `Cannot set properties of null`。
 *
 * 起因是 #1676 的批量迁移脚本挑根 PrefabInfo 的判据太宽（见 `lib/text-instance-convert.cjs`
 * 里 #1686 的注释），这里把已经写坏的数据搬回正确位置。
 *
 * 用法：
 *   node client/tools/fix-nested-roots.cjs          # 只报告，不落盘
 *   node client/tools/fix-nested-roots.cjs --write  # 落盘
 *
 * 幂等：已经正确的文件（包括没有实例的）一律不动。
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(ROOT, "assets");
/** 素材树不入库（`cp -al` 的硬链接会串到主仓），永远跳过 */
const SKIP = [path.join(ASSETS, "resources")];

const write = process.argv.includes("--write");

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (SKIP.some((p) => full === p || full.startsWith(`${p}${path.sep}`))) continue;
    if (ent.isDirectory()) walk(full, out);
    else if (ent.name.endsWith(".prefab")) out.push(full);
  }
  return out;
}

/** 键序对齐编辑器：`nestedPrefabInstanceRoots` 排在 `fileId` 之后、`instance` 之前 */
function withNested(info, ids) {
  const ordered = {};
  for (const k of ["__type__", "root", "asset", "fileId"]) if (k in info) ordered[k] = info[k];
  ordered.nestedPrefabInstanceRoots = ids.map((id) => ({ __id__: id }));
  for (const k of Object.keys(info)) if (!(k in ordered)) ordered[k] = info[k];
  return ordered;
}

let checked = 0;
const fixed = [];
const broken = [];

for (const file of walk(ASSETS)) {
  const rel = path.relative(ROOT, file);
  let objs;
  try {
    objs = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    broken.push(`${rel}: 不是合法 JSON（${e.message}）`);
    continue;
  }
  const rootIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  if (rootIdx < 0) continue;
  const infoIdx = objs[rootIdx]._prefab?.__id__;
  if (infoIdx == null || !objs[infoIdx]) {
    broken.push(`${rel}: 根节点没有 PrefabInfo`);
    continue;
  }
  const rootInfo = objs[infoIdx];

  // 本文件里的全部实例根（占位节点 = 自己的 PrefabInfo 带 `instance`）
  const stubs = [];
  objs.forEach((o, i) => {
    if (!o || o.__type__ !== "cc.Node") return;
    const pid = o._prefab?.__id__;
    if (pid == null) return;
    if (objs[pid]?.instance) stubs.push(i);
  });
  if (!stubs.length) continue;
  checked += 1;

  let changed = false;
  // ① 错位的字段清掉：`nestedPrefabInstanceRoots` 只属于「宿主根的 PrefabInfo」。
  // 残留在**实例自己的** PrefabInfo（带 `instance` 的那份）上，就是 #1686 的错位形态 ——
  // 那本该是子 prefab 内部的登记，不该出现在宿主文件里。
  // 注意：编辑器保存过的文件里，**每份** PrefabInfo 都带这个键（值为 `null`）——
  // 只清「真的装了东西」的那些，否则会把 40+ 份本来正常的 prefab 全刷出新 diff。
  objs.forEach((o, i) => {
    if (!o || o.__type__ !== "cc.PrefabInfo" || i === infoIdx) return;
    if (Array.isArray(o.nestedPrefabInstanceRoots) && o.nestedPrefabInstanceRoots.length) {
      delete o.nestedPrefabInstanceRoots;
      changed = true;
    }
  });
  // ② 根那份登记全部占位节点（顺序按 __id__ 升序，稳定可复现）
  const cur = rootInfo.nestedPrefabInstanceRoots;
  const curIds = Array.isArray(cur) ? cur.map((r) => r.__id__) : [];
  if (curIds.length !== stubs.length || curIds.some((id, i) => id !== stubs[i])) {
    objs[infoIdx] = withNested(rootInfo, stubs);
    changed = true;
  }

  if (!changed) continue;
  fixed.push(`${rel}（${stubs.length} 枚实例）`);
  if (write) {
    // 先 unlink：worktree 里 resources 是硬链接，直接写会连带改主仓
    fs.unlinkSync(file);
    fs.writeFileSync(file, `${JSON.stringify(objs, null, 2)}\n`);
  }
}

console.log(`扫描 ${checked} 份含嵌套实例的 prefab，需要修 ${fixed.length} 份${write ? "（已落盘）" : "（--write 才落盘）"}`);
for (const f of fixed) console.log(`  · ${f}`);
for (const b of broken) console.log(`  ! ${b}`);
if (broken.length) process.exitCode = 1;
