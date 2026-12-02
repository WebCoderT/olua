#!/usr/bin/env node
/**
 * 三个「全屏遮罩 + 自绘面板」弹窗的本体 prefab 生成器（#1586 批 2c）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `ZoneSelectDialog.prefab`（选服，登录页）
 * - `ChannelSelectDialog.prefab`（选线，小地图）
 * - `ReportDialog.prefab`（举报，社交面板「附近」）
 *
 * 三个都**不走 DialogFrame**（面板自己画），所以整块界面都是 prefab 里的实体节点，
 * 与批 2a 同形态：根 1920×1080 + 第一个子节点是全屏遮罩 + 居中 VectorPlate 面板，
 * **不要 `editor_preview`**（真界面已经在里面，再 mock 一层就是两层叠着）。
 *
 * 几何与配色取自 configs：`configs/layout/dialogs/world.ts`（选服 / 选线）、
 * `social.ts`（举报）与 `tokens.ts`。行与角标是 inactive 模板 —— 数据（区 / 线）来自
 * 服务端或快照，行数不定，运行时克隆。
 *
 * 行底用 `GlassPanel` 而不是 `RoundRect`：旧工厂 `createRoundedPanel` 的画法是
 * 「先填边框色、再内缩 1px 填主体色」（1px 描边实机不渲染），GlassPanel 与它一字不差，
 * 且 fill / border 可运行时改 + `repaint()`。
 *
 * 用法：node client/tools/gen-modal-dialog-prefabs.cjs
 */
const { PrefabBuilder, scriptType, TOKENS } = require("./lib/prefab-builder.cjs");
const { addTabBar } = require("./lib/tab-bar-part.cjs");
const { addScrim, addPanel, addGlassPanel } = require("./lib/lib-parts.cjs");

/** 屏幕尺寸 = configs/utils/layout/ScreenLayout.designResolution（本项目只有一个分辨率） */
const SCREEN = { width: 1920, height: 1080 };
/** 眉题几何（configs/layout/dialogs/frame.ts 的 dialogFrame.eyebrow，由 createEyebrow 摆放） */
const EYEBROW = { left: 20, top: 19, width: 240, height: 14, fontSize: 10 };
const eyebrowAt = (panelW, panelH) => ({
  x: -panelW / 2 + EYEBROW.left + EYEBROW.width / 2,
  y: panelH / 2 - EYEBROW.top - EYEBROW.height / 2,
});

/** 每个弹窗的根都挂一个 Body 组件 */
const BODY = {
  zone: scriptType("ui/components/dialogs/ZoneSelectBody.ts.meta"),
  channel: scriptType("ui/components/dialogs/ChannelSelectBody.ts.meta"),
  report: scriptType("ui/components/dialogs/ReportDialogBody.ts.meta"),
};

/** 全屏根 + 遮罩（遮罩必须是第一个子节点：它在最底层，编辑器里也一眼看到弹窗盖满屏） */
function screenRoot(builder, name, maskName) {
  const root = builder.node(name, null, {});
  builder.ui(root, SCREEN.width, SCREEN.height);
  // #1795：遮罩是 `lib/Scrim.prefab` 的实例（半透明色与 FillRect 载体只有那一份）
  const mask = addScrim(builder, root, { name: maskName, w: SCREEN.width, h: SCREEN.height });
  return { root, mask };
}

//#region 选服（configs/layout/dialogs/world.ts 的 zoneSelectLayout）
function buildZone() {
  const b = new PrefabBuilder("ZoneSelectDialog");
  const { root } = screenRoot(b, "ZoneSelectDialog", "zone_select_mask");

  const W = 560;
  const H = 500;
  const panel = addPanel(b, root, { name: "zone_select_panel", w: W, h: H });
  let title, hint, list, content, row, tag, close;
  b.mountChildren(panel, () => {
  const eyebrow = eyebrowAt(W, H);
  b.text("zone_select_panel_eyebrow", panel, {
    x: eyebrow.x,
    y: eyebrow.y,
    w: EYEBROW.width,
    h: EYEBROW.height,
    text: "分区",
    fontSize: EYEBROW.fontSize,
    color: TOKENS.gold[2],
    hAlign: 0,
  });
  title = b.text("zone_select_title", panel, {
    x: 0,
    y: 220,
    w: 480,
    h: 28,
    text: "选择区服",
    fontSize: 18,
    color: TOKENS.ember[4],
  });
  hint = b.text("zone_select_hint", panel, {
    x: 0,
    y: 188,
    w: 500,
    h: 20,
    text: "不同区服的角色互不相通，进游戏前先选一个区",
    fontSize: 12,
    color: TOKENS.text[3],
  });

  // 区列表：视口固定 500×356，内容顶对齐 + 纵向 Layout（行间距 = layout.row.gap 10）
  const VIEW = { width: 500, height: 356 };
  b.objs[panel]._children = [];
  list = b.group("zone_select_list", panel, { x: 0, y: -20, w: VIEW.width, h: VIEW.height });
  delete b.objs[panel]._children;
  content = b.group("zone_select_list_content", list, {
    x: 0,
    y: VIEW.height / 2,
    w: VIEW.width,
    h: VIEW.height,
    anchor: [0.5, 1],
  });
  b.layout(content, { type: "vertical", resizeMode: 1, spacingY: 10 });
  b.scrollView(list, content);

  // 模板区（整块 inactive）：行 / 角标
  b.objs[panel]._children = [];
  const templates = b.node("zone_select_templates", panel, { active: false });
  delete b.objs[panel]._children;
  b.ui(templates, 0, 0);

  const ROW = { width: 496, height: 58 };
  row = addGlassPanel(b, templates, {
    name: "zone_select_row",
    active: false,
    w: ROW.width,
    h: ROW.height,
    fill: TOKENS.surface[1],
    border: TOKENS.surface[3],
    radius: 6,
  });
  let rowName, rowMeta;
  b.mountChildren(row, () => {
    rowName = b.text("zone_select_row_name", row, {
      x: -178,
      y: 0,
      w: 200,
      h: 22,
      text: "比奇城",
      fontSize: 16,
      color: TOKENS.text[1],
    });
    rowMeta = b.text("zone_select_row_meta", row, {
      x: -18,
      y: 0,
      w: 220,
      h: 18,
      text: "开放中",
      fontSize: 12,
      color: TOKENS.text[3],
    });
  });

  const TAG = { width: 56, height: 20 };
  tag = addGlassPanel(b, templates, {
    name: "zone_select_tag",
    active: false,
    w: TAG.width,
    h: TAG.height,
    fill: TOKENS.line[2],
    border: TOKENS.line[3],
    radius: TAG.height / 2,
  });
  let tagLabel;
  b.mountChildren(tag, () => {
    tagLabel = b.text("zone_select_tag_label", tag, {
      x: 0,
      y: 0,
      w: TAG.width,
      h: TAG.height,
      text: "上次在",
      fontSize: 11,
      color: TOKENS.gold[4],
    });
  });

  close = b.toneButton("zone_select_close_button", panel, {
    x: 0,
    y: -218,
    w: 123,
    h: 36,
    text: "取消",
    fontSize: 14,
    tone: "normal",
  });
  });

  b.custom(BODY.zone, root, {
    titleNode: { __id__: title },
    hintNode: { __id__: hint },
    list: { __id__: list },
    content: { __id__: content },
    rowTemplate: { __id__: row },
    tagTemplate: { __id__: tag },
    closeButtonNode: { __id__: close.node },
  });
  return b;
}
//#endregion

//#region 选线（configs/layout/dialogs/world.ts 的 channelSelectLayout）
function buildChannel() {
  const b = new PrefabBuilder("ChannelSelectDialog");
  const { root } = screenRoot(b, "ChannelSelectDialog", "channel_select_mask");

  const W = 420;
  const H = 400;
  const panel = addPanel(b, root, { name: "channel_select_panel", w: W, h: H });
  let title, hint, list, content, row, tag, close;
  b.mountChildren(panel, () => {
  const eyebrow = eyebrowAt(W, H);
  b.text("channel_select_panel_eyebrow", panel, {
    x: eyebrow.x,
    y: eyebrow.y,
    w: EYEBROW.width,
    h: EYEBROW.height,
    text: "频道",
    fontSize: EYEBROW.fontSize,
    color: TOKENS.gold[2],
    hAlign: 0,
  });
  title = b.text("channel_select_title", panel, {
    x: 0,
    y: 170,
    w: 360,
    h: 28,
    text: "选择线路",
    fontSize: 18,
    color: TOKENS.ember[4],
  });
  hint = b.text("channel_select_hint", panel, {
    x: 0,
    y: 142,
    w: 380,
    h: 20,
    text: "人多拥挤的线路可以去别的线，怪物与掉落各线各一份",
    fontSize: 12,
    color: TOKENS.text[3],
  });

  // 线列表：视口固定 372×240，内容顶对齐 + 纵向 Layout（行间距 = layout.row.gap 10）
  const VIEW = { width: 372, height: 240 };
  b.objs[panel]._children = [];
  list = b.group("channel_select_list", panel, { x: 0, y: -8, w: VIEW.width, h: VIEW.height });
  delete b.objs[panel]._children;
  content = b.group("channel_select_list_content", list, {
    x: 0,
    y: VIEW.height / 2,
    w: VIEW.width,
    h: VIEW.height,
    anchor: [0.5, 1],
  });
  b.layout(content, { type: "vertical", resizeMode: 1, spacingY: 10 });
  b.scrollView(list, content);

  // 模板区（整块 inactive）：行 / 「当前」角标
  b.objs[panel]._children = [];
  const templates = b.node("channel_select_templates", panel, { active: false });
  delete b.objs[panel]._children;
  b.ui(templates, 0, 0);

  const ROW = { width: 368, height: 52 };
  row = addGlassPanel(b, templates, {
    name: "channel_select_row",
    active: false,
    w: ROW.width,
    h: ROW.height,
    fill: TOKENS.surface[1],
    border: TOKENS.surface[3],
    radius: 6,
  });
  let rowName;
  b.mountChildren(row, () => {
    rowName = b.text("channel_select_row_name", row, {
      x: -120,
      y: 0,
      w: 180,
      h: 22,
      text: "1线",
      fontSize: 16,
      color: TOKENS.text[1],
    });
  });

  const TAG = { width: 52, height: 20 };
  tag = addGlassPanel(b, templates, {
    name: "channel_select_tag",
    active: false,
    w: TAG.width,
    h: TAG.height,
    fill: TOKENS.line[2],
    border: TOKENS.line[3],
    radius: TAG.height / 2,
  });
  let tagLabel;
  b.mountChildren(tag, () => {
    tagLabel = b.text("channel_select_tag_label", tag, {
      x: 0,
      y: 0,
      w: TAG.width,
      h: TAG.height,
      text: "当前",
      fontSize: 11,
      color: TOKENS.gold[4],
    });
  });

  close = b.toneButton("channel_select_close_button", panel, {
    x: 0,
    y: -158,
    w: 123,
    h: 36,
    text: "取消",
    fontSize: 14,
    tone: "normal",
  });
  });

  b.custom(BODY.channel, root, {
    titleNode: { __id__: title },
    hintNode: { __id__: hint },
    list: { __id__: list },
    content: { __id__: content },
    rowTemplate: { __id__: row },
    tagTemplate: { __id__: tag },
    closeButtonNode: { __id__: close.node },
  });
  return b;
}
//#endregion

//#region 举报（configs/layout/dialogs/social.ts 的 reportDialogLayout）
function buildReport() {
  const b = new PrefabBuilder("ReportDialog");
  const { root } = screenRoot(b, "ReportDialog", "report_dialog_mask");

  const W = 460;
  const H = 320;
  const panel = addPanel(b, root, { name: "report_panel", w: W, h: H });
  let title, hint, tabBar, reasonSlot, submit, cancel;
  b.mountChildren(panel, () => {
  const eyebrow = eyebrowAt(W, H);
  b.text("report_panel_eyebrow", panel, {
    x: eyebrow.x,
    y: eyebrow.y,
    w: EYEBROW.width,
    h: EYEBROW.height,
    text: "反馈",
    fontSize: EYEBROW.fontSize,
    color: TOKENS.gold[2],
    hAlign: 0,
  });
  title = b.text("report_title", panel, {
    x: 0,
    y: 122,
    w: 400,
    h: 26,
    text: "举报「某某」",
    fontSize: 16,
    color: TOKENS.ember[4],
  });
  hint = b.text("report_hint", panel, {
    x: 0,
    y: 86,
    w: 400,
    h: 20,
    text: "举报只提交给管理端人工处理，不会通知对方",
    fontSize: 13,
    color: TOKENS.text[2],
  });

  // 四个类别页签（#1681：一条 `TabBar.prefab` 实例装四颗页签，款式统一取邮件窗基准；
  // 文案不进 prefab —— `Body.setup()` 里用 `layout.texts.categories` 运行时写）
  const CATEGORY = {
    y: 44,
    columns: [-135, -45, 45, 135],
    size: { width: 84, height: 30 },
    radius: TOKENS.radius.r2,
    fontSize: 12,
  };
  // 类别页签条（#1681：一条 `TabBar.prefab` 实例装四颗页签；款式统一取邮件窗基准）
  tabBar = addTabBar(b, panel, {
    name: "report_dialog_categories",
    x: 0,
    y: CATEGORY.y,
    itemWidth: CATEGORY.size.width,
    itemHeight: CATEGORY.size.height,
    gap: CATEGORY.columns[1] - CATEGORY.columns[0] - CATEGORY.size.width,
    fontSize: CATEGORY.fontSize,
  });
  // 补充说明：只给槽位，EditBox 运行时由 UiHelper.createInputBox 建进去
  // （引擎自建 TEXT_LABEL / PLACEHOLDER_LABEL + Web 端 DOM 覆盖层的既有坑，序列化进 prefab 风险高、收益低）
  b.objs[panel]._children = [];
  reasonSlot = b.group("report_reason_slot", panel, { x: 0, y: -14, w: 400, h: 30 });
  delete b.objs[panel]._children;

  submit = b.toneButton("report_submit_button", panel, {
    x: -90,
    y: -110,
    w: 123,
    h: 36,
    text: "提交举报",
    fontSize: 14,
    tone: "normal",
  });
  cancel = b.toneButton("report_cancel_button", panel, {
    x: 90,
    y: -110,
    w: 123,
    h: 36,
    text: "取消",
    fontSize: 14,
    tone: "normal",
  });
  });

  b.custom(BODY.report, root, {
    titleNode: { __id__: title },
    hintNode: { __id__: hint },
    tabBarNode: { __id__: tabBar },
    reasonSlot: { __id__: reasonSlot },
    submitButtonNode: { __id__: submit.node },
    cancelButtonNode: { __id__: cancel.node },
  });
  return b;
}
//#endregion

for (const build of [buildZone, buildChannel, buildReport]) {
  console.log("written", build().finish().path);
}
