// #1517 角色信息弹窗**本体** prefab 生成器（13 装备槽 + 8 属性行 + 3 入口按钮）
//
// 复用 #1422 PrefabBuilder 模板。三条教训写在最前面：
// - #1426：`cc.Prefab.data` 与每个 `PrefabInfo.root` 必须指向「无父 cc.Node」的真实 id，不能按 index 写死
// - #1494：根节点**先建、排数组里第一个 cc.Node** —— 根排最后时 Cocos 编辑器会把第一个子节点改名成 prefab 名
// - #1391：节点必有 PrefabInfo、组件必有 CompPrefabInfo，且每条 Info 恰好被一个宿主引用
//
// #1689 起没有 `editor_preview`：prefab 只留真实静态件 —— 13 个装备槽 /
// 8 行基础属性 / 3 个入口按钮。外壳由运行时 `createDialog` 建，内观与自动穿戴行由运行时挂。
//
// 用法：node client/tools/gen-role-info-prefab.cjs（在仓库任意目录跑都行，路径按脚本位置解析）
const fs = require("fs");
const path = require("path");
const { appendPrefabInstance, appendTextInstance, shellOverrides, scriptType } = require("./lib/prefab-builder.cjs");
const { convertTextNodes } = require("./lib/text-instance-convert.cjs");
const { addSpriteSlot, addCircle, addRoundPlate } = require("./lib/lib-parts.cjs");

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
const VECTOR_PLATE = uuidOf("ui/components/common/VectorPlate.ts.meta");
const FILL_RECT = uuidOf("ui/components/common/FillRect.ts.meta");
const FILL_CIRCLE = uuidOf("ui/components/common/FillCircle.ts.meta");

// ── 配色（唯一来源是 configs/layout/tokens.ts 的 T；这里只做 prefab 落盘需要的常量快照）──
const color = (r, g, b, a = 255) => ({ __type__: "cc.Color", r, g, b, a });
const TEXT_1 = color(237, 226, 204); // T.text[1] 主文字
const TEXT_3 = color(237, 226, 204, 148); // T.text[3] 次要说明
const TEXT_4 = color(237, 226, 204, 87); // T.text[4] 占位
const GOLD_3 = color(194, 146, 69); // T.gold[3] 主金
const GOLD_4 = color(232, 200, 135); // T.gold[4] 亮金（贵族档名 / 徽记首字）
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
// 稿 06-role-info：760×570（内观 320×442 @(-197,8) / 装备两列 @7,67 / 属性栏 @264 / 底部条）
const PANEL = { width: 760, height: 570 };
const SLOT = 50;
/** 竖列槽距（稿：槽 50 + 名称行，节奏 75）与横排槽距（60） */
const SLOT_SPACING = 25;
const SLOT_SPACING_ROW = 10;
/** 三个槽位分组（position / size / horizontal 取自 equipmentSlotLayout.groups） */
const GROUPS = {
  left: { name: "equipment_slots_left", x: 7, y: 45, width: 50, height: 350, horizontal: false },
  right: { name: "equipment_slots_right", x: 67, y: 45, width: 50, height: 350, horizontal: false },
  bottom: { name: "equipment_slots_bottom", x: 67, y: -180, width: 170, height: 50, horizontal: true },
};
/** 槽位顺序 = equipment_slots 表的 sort_order（配置快照），槽位名即 EQUIPMENT_TYPE */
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
const ATTR_LIST = { name: "role_attributes", x: 264, y: 229, width: 186, padding: 8, spacing: 4, titleHeight: 14, rowHeight: 18, rowFontSize: 12 };
/** 四入口（roleInfoDialogLayout.attrButton / socialButton / fashionButton / rebirthButton + entryButton） */
/** 四入口：新稿没有入口列 —— 改横排进底部空条（y −240），自动穿戴行在其左 */
const ENTRIES = [
  { name: "role_attr_button", x: -140, y: -240, text: "属 性" },
  { name: "role_social_button", x: -44, y: -240, text: "社 交" },
  { name: "role_fashion_button", x: 52, y: -240, text: "时 装" },
  // 转生（#1781）：接在「时 装」右侧，与前三颗同宽同档
  { name: "role_rebirth_button", x: 148, y: -240, text: "转 生" },
];
const ENTRY_SIZE = { width: 84, height: 32, fontSize: 12 };

/**
 * 贵族 / 充值进度 / 转生信息区（#1810）
 *
 * 抄 `configs/layout/dialogs/character.ts` 的 `roleInfoDialogLayout.nobleInfo`。
 * **所有静态件都在这里生成**（Circle / TextLabel / RoundPlate / RatioBar 的 lib 实例），
 * 运行时 `RoleInfoBody` 只传字符串与 ratio —— 不再有代码手拼的 NobleInfoPanel。
 */
const NOBLE = {
  name: "noble_info",
  x: 264,
  y: -84,
  w: 186,
  h: 150,
  badge: { name: "noble_badge", x: 0, y: 52, d: 42, glyph: "noble_badge_glyph", fontSize: 16 },
  tier: { name: "noble_tier_label", x: 0, y: 25, w: 158, h: 20, fontSize: 12 },
  bar: { bg: "noble_progress_bg", fill: "noble_progress_fill", x: 0, y: 2, w: 168, h: 8 },
  progress: { name: "noble_progress_label", x: 0, y: -18, w: 158, h: 18, fontSize: 10 },
  rebirth: { name: "noble_rebirth_label", x: 0, y: -44, w: 158, h: 18, fontSize: 10 },
};

class PrefabBuilder {
  constructor(name) {
    this.name = name;
    this.objs = [null];
    this.nodePrefabSlots = [];
    this.compPrefabSlots = [];
    /** 嵌套 prefab 实例的占位节点（要在根 PrefabInfo 的 nestedPrefabInstanceRoots 里登记，#1662） */
    this.nestedRoots = [];
  }
  add(o) {
    this.objs.push(o);
    return this.objs.length - 1;
  }
  /** lib 基础件实例（#1795）：转发到公共 appendPrefabInstance，让本老生成器也能用 lib-parts helper */
  instance(parentId, opt) {
    return appendPrefabInstance(this, parentId, opt);
  }
  /** 文字也是 lib 实例（#1810）：运行时只写 Label.string，不手拼节点 */
  text(name, parentId, opt) {
    return appendTextInstance(this, parentId, name, opt);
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
    // 嵌套实例的占位节点要在**根**的 PrefabInfo 上登记，否则编辑器不认这是实例（#1659 实测）
    if (this.nestedRoots.length) {
      const rootInfo = this.objs[this.objs[rootIdx]._prefab.__id__];
      rootInfo.nestedPrefabInstanceRoots = this.nestedRoots.map((id) => ({ __id__: id }));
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
    // #1676：裸 `cc.Label` 节点就地换成 `TextLabel.prefab` 实例（值逐项搬进 override）
    convertTextNodes(this.objs, { label: this.name });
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
      "inShowSlot",
      "leftSlots",
      "rightSlots",
      "bottomSlots",
      "attributeList",
      "attrButton",
      "socialButton",
      "fashionButton",
      "rebirthButton",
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
    // 组件 = 挂在节点上的那些；`cc.PrefabInstance` / `cc.TargetInfo` / `CCPropertyOverrideInfo`
    // 不挂节点（按 __type__ 排除会把它们算成组件 —— #1659 在 lib 侧踩过这个坑）
    const comps = objs.filter((o) => o && o.node).length;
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

  //#region 内观容器（运行时 RoleInShowView 挂进来，位置即改造前 dialog 上的 (-40, 53)）
  const inShowSlot = b.node("in_show_slot", root, [], [], -197, 8);
  const inShowSlotUt = b.uiTransform(320, 442, inShowSlot);
  b.objs[inShowSlot]._components = [{ __id__: inShowSlotUt }];
  //#endregion

  //#region 13 个装备槽（三个分组各带一个 Layout，字段 = UiHelper.applyColumnStyle / applyRowStyle）
  const groupIds = {};
  for (const key of ["left", "right", "bottom"]) {
    const group = GROUPS[key];
    const groupId = b.node(group.name, root, [], [], group.x, group.y);
    const groupUt = b.uiTransform(group.width, group.height, groupId);
    const groupLayout = b.layout(groupId, { horizontal: group.horizontal, spacing: group.horizontal ? SLOT_SPACING_ROW : SLOT_SPACING });
    b.objs[groupId]._components = [{ __id__: groupUt }, { __id__: groupLayout }];
    const slots = SLOTS[key];
    const slotIds = [];
    slots.forEach(([type, imageSrc], index) => {
      // Layout 会重排，这里按同一算法先摆好（编辑器首帧 / 没开 Layout 时也正确）
      const step = SLOT + (group.horizontal ? SLOT_SPACING_ROW : SLOT_SPACING);
      const x = group.horizontal ? (index - (slots.length - 1) / 2) * step : 0;
      const y = group.horizontal ? 0 : group.height / 2 - SLOT / 2 - index * step;
      // 13 个装备槽各有自己的静态 spriteFrame：逐个保留原 uuid（#1795 换成 SpriteSlot 实例）
      slotIds.push(addSpriteSlot(b, groupId, {
        name: type, x, y, w: SLOT, h: SLOT,
        frame: frameOf(`resources/${imageSrc}.png.meta`),
      }));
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
    const dotId = addCircle(b, rowId, { name: "icon", x: -88, y: 0, w: 10, h: 10, fill: GOLD_3 });
    const nameId = b.node("name", rowId, [], [], -48, 0);
    const nameUt = b.uiTransform(60, ATTR_LIST.rowHeight, nameId);
    const nameLabel = b.label(nameId, labelText, ATTR_LIST.rowFontSize, ATTR_LIST.rowHeight, 0, 1, white);
    b.objs[nameId]._components = [{ __id__: nameUt }, { __id__: nameLabel }];
    const valueId = b.node("value", rowId, [], [], 44, 0);
    const valueUt = b.uiTransform(98, ATTR_LIST.rowHeight, valueId);
    const valueLabel = b.label(valueId, sample, ATTR_LIST.rowFontSize, ATTR_LIST.rowHeight, 1, 1, white);
    b.objs[valueId]._components = [{ __id__: valueUt }, { __id__: valueLabel }];
    b.objs[rowId]._children = [{ __id__: dotId }, { __id__: nameId }, { __id__: valueId }];
    listChildren.push(rowId);
  });
  b.objs[list]._children = listChildren.map((id) => ({ __id__: id }));
  //#endregion

  //#region 贵族 / 充值进度 / 转生信息区（#1810：全 lib 实例静态件）
  const noble = b.node(NOBLE.name, root, [], [], NOBLE.x, NOBLE.y);
  const nobleUt = b.uiTransform(NOBLE.w, NOBLE.h, noble);
  b.objs[noble]._components = [{ __id__: nobleUt }];
  const nobleChildren = [];
  // 徽记 = 金环（Circle 实例）+ 首字（TextLabel 实例，叠在圆心，不是代码画的圆）
  nobleChildren.push(addCircle(b, noble, {
    name: NOBLE.badge.name, x: NOBLE.badge.x, y: NOBLE.badge.y,
    w: NOBLE.badge.d, h: NOBLE.badge.d, fill: GOLD_3,
  }));
  const badgeGlyph = b.text(NOBLE.badge.glyph, noble, {
    x: NOBLE.badge.x, y: NOBLE.badge.y, w: NOBLE.badge.d, h: NOBLE.badge.d,
    text: "贵", fontSize: NOBLE.badge.fontSize, color: GOLD_4,
  });
  nobleChildren.push(badgeGlyph);
  // 档名 / 进度文案 / 转生行 = TextLabel 实例（代码只写 string）
  const tierLabel = b.text(NOBLE.tier.name, noble, {
    x: NOBLE.tier.x, y: NOBLE.tier.y, w: NOBLE.tier.w, h: NOBLE.tier.h,
    text: "", fontSize: NOBLE.tier.fontSize, color: GOLD_4,
  });
  nobleChildren.push(tierLabel);
  // 进度底条 = RoundPlate 实例；填充条 = RatioBar 实例（只传 ratio，样式归 prefab）
  nobleChildren.push(addRoundPlate(b, noble, {
    name: NOBLE.bar.bg, x: NOBLE.bar.x, y: NOBLE.bar.y, w: NOBLE.bar.w, h: NOBLE.bar.h,
    fill: TEXT_4, lineWidth: 0, radius: 4,
  }));
  const progressBar = appendPrefabInstance(b, noble, {
    rel: "ui/prefabs/lib/RatioBar.prefab",
    name: NOBLE.bar.fill,
    overrides: [
      { node: "RatioBar", path: ["_name"], value: NOBLE.bar.fill },
      { node: "RatioBar", path: ["_lpos"], value: vec3(NOBLE.bar.x, NOBLE.bar.y) },
      { comp: "RatioBar|cc.UITransform", path: ["_contentSize"], value: size(NOBLE.bar.w, NOBLE.bar.h) },
    ],
  });
  nobleChildren.push(progressBar);
  const progressLabel = b.text(NOBLE.progress.name, noble, {
    x: NOBLE.progress.x, y: NOBLE.progress.y, w: NOBLE.progress.w, h: NOBLE.progress.h,
    text: "", fontSize: NOBLE.progress.fontSize, color: TEXT_3,
  });
  nobleChildren.push(progressLabel);
  const rebirthLabel = b.text(NOBLE.rebirth.name, noble, {
    x: NOBLE.rebirth.x, y: NOBLE.rebirth.y, w: NOBLE.rebirth.w, h: NOBLE.rebirth.h,
    text: "", fontSize: NOBLE.rebirth.fontSize, color: TEXT_3,
  });
  nobleChildren.push(rebirthLabel);
  b.objs[noble]._children = nobleChildren.map((id) => ({ __id__: id }));
  //#endregion

  //#region 三个入口按钮 = `lib/ToneButton.prefab` 实例（#1689：只传 props，外形归库件）
  const entryIds = [];
  for (const entry of ENTRIES) {
    const toneComp = scriptType("ui/components/common/ToneButton.ts.meta");
    entryIds.push(
      appendPrefabInstance(b, root, {
        rel: "ui/prefabs/lib/ToneButton.prefab",
        name: entry.name,
        overrides: [
          { node: "ToneButton", path: ["_name"], value: entry.name },
          { node: "ToneButton", path: ["_lpos"], value: vec3(entry.x, entry.y) },
          { comp: `ToneButton|cc.UITransform`, path: ["_contentSize"], value: size(ENTRY_SIZE.width, ENTRY_SIZE.height) },
          // tone = ghost：与旧路径 createToneButton(..., buttonTone.ghost) 同档
          { comp: `ToneButton|${toneComp}`, path: ["tone"], value: "ghost" },
          { comp: `ToneButton|${toneComp}`, path: ["fontSize"], value: ENTRY_SIZE.fontSize },
          { comp: `ToneButton|${toneComp}`, path: ["text"], value: entry.text },
        ],
      }),
    );
  }
  //#endregion

  // 本体组件（九个 @property 引用；引用不全时 RoleInfoDialog 会退回旧工厂）
  const body = b.custom(BODY, root, {
    inShowSlot: null,
    leftSlots: null,
    rightSlots: null,
    bottomSlots: null,
    attributeList: null,
    attrButton: null,
    socialButton: null,
    fashionButton: null,
    rebirthButton: null,
    // #1810：贵族区五个引用（四个 TextLabel 实例 + 一根 RatioBar 实例），只传数据
    nobleBadgeGlyphNode: null,
    nobleTierNode: null,
    nobleProgressNode: null,
    nobleRebirthNode: null,
    nobleProgressBarNode: null,
  });

  b.objs[root]._children = [inShowSlot, groupIds.left, groupIds.right, groupIds.bottom, list, noble, ...entryIds].map((id) => ({ __id__: id }));
  // #1717 编辑时可见真壳：root children 在上方整段覆盖，故在此处插入并置首位（底板垫底）
  appendPrefabInstance(b, root, {
    rel: "ui/prefabs/dialogs/DialogFrame.prefab",
    name: "dialog_frame",
    index: 0,
    overrides: shellOverrides(PANEL.width, PANEL.height, "角色信息", "ROLE · C"),
  });
  b.objs[root]._components = [{ __id__: rootUt }, { __id__: body }];
  b.objs[body].inShowSlot = { __id__: inShowSlot };
  b.objs[body].leftSlots = { __id__: groupIds.left };
  b.objs[body].rightSlots = { __id__: groupIds.right };
  b.objs[body].bottomSlots = { __id__: groupIds.bottom };
  b.objs[body].attributeList = { __id__: list };
  b.objs[body].attrButton = { __id__: entryIds[0] };
  b.objs[body].socialButton = { __id__: entryIds[1] };
  b.objs[body].fashionButton = { __id__: entryIds[2] };
  b.objs[body].rebirthButton = { __id__: entryIds[3] };
  b.objs[body].nobleBadgeGlyphNode = { __id__: badgeGlyph };
  b.objs[body].nobleTierNode = { __id__: tierLabel };
  b.objs[body].nobleProgressNode = { __id__: progressLabel };
  b.objs[body].nobleRebirthNode = { __id__: rebirthLabel };
  b.objs[body].nobleProgressBarNode = { __id__: progressBar };

  b.finish();
}

console.log("ALL OK");
