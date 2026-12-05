#!/usr/bin/env node
/**
 * 贵族等级弹窗 prefab 生成器（#1951 设计稿 34）
 *
 * 生成 `ui/prefabs/dialogs/NobleDialog.prefab`（+ 固定 uuid 的 .meta）：
 * 壳内本体（外壳由 DialogFrame.prefab 提供），根节点 800×460，坐标以弹窗中心为原点。
 *
 * 三栏：
 * - 左：档位滚动视口（Mask + ScrollView）+ 顶对齐纵向 Layout 内容容器（档位行按数据重建）；
 * - 中：GlassPanel 容器 + 徽记槽位 + 档名 / 描述 / 进度文案（TextLabel 实例）+ 进度条槽（NobleProgressView）；
 * - 右：四项特权行名 + 折扣值 / 三个物品格槽位 + 分隔线 + 门槛/累计 kv + 规则说明；
 * - 底部：「前往商城」ToneButton（primary）。
 *
 * 几何镜像 `configs/noble.ts`（nobleDialogLayout / noblePrivilegeLayout），改配置要同步这里。
 * 静态件全部烘进 prefab（#1810）；档位行 / 徽记 / 特权图标运行时按数据重建。
 *
 * 用法：node client/tools/gen-noble-dialog-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const {
  PrefabBuilder, scriptType, vec3, size, color, TOKENS, addNestedShell,
} = require("./lib/prefab-builder.cjs");
const { addGlassPanel, addDivider } = require("./lib/lib-parts.cjs");

const T = TOKENS;
const OUT = path.join(__dirname, "../assets/ui/prefabs/dialogs/NobleDialog.prefab");
const UUID = "5f6a0f2e-3d14-4c8b-9b6e-2a5c7d1e9f40"; // Game.scene nobleDialogPrefab 引用它

const GEOM = {
  width: 800,
  height: 460,
  /** 左列视口 */
  list: { x: -312, y: 6, w: 176, h: 336, padding: 3 },
  /** 中栏容器 */
  center: { x: -11, y: 6, w: 404, h: 336 },
  /** 中栏徽记槽 */
  badge: { x: -11, y: 92 },
  /** 中栏文字（相对弹窗根，绝对坐标） */
  name: { x: -11, y: 6, w: 340, h: 28, fontSize: 20, color: T.gold[4] },
  desc: { x: -11, y: -34, w: 340, h: 62, fontSize: 11, color: T.text[3], lineHeight: 15, wrap: true },
  progressText: { x: -11, y: -108, w: 340, h: 18, fontSize: 11, color: T.gold[4] },
  /** 进度条槽（NobleProgressView 的 bar 槽尺寸 = 条宽×高） */
  progressBar: { x: -11, y: -78, w: 300, h: 12 },
  /** 右栏（顶边 y=174，宽 176，中心 x=291） */
  right: { centerX: 291, leftX: 203, rightX: 379, width: 176, topY: 174 },
  /** 每项特权行：行名贴左、值贴右 */
  priv: { rowH: 26, gap: 40, firstY: 148, labelW: 80, labelX: 243, valueW: 84, valueX: 337, fontSize: 11 },
  /** 右栏底部 kv */
  kv: { dividerY: -30, tierY: -52, rechargeY: -76, labelW: 96, labelX: 251, valueW: 76, valueX: 341, fontSize: 11 },
  /** 规则说明（定高两行换行） */
  hint: { x: 291, y: -122, w: 176, h: 40, fontSize: 10, color: T.text[4], lineHeight: 14, wrap: true },
  /** 底部按钮 */
  button: { x: 0, y: -203, w: 220, h: 36 },
};

const NOBLE_BODY = scriptType("ui/components/dialogs/NobleBody.ts.meta");
const NOBLE_PROGRESS = scriptType("ui/components/common/NobleProgressView.ts.meta");

function build() {
  const b = new PrefabBuilder("NobleDialog");
  const root = b.node("NobleDialog", null, {});
  b.ui(root, GEOM.width, GEOM.height);
  addNestedShell(b, root, { width: GEOM.width, height: GEOM.height, title: "贵族等级" });

  // ① 左列滚动视口 + 顶对齐内容容器（档位行运行时重建）
  const scroll = b.group("noble_list", root, { x: GEOM.list.x, y: GEOM.list.y, w: GEOM.list.w, h: GEOM.list.h });
  const content = b.group("noble_list_content", scroll, {
    x: 0, y: GEOM.list.h / 2 - GEOM.list.padding, w: GEOM.list.w, h: GEOM.list.h, anchor: [0.5, 1],
  });
  b.layout(content, { type: "vertical", resizeMode: 1, spacingY: 6 });
  b.scrollView(scroll, content);

  // ② 中栏容器（GlassPanel）
  const center = addGlassPanel(b, root, {
    name: "noble_center", x: GEOM.center.x, y: GEOM.center.y, w: GEOM.center.w, h: GEOM.center.h,
    fill: T.surface.sunken, border: T.line[1], radius: T.radius.r2,
  });
  // 徽记槽位（空节点，运行时往里建圆牌）
  const badgeSlot = b.group("noble_badge_slot", root, { x: GEOM.badge.x, y: GEOM.badge.y });
  // 档名 / 描述 / 进度文案
  const nameNode = b.text("noble_name", root, { ...GEOM.name, text: "", hAlign: 1 });
  const descNode = b.text("noble_desc", root, { ...GEOM.desc, text: "", hAlign: 1, vAlign: 0 });
  const progressNode = b.text("noble_progress", root, { ...GEOM.progressText, text: "", hAlign: 1 });
  // 进度条：NobleProgressView 载体 + 内部 bar 槽（尺寸走 GEOM）
  const progressBar = b.group("noble_progress_bar", root, { x: GEOM.progressBar.x, y: GEOM.progressBar.y, w: GEOM.progressBar.w, h: GEOM.progressBar.h });
  const barSlot = b.group("noble_progress_bar_slot", progressBar, { x: 0, y: 0, w: GEOM.progressBar.w, h: GEOM.progressBar.h });
  b.custom(NOBLE_PROGRESS, progressBar, {
    bar: { __id__: barSlot },
    fillColor: color(T.gold[3].r, T.gold[3].g, T.gold[3].b, T.gold[3].a),
  });

  // ③ 右栏：小节标题 + 四项特权行名 / 值
  b.text("noble_privileges_title", root, { x: GEOM.right.centerX, y: GEOM.right.topY - 10, w: GEOM.right.width, h: 20, text: "本档特权", fontSize: 13, color: T.gold[4], hAlign: 0, bold: true });
  const privRows = [
    { name: "商城折扣", key: "discount" },
    { name: "专属状态", key: "status" },
    { name: "专属称号", key: "title" },
    { name: "专属特效", key: "effect" },
  ];
  const privNodes = {};
  privRows.forEach((row, i) => {
    const y = GEOM.priv.firstY - i * GEOM.priv.gap;
    b.text(`noble_priv_label_${row.key}`, root, { x: GEOM.priv.labelX, y, w: GEOM.priv.labelW, h: GEOM.priv.rowH, text: row.name, fontSize: GEOM.priv.fontSize, color: T.text[3], hAlign: 0 });
    if (row.key === "discount") {
      privNodes.discountValue = b.text("noble_discount_value", root, { x: GEOM.priv.valueX, y, w: GEOM.priv.valueW, h: GEOM.priv.rowH, text: "", fontSize: GEOM.priv.fontSize, color: T.jade, hAlign: 2 });
    } else {
      privNodes[`${row.key}Slot`] = b.group(`noble_${row.key}_slot`, root, { x: GEOM.priv.valueX, y, w: GEOM.priv.valueW, h: GEOM.priv.rowH });
    }
  });

  // ④ 右栏底部：分隔线 + 本档门槛 / 累计充值 kv + 规则说明
  addDivider(b, root, { name: "noble_kv_divider", x: GEOM.right.centerX, y: GEOM.kv.dividerY, w: GEOM.right.width, h: 1, color: T.line[1] });
  b.text("noble_tier_threshold_label", root, { x: GEOM.kv.labelX, y: GEOM.kv.tierY, w: GEOM.kv.labelW, h: 16, text: "本档门槛", fontSize: GEOM.kv.fontSize, color: T.text[3], hAlign: 0 });
  const thresholdValue = b.text("noble_threshold_value", root, { x: GEOM.kv.valueX, y: GEOM.kv.tierY, w: GEOM.kv.valueW, h: 16, text: "", fontSize: GEOM.kv.fontSize, color: T.text[1], hAlign: 2 });
  b.text("noble_recharge_label", root, { x: GEOM.kv.labelX, y: GEOM.kv.rechargeY, w: GEOM.kv.labelW, h: 16, text: "累计充值额度", fontSize: GEOM.kv.fontSize, color: T.text[3], hAlign: 0 });
  const rechargeValue = b.text("noble_recharge_value", root, { x: GEOM.kv.valueX, y: GEOM.kv.rechargeY, w: GEOM.kv.valueW, h: 16, text: "", fontSize: GEOM.kv.fontSize, color: T.text[1], hAlign: 2 });
  const hintNode = b.text("noble_hint", root, { ...GEOM.hint, text: "", hAlign: 0, vAlign: 0 });

  // ⑤ 底部「前往商城」按钮
  const mallButton = b.toneButton("noble_mall_button", root, {
    x: GEOM.button.x, y: GEOM.button.y, w: GEOM.button.w, h: GEOM.button.h,
    text: "前往商城", fontSize: 16, tone: "primary",
  });

  // ⑥ Body @property（全部节点引用；文字走 xxxNode + getComponent(Label)）
  b.custom(NOBLE_BODY, root, {
    list: { __id__: scroll },
    content: { __id__: content },
    center: { __id__: center },
    badgeSlot: { __id__: badgeSlot },
    nameNode: { __id__: nameNode },
    descNode: { __id__: descNode },
    progressNode: { __id__: progressNode },
    progressBarNode: { __id__: progressBar },
    discountValueNode: { __id__: privNodes.discountValue },
    statusSlot: { __id__: privNodes.statusSlot },
    titleSlot: { __id__: privNodes.titleSlot },
    effectSlot: { __id__: privNodes.effectSlot },
    thresholdValueNode: { __id__: thresholdValue },
    rechargeValueNode: { __id__: rechargeValue },
    hintNode: { __id__: hintNode },
    mallButtonNode: { __id__: mallButton.node },
  });

  const out = b.finish();
  console.log(`NobleDialog: ${out.nodes} 节点 / ${out.components} 组件`);
}

build();

// meta：固定 uuid，Game.scene 的 nobleDialogPrefab 字段引用它
fs.writeFileSync(
  `${OUT}.meta`,
  JSON.stringify(
    {
      ver: "4.0.24",
      importer: "prefab",
      imported: true,
      uuid: UUID,
      files: [".json"],
      subMetas: {},
      userData: { syncNodeName: "NobleDialog" },
    },
    null,
    2,
  ) + "\n",
);
console.log("written", OUT, "(+ meta)");
