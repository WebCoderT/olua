#!/usr/bin/env node
/**
 * 「UI 静态件只在 prefab 里」守点（#1810，用户新规则）
 *
 * ## 规则
 *
 * 1. UI 的**生成**（建节点 / 摆位 / 定尺寸颜色字号 / 画底）必须在 prefab 里；
 * 2. 有 prefab 的界面，改动必须落在 prefab（生成器是唯一来源）；
 * 3. 样式以 prefab 为准，代码不许改已有节点的 contentSize / position / color / fontSize；
 * 4. 代码只允许给 prefab **传数据**（`label.string` / `node.active` / `setRatio`）或**注册事件**。
 *
 * ## 怎么落地（ratchet，不是一刀切）
 *
 * 仓库里有几十个历史文件是「代码手拼 UI」的产物，一次改完不现实。
 * `client/tools/lib/ui-prefab-baseline.json` 记每个文件**当前**有多少处「生成 / 改样式」调用：
 *
 * - 比基线**多** → 红（回潮）；
 * - 比基线**少** → 通过，提示 `--write` 把基线降下来；
 * - **基线里没有的新文件** → 一处都不许有（零容忍）。
 *
 * `LIB_DRAWERS` 是唯一豁免：那些文件本身就是 prefab 上的绘制组件（FillRect / ToneButton / ...），
 * 「画自己」正是它们的职责，不是手拼第二份 UI。
 *
 * 用法：
 *   node tools/audit-ui-prefab-only.cjs          # 校验（CI）
 *   node tools/audit-ui-prefab-only.cjs --write  # 重算基线（只在减少时用）
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const UI_DIR = path.join(ROOT, "client/assets/ui");
const BASELINE_FILE = path.join(ROOT, "client/tools/lib/ui-prefab-baseline.json");
const WRITE = process.argv.includes("--write");

/** 违规模式：建节点 / 改样式。换图（spriteFrame）是数据，不算。 */
const PATTERNS = [
  // 不带 \b 前缀：`UiHelper.create` 也命中 `GameUiHelper.create*`（#1813 盲区修复 ——
  // 词边界让 "GameUiHelper" 里的 UiHelper 不成词，历史上整批手拼调用被漏计）
  [/UiHelper\.create[A-Za-z]*\s*\(/g, "手拼 UI 节点"],
  [/\bnew\s+Node\s*\(/g, "new Node"],
  [/addComponent\(\s*(?:cc\.)?Graphics\s*\)/g, "自绘 Graphics"],
  [/\.setContentSize\s*\(/g, "改尺寸"],
  [/\.setPosition\s*\(/g, "改位置"],
  [/\.setColor\s*\(/g, "改颜色"],
  [/\.color\s*=/g, "改颜色"],
  [/\.fontSize\s*=/g, "改字号"],
];

/** 这些文件是 prefab 上的绘制组件：画自己天经地义，不算手拼第二份 UI */
const LIB_DRAWERS = new Set([
  "client/assets/ui/components/common/ToneButton.ts",
  "client/assets/ui/components/common/FillRect.ts",
  "client/assets/ui/components/common/FillCircle.ts",
  "client/assets/ui/components/common/RoundRect.ts",
  "client/assets/ui/components/common/RatioBar.ts",
  "client/assets/ui/components/common/VectorPlate.ts",
  "client/assets/ui/components/common/GlassPanel.ts",
  "client/assets/ui/components/common/VectorBarBridge.ts",
  "client/assets/ui/components/common/Dot.ts",
  "client/assets/ui/components/common/Badge.ts",
  "client/assets/ui/components/common/Slot.ts",
  "client/assets/ui/components/common/InputField.ts",
  // 关系色文字（#1620 批 4c）：名字颜色是**数据**（敌人红 / 好友绿 / 黑名单灰），
  // prefab 只能烘一个静态色 → 换色必须有个明确的出口，否则每个用到名字的列表都得 `label.color =`。
  // 与 TabItem 同性质：按自身数据画自己那枚 Label 的文字色。
  "client/assets/ui/components/common/RelationLabel.ts",
  "client/assets/ui/components/dialogs/TabItem.ts",
  // 怪物信息面板的固定外观组件（#1913）：血条与头像框底是矢量几何（Graphics 指令不进 prefab），
  // 槽位/颜色/尺寸全在 prefab，组件只按槽位画自己 —— 口径同 RatioBar / GlassPanel。
  "client/assets/ui/components/hud/MonsterInfoPanelView.ts",
]);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

/** 代码行才计数：注释里写「不 setContentSize」不该把自己判成违规 */
function countViolations(source) {
  const code = source
    .split("\n")
    .map((line) => {
      const t = line.trim();
      return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*") ? "" : line;
    })
    .join("\n");
  let total = 0;
  for (const [re] of PATTERNS) total += (code.match(re) || []).length;
  return total;
}

const files = walk(UI_DIR)
  .map((f) => path.relative(ROOT, f))
  .filter((f) => !LIB_DRAWERS.has(f))
  .sort();
const current = {};
for (const rel of files) {
  const n = countViolations(fs.readFileSync(path.join(ROOT, rel), "utf8"));
  if (n > 0) current[rel] = n;
}

if (WRITE) {
  fs.writeFileSync(BASELINE_FILE, `${JSON.stringify(current, null, 2)}\n`);
  console.log(`基线已重算：${Object.keys(current).length} 个文件有存量手拼调用（只许降不许升）`);
  process.exit(0);
}

const baseline = fs.existsSync(BASELINE_FILE) ? JSON.parse(fs.readFileSync(BASELINE_FILE, "utf8")) : {};
const errors = [];
for (const [rel, count] of Object.entries(current)) {
  const allowed = baseline[rel] ?? 0;
  if (count > allowed) {
    const reason = allowed === 0 ? "新文件一处都不许有" : `基线 ${allowed}`;
    errors.push(`${rel}：${count} 处生成 / 改样式调用（${reason}）`);
  }
}
for (const rel of Object.keys(baseline)) {
  if (!(rel in current)) errors.push(`${rel}：基线里的文件消失了/违规清零 —— 跑 --write 把基线降下来`);
}

if (errors.length) {
  console.error("UI prefab-only 守点失败：");
  for (const e of errors) console.error(`  ${e}`);
  console.error("修法：把静态件做进 prefab（生成器是唯一来源），代码只传数据 / 事件；存量归零后跑 --write。");
  process.exit(1);
}
console.log(`UI prefab-only 守点通过：${files.length} 个 UI 脚本，${Object.keys(current).length} 个存量文件均未回潮`);
