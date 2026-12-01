/**
 * 提示行 prefab 生成器（#1689 组件库批次四）
 *
 * 生成 `ui/prefabs/lib/ShowLine.prefab` —— 四个成长窗（战魂 / 称号 / 军衔 / 总览）按钮下的
 * 那一块「深底框 + 金勾 + 一行灰字」。
 *
 * 为什么收成库件：改前四份弹窗各摆一份「框 + 勾槽位 + 文本」，改一处漏三处；这四块
 * 尺寸 / 内边距 / 配色本来就**完全同源**（`growth.ts` 的私有常量 `growthShowline`，
 * 四个 layout 都 `{...growthShowline}`）。
 *
 * 几何与配色快照 `growthShowline`（cjs 读不了 TS）：改 configs 要同步这里再重跑。
 * 金勾不烘进来 —— 它是 Graphics 现画的（见 `ShowLine.ts` 的 onLoad）。
 *
 * 用法：node client/tools/gen-show-line-prefab.cjs
 */
const { PrefabBuilder, scriptType, TOKENS } = require("./lib/prefab-builder.cjs");

/** `growth.ts` 的 growthShowline 快照（唯一来源是 configs，改版面记得同步） */
const LINE = {
  width: 224,
  height: 44,
  radius: TOKENS.radius.r2,
  fill: TOKENS.surface.input,
  border: TOKENS.line[1],
  padding: 8,
  gap: 8,
  fontSize: 11,
  color: TOKENS.text[3],
  checkColor: TOKENS.gold[3],
  checkSize: 15,
};

function buildShowLine() {
  const b = new PrefabBuilder("ShowLine");
  const LINE_COMP = scriptType("/ui/components/common/ShowLine.ts.meta");
  const root = b.node("ShowLine", null, {});
  b.ui(root, LINE.width, LINE.height);
  // ① 底板（GlassPanel：填边框色再内缩 1px 填底，= 旧 createGrowthShowline 的画法）
  b.glassPanel("showline_bg", root, {
    x: 0,
    y: 0,
    w: LINE.width,
    h: LINE.height,
    fill: LINE.fill,
    border: LINE.border,
    radius: LINE.radius,
  });
  // ② 金勾槽位（15×15，贴左内边距；图形由 ShowLine.onLoad 现画）
  const check = b.group("showline_check", root, {
    x: -LINE.width / 2 + LINE.padding + LINE.checkSize / 2,
    y: 0,
    w: LINE.checkSize,
    h: LINE.checkSize,
  });
  // ③ 文本（右边留内边距；长文案换行不溢出）
  const textLeft = -LINE.width / 2 + LINE.padding + LINE.checkSize + LINE.gap;
  const textWidth = LINE.width - LINE.padding * 2 - LINE.checkSize - LINE.gap;
  const text = b.text("showline_text", root, {
    x: textLeft + textWidth / 2,
    y: 0,
    w: textWidth,
    h: LINE.height - LINE.padding * 2,
    text: "",
    fontSize: LINE.fontSize,
    color: LINE.color,
    hAlign: 0,
    wrap: true,
    lineHeight: 13,
  });
  b.component(LINE_COMP, root, {
    checkNode: { __id__: check },
    textNode: { __id__: text },
    checkSize: LINE.checkSize,
    checkColor: LINE.checkColor,
  });
  return b.finish("ui/prefabs/lib");
}

const out = buildShowLine();
console.log(`ShowLine: ${out.nodes} 节点 / ${out.components} 组件 → ${out.path}`);
