#!/usr/bin/env node
/**
 * 「全部弹窗的外壳 / 页脚都是公共 prefab 实例」守点（#1662）
 *
 * 为什么需要它：`editor_preview` 里的外壳曾经是照着 `DialogFrame.prefab` **画的第二份**
 * （VectorPlate + 标题 Label + 关闭键 + 金线），页脚也是照着 `DialogFoot.prefab` 画的。
 * 改公共组件时那 24 份预览不会跟着变，编辑器里看到的和真机不是同一个壳；而且标题 / 眉题 /
 * 页脚文案是烘死的字符串，与运行时 `createDialog({title, eyebrow})` /
 * `createDialogFoot(left, right)` 传的各写一遍。
 *
 * #1662 起 25 份带 `editor_preview` 的弹窗全部改成**嵌套实例**（`cc.PrefabInstance`），
 * 文案只存在于实例的 `propertyOverrides` 里。实例是能被「手工展开」或退回手拼的
 * （编辑器里一断链就退化成普通节点），那时预览又变成一份不再更新的复制，而任何其它测试都不会红。
 *
 * 本守点查：
 * 1. 每份带 `editor_preview` 的弹窗：有且只有 1 枚 `DialogFrame` 实例，override 含尺寸 +
 *    标题（眉题给文案或 `Eyebrow._active=false`）
 * 2. 挂了 `DialogFoot` 实例的：`Left` / `Right` 文案都有 override；根下实体页脚与预览实例
 *    不许并存（编辑器里会看到两层）
 * 3. `editor_preview` 下不许再有 `preview_plate` / `preview_title` / … 这些画出来的外壳件
 * 4. `lib/prefab-builder.cjs` 的 `FOOT_GEOM`（cjs 读不了 TS，只能常量快照）逐项等于
 *    `configs/layout/dialogs/frame.ts` 的 `dialogFootLayout` + `tokens.ts` 的 `padDialog`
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
const { FOOT_GEOM } = require(path.join(CLIENT, "tools/lib/prefab-builder.cjs"));

const errors = [];

// ── 1~3. 每份弹窗 prefab 的外壳 / 页脚 ──
const files = fs.readdirSync(DIALOGS).filter((f) => f.endsWith(".prefab")).sort();
let checked = 0;
let withFoot = 0;
for (const file of files) {
  const objs = JSON.parse(fs.readFileSync(path.join(DIALOGS, file), "utf8"));
  const hasPreview = objs.some((o) => o && o.__type__ === "cc.Node" && o._name === "editor_preview");
  if (!hasPreview) continue;
  checked += 1;
  const label = file.replace(/\.prefab$/, "");
  const errs = shellPreviewErrors(objs, { label, foot: "auto" });
  errors.push(...errs);
  const footUuid = JSON.parse(fs.readFileSync(path.join(DIALOGS, "DialogFoot.prefab.meta"), "utf8")).uuid;
  if (objs.some((o) => o && o.__type__ === "cc.PrefabInfo" && o.instance && o.asset && o.asset.__uuid__ === footUuid)) {
    withFoot += 1;
  }
}
if (checked === 0) errors.push("一份带 editor_preview 的弹窗 prefab 都没扫到 —— 路径是不是变了？");

// ── 4. 页脚几何常量与 configs 一致 ──
const frameSrc = fs.readFileSync(path.join(CLIENT, "assets/configs/layout/dialogs/frame.ts"), "utf8");
const tokensSrc = fs.readFileSync(path.join(CLIENT, "assets/configs/layout/tokens.ts"), "utf8");

const num = (re, label) => {
  const m = re.exec(frameSrc);
  if (!m) {
    errors.push(`configs/layout/dialogs/frame.ts 里找不到 ${label} —— 正则或函数体改了，守点要跟着改`);
    return null;
  }
  return Number(m[1]);
};

const lineInsetBottom = num(/lineY:\s*-halfHeight\s*\+\s*(\d+)/, "lineY 的距底量");
const textInsetBottom = num(/textY:\s*-halfHeight\s*\+\s*(\d+)/, "textY 的距底量");
const height = num(/\n\s*height:\s*(\d+),\s*\n\s*\};/, "dialogFootLayout 的 height");
const defaultTextWidth = (() => {
  const m = /dialogFootLayout\([^)]*textWidth\s*=\s*(\d+)/.exec(frameSrc);
  if (!m) {
    errors.push("dialogFootLayout 的 textWidth 缺省值找不到");
    return null;
  }
  return Number(m[1]);
})();
const padDialog = (() => {
  const m = /padDialog:\s*(\d+)/.exec(tokensSrc);
  if (!m) {
    errors.push("tokens.ts 里找不到 padDialog");
    return null;
  }
  return Number(m[1]);
})();

for (const [key, actual, expected] of [
  ["lineInsetBottom", FOOT_GEOM.lineInsetBottom, lineInsetBottom],
  ["textInsetBottom", FOOT_GEOM.textInsetBottom, textInsetBottom],
  ["height", FOOT_GEOM.height, height],
  ["textWidth", FOOT_GEOM.textWidth, defaultTextWidth],
  ["insetX", FOOT_GEOM.insetX, padDialog],
]) {
  if (expected !== null && actual !== expected) {
    errors.push(`FOOT_GEOM.${key} = ${actual}，configs 是 ${expected}（改版面先同步常量，再重跑生成器）`);
  }
}

if (errors.length) {
  console.log("✗ 弹窗外壳引用守点");
  for (const e of errors) console.log("  - " + e);
  process.exit(1);
}

console.log(`✓ ${checked} 份弹窗的外壳都是 DialogFrame 实例（其中 ${withFoot} 份页脚是 DialogFoot 实例）；页脚几何与 configs 一致`);
