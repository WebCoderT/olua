#!/usr/bin/env node
/**
 * 「全部弹窗的外壳是公共 prefab 实例、页脚已彻底退役」守点（#1662 / #1669 / #1673）
 *
 * 为什么需要它：`editor_preview` 里的外壳曾经是照着 `DialogFrame.prefab` **画的第二份**
 * （VectorPlate + 标题 Label + 关闭键 + 金线），改公共组件时那二十多份预览不会跟着变，
 * 编辑器里看到的和真机不是同一个壳；而且标题 / 眉题文案是烘死的字符串，与运行时
 * `createDialog({title, eyebrow})` 传的各写一遍。
 *
 * 页脚这块走了两步：#1669 把独立的 `DialogFoot` 组件 / prefab 并进外壳；
 * #1673 干脆整体删掉 —— 那两行操作提示是给上手的玩家看一次的信息，
 * 不是每次开窗都要读的常驻说明。
 *
 * 本守点查：
 * 1. 每份带 `editor_preview` 的弹窗：有且只有 1 枚 `DialogFrame` 实例，override 含尺寸 +
 *    标题（眉题给文案或 `Eyebrow._active=false`）
 * 2. 外壳实例上不许有**指向不存在节点**的 override（`Foot*` 的 fileId 已随节点删除 → 只能是孤儿）
 * 3. `editor_preview` 下不许再有 `preview_plate` / `preview_title` / … 这些画出来的外壳件；
 *    根下也不许有实体页脚 `*_foot`
 * 4. **旧 `DialogFoot.prefab` 的实例一个都不许有**（该 prefab 已删；旧分支合回来会立刻红）
 * 5. `DialogFrame.prefab` 自己不许再长出 `Foot*` 节点，`DialogFrame.ts` 里不许再出现 `foot`
 *
 * 红了怎么修：
 *   实例断了 / 有残留 → 重跑对应生成器（`client/tools/gen-*-prefab*.cjs`）
 *   页脚复活         → 别加回来：操作提示写进 layout 的说明行，不要再做一层页脚
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const CLIENT = path.join(ROOT, "client");
const DIALOGS = path.join(CLIENT, "assets/ui/prefabs/dialogs");

const { shellPreviewErrors } = require(path.join(CLIENT, "tools/lib/prefab-shell-assert.cjs"));

const errors = [];

// ── 0. 旧组件 / prefab 不许回来 ──
for (const rel of ["ui/components/dialogs/DialogFoot.ts", "ui/prefabs/dialogs/DialogFoot.prefab"]) {
  if (fs.existsSync(path.join(CLIENT, "assets", rel))) {
    errors.push(`${rel} 又出现了 —— #1669 并进 DialogFrame、#1673 已整体删除，别再单独建回来`);
  }
}

// ── 0.5 外壳自己不许再长出页脚 ──
const frameObjs = JSON.parse(fs.readFileSync(path.join(DIALOGS, "DialogFrame.prefab"), "utf8"));
const footNodes = frameObjs.filter((o) => o && o.__type__ === "cc.Node" && /^Foot/.test(o._name ?? "")).map((o) => o._name);
if (footNodes.length) {
  errors.push(`DialogFrame.prefab 里又出现页脚节点：${footNodes.join(" / ")}（#1673 已删，别加回来）`);
}
const frameSrc = fs.readFileSync(path.join(CLIENT, "assets/ui/components/dialogs/DialogFrame.ts"), "utf8");
if (/foot/i.test(frameSrc)) {
  errors.push("DialogFrame.ts 里又出现 foot 相关代码（#1673 页脚已整体退役）");
}

// ── 1~4. 每份弹窗 prefab 的外壳 ──
const files = fs.readdirSync(DIALOGS).filter((f) => f.endsWith(".prefab")).sort();
let checked = 0;
for (const file of files) {
  const objs = JSON.parse(fs.readFileSync(path.join(DIALOGS, file), "utf8"));
  const hasPreview = objs.some((o) => o && o.__type__ === "cc.Node" && o._name === "editor_preview");
  if (!hasPreview) continue;
  checked += 1;
  errors.push(...shellPreviewErrors(objs, { label: file.replace(/\.prefab$/, "") }));
}
if (checked === 0) errors.push("一份带 editor_preview 的弹窗 prefab 都没扫到 —— 路径是不是变了？");

if (errors.length) {
  console.log("✗ 弹窗外壳引用守点");
  for (const e of errors) console.log("  - " + e);
  process.exit(1);
}

console.log(`✓ ${checked} 份弹窗的外壳都是 1 枚 DialogFrame 实例；页脚已彻底退役（无 Foot 节点 / 无孤儿 override）`);
