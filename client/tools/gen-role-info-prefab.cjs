// #1517 角色信息弹窗**本体** prefab 生成器（13 装备槽 + 10 属性行 + 3 入口按钮）
//
// 复用 #1422 PrefabBuilder 模板。三条教训写在最前面：
// - #1426：`cc.Prefab.data` 与每个 `PrefabInfo.root` 必须指向「无父 cc.Node」的真实 id，不能按 index 写死
// - #1494：根节点**先建、排数组里第一个 cc.Node** —— 根排最后时 Cocos 编辑器会把第一个子节点改名成 prefab 名
// - #1391：节点必有 PrefabInfo、组件必有 CompPrefabInfo，且每条 Info 恰好被一个宿主引用
//
// #1689 起没有 `editor_preview`：prefab 只留真实静态件 —— 13 个装备槽 /
// 10 行基础属性（道攻 / 道防补齐三系）/ 3 个入口按钮。外壳由运行时 `createDialog` 建，内观与自动穿戴行由运行时挂。
//
// 用法：node client/tools/gen-role-info-prefab.cjs（在仓库任意目录跑都行，路径按脚本位置解析）
const fs = require("fs");
const path = require("path");
const { appendPrefabInstance, appendTextInstance, shellOverrides, scriptType } = require("./lib/prefab-builder.cjs");
const { convertTextNodes } = require("./lib/text-instance-convert.cjs");
const { addSpriteSlot, addCircle, addDivider } = require("./lib/lib-parts.cjs");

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

// ── 配色（唯一来源是 configs/tokens.ts（#1909 迁入） 的 T；这里只做 prefab 落盘需要的常量快照）──
const color = (r, g, b, a = 255) => ({ __type__: "cc.Color", r, g, b, a });
const TEXT_1 = color(237, 226, 204); // T.text[1] 主文字
const TEXT_3 = color(237, 226, 204, 148); // T.text[3] 次要说明
const GOLD_3 = color(194, 146, 69); // T.gold[3] 主金
const GOLD_4 = color(232, 200, 135); // T.gold[4] 亮金（稿 .section-title）
const JADE = color(111, 191, 142); // T.jade（稿 .jade 可用点数）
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

// ── 布局配置快照（configs/character.ts（#1891 自 dialogs/character.ts 迁入）；panels.ts 已于 #1897 退役：装备槽分组/属性列表由本文件常量快照承载，upgradeHint 内联 role-parts.ts）──
// 稿 06-role-info：760×570（内观 320×442 @(-197,8) / 装备两列 @7,67 / 属性栏 @264 / 底部条）
const PANEL = { width: 760, height: 570 };
const SLOT = 50;
/** 竖列槽距（稿：槽 50 + 名称行，节奏 75）与横排槽距（60） */
const SLOT_SPACING = 25;
const SLOT_SPACING_ROW = 10;
/** 三个槽位分组（position / size / horizontal = prefab 序列化几何，本快照与 prefab 同源；panels.ts 已退役 #1897） */
const GROUPS = {
  left: { name: "equipment_slots_left", x: 7, y: 45, width: 50, height: 350, horizontal: false },
  right: { name: "equipment_slots_right", x: 67, y: 45, width: 50, height: 350, horizontal: false },
  bottom: { name: "equipment_slots_bottom", x: 67, y: -180, width: 170, height: 50, horizontal: true },
};
/** 槽位顺序 = equipment_slots 表的 sort_order（配置快照），槽位名即 EQUIPMENT_TYPE */
/** 第三个元素 = 槽位名（06 稿 eslot 下的 tiny dim 小字；快照 equipmentSlots.label 到达后运行时覆写） */
const SLOTS = {
  left: [
    ["weapon", "ui/slot/weapon", "武器"],
    ["necklace", "ui/slot/necklace", "项链"],
    ["ring", "ui/slot/ring", "戒指"],
    ["accessories", "ui/slot/accessories", "饰品"],
    ["shinguard", "ui/slot/shinguard", "护腿"],
  ],
  right: [
    ["helmet", "ui/slot/helmet", "头盔"],
    ["scapular", "ui/slot/scapular", "肩胛"],
    ["belt", "ui/slot/belt", "腰带"],
    ["wristband", "ui/slot/wristband", "护腕"],
    ["shoes", "ui/slot/shoes", "鞋子"],
  ],
  bottom: [
    ["other1", "ui/slot/other", "其他一"],
    ["cloth", "ui/slot/cloth", "衣服"],
    ["other2", "ui/slot/other", "其他二"],
  ],
};
/**
 * 属性行键序 = 06 稿右栏（06:163-170）加道攻 / 道防：
 * 物攻 / 魔攻 / 道攻 / 物防 / 魔防 / 道防 / 生命上限 / 魔法上限 / 暴击率 / 战斗力
 * 行节点名即运行时快照键；maxMp / critRate / combat 是 BattleAttributes 表外键，
 * 文案与数值口径见 RoleInfoBody.updateAttributes（texts.label_attr_max_mp 等）。
 */
/** 第四个元素 = 数值色（稿 .kv dd 全 text-1，唯独战斗力 .up = jade） */
const ATTRIBUTES = [
  ["physicalAttack", "物理攻击", "486", TEXT_1],
  ["magicAttack", "魔法攻击", "112", TEXT_1],
  ["taoistAttack", "道术攻击", "96", TEXT_1],
  ["physicalDefense", "物理防御", "392", TEXT_1],
  ["magicDefense", "魔法防御", "268", TEXT_1],
  ["taoistDefense", "道术防御", "224", TEXT_1],
  ["maxHp", "生命上限", "2,560", TEXT_1],
  ["maxMp", "魔法上限", "1,860", TEXT_1],
  ["critRate", "暴击率", "12.4%", TEXT_1],
  ["combat", "战斗力", "12,480", JADE],
];
// height = padding×2 + title + spacing + rows×rowHeight + (rows-1)×spacing = 250；
// y 从 229 上移到 239，给末行让出空间，同时列表底边与加点段分隔线（y=-25.685）仍留有间隔。
const ATTR_LIST = { name: "role_attributes", x: 264, y: 239, width: 186, height: 250, padding: 8, spacing: 4, titleHeight: 14, rowHeight: 18, rowFontSize: 12 };
/**
 * 属性加点内联段（#1851，稿 .ri-add 贴右栏底部；几何与 configs/character.ts
 * 的 roleInfoDialogLayout.alloc 同源）：分隔线 + 段头（属性加点 / 可用点数 / 洗点）+ 四行容器。
 * 四行是数据驱动的（力量 / 敏捷 / 体质 / 精神，运行时挂进 role_alloc_rows），不进 prefab。
 */
const ALLOC = {
  divider: { name: "role_alloc_divider", x: 264, y: -25.685, width: 186 },
  title: { name: "role_alloc_title", x: 171, y: -49.685, width: 64, height: 18, fontSize: 13 },
  points: { name: "role_alloc_points", x: 237, y: -49.685, width: 62, height: 16, fontSize: 12 },
  reset: { name: "role_alloc_reset", x: 328, y: -49.685, width: 58, height: 24, fontSize: 12, text: "洗 点" },
  rows: { name: "role_alloc_rows", x: 264, y: -66.685, width: 186, height: 160, rowH: 34, gap: 8 },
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
  /** 底板（VectorPlate）：字段全走类默认值 = DialogFrame.prefab 序列化的 @property（#1863 起，无布局配置文件） */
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
      "allocTitleNode",
      "allocPointsNode",
      "allocRows",
      "resetButton",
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

// ── RoleInfoDialog：本体（编辑器预览块 + 13 槽 + 10 属性行 + 3 入口） ──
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

  //#region 13 个装备槽（#1856 槽位下带名称小字，稿 .eslot = slot + tiny dim）
  // 分组不再挂 Layout：槽位与它的名称标签是「一槽两名」（标签在槽正下方 34px），
  // Layout 竖排会把标签当独立子件插进槽距里 —— 改纯手摆，间距节奏不变（75）。
  const groupIds = {};
  for (const key of ["left", "right", "bottom"]) {
    const group = GROUPS[key];
    const groupId = b.node(group.name, root, [], [], group.x, group.y);
    const groupUt = b.uiTransform(group.width, group.height, groupId);
    b.objs[groupId]._components = [{ __id__: groupUt }];
    const slots = SLOTS[key];
    const childIds = [];
    slots.forEach(([type, imageSrc, label], index) => {
      const step = SLOT + (group.horizontal ? SLOT_SPACING_ROW : SLOT_SPACING);
      const x = group.horizontal ? (index - (slots.length - 1) / 2) * step : 0;
      const y = group.horizontal ? 0 : group.height / 2 - SLOT / 2 - index * step;
      // 13 个装备槽各有自己的静态 spriteFrame：逐个保留原 uuid（#1795 换成 SpriteSlot 实例）
      childIds.push(addSpriteSlot(b, groupId, {
        name: type, x, y, w: SLOT, h: SLOT,
        frame: frameOf(`resources/${imageSrc}.png.meta`),
      }));
      // 名称标签（TextLabel 实例，tiny dim 档；文案运行时按快照 label 覆写）
      childIds.push(b.text(`slot_label_${type}`, groupId, {
        x, y: y - SLOT / 2 - 9, w: 60, h: 14,
        fontSize: 10, text: label, color: TEXT_3,
      }));
    });
    b.objs[groupId]._children = childIds.map((id) => ({ __id__: id }));
    groupIds[key] = groupId;
  }
  //#endregion

  //#region 基础属性列表（锚点上中点：标题 + 10 行；行内 = 金点 / 名称 / 数值）
  const list = b.node(ATTR_LIST.name, root, [], [], ATTR_LIST.x, ATTR_LIST.y);
  const listUt = b.uiTransform(ATTR_LIST.width, ATTR_LIST.height, list, anchorTop);
  const listLayout = b.layout(list, { horizontal: false, spacing: ATTR_LIST.spacing, resizeMode: 1, padding: ATTR_LIST.padding });
  b.objs[list]._components = [{ __id__: listUt }, { __id__: listLayout }];
  const listChildren = [];
  const titleId = b.node("role_basic_attributes", list, [], [], 0, -ATTR_LIST.padding - ATTR_LIST.titleHeight / 2);
  const attrTitleUt = b.uiTransform(ATTR_LIST.width, ATTR_LIST.titleHeight, titleId);
  const attrTitleLabel = b.label(titleId, "基础属性", 14, ATTR_LIST.titleHeight, 1, 1, white);
  b.objs[titleId]._components = [{ __id__: attrTitleUt }, { __id__: attrTitleLabel }];
  listChildren.push(titleId);
  ATTRIBUTES.forEach(([key, labelText, sample, valueColor], index) => {
    const rowY = -ATTR_LIST.padding - ATTR_LIST.titleHeight - ATTR_LIST.spacing - ATTR_LIST.rowHeight / 2 - index * (ATTR_LIST.rowHeight + ATTR_LIST.spacing);
    const rowId = b.node(key, list, [], [], 0, rowY);
    const rowUt = b.uiTransform(ATTR_LIST.width, ATTR_LIST.rowHeight, rowId);
    const rowLayout = b.layout(rowId, { horizontal: true, spacing: 10 });
    b.objs[rowId]._components = [{ __id__: rowUt }, { __id__: rowLayout }];
    // 行内两件（稿 .kv：dt 灰 + dd 白两端对齐，无金点）；战斗力的 dd.up = jade
    const nameId = b.node("name", rowId, [], [], -38, 0);
    const nameUt = b.uiTransform(80, ATTR_LIST.rowHeight, nameId);
    const nameLabel = b.label(nameId, labelText, ATTR_LIST.rowFontSize, ATTR_LIST.rowHeight, 0, 1, TEXT_3);
    b.objs[nameId]._components = [{ __id__: nameUt }, { __id__: nameLabel }];
    const valueId = b.node("value", rowId, [], [], 44, 0);
    const valueUt = b.uiTransform(98, ATTR_LIST.rowHeight, valueId);
    const valueLabel = b.label(valueId, sample, ATTR_LIST.rowFontSize, ATTR_LIST.rowHeight, 1, 1, valueColor);
    b.objs[valueId]._components = [{ __id__: valueUt }, { __id__: valueLabel }];
    b.objs[rowId]._children = [{ __id__: nameId }, { __id__: valueId }];
    listChildren.push(rowId);
  });
  b.objs[list]._children = listChildren.map((id) => ({ __id__: id }));
  //#endregion

  //#region 属性加点内联段（#1851，稿 .ri-add）：分隔线 + 段头三件 + 四行容器（运行时挂行）
  // 四行容器：顶锚 + 纵向 Layout（CONTAINER 自适应），运行时 createAttrAllocRow 依次 addChild
  const allocRows = b.node(ALLOC.rows.name, root, [], [], ALLOC.rows.x, ALLOC.rows.y);
  const allocRowsUt = b.uiTransform(ALLOC.rows.width, ALLOC.rows.height, allocRows, anchorTop);
  const allocRowsLayout = b.layout(allocRows, { horizontal: false, spacing: ALLOC.rows.gap, resizeMode: 1, padding: 0 });
  b.objs[allocRows]._components = [{ __id__: allocRowsUt }, { __id__: allocRowsLayout }];
  //#endregion

  // 本体组件（九个 @property 引用；引用不全时 RoleInfoDialog 按 #1856 fail fast）
  const body = b.custom(BODY, root, {
    inShowSlot: null,
    leftSlots: null,
    rightSlots: null,
    bottomSlots: null,
    attributeList: null,
    allocTitleNode: null,
    allocPointsNode: null,
    allocRows: null,
    resetButton: null,
  });

  b.objs[root]._children = [
    inShowSlot,
    groupIds.left,
    groupIds.right,
    groupIds.bottom,
    list,
    allocRows,
  ].map((id) => ({ __id__: id }));

  // 分隔线（Divider 实例，T.line[1]）与段头三件：实例 append 进 root._children（画在壳之上）
  addDivider(b, root, { name: ALLOC.divider.name, x: ALLOC.divider.x, y: ALLOC.divider.y, w: ALLOC.divider.width, h: 1, color: LINE_1 });
  // 段头：属性加点（金，左）· 可用点数（jade，运行时写数字）· 洗 点（danger 键，右贴列缘）
  const titleStub = b.text(ALLOC.title.name, root, {
    x: ALLOC.title.x, y: ALLOC.title.y, w: ALLOC.title.width, h: ALLOC.title.height,
    fontSize: ALLOC.title.fontSize, text: "属性加点", color: GOLD_4, anchor: [0, 0.5],
  });
  const pointsLabel = b.text(ALLOC.points.name, root, {
    x: ALLOC.points.x, y: ALLOC.points.y, w: ALLOC.points.width, h: ALLOC.points.height,
    fontSize: ALLOC.points.fontSize, text: "可用 0 点", color: JADE, anchor: [0, 0.5],
  });
  const toneComp = scriptType("ui/components/common/ToneButton.ts.meta");
  const resetButton = appendPrefabInstance(b, root, {
    rel: "ui/prefabs/lib/ToneButton.prefab",
    name: ALLOC.reset.name,
    overrides: [
      { node: "ToneButton", path: ["_name"], value: ALLOC.reset.name },
      { node: "ToneButton", path: ["_lpos"], value: vec3(ALLOC.reset.x, ALLOC.reset.y) },
      { comp: `ToneButton|cc.UITransform`, path: ["_contentSize"], value: size(ALLOC.reset.width, ALLOC.reset.height) },
      // tone = danger：稿 .btn--danger（洗点是不可逆动作，独立档位）
      { comp: `ToneButton|${toneComp}`, path: ["tone"], value: "danger" },
      { comp: `ToneButton|${toneComp}`, path: ["fontSize"], value: ALLOC.reset.fontSize },
      { comp: `ToneButton|${toneComp}`, path: ["text"], value: ALLOC.reset.text },
    ],
  });
  // #1717 编辑时可见真壳：root children 在上方整段覆盖，故在此处插入并置首位（底板垫底）
  appendPrefabInstance(b, root, {
    rel: "ui/prefabs/dialogs/DialogFrame.prefab",
    name: "dialog_frame",
    index: 0,
    overrides: shellOverrides(PANEL.width, PANEL.height, "角色信息"),
  });
  b.objs[root]._components = [{ __id__: rootUt }, { __id__: body }];
  b.objs[body].inShowSlot = { __id__: inShowSlot };
  b.objs[body].leftSlots = { __id__: groupIds.left };
  b.objs[body].rightSlots = { __id__: groupIds.right };
  b.objs[body].bottomSlots = { __id__: groupIds.bottom };
  b.objs[body].attributeList = { __id__: list };
  b.objs[body].allocTitleNode = { __id__: titleStub };
  b.objs[body].allocPointsNode = { __id__: pointsLabel };
  b.objs[body].allocRows = { __id__: allocRows };
  b.objs[body].resetButton = { __id__: resetButton };

  b.finish();
}

console.log("ALL OK");
