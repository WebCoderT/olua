#!/usr/bin/env node
/**
 * 「弹窗外壳唯一来源 + 页脚已彻底退役」守点（#1662 / #1669 / #1673 / #1689 / #1717 / #2202）
 *
 * 为什么需要它：外壳（底板 / 标题 / 眉题 / 关闭键）曾经在每份弹窗 prefab 里又摆一遍
 * （先是手画，后来是 `DialogFrame` 实例），结果是**同一份壳有两处定义**：改 `DialogFrame.prefab`
 * 的标题位置，那二十多份 prefab 里的壳不跟着变；而且标题 / 眉题文案是烘死的字符串，
 * 与运行时 `createDialog({title, eyebrow})` 传的各写一遍。
 *
 * #2202 收口口径：**标准弹窗统一在自身 prefab 内嵌一枚真的 DialogFrame 实例**，
 * 运行时只建空宿主并用 bindNestedShell 绑定这枚壳 —— 全站只有一套壳定义。
 * 自绘整块弹窗（确认 / 死亡 / 举报等）本来就不走 DialogFrame，保持清单外零壳。
 *
 * 页脚这块走了两步：#1669 把独立的 `DialogFoot` 组件 / prefab 并进外壳；
 * #1673 干脆整体删掉 —— 那两行操作提示是给上手的玩家看一次的信息，不是每次开窗都要读的常驻说明。
 *
 * 本守点查：
 * 1. `ui/prefabs/dialogs/` 下只有 NESTED_SHELL_PREFABS 清单内的 prefab 恰好挂一枚
 *    `DialogFrame.prefab` 实例；任何一份都不许有画出来的外壳件（`preview_plate` / `preview_title` / …）
 * 2. 旧 `DialogFoot.ts` / `DialogFoot.prefab` 一个都不许回来，也不许有它的实例
 * 3. `DialogFrame.prefab` 自己不许再长出 `Foot*` 节点，`DialogFrame.ts` 里不许出现 `foot`
 *
 * 红了怎么修：
 *   外壳回潮   → 删掉 prefab 里的壳，标题 / 眉题走 `createDialog()` 参数
 *   页脚复活   → 别加回来：操作提示写进 layout 的说明行，不要再做一层页脚
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const CLIENT = path.join(ROOT, "client");
const DIALOGS = path.join(CLIENT, "assets/ui/prefabs/dialogs");

const { previewRemnantErrors, NESTED_SHELL_PREFABS } = require(path.join(CLIENT, "tools/lib/prefab-shell-assert.cjs"));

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

// ── 1. 弹窗 prefab 里不许有壳 / 页脚 ──
const files = fs.readdirSync(DIALOGS).filter((f) => f.endsWith(".prefab")).sort();
if (files.length === 0) errors.push("一份弹窗 prefab 都没扫到 —— 路径是不是变了？");
for (const file of files) {
  const objs = JSON.parse(fs.readFileSync(path.join(DIALOGS, file), "utf8"));
  const name = file.replace(/\.prefab$/, "");
  errors.push(...previewRemnantErrors(objs, { label: name, allowShell: NESTED_SHELL_PREFABS.includes(name) }));
}

if (errors.length) {
  console.log("✗ 弹窗外壳 / 页脚守点");
  for (const e of errors) console.log("  - " + e);
  process.exit(1);
}

console.log(`✓ ${files.length} 份弹窗 prefab：${NESTED_SHELL_PREFABS.length} 份壳内本体各带一枚真 DialogFrame 实例（#2202 唯一外壳来源，编辑时可见、运行时复用），其余为自绘整块弹窗；页脚已彻底退役（无 Foot 节点 / 无旧 DialogFoot 实例）`);
