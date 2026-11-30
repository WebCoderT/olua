#!/usr/bin/env node
/**
 * 悬停详情（工具条）的 prefab 生成器（#1582 批 2b 之二）
 *
 * 生成 `ui/prefabs/dialogs/HoverTipDialog.prefab`。
 *
 * 这个弹窗与同批的另两个（设置 / 大陆传送官）**形态不同**：它没有外壳 ——
 * 面板自己画（根上 `VectorPlate` + 纵向 `Layout` 自适应高度），随鼠标悬停创建、移开即销毁，
 * 屏幕坐标由 `HoverTipDialog.placeByAnchor` 算。所以：
 * - 没有 `editor_preview`（再 mock 一层就与真面板叠两层了，同批 2a 的整块弹窗）；
 * - prefab 里除三样静态件（眉题 / 标题行 / 图标）外，只有两份 **inactive 模板**
 *   （信息行 / 描述），内容行数全是数据决定的（`HoverTipData.rows` 0~N 条）。
 *
 * 几何与配色来自 `configs/layout/dialogs/economy.ts` 的 hoverTipLayout、
 * `dialogs/frame.ts` 的 dialogFrame.eyebrow（眉题）、`tokens.ts` 的配色。
 *
 * 用法：node client/tools/gen-hover-tip-prefab.cjs
 */
const { PrefabBuilder, color, scriptType, TOKENS } = require("./lib/prefab-builder.cjs");

const T = TOKENS;

// ── 几何快照（configs/layout/dialogs/economy.ts 的 hoverTipLayout + frame.ts 的 dialogFrame.eyebrow）──
const SIZE = { width: 240, height: 40 };
const PADDING = 10;
const ROW_SPACING = 6;
const TITLE = { fontSize: 14, iconSize: 28 };
const ROW = { fontSize: 12, width: 220, height: 16 };
const DESCRIPTION = { fontSize: 12, lineHeight: 16, width: 220 };
/** 眉题：`createEyebrow` 的口径（左内距 20、距顶 19、块 240×14） */
const EYEBROW = { text: "提示", fontSize: 10, width: 240, height: 14, x: -SIZE.width / 2 + 20 + 120, y: SIZE.height / 2 - 19 - 7 };

const b = new PrefabBuilder("HoverTipDialog");
const root = b.node("HoverTipDialog", null, {});
b.ui(root, SIZE.width, SIZE.height);
// 面板本体：VectorPlate 随 UITransform 尺寸重画（Layout 撑高后底板跟着长）
b.graphics(root);
b.component(scriptType("ui/components/common/VectorPlate.ts.meta"), root, {});
// 纵向自适应：子件顺序即排版顺序（眉题 → 标题行 → 克隆出来的信息行 → 描述）
b.layout(root, { type: "vertical", resizeMode: 1, spacingY: ROW_SPACING, paddingLeft: PADDING, paddingRight: PADDING, paddingTop: PADDING, paddingBottom: PADDING });

b.label("hover_tip_eyebrow", root, {
  x: EYEBROW.x,
  y: EYEBROW.y,
  w: EYEBROW.width,
  h: EYEBROW.height,
  text: EYEBROW.text,
  fontSize: EYEBROW.fontSize,
  color: T.gold[2],
  hAlign: 0,
});

// 标题行：横向排列（图标 28×28 + 加粗标题），与旧工厂 createHoverTipTitle 同构
const header = b.group("hover_tip_header", root, { x: 0, y: 0, w: ROW.width, h: TITLE.iconSize });
b.layout(header, { type: "horizontal", resizeMode: 0, spacingX: 8 });
const iconNode = b.group("hover_tip_icon", header, { x: 0, y: 0, w: TITLE.iconSize, h: TITLE.iconSize });
b.component("cc.Sprite", iconNode, {
  _customMaterial: null,
  _srcBlendFactor: 2,
  _dstBlendFactor: 4,
  _color: color(255, 255, 255),
  _spriteFrame: null,
  _type: 0,
  _fillType: 0,
  _sizeMode: 0,
  _fillCenter: { __type__: "cc.Vec2", x: 0, y: 0 },
  _fillStart: 0,
  _fillRange: 0,
  _isTrimmedMode: false,
  _useGrayscale: false,
  _atlas: null,
});
const titleNode = b.label("hover_tip_title", header, {
  x: 0,
  y: 0,
  w: ROW.width - TITLE.iconSize - 8,
  h: TITLE.iconSize,
  text: "技能名称",
  fontSize: TITLE.fontSize,
  color: color(255, 255, 255),
  bold: true,
  hAlign: 0,
});

// 模板区（整块 inactive，放最后）：克隆出来的行由 Body 追加到根下，Layout 里排在标题之后
const templates = b.node("hover_tip_templates", root, { active: false });
b.ui(templates, 0, 0);
const rowNode = b.label("hover_tip_row", templates, {
  x: 0,
  y: 0,
  w: ROW.width,
  h: ROW.height,
  text: "类型：剑术",
  fontSize: ROW.fontSize,
  color: color(255, 255, 255),
  hAlign: 0,
});
const descNode = b.label("hover_tip_description", templates, {
  x: 0,
  y: 0,
  w: DESCRIPTION.width,
  h: 0,
  text: "技能描述（自动换行，高度随内容自适应）",
  fontSize: DESCRIPTION.fontSize,
  color: color(255, 255, 255),
  lineHeight: DESCRIPTION.lineHeight,
  overflow: 3,
  wrap: true,
  hAlign: 0,
  vAlign: 0,
});

// 根挂 Body 组件：@property 回填（icon 是 Sprite 组件、其余三段是 Label 组件，都不能给节点 id）
b.custom(scriptType("ui/components/dialogs/HoverTipBody.ts.meta"), root, {
  header: { __id__: header },
  icon: { __id__: b.compIdOf(iconNode, "cc.Sprite") },
  title: { __id__: b.compIdOf(titleNode, "cc.Label") },
  rowTemplate: { __id__: b.compIdOf(rowNode, "cc.Label") },
  descriptionTemplate: { __id__: b.compIdOf(descNode, "cc.Label") },
});
console.log("written", b.finish().path);
