#!/usr/bin/env node
/**
 * 「全部弹窗的外壳是公共 prefab 实例、页脚在外壳里」守点（#1662 / #1669）
 *
 * 为什么需要它：`editor_preview` 里的外壳曾经是照着 `DialogFrame.prefab` **画的第二份**
 * （VectorPlate + 标题 Label + 关闭键 + 金线），页脚曾经是一枚独立的 `DialogFoot.prefab`
 * 实例 / 实体节点。改公共组件时那二十多份预览不会跟着变，编辑器里看到的和真机不是同一个壳；
 * 而且标题 / 眉题 / 页脚文案是烘死的字符串，与运行时 `createDialog({title, eyebrow, footTexts})`
 * 传的各写一遍。
 *
 * #1669 起页脚并入 `DialogFrame`（`Foot` 子树），`DialogFoot` 组件与 prefab 都已删除。
 * 本守点查：
 * 1. 每份带 `editor_preview` 的弹窗：有且只有 1 枚 `DialogFrame` 实例，override 含尺寸 +
 *    标题（眉题给文案或 `Eyebrow._active=false`）
 * 2. 有页脚的窗：同一枚实例上 `Foot._active=true` + 两端文案 override；根下实体页脚
 *    （`bag_foot` 这类）不许与打开的 `Foot` 并存（编辑器里会看到两层）
 * 3. `editor_preview` 下不许再有 `preview_plate` / `preview_title` / … 这些画出来的外壳件
 * 4. **旧 `DialogFoot.prefab` 的实例一个都不许有**（该 prefab 已删；旧分支合回来会立刻红）
 * 5. `lib/prefab-builder.cjs` 的 `FOOT_GEOM`（cjs 读不了 TS，只能常量快照）逐项等于
 *    `configs/layout/dialogs/frame.ts` 的 `dialogFrame.foot` 段
 *
 * 红了怎么修：
 *   实例断了 / 有残留 → 重跑对应生成器（`client/tools/gen-*-prefab*.cjs`）
 *   几何漂了         → 先把 `FOOT_GEOM` 改成 configs 的值，再重跑生成器
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const CLIENT = path.join(ROOT, "client");
const DIALOGS = path.join(CLIENT, "assets/ui/prefabs/dialogs");

const { shellPreviewErrors } = require(path.join(CLIENT, "tools/lib/prefab-shell-assert.cjs"));
const { FOOT_GEOM, prefabFileIds } = require(path.join(CLIENT, "tools/lib/prefab-builder.cjs"));

const errors = [];

// ── 0. 旧组件 / prefab 不许回来 ──
for (const rel of ["ui/components/dialogs/DialogFoot.ts", "ui/prefabs/dialogs/DialogFoot.prefab"]) {
  if (fs.existsSync(path.join(CLIENT, "assets", rel))) {
    errors.push(`${rel} 又出现了 —— #1669 已把它并进 DialogFrame，别再单独建回来`);
  }
}

// ── 1~4. 每份弹窗 prefab 的外壳 / 页脚 ──
const frame = prefabFileIds("ui/prefabs/dialogs/DialogFrame.prefab");
const footNodeId = frame.nodes["Foot"];

/** 该实例上是否打开了 Foot（`Foot._active = true`） */
const footOpen = (objs) => {
  for (const o of objs) {
    if (!o || o.__type__ !== "cc.PrefabInfo" || !o.instance || !o.asset) continue;
    if (o.asset.__uuid__ !== frame.uuid) continue;
    const inst = objs[o.instance.__id__];
    for (const ref of inst?.propertyOverrides ?? []) {
      const ov = objs[ref.__id__];
      const ti = ov && ov.targetInfo && objs[ov.targetInfo.__id__];
      if (ti && Array.isArray(ti.localID) && ti.localID[0] === footNodeId && (ov.propertyPath ?? [])[0] === "_active") {
        return ov.value === true;
      }
    }
  }
  return false;
};

const files = fs.readdirSync(DIALOGS).filter((f) => f.endsWith(".prefab")).sort();
let checked = 0;
let withFoot = 0;
for (const file of files) {
  const objs = JSON.parse(fs.readFileSync(path.join(DIALOGS, file), "utf8"));
  const hasPreview = objs.some((o) => o && o.__type__ === "cc.Node" && o._name === "editor_preview");
  if (!hasPreview) continue;
  checked += 1;
  const label = file.replace(/\.prefab$/, "");
  errors.push(...shellPreviewErrors(objs, { label, foot: "auto" }));
  if (footOpen(objs)) withFoot += 1;
}
if (checked === 0) errors.push("一份带 editor_preview 的弹窗 prefab 都没扫到 —— 路径是不是变了？");

// ── 5. 页脚几何常量与 configs 一致 ──
const frameSrc = fs.readFileSync(path.join(CLIENT, "assets/configs/layout/dialogs/frame.ts"), "utf8");
const tokensSrc = fs.readFileSync(path.join(CLIENT, "assets/configs/layout/tokens.ts"), "utf8");

/** 从 `frame.ts` 的 `foot: { ... }` 段里取一个数值字段 */
const footField = (key) => {
  const seg = /foot:\s*\{([\s\S]*?)\n  \},/.exec(frameSrc);
  if (!seg) {
    errors.push("configs/layout/dialogs/frame.ts 里找不到 `foot: { ... }` 段 —— 结构改了，守点要跟着改");
    return null;
  }
  const m = new RegExp(`${key}:\\s*([\\w.\\[\\]]+)`).exec(seg[1]);
  if (!m) {
    errors.push(`frame.ts 的 foot 段里找不到 ${key}`);
    return null;
  }
  const raw = m[1];
  if (/^\d+$/.test(raw)) return Number(raw);
  // insetX: T.spacing.padDialog → 去 tokens.ts 里读
  const token = /padDialog:\s*(\d+)/.exec(tokensSrc);
  if (!token) {
    errors.push("tokens.ts 里找不到 padDialog");
    return null;
  }
  return Number(token[1]);
};

for (const key of ["insetBottom", "textInsetBottom", "height", "insetX", "textWidth"]) {
  const expected = footField(key);
  if (expected !== null && FOOT_GEOM[key] !== expected) {
    errors.push(`FOOT_GEOM.${key} = ${FOOT_GEOM[key]}，configs 是 ${expected}（改版面先同步常量，再重跑生成器）`);
  }
}

if (errors.length) {
  console.log("✗ 弹窗外壳引用守点");
  for (const e of errors) console.log("  - " + e);
  process.exit(1);
}

console.log(`✓ ${checked} 份弹窗的外壳都是 DialogFrame 实例（其中 ${withFoot} 份页脚在壳里打开）；页脚几何与 configs 一致；DialogFoot 已清空`);
