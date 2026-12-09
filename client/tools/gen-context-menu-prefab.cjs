#!/usr/bin/env node
/**
 * 背包物品通用右键菜单 prefab 生成器（#2058，设计稿 38 号落地）
 *
 * 生成 `ui/prefabs/dialogs/ContextMenuDialog.prefab`：固定 9 个菜单项（使用 / 穿戴 / 卸下 /
 * 卖出 / 丢弃 / 拆分 / 锁定 / 寄售 / 交易）+ 标题行 + 两道分隔 + 底部提示，顺序与 38 号稿一致。
 *
 * ## 为什么不按物品类型建多份 prefab
 *
 * 菜单项**集合恒定**（9 项），变的只是每项的文案 / 置灰 / 危险档（见 configs/context-menu.ts）。
 * 因此静态骨架烘一份就够；ContextMenuBody 只读配置表写文案、切 ToneButton 的 interactable，
 * 代码里不建节点、不写坐标 / 颜色（#1810 UI prefab-only 纪律）。
 *
 * 几何：176 宽 × 470 高（稿 .ctx-menu 的 9 项 + 头 + 脚），锚点 0.5/0.5；
 * 配色 token 镜像取 prefab-builder.TOKENS（与 configs/tokens.ts 同源）；
 * 每项 = 一枚 ToneButton（muted 档，文案由 Body 改写）+ 一枚 TextLabel 小字（灰项原因）。
 *
 * 用法：node client/tools/gen-context-menu-prefab.cjs
 */
const { PrefabBuilder, scriptType, TOKENS } = require("./lib/prefab-builder.cjs");
const { addDivider, addGlassPanel } = require("./lib/lib-parts.cjs");

const T = TOKENS;
const WIDTH = 176;
const ITEM_H = 34;
const ITEM_GAP = 4;
const HEAD = { w: WIDTH - 20, h: 24, y: 220 };
/** 第 1 项中心 y；往下每项 -（高 + 间距） */
const FIRST_Y = 188;
const FOOT = { w: WIDTH - 20, h: 34, y: -208 };
const DIVIDER_Y = [FIRST_Y - 5 * (ITEM_H + ITEM_GAP) - 4, FIRST_Y - 7 * (ITEM_H + ITEM_GAP) - 4];
const ROW_LABELS = ["使用", "穿戴", "卸下", "卖出", "丢弃", "拆分", "锁定", "寄售", "交易"];

const b = new PrefabBuilder("ContextMenuDialog");
const root = b.node("ContextMenuDialog", null, {});
b.ui(root, WIDTH, 470);
// 半透明底板 + 金框（GlassPanel 实例：圆角与描边全在公共件，这里只给尺寸）
addGlassPanel(b, root, { name: "ctx_panel", x: 0, y: 0, w: WIDTH, h: 470 });

// 标题：<物品名> ×数量（Body 按数据改写）
const title = b.text("ctx_title", root, {
  x: 0,
  y: HEAD.y,
  w: HEAD.w,
  h: HEAD.h,
  text: "物品名称 ×1",
  fontSize: 12,
  color: T.gold[4],
  bold: true,
  hAlign: 0,
});

/** 9 项：每项一枚 ToneButton + 一枚小字；@property 按节点引用（组件在实例里，宿主引不到） */
const itemButtons = [];
const itemHints = [];
for (let i = 0; i < ROW_LABELS.length; i += 1) {
  const y = FIRST_Y - i * (ITEM_H + ITEM_GAP);
  const btn = b.toneButton(`ctx_item_${i + 1}`, root, {
    x: 0,
    y,
    w: WIDTH - 16,
    h: ITEM_H,
    text: ROW_LABELS[i],
    fontSize: 13,
    tone: "normal",
  });
  const hint = b.text(`ctx_hint_${i + 1}`, root, {
    x: 52,
    y,
    w: 58,
    h: ITEM_H,
    text: "",
    fontSize: 10,
    color: T.text[4],
    hAlign: 2, // RIGHT
  });
  itemButtons.push(btn.node);
  itemHints.push(hint);
}
// 两道分隔（稿：5 项后 / 7 项后）
for (const [i, y] of DIVIDER_Y.entries()) {
  addDivider(b, root, { name: `ctx_sep_${i + 1}`, x: 0, y, w: WIDTH - 32, h: 1 });
}
// 底部提示（点外部 / ESC 关闭）
const help = b.text("ctx_help", root, {
  x: 0,
  y: FOOT.y,
  w: FOOT.w,
  h: FOOT.h,
  text: "点菜单外或按 ESC 关闭",
  fontSize: 10,
  color: T.text[4],
  hAlign: 0,
  vAlign: 0,
});

// 根挂 Body：标题 / 9 枚按钮节点 / 9 枚小字节点 / 脚注
b.custom(scriptType("ui/components/dialogs/ContextMenuBody.ts.meta"), root, {
  titleNode: { __id__: title },
  itemNodes: itemButtons.map((id) => ({ __id__: id })),
  hintNodes: itemHints.map((id) => ({ __id__: id })),
  helpNode: { __id__: help },
});
console.log("written", b.finish().path);
