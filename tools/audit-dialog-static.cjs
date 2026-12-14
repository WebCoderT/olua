#!/usr/bin/env node
/**
 * 「弹窗 prefab 只剩真实静态件」守点（#1689，取代 #1667 的预览块引用守点）
 *
 * 为什么需要它：25 份弹窗曾经各背一块 `editor_preview` —— 真外壳实例 + 手画的内容示意，
 * 运行时整块隐藏。它是**同一份界面的第二个副本**：改 `lib/ListRow.prefab` 的行高、
 * `lib/Card.prefab` 的角标、`DialogFrame` 的标题位置，这些示意都不跟着变，而且编辑器里
 * 看着都「在」，没人能一眼看出哪份是死的（合计 787 个节点，含 154 个背包格 / 9 张成长卡 /
 * 3 行邮件 / 3 行帮会）。
 *
 * 现在的口径：
 * 1. `ui/prefabs/dialogs/` 下**不许**出现 `editor_preview` / `preview_*` 节点（回潮即红）
 * 2. `content` 里**要么空、要么恰好一枚**嵌套实例 —— 空 = 行 prefab 还没做（登记待办），
 *    实例 = 那一枚静态样板；多一枚或不是实例 = 手画了第二份行
 * 3. `content` 里的样板行还得「真的传了 props」：按 `CONTENT_SAMPLES` 查必填 override，
 *    且关键值不许等于目标 prefab 的缺省值（否则这条 override 删了也没人发现）
 * 4. **分组型内容**（#1788 / #1791，`GROUPED_CONTENTS` 登记）：`content` 里是「分组标题 + 网格 +
 *    地图格」的真实结构，不受第 2 条约束 —— 因为那些节点就是运行时在用的那一份
 *    （`MapTeleportBody.render` 只改文案与 `active`，不重建），不是隐藏的示意副本。
 *    它们由生成器按配置快照铺：#1791 起标题与格子必须是共用 prefab 的**实例**、网格必须是
 *    **普通节点**（实例没有 `_children`，当不了格子的父容器），守点逐一核对 uuid 与「没被展开
 *    成复制节点」，并把网格参数、格子两态四件、标题文字节点跟目标 prefab 对齐。
 *
 * 红了怎么修：
 *   预览块回潮      → 重跑对应生成器（`client/tools/gen-*-prefab*.cjs`），别在 prefab 里补节点
 *   content 多节点  → 删掉手画行，只在 content 里留一枚行 prefab 实例
 *   样板行缺 props  → 生成器里把 `listRowOverrides({...})` 填全
 *   分组结构不对    → 先重跑 `client/tools/gen-map-teleport-prefabs.cjs`（三份内容件），
 *                    再重跑 `client/tools/gen-shell-dialog-prefabs.cjs`（它会按快照重新铺）
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(ROOT, "client/assets");
const DIALOGS = path.join(ASSETS, "ui/prefabs/dialogs");

const { CONTENT_SAMPLES, GROUPED_CONTENTS, contentSampleErrors, groupedContentErrors, scrollContentErrors, readPrefab } = require(
  path.join(ROOT, "client/tools/lib/prefab-content.cjs"),
);
const { previewRemnantErrors, NESTED_SHELL_PREFABS } = require(path.join(ROOT, "client/tools/lib/prefab-shell-assert.cjs"));

const errors = [];
const files = fs.readdirSync(DIALOGS).filter((f) => f.endsWith(".prefab")).sort();
if (files.length === 0) errors.push("ui/prefabs/dialogs/ 下一份 prefab 都没扫到 —— 路径是不是变了？");

/** 分组型内容的容器名（这些不走「最多一枚样板行」规则） */
const groupedContents = new Set(GROUPED_CONTENTS.map((spec) => spec.content));
/** 编辑器里需要看到多张示例卡的成长弹窗：多枚 Card 实例仍算静态样板，不是手画副本 */
const multiInstanceContents = new Set([
  "rank_list_content", "title_list_content", "soul_list_content",
  // #2178 三总览：编辑器里要看得见左列效果，prefab 烘 1 张隐藏样例 + 2 张预览卡
  "rebirth_list_content", "title_wardrobe_list_content", "soul_wardrobe_list_content",
]);

for (const file of files) {
  const objs = readPrefab(`ui/prefabs/dialogs/${file}`);
  const label = file.replace(/\.prefab$/, "");
  errors.push(...previewRemnantErrors(objs, { label, allowShell: NESTED_SHELL_PREFABS.includes(label) }));
  errors.push(...scrollContentErrors(objs, groupedContents, multiInstanceContents).map((message) => `${label}：${message}`));
}

// 分组型内容（#1788）：标题 + 网格成对、格子两态四件齐全
for (const spec of GROUPED_CONTENTS) {
  if (!files.includes(spec.prefab)) {
    errors.push(`GROUPED_CONTENTS 里的 ${spec.prefab} 不存在 —— 删掉这条登记`);
    continue;
  }
  errors.push(...groupedContentErrors(readPrefab(`ui/prefabs/dialogs/${spec.prefab}`), spec).map((message) => `${spec.prefab}：${message}`));
}

// 清单里的样板行必须真的在（改了名 / 删了行 prefab 都要当场红，不能让清单静默过期）
const scanned = new Set(files);
for (const spec of CONTENT_SAMPLES) {
  if (!scanned.has(spec.prefab)) {
    errors.push(`CONTENT_SAMPLES 里的 ${spec.prefab} 不存在 —— 删掉这条登记`);
    continue;
  }
  errors.push(...contentSampleErrors(readPrefab(`ui/prefabs/dialogs/${spec.prefab}`), spec));
}

if (errors.length) {
  console.error("✗ 弹窗 prefab 不是「纯静态件 + 一枚样板行」：\n");
  for (const message of errors) console.error(`  ${message}\n`);
  process.exit(1);
}

const emptyViews = files.length - GROUPED_CONTENTS.length;
console.log(
  `✓ ${files.length} 份弹窗全无预览块；${CONTENT_SAMPLES.length} 份滚动框里是一枚行 prefab 实例` +
    `（${CONTENT_SAMPLES.map((s) => `${s.prefab.replace(".prefab", "")}→${s.sample}`).join(" / ")}），` +
    `${GROUPED_CONTENTS.length} 份是分组型真实内容` +
    `（${GROUPED_CONTENTS.map((s) => s.prefab.replace(".prefab", "")).join(" / ")}），` +
    `其余 ${emptyViews - CONTENT_SAMPLES.length} 份 content 留空待行 prefab`,
);
