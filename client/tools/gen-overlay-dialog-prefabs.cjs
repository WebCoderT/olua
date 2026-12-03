#!/usr/bin/env node
/**
 * 三个「全屏遮罩 + 居中面板」弹窗的本体 prefab 生成器（#1578 批 2a）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `ConfirmDialog.prefab`（通用确认框）
 * - `DeathDialog.prefab`（死亡遮罩）
 * - `AnnouncementNoticeDialog.prefab`（登录页公告提醒）
 *
 * 与 #1572 世界地图的区别：这三个弹窗**不走 DialogFrame**（面板是自己画的），
 * 所以整块界面都是 prefab 里的实体节点，编辑器打开就是运行时所见 —— 不需要 `editor_preview`
 * 那块示意壳（这里 `editor_preview` 反而会与真界面叠两层）。
 *
 * 几何与配色的**唯一来源**是 configs：`configs/layout/dialogs/system.ts`（尺寸 / 摆位 / 字号）
 * 与 `configs/layout/tokens.ts`（配色）。本文件只做「落盘需要的常量快照」——
 * 组件不写坐标字面量，改界面请改 configs 再重跑本脚本（或直接在编辑器里改 prefab）。
 *
 * 用法：node client/tools/gen-overlay-dialog-prefabs.cjs
 */
const { PrefabBuilder, color, scriptType, TOKENS } = require("./lib/prefab-builder.cjs");
const { addScrim, addPanel, addDivider, addRoundPlate } = require("./lib/lib-parts.cjs");

// ── 配色快照：直接取公共令牌镜像（T = configs/layout/tokens.ts），本脚本不再各抄一遍 ──
const SURFACE_0 = TOKENS.surface[0];
const EMBER_1 = TOKENS.ember[1]; // 死亡面板上半亮带
const EMBER_4 = TOKENS.ember[4]; // 朱红字
const TEXT_1 = TOKENS.text[1];
const TEXT_2 = TOKENS.text[2];
const TEXT_3 = TOKENS.text[3];
const TEXT_4 = TOKENS.text[4];
const GOLD_2 = TOKENS.gold[2]; // 眉题
const GOLD_4 = TOKENS.gold[4]; // 亮金
const LINE_2 = TOKENS.line[2];
const TRANSPARENT = color(0, 0, 0, 0);

/** 屏 幕尺寸 = configs/utils/layout/ScreenLayout.designResolution（本项目只有一个分辨率） */
const SCREEN = { width: 1920, height: 1080 };
/** 眉题几何（configs/layout/dialogs/frame.ts 的 dialogFrame.eyebrow，由 createEyebrow 摆放） */
const EYEBROW = { left: 20, top: 19, width: 240, height: 14 };
const eyebrowAt = (panelW, panelH) => ({
  x: -panelW / 2 + EYEBROW.left + EYEBROW.width / 2,
  y: panelH / 2 - EYEBROW.top - EYEBROW.height / 2,
});

/** 每个弹窗的根都挂一个 Body 组件；三个 prefab 共用的骨架（全屏根 + 遮罩） */
const bodyOf = {
  confirm: scriptType("ui/components/dialogs/ConfirmDialogBody.ts.meta"),
  death: scriptType("ui/components/dialogs/DeathDialogBody.ts.meta"),
  notice: scriptType("ui/components/dialogs/AnnouncementNoticeBody.ts.meta"),
};

/**
 * 全屏根 + 遮罩（遮罩必须是第一个子节点：它在最底层，且编辑器里一眼能看到弹窗盖住整屏）
 *
 * #1795：遮罩不再是 `fillRect` 现场画，而是 `lib/Scrim.prefab` 的实例 —— 半透明色的
 * 唯一来源是那枚 prefab（`FillRect.fillColor` = `surface.scrim`）。
 */
function screenRoot(builder, name, maskName) {
  const root = builder.node(name, null, {});
  builder.ui(root, SCREEN.width, SCREEN.height);
  const mask = addScrim(builder, root, { name: maskName, w: SCREEN.width, h: SCREEN.height });
  return { root, mask };
}

//#region ConfirmDialog（configs/layout/dialogs/system.ts 的 confirmDialogLayout）
function buildConfirm() {
  const b = new PrefabBuilder("ConfirmDialog");
  const { root, mask } = screenRoot(b, "ConfirmDialog", "confirm_mask");
  const panelW = 420;
  const panelH = 210;
  // #1795：面板是 `lib/Panel.prefab` 的实例（圆角底板 / 描边 / 铆钉只有那一份）。
  // 实例的占位节点没有 `_children`，所以挂在面板上的内容走 `mountChildren`
  // （引擎 `applyMountedChildren()` 展开时按 `targetInfo.localID` 挂回去，#1793）。
  const panel = addPanel(b, root, { name: "confirm_panel", w: panelW, h: panelH });
  let eyebrow;
  let title;
  let close;
  let message;
  let ok;
  let cancel;
  b.mountChildren(panel, () => {
    eyebrow = b.text("confirm_eyebrow", panel, {
      ...eyebrowAt(panelW, panelH),
      w: EYEBROW.width,
      h: EYEBROW.height,
      text: "提示",
      fontSize: 10,
      color: GOLD_2,
      hAlign: 0,
    });
    title = b.text("confirm_title", panel, { x: 0, y: 72, w: 360, h: 26, text: "确认标题", fontSize: 12, color: TEXT_1 });
    // 标题下 44×1 短金线（`lib/Divider.prefab` 的实例，颜色就是它的缺省金）
    addDivider(b, panel, { name: "confirm_underline", x: 0, y: 47, w: 44, h: 1 });
    close = b.toneButton("confirm_close_button", panel, { x: 183, y: 80, w: 30, h: 30, text: "×", fontSize: 18, tone: "ghost" });
    message = b.text("confirm_message", panel, {
      x: 0,
      y: 6,
      w: 336,
      h: 52,
      text: "这里写这次操作的后果，可换行。",
      fontSize: 14,
      lineHeight: 26,
      color: TEXT_2,
      overflow: 3,
      wrap: true,
    });
    ok = b.toneButton("confirm_ok_button", panel, { x: -62, y: -64, w: 110, h: 40, text: "确定", fontSize: 14, tone: "danger" });
    cancel = b.toneButton("confirm_cancel_button", panel, { x: 62, y: -64, w: 110, h: 40, text: "取消", fontSize: 14, tone: "ghost" });
  });

  b.custom(bodyOf.confirm, root, {
    mask: { __id__: mask },
    panel: { __id__: panel },
    // #1676：文字一律是 `TextLabel.prefab` 的嵌套实例，Body 按**节点**引用（Label 用 getter 现取）
    eyebrowNode: { __id__: eyebrow },
    titleNode: { __id__: title },
    messageNode: { __id__: message },
    closeButtonNode: { __id__: close.node },
    confirmButtonNode: { __id__: ok.node },
    cancelButtonNode: { __id__: cancel.node },
  });
  return b.finish();
}

//#endregion

//#region DeathDialog（deathDialogLayout）
function buildDeath() {
  const b = new PrefabBuilder("DeathDialog");
  const { root, mask } = screenRoot(b, "DeathDialog", "death_mask");
  const panelW = 560;
  const panelH = 260;
  const radius = 6; // T.radius.r3
  const bandH = panelH * 0.5; // panel.fillTopRatio
  const panel = b.group("death_panel", root, { w: panelW, h: panelH });
  // 三层与旧工厂同序：深底 → 上半暗朱亮带 → 2px 描边（描边最后画，压在亮带上）
  addRoundPlate(b, panel, { name: "death_panel_base", w: panelW, h: panelH, fill: SURFACE_0, radius, lineWidth: 0 });
  addRoundPlate(b, panel, { name: "death_panel_band", y: panelH / 2 - bandH / 2, w: panelW, h: bandH, fill: EMBER_1, radius, lineWidth: 0 });
  addRoundPlate(b, panel, { name: "death_panel_border", w: panelW, h: panelH, fill: TRANSPARENT, stroke: LINE_2, lineWidth: 2, radius });
  const eyebrow = b.text("death_eyebrow", panel, {
    ...eyebrowAt(panelW, panelH),
    w: EYEBROW.width,
    h: EYEBROW.height,
    text: "复活",
    fontSize: 10,
    color: GOLD_2,
    hAlign: 0,
  });
  const title = b.text("death_title", panel, { x: 0, y: 64, w: 520, h: 48, text: "您已死亡", fontSize: 40, color: EMBER_4 });
  const subtitle = b.text("death_subtitle", panel, {
    x: 0,
    y: 20,
    w: 500,
    h: 20,
    text: "可原地复活（消耗一枚还魂丹），或回到城内安全复活",
    fontSize: 12,
    color: TEXT_3,
  });
  const inPlace = b.toneButton("revive_in_place_button", panel, { x: -106, y: -62, w: 196, h: 46, text: "原地复活", fontSize: 16, tone: "primary" });
  const safe = b.toneButton("revive_safe_button", panel, { x: 106, y: -62, w: 196, h: 46, text: "安全复活", fontSize: 16, tone: "ghost" });

  b.custom(bodyOf.death, root, {
    mask: { __id__: mask },
    panel: { __id__: panel },
    eyebrowNode: { __id__: eyebrow },
    titleNode: { __id__: title },
    subtitleNode: { __id__: subtitle },
    reviveInPlaceButtonNode: { __id__: inPlace.node },
    reviveSafeButtonNode: { __id__: safe.node },
  });
  return b.finish();
}

//#endregion

//#region AnnouncementNoticeDialog（announcementNoticeDialogLayout）
function buildNotice() {
  const b = new PrefabBuilder("AnnouncementNoticeDialog");
  const { root, mask } = screenRoot(b, "AnnouncementNoticeDialog", "announcement_notice_mask");
  // 稿 10 `.notice`：600×460（head 54 / 正文区 592×255 中心 y 45 / foot 52）
  const panelW = 600;
  const panelH = 460;
  const panel = addPanel(b, root, { name: "announcement_notice_panel", w: panelW, h: panelH });
  let eyebrow;
  let title;
  let list;
  let item;
  let confirm;
  b.mountChildren(panel, () => {
  eyebrow = b.text("announcement_notice_eyebrow", panel, {
    ...eyebrowAt(panelW, panelH),
    w: EYEBROW.width,
    h: EYEBROW.height,
    text: "资讯",
    fontSize: 10,
    color: GOLD_2,
    hAlign: 0,
  });
  title = b.text("announcement_notice_title", panel, { x: 0, y: 198, w: 560, h: 31, text: "公告", fontSize: 16, color: EMBER_4 });
  // 列表槽位：运行时把滚动区（Mask + ScrollView + 内容容器）挂进来，摆位与尺寸归这里
  b.objs[panel]._children = [];
  list = b.group("announcement_notice_list", panel, { x: 0, y: 45, w: 552, h: 255 });
  delete b.objs[panel]._children;
  // 条目模板（inactive）：三段文案 + 纵向 Layout，按内容撑高（口径 = UiHelper.createFlexCol）
  b.objs[panel]._children = [];
  item = b.group("announcement_notice_item", panel, { x: 0, y: 195, w: 552, h: 0, anchor: [0.5, 1], active: false });
  delete b.objs[panel]._children;
  b.layout(item, { type: "vertical", resizeMode: 1, spacingY: 6 });
  b.text("item_title", item, { w: 552, h: 21, text: "", fontSize: 14, lineHeight: 21, color: GOLD_4, vAlign: 0, overflow: 3, wrap: true });
  b.text("item_meta", item, { w: 552, h: 16, text: "", fontSize: 11, lineHeight: 16, color: TEXT_4, vAlign: 0, overflow: 3, wrap: true });
  b.text("item_body", item, { w: 552, h: 20, text: "", fontSize: 13, lineHeight: 20, color: TEXT_1, vAlign: 0, overflow: 3, wrap: true });
  confirm = b.toneButton("announcement_notice_confirm_button", panel, {
    x: 0,
    y: -110,
    w: 178,
    h: 36,
    text: "知道了",
    fontSize: 14,
    tone: "normal",
  });
  });

  b.custom(bodyOf.notice, root, {
    mask: { __id__: mask },
    panel: { __id__: panel },
    eyebrowNode: { __id__: eyebrow },
    titleNode: { __id__: title },
    listSlot: { __id__: list },
    itemTemplate: { __id__: item },
    confirmButtonNode: { __id__: confirm.node },
  });
  return b.finish();
}

//#endregion

for (const build of [buildConfirm, buildDeath, buildNotice]) {
  const result = build();
  console.log(`written ${result.path} (${result.objects} objects, root #${result.root})`);
}
