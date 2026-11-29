// #1517 角色信息弹窗**本体** prefab 生成器（编辑器预览块 + 13 装备槽 + 8 属性行 + 3 入口按钮）
//
// 复用 #1422 PrefabBuilder 模板。三条教训写在最前面：
// - #1426：`cc.Prefab.data` 与每个 `PrefabInfo.root` 必须指向「无父 cc.Node」的真实 id，不能按 index 写死
// - #1494：根节点**先建、排数组里第一个 cc.Node** —— 根排最后时 Cocos 编辑器会把第一个子节点改名成 prefab 名
// - #1391：节点必有 PrefabInfo、组件必有 CompPrefabInfo，且每条 Info 恰好被一个宿主引用
//
// 「编辑器里能看到 UI」的做法（用户原话：要像 NpcDialog 一样看得到正常 UI，而不是一个空的）：
// 外壳（底板 / 标题 / 眉题 / 关闭键 / 页脚）由 DialogFrame / DialogFoot 两份 prefab 提供，
// 但它们的**行为接线在 start 里，start 不进编辑器执行路径**；同理本体的数据填充也不在编辑器跑。
// 所以本 prefab 自带一块 `editor_preview`：真 VectorPlate 底板 + 真 FillRect 金线 + 真 Label 文案 +
// 内观占位 + 自动穿戴占位，运行时 RoleInfoBody.onLoad 整块隐藏（否则会跟 DialogFrame 叠出第二层壳）。
// 13 个装备槽 / 8 行基础属性 / 3 个入口按钮则是**真实的实体节点**（运行时只往里填数据，不重建）。
//
// 用法：node client/tools/gen-role-info-prefab.cjs（在仓库任意目录跑都行，路径按脚本位置解析）
const fs = require("fs");
const path = require("path");

const ASSETS = path.resolve(__dirname, "../assets");
const BASE = path.join(ASSETS, "ui");
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const compressUuid = (uuid) => {
  const hex = uuid.replace(/-/g, "");
  let out = hex.slice(0, 5);
  for (let i = 5; i < hex.length; i += 3) {
    const v = parseInt(hex.slice(i, i + 3), 16);
    out += B64[v >> 6] + B64[v & 63];
  }
  return out;
};
const metaOf = (rel) => JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8"));
const uuidOf = (rel) => compressUuid(metaOf(rel).uuid);
/** 图片资源 → prefab 里的 SpriteFrame 引用（png 的 spriteFrame 子资源后缀 @f9941） */
const frameOf = (rel) => ({ __uuid__: `${metaOf(rel).uuid}@f9941`, __expectedType__: "cc.SpriteFrame" });

const BODY = uuidOf("ui/components/dialogs/RoleInfoBody.ts.meta");
const TONE_BUTTON = uuidOf("ui/components/common/ToneButton.ts.meta");
const VECTOR_PLATE = uuidOf("ui/components/common/VectorPlate.ts.meta");
const FILL_RECT = uuidOf("ui/components/common/FillRect.ts.meta");
const FILL_CIRCLE = uuidOf("ui/components/common/FillCircle.ts.meta");

// ── 配色（唯一来源是 configs/layout/tokens.ts 的 T；这里只做 prefab 落盘需要的常量快照）──
const color = (r, g, b, a = 255) => ({ __type__: "cc.Color", r, g, b, a });
const TEXT_1 = color(237, 226, 204); // T.text[1] 主文字
const TEXT_2 = color(237, 226, 204, 204); // T.text[2] 正文
const TEXT_3 = color(237, 226, 204, 148); // T.text[3] 次要说明
const TEXT_4 = color(237, 226, 204, 87); // T.text[4] 占位
const GOLD_2 = color(140, 106, 51); // T.gold[2] 眉题
const GOLD_3 = color(194, 146, 69); // T.gold[3] 主金
const LINE_1 = color(194, 146, 69, 36); // T.line[1] 极弱分隔线
const SURFACE_3 = color(34, 26, 17, 140); // T.surface[3]，内观占位块（半透明）

const vec3 = (x, y) => ({ __type__: "cc.Vec3", x, y, z: 0 });
const quat = { __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 };
const scale = { __type__: "cc.Vec3", x: 1, y: 1, z: 1 };
const euler = { __type__: "cc.Vec3", x: 0, y: 0, z: 0 };
const anchor = { __type__: "cc.Vec2", x: 0.5, y: 0.5 };
const anchorLeft = { __type__: "cc.Vec2", x: 0, y: 0.5 };
const anchorTop = { __type__: "cc.Vec2", x: 0.5, y: 1 };
const white = color(255, 255, 255);
const size = (w, h) => ({ __type__: "cc.Size", width: w, height: h });
const fileId = () => Array.from({ length: 22 }, () => B64[Math.floor(Math.random() * B64.length)]).join("");

// ── 布局配置快照（configs/layout/dialogs/character.ts、configs/layout/panels.ts、configs/layout/dialogs/frame.ts）──
const PANEL = { width: 660, height: 520 };
const SLOT = 50;
const SLOT_SPACING = 10;
/** 三个槽位分组（position / size / horizontal 取自 equipmentSlotLayout.groups） */
const GROUPS = {
  left: { name: "equipment_slots_left", x: -286, y: 20, width: 50, height: 290, horizontal: false },
  right: { name: "equipment_slots_right", x: 55, y: 20, width: 50, height: 290, horizontal: false },
  bottom: { name: "equipment_slots_bottom", x: -126, y: -150, width: 170, height: 50, horizontal: true },
};
/** 槽位顺序 = equipment_slots 表的 sort_order（config-sync.sql），槽位名即 EQUIPMENT_TYPE */
const SLOTS = {
  left: [
    ["weapon", "ui/slot/weapon"],
    ["necklace", "ui/slot/necklace"],
    ["ring", "ui/slot/ring"],
    ["accessories", "ui/slot/accessories"],
    ["shinguard", "ui/slot/shinguard"],
  ],
  right: [
    ["helmet", "ui/slot/helmet"],
    ["scapular", "ui/slot/scapular"],
    ["belt", "ui/slot/belt"],
    ["wristband", "ui/slot/wristband"],
    ["shoes", "ui/slot/shoes"],
  ],
  bottom: [
    ["other1", "ui/slot/other"],
    ["cloth", "ui/slot/cloth"],
    ["other2", "ui/slot/other"],
  ],
};
/** 属性行 = goodShowAttributesLabel 的键序（configs/good.ts），行节点名即 BattleAttributes 的 key */
const ATTRIBUTES = [
  ["maxHp", "最大血量", "860"],
  ["physicalDefense", "物理防御", "42"],
  ["magicDefense", "魔法防御", "38"],
  ["taoistDefense", "道术防御", "32"],
  ["physicalAttack", "物理攻击", "120"],
  ["magicAttack", "魔法攻击", "96"],
  ["taoistAttack", "道术攻击", "88"],
  ["hpRecover", "每秒回血", "12"],
];
const ATTR_LIST = { name: "role_attributes", x: 165, y: 205, width: 158, padding: 8, spacing: 4, titleHeight: 14, rowHeight: 18, rowFontSize: 12 };
/** 三入口（roleInfoDialogLayout.attrButton / socialButton / fashionButton + entryButton） */
const ENTRIES = [
  { name: "role_attr_button", x: 285, y: 40, text: "属 性" },
  { name: "role_social_button", x: 285, y: 0, text: "社 交" },
  { name: "role_fashion_button", x: 285, y: -40, text: "时 装" },
];
const ENTRY_SIZE = { width: 84, height: 32, fontSize: 12 };
const AUTO_WEAR = { name: "preview_auto_wear", x: -126, y: -192, width: 170, height: 20, fontSize: 11 };

class PrefabBuilder {
  constructor(name) {
    this.name = name;
    this.objs = [null];
    this.nodePrefabSlots = [];
    this.compPrefabSlots = [];
  }
  add(o) {
    this.objs.push(o);
    return this.objs.length - 1;
  }
  node(name, parentId, children, components, x = 0, y = 0) {
    const id = this.add({
      __type__: "cc.Node",
      _name: name,
      _objFlags: 0,
      _parent: parentId === null ? null : { __id__: parentId },
      _children: children.map((c) => ({ __id__: c })),
      _active: true,
      _components: components.map((c) => ({ __id__: c })),
      _lpos: vec3(x, y),
      _lrot: quat,
      _lscale: scale,
      _layer: 33554432,
      _euler: euler,
      _id: "",
      _prefab: null,
    });
    this.nodePrefabSlots.push(id);
    return id;
  }
  uiTransform(w, h, nodeId, a = anchor) {
    const id = this.add({
      __type__: "cc.UITransform",
      _name: "",
      _objFlags: 0,
      node: { __id__: nodeId },
      _enabled: true,
      _priority: 0,
      _contentSize: size(w, h),
      _anchorPoint: a,
      _id: "",
      __prefab: null,
    });
    this.compPrefabSlots.push(id);
    return id;
  }
  sprite(nodeId, frame, tint = white) {
    const id = this.add({
      __type__: "cc.Sprite",
      _name: "",
      _objFlags: 0,
      node: { __id__: nodeId },
      _enabled: true,
      __editorExtras__: {},
      _customMaterial: null,
      _srcBlendFactor: 2,
      _dstBlendFactor: 4,
      _color: tint,
      _spriteFrame: frame,
      _type: 0,
      _fillType: 0,
      _sizeMode: 0,
      _fillCenter: { __type__: "cc.Vec2", x: 0, y: 0 },
      _fillStart: 0,
      _fillRange: 0,
      _isTrimmedMode: false,
      _useGrayscale: false,
      _atlas: null,
      _id: "",
      __prefab: null,
    });
    this.compPrefabSlots.push(id);
    return id;
  }
  /**
   * 自绘组件（VectorPlate / FillRect / FillCircle）的节点一律**显式烘一个 cc.Graphics**
   *
   * 这三个组件都是 `getComponent(Graphics) ?? addComponent(Graphics)`；不烘的话，
   * 编辑器打开 prefab 时 `addComponent` 会真的往资产里加组件 —— 用户什么都没改，
   * prefab 先变脏（#1494 那次「每次开就脏工作区」的同一类体验问题）。
   */
  /** 底板（VectorPlate）：字段全走类默认值 = configs/layout/dialogs/frame.dialogFrame.panel */
  vectorPlate(nodeId) {
    const id = this.add({
      __type__: VECTOR_PLATE,
      _name: "",
      _objFlags: 0,
      node: { __id__: nodeId },
      _enabled: true,
      _id: "",
      __prefab: null,
    });
    this.compPrefabSlots.push(id);
    return id;
  }
  /** 满色矩形（FillRect）：只有 fillColor 需要序列化 */
  fillRect(nodeId, fillColor) {
    const id = this.add({
      __type__: FILL_RECT,
      _name: "",
      _objFlags: 0,
      node: { __id__: nodeId },
      _enabled: true,
      _id: "",
      fillColor,
      __prefab: null,
    });
    this.compPrefabSlots.push(id);
    return id;
  }
  /** 满色圆（FillCircle）：属性行前的金点 */
  fillCircle(nodeId, fillColor) {
    const id = this.add({
      __type__: FILL_CIRCLE,
      _name: "",
      _objFlags: 0,
      node: { __id__: nodeId },
      _enabled: true,
      _id: "",
      fillColor,
      __prefab: null,
    });
    this.compPrefabSlots.push(id);
    return id;
  }
  /** 文本（对齐/溢出口径与 UiHelper.createLabel 一致：CLAMP + 不换行 + 行高 = 框高） */
  label(nodeId, text, fontSize, lineHeight, hAlign = 1, vAlign = 1, tint = white) {
    const id = this.add({
      __type__: "cc.Label",
      _name: "",
      _objFlags: 0,
      node: { __id__: nodeId },
      _enabled: true,
      __editorExtras__: {},
      _customMaterial: null,
      _srcBlendFactor: 2,
      _dstBlendFactor: 4,
      _color: tint,
      _string: text,
      _horizontalAlign: hAlign,
      _verticalAlign: vAlign,
      _actualFontSize: fontSize,
      _fontSize: fontSize,
      _fontFamily: "Arial",
      _lineHeight: lineHeight,
      _overflow: 1,
      _enableWrapText: false,
      _font: null,
      _isSystemFontUsed: true,
      _spacingX: 0,
      _isItalic: false,
      _isBold: false,
      _isUnderline: false,
      _underlineHeight: 2,
      _cacheMode: 0,
      _enableOutline: false,
      _outlineColor: color(0, 0, 0),
      _outlineWidth: 2,
      _enableShadow: false,
      _shadowColor: color(0, 0, 0),
      _shadowOffset: { __type__: "cc.Vec2", x: 2, y: 2 },
      _shadowBlur: 2,
      _id: "",
      __prefab: null,
    });
    this.compPrefabSlots.push(id);
    return id;
  }
  /**
   * 排布器（字段对齐 UiHelper.applyFlexRowStyle / applyFlexColStyle 的赋值）
   *
   * `_isAlign` 就是 `alignHorizontal` / `alignVertical` 的存档字段，而这两个 setter 只在
   * **对应类型** 下生效（横向布局只认 alignHorizontal、纵向只认 alignVertical）——
   * 旧工厂对两种布局都写 `alignHorizontal`，所以纵向容器的 `_isAlign` 实际是 false。
   * 这里照着旧工厂的真实结果写，prefab 与运行时才是同一套排布。
   */
  layout(nodeId, { horizontal, spacing, resizeMode = 0, padding = 0 }) {
    const id = this.add({
      __type__: "cc.Layout",
      _name: "",
      _objFlags: 0,
      __editorExtras__: {},
      node: { __id__: nodeId },
      _enabled: true,
      __prefab: null,
      _resizeMode: resizeMode,
      _layoutType: horizontal ? 1 : 2,
      _cellSize: size(40, 40),
      _startAxis: 0,
      _paddingLeft: padding,
      _paddingRight: padding,
      _paddingTop: padding,
      _paddingBottom: padding,
      _spacingX: horizontal ? spacing : 0,
      _spacingY: horizontal ? 0 : spacing,
      _verticalDirection: 1,
      _horizontalDirection: 0,
      _constraint: 0,
      _constraintNum: 2,
      _affectedByScale: false,
      _isAlign: horizontal,
      _id: "",
    });
    this.compPrefabSlots.push(id);
    return id;
  }
  /** 按钮交互反馈（SCALE 档，与 createPlateButton / ToneButton.prefab 同一套） */
  button(nodeId) {
    const id = this.add({
      __type__: "cc.Button",
      _name: "",
      _objFlags: 0,
      node: { __id__: nodeId },
      _enabled: true,
      clickEvents: [],
      _interactable: true,
      _transition: 3,
      _normalColor: white,
      _hoverColor: GOLD_3,
      _pressedColor: GOLD_2,
      _disabledColor: color(110, 82, 40),
      _normalSprite: null,
      _hoverSprite: null,
      _pressedSprite: null,
      _disabledSprite: null,
      _duration: 0.1,
      _zoomScale: 1.05,
      _target: { __id__: nodeId },
      _id: "",
      __prefab: null,
    });
    this.compPrefabSlots.push(id);
    return id;
  }
  graphics(nodeId) {
    const id = this.add({
      __type__: "cc.Graphics",
      _name: "",
      _objFlags: 0,
      __editorExtras__: {},
      node: { __id__: nodeId },
      _enabled: true,
      __prefab: null,
      _customMaterial: null,
      _srcBlendFactor: 2,
      _dstBlendFactor: 4,
      _color: white,
      _lineWidth: 1,
      _strokeColor: color(0, 0, 0),
      _lineJoin: 2,
      _lineCap: 0,
      _fillColor: white,
      _miterLimit: 10,
      _id: "",
    });
    this.compPrefabSlots.push(id);
    return id;
  }
  custom(type, nodeId, extra = {}) {
    const id = this.add({ __type__: type, _name: "", _objFlags: 0, node: { __id__: nodeId }, _enabled: true, _id: "", ...extra, __prefab: null });
    this.compPrefabSlots.push(id);
    return id;
  }
  finish() {
    // #1426：data / PrefabInfo.root 必须指向无父 cc.Node，不能按 index 1 写死
    const rootIdx = this.objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    if (rootIdx < 1) {
      console.log("ERROR: 找不到无父根节点");
      process.exit(1);
    }
    // #1494：Cocos 编辑器按「数组里第一个 cc.Node」当根 —— 根必须排在最前
    const firstNode = this.objs.findIndex((o) => o && o.__type__ === "cc.Node");
    if (firstNode !== rootIdx) {
      console.log(`ERROR: 根节点不是第一个 cc.Node（首个 ${firstNode} / 根 ${rootIdx}）`);
      process.exit(1);
    }
    for (const nid of this.nodePrefabSlots) {
      const pid = this.add({ __type__: "cc.PrefabInfo", root: { __id__: rootIdx }, asset: { __id__: 0 }, fileId: fileId(), instance: null, targetOverrides: null });
      this.objs[nid]._prefab = { __id__: pid };
    }
    for (const cid of this.compPrefabSlots) {
      const pid = this.add({ __type__: "cc.CompPrefabInfo", fileId: fileId() });
      this.objs[cid].__prefab = { __id__: pid };
    }
    this.objs[0] = {
      __type__: "cc.Prefab",
      _name: this.name,
      _objFlags: 0,
      _native: "",
      data: { __id__: rootIdx },
      optimizationPolicy: 0,
      asyncLoadAssets: false,
      persistent: false,
      __editorExtras__: {},
    };
    const objs = this.objs;
    const errs = [];
    const valid = (ref) => ref && Number.isInteger(ref.__id__) && ref.__id__ >= 0 && ref.__id__ < objs.length;
    // 所有可能出现的引用键（含本 prefab 的自定义 @property 名）
    const refKeys = [
      "_prefab",
      "__prefab",
      "node",
      "_parent",
      "_target",
      "label",
      "editorPreview",
      "inShowSlot",
      "leftSlots",
      "rightSlots",
      "bottomSlots",
      "attributeList",
      "attrButton",
      "socialButton",
      "fashionButton",
    ];
    objs.forEach((o, i) => {
      if (!o) return;
      for (const k of refKeys) if (o[k] && !valid(o[k])) errs.push(`${this.name} #${i}.${k} dangling`);
      for (const k of ["_children", "_components"]) {
        if (Array.isArray(o[k]))
          o[k].forEach((r, j) => {
            if (!valid(r)) errs.push(`${this.name} #${i}.${k}[${j}] dangling`);
          });
      }
    });
    const nInfo = objs.filter((o) => o && o.__type__ === "cc.PrefabInfo").length;
    const cInfo = objs.filter((o) => o && o.__type__ === "cc.CompPrefabInfo").length;
    const nodes = objs.filter((o) => o && o.__type__ === "cc.Node").length;
    const comps = objs.filter((o) => o && !["cc.Prefab", "cc.Node", "cc.PrefabInfo", "cc.CompPrefabInfo"].includes(o.__type__)).length;
    if (nInfo !== nodes) errs.push(`${this.name} PrefabInfo ${nInfo} != nodes ${nodes}`);
    if (cInfo !== comps) errs.push(`${this.name} CompPrefabInfo ${cInfo} != comps ${comps}`);
    objs.forEach((o, i) => {
      if (o && o.__type__ !== "cc.Node" && o.node && objs[o.node.__id__] && objs[o.node.__id__]._components && !objs[o.node.__id__]._components.some((r) => r.__id__ === i)) {
        errs.push(`${this.name} #${i}(${o.__type__}) 未被宿主节点引用`);
      }
    });
    if (errs.length) {
      errs.forEach((e) => console.log("ERROR:", e));
      process.exit(1);
    }
    fs.writeFileSync(path.join(BASE, `prefabs/dialogs/${this.name}.prefab`), JSON.stringify(objs, null, 2) + "\n");
    console.log("written", this.name, objs.length, "objects, self-check OK, root", rootIdx);
  }
}

// ── RoleInfoDialog：本体（编辑器预览块 + 13 槽 + 8 属性行 + 3 入口） ──
{
  const b = new PrefabBuilder("RoleInfoDialog");
  // 根先建（#1494）
  const root = b.node("RoleInfoDialog", null, [], [], 0, 0);
  const rootUt = b.uiTransform(PANEL.width, PANEL.height, root);

  //#region editor_preview：只在编辑器可见的一整块「外壳 + 占位」（运行时 onLoad 整块隐藏）
  const preview = b.node("editor_preview", root, [], [], 0, 0);
  const previewUt = b.uiTransform(PANEL.width, PANEL.height, preview);
  const previewChildren = [];

  // 真底板（DiaogFrame 用的是同一个组件，所以编辑器里看到的就是运行时那张板）
  const plate = b.node("preview_plate", preview, [], [], 0, 0);
  const plateUt = b.uiTransform(PANEL.width, PANEL.height, plate);
  const plateGfx = b.graphics(plate);
  const plateComp = b.vectorPlate(plate);
  b.objs[plate]._components = [{ __id__: plateUt }, { __id__: plateGfx }, { __id__: plateComp }];
  previewChildren.push(plate);

  // 标题 / 眉题 / 关闭键 / 短金线（几何 = DialogFrame.relayout 在 660×520 下的取值）
  const title = b.node("preview_title", preview, [], [], 0, 235);
  const titleUt = b.uiTransform(PANEL.width - 120, 24, title);
  const titleLabel = b.label(title, "角色信息", 12, 24, 1, 1, TEXT_1);
  b.objs[title]._components = [{ __id__: titleUt }, { __id__: titleLabel }];
  previewChildren.push(title);

  // 眉题左缘距弹窗左边 padDialog 20、文本框 240 宽 → 中心 -330 + 20 + 120
  const eyebrow = b.node("preview_eyebrow", preview, [], [], -PANEL.width / 2 + 20 + 120, 234);
  const eyebrowUt = b.uiTransform(240, 14, eyebrow);
  const eyebrowLabel = b.label(eyebrow, "快捷键 · C", 10, 14, 0, 1, GOLD_2);
  b.objs[eyebrow]._components = [{ __id__: eyebrowUt }, { __id__: eyebrowLabel }];
  previewChildren.push(eyebrow);

  const close = b.node("preview_close", preview, [], [], PANEL.width / 2 - 27, 235);
  const closeUt = b.uiTransform(30, 30, close);
  const closeLabel = b.label(close, "×", 18, 30, 1, 1, TEXT_3);
  b.objs[close]._components = [{ __id__: closeUt }, { __id__: closeLabel }];
  previewChildren.push(close);

  const titleRule = b.node("preview_title_rule", preview, [], [], 0, 216);
  const titleRuleUt = b.uiTransform(44, 1, titleRule);
  const titleRuleGfx = b.graphics(titleRule);
  const titleRuleComp = b.fillRect(titleRule, GOLD_3);
  b.objs[titleRule]._components = [{ __id__: titleRuleUt }, { __id__: titleRuleGfx }, { __id__: titleRuleComp }];
  previewChildren.push(titleRule);

  // 页脚三件（几何 = dialogFootLayout(660×520)：线 -236、字 -252、两侧各 300 宽、内缘内缩 20）
  const footRule = b.node("preview_foot_rule", preview, [], [], 0, -236);
  const footRuleUt = b.uiTransform(PANEL.width - 40, 1, footRule);
  const footRuleGfx = b.graphics(footRule);
  const footRuleComp = b.fillRect(footRule, LINE_1);
  b.objs[footRule]._components = [{ __id__: footRuleUt }, { __id__: footRuleGfx }, { __id__: footRuleComp }];
  previewChildren.push(footRule);

  const footLeft = b.node("preview_foot_left", preview, [], [], -160, -252);
  const footLeftUt = b.uiTransform(300, 14, footLeft);
  const footLeftLabel = b.label(footLeft, "右键脱下装备 · 点击「换」一键换更好", 11, 14, 0, 1, TEXT_4);
  b.objs[footLeft]._components = [{ __id__: footLeftUt }, { __id__: footLeftLabel }];
  previewChildren.push(footLeft);

  const footRight = b.node("preview_foot_right", preview, [], [], 160, -252);
  const footRightUt = b.uiTransform(300, 14, footRight);
  const footRightLabel = b.label(footRight, "三个入口与主窗叠放，点谁谁置顶", 11, 14, 2, 1, TEXT_4);
  b.objs[footRight]._components = [{ __id__: footRightUt }, { __id__: footRightLabel }];
  previewChildren.push(footRight);

  // 内观占位：运行时是 RoleInShowView（角色立绘），编辑器里给一块淡板 + 说明，别看起来像空的。
  // 宽度 140（人物本体实际只占 x -190~10，见 equipmentSlotLayout.groups 的注释）—— 再宽就压到右槽位列了
  const inShowPreview = b.node("preview_in_show", preview, [], [], -40, 53);
  const inShowPreviewUt = b.uiTransform(200, 300, inShowPreview);
  b.objs[inShowPreview]._components = [{ __id__: inShowPreviewUt }];
  const inShowPlate = b.node("preview_in_show_plate", inShowPreview, [], [], 0, 0);
  const inShowPlateUt = b.uiTransform(140, 300, inShowPlate);
  const inShowPlateGfx = b.graphics(inShowPlate);
  const inShowPlateComp = b.fillRect(inShowPlate, SURFACE_3);
  b.objs[inShowPlate]._components = [{ __id__: inShowPlateUt }, { __id__: inShowPlateGfx }, { __id__: inShowPlateComp }];
  const inShowHint = b.node("preview_in_show_hint", inShowPreview, [], [], 0, -130);
  const inShowHintUt = b.uiTransform(200, 20, inShowHint);
  const inShowHintLabel = b.label(inShowHint, "内观 · 运行时显示角色立绘", 11, 20, 1, 1, TEXT_4);
  b.objs[inShowHint]._components = [{ __id__: inShowHintUt }, { __id__: inShowHintLabel }];
  b.objs[inShowPreview]._children = [{ __id__: inShowPlate }, { __id__: inShowHint }];
  previewChildren.push(inShowPreview);

  // 「自动穿戴」占位行（运行时由 CheckRow 现建在 body 本体上，这一行只是编辑器里的样子）
  const autoWear = b.node(AUTO_WEAR.name, preview, [], [], AUTO_WEAR.x, AUTO_WEAR.y);
  const autoWearUt = b.uiTransform(AUTO_WEAR.width, AUTO_WEAR.height, autoWear);
  b.objs[autoWear]._components = [{ __id__: autoWearUt }];
  const awBox = b.node("preview_auto_wear_checkbox", autoWear, [], [], -AUTO_WEAR.width / 2 + 4, 0);
  const awBoxUt = b.uiTransform(16, 16, awBox, anchorLeft);
  const awBoxSprite = b.sprite(awBox, frameOf("resources/ui/login/icon-checkbox.png.meta"));
  b.objs[awBox]._components = [{ __id__: awBoxUt }, { __id__: awBoxSprite }];
  const awLabel = b.node("preview_auto_wear_label", autoWear, [], [], -AUTO_WEAR.width / 2 + 24, 0);
  const awLabelUt = b.uiTransform(AUTO_WEAR.width - 24, AUTO_WEAR.height, awLabel, anchorLeft);
  const awLabelComp = b.label(awLabel, "自动穿戴", AUTO_WEAR.fontSize, AUTO_WEAR.height, 0, 1, TEXT_4);
  b.objs[awLabel]._components = [{ __id__: awLabelUt }, { __id__: awLabelComp }];
  b.objs[autoWear]._children = [{ __id__: awBox }, { __id__: awLabel }];
  previewChildren.push(autoWear);

  b.objs[preview]._children = previewChildren.map((id) => ({ __id__: id }));
  b.objs[preview]._components = [{ __id__: previewUt }];
  //#endregion

  //#region 内观容器（运行时 RoleInShowView 挂进来，位置即改造前 dialog 上的 (-40, 53)）
  const inShowSlot = b.node("in_show_slot", root, [], [], -40, 53);
  const inShowSlotUt = b.uiTransform(200, 300, inShowSlot);
  b.objs[inShowSlot]._components = [{ __id__: inShowSlotUt }];
  //#endregion

  //#region 13 个装备槽（三个分组各带一个 Layout，字段 = UiHelper.applyColumnStyle / applyRowStyle）
  const groupIds = {};
  for (const key of ["left", "right", "bottom"]) {
    const group = GROUPS[key];
    const groupId = b.node(group.name, root, [], [], group.x, group.y);
    const groupUt = b.uiTransform(group.width, group.height, groupId);
    const groupLayout = b.layout(groupId, { horizontal: group.horizontal, spacing: SLOT_SPACING });
    b.objs[groupId]._components = [{ __id__: groupUt }, { __id__: groupLayout }];
    const slots = SLOTS[key];
    const slotIds = [];
    slots.forEach(([type, imageSrc], index) => {
      // Layout 会重排，这里按同一算法先摆好（编辑器首帧 / 没开 Layout 时也正确）
      const step = SLOT + SLOT_SPACING;
      const x = group.horizontal ? (index - (slots.length - 1) / 2) * step : 0;
      const y = group.horizontal ? 0 : group.height / 2 - SLOT / 2 - index * step;
      const slotId = b.node(type, groupId, [], [], x, y);
      const slotUt = b.uiTransform(SLOT, SLOT, slotId);
      const slotSprite = b.sprite(slotId, frameOf(`resources/${imageSrc}.png.meta`));
      b.objs[slotId]._components = [{ __id__: slotUt }, { __id__: slotSprite }];
      slotIds.push(slotId);
    });
    b.objs[groupId]._children = slotIds.map((id) => ({ __id__: id }));
    groupIds[key] = groupId;
  }
  //#endregion

  //#region 基础属性列表（锚点上中点：标题 + 8 行；行内 = 金点 / 名称 / 数值）
  const list = b.node(ATTR_LIST.name, root, [], [], ATTR_LIST.x, ATTR_LIST.y);
  const listUt = b.uiTransform(ATTR_LIST.width, 206, list, anchorTop);
  const listLayout = b.layout(list, { horizontal: false, spacing: ATTR_LIST.spacing, resizeMode: 1, padding: ATTR_LIST.padding });
  b.objs[list]._components = [{ __id__: listUt }, { __id__: listLayout }];
  const listChildren = [];
  const titleId = b.node("role_basic_attributes", list, [], [], 0, -ATTR_LIST.padding - ATTR_LIST.titleHeight / 2);
  const attrTitleUt = b.uiTransform(ATTR_LIST.width, ATTR_LIST.titleHeight, titleId);
  const attrTitleLabel = b.label(titleId, "基础属性", 14, ATTR_LIST.titleHeight, 1, 1, white);
  b.objs[titleId]._components = [{ __id__: attrTitleUt }, { __id__: attrTitleLabel }];
  listChildren.push(titleId);
  ATTRIBUTES.forEach(([key, labelText, sample], index) => {
    const rowY = -ATTR_LIST.padding - ATTR_LIST.titleHeight - ATTR_LIST.spacing - ATTR_LIST.rowHeight / 2 - index * (ATTR_LIST.rowHeight + ATTR_LIST.spacing);
    const rowId = b.node(key, list, [], [], 0, rowY);
    const rowUt = b.uiTransform(ATTR_LIST.width, ATTR_LIST.rowHeight, rowId);
    const rowLayout = b.layout(rowId, { horizontal: true, spacing: 10 });
    b.objs[rowId]._components = [{ __id__: rowUt }, { __id__: rowLayout }];
    // 行内三件（HORIZONTAL + spacing 10，宽度 10 + 50 + 78 + 2×10 = 158 正好铺满）
    const dotId = b.node("icon", rowId, [], [], -74, 0);
    const dotUt = b.uiTransform(10, 10, dotId);
    const dotGfx = b.graphics(dotId);
    const dotComp = b.fillCircle(dotId, GOLD_3);
    b.objs[dotId]._components = [{ __id__: dotUt }, { __id__: dotGfx }, { __id__: dotComp }];
    const nameId = b.node("name", rowId, [], [], -34, 0);
    const nameUt = b.uiTransform(50, ATTR_LIST.rowHeight, nameId);
    const nameLabel = b.label(nameId, labelText, ATTR_LIST.rowFontSize, ATTR_LIST.rowHeight, 0, 1, white);
    b.objs[nameId]._components = [{ __id__: nameUt }, { __id__: nameLabel }];
    const valueId = b.node("value", rowId, [], [], 40, 0);
    const valueUt = b.uiTransform(78, ATTR_LIST.rowHeight, valueId);
    const valueLabel = b.label(valueId, sample, ATTR_LIST.rowFontSize, ATTR_LIST.rowHeight, 1, 1, white);
    b.objs[valueId]._components = [{ __id__: valueUt }, { __id__: valueLabel }];
    b.objs[rowId]._children = [{ __id__: dotId }, { __id__: nameId }, { __id__: valueId }];
    listChildren.push(rowId);
  });
  b.objs[list]._children = listChildren.map((id) => ({ __id__: id }));
  //#endregion

  //#region 三个入口按钮（ghost 档 ToneButton：底板由组件现画，prefab 只烘节点与档位）
  const entryIds = [];
  for (const entry of ENTRIES) {
    const btnId = b.node(entry.name, root, [], [], entry.x, entry.y);
    const btnUt = b.uiTransform(ENTRY_SIZE.width, ENTRY_SIZE.height, btnId);
    const btnGfx = b.graphics(btnId);
    const btnComp = b.button(btnId);
    const labelId = b.node(`${entry.name}_label`, btnId, [], [], 0, 0);
    const labelUt = b.uiTransform(ENTRY_SIZE.width, ENTRY_SIZE.height, labelId);
    const labelComp = b.label(labelId, entry.text, ENTRY_SIZE.fontSize, ENTRY_SIZE.height, 1, 1, TEXT_2);
    b.objs[labelId]._components = [{ __id__: labelUt }, { __id__: labelComp }];
    // tone = ghost：与旧路径 createToneButton(..., buttonTone.ghost) 同档
    const toneComp = b.custom(TONE_BUTTON, btnId, { tone: "ghost", fontSize: ENTRY_SIZE.fontSize, label: { __id__: labelComp } });
    b.objs[btnId]._children = [{ __id__: labelId }];
    b.objs[btnId]._components = [{ __id__: btnUt }, { __id__: btnGfx }, { __id__: btnComp }, { __id__: toneComp }];
    entryIds.push(btnId);
  }
  //#endregion

  // 本体组件（八个 @property 引用；引用不全时 RoleInfoDialog 会退回旧工厂）
  const body = b.custom(BODY, root, {
    editorPreview: null,
    inShowSlot: null,
    leftSlots: null,
    rightSlots: null,
    bottomSlots: null,
    attributeList: null,
    attrButton: null,
    socialButton: null,
    fashionButton: null,
  });

  b.objs[root]._children = [preview, inShowSlot, groupIds.left, groupIds.right, groupIds.bottom, list, ...entryIds].map((id) => ({ __id__: id }));
  b.objs[root]._components = [{ __id__: rootUt }, { __id__: body }];
  b.objs[body].editorPreview = { __id__: preview };
  b.objs[body].inShowSlot = { __id__: inShowSlot };
  b.objs[body].leftSlots = { __id__: groupIds.left };
  b.objs[body].rightSlots = { __id__: groupIds.right };
  b.objs[body].bottomSlots = { __id__: groupIds.bottom };
  b.objs[body].attributeList = { __id__: list };
  b.objs[body].attrButton = { __id__: entryIds[0] };
  b.objs[body].socialButton = { __id__: entryIds[1] };
  b.objs[body].fashionButton = { __id__: entryIds[2] };

  b.finish();
}

console.log("ALL OK");
