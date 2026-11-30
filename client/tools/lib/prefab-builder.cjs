#!/usr/bin/env node
/**
 * prefab 生成器公共件（#1578 起；#1572 的 `gen-world-map-prefab.cjs` 内联版拆出来复用）
 *
 * 生成的是 Cocos Creator 3.8.7 的 `.prefab`（就是一份 `__type__` 数组的 JSON）。
 * 三条硬规则先写在这里，写生成器的人不用再各自踩一遍：
 * - `cc.Prefab.data` 与每个 `cc.PrefabInfo.root` 必须指向「无父 cc.Node」的真实 id（#1426）
 * - 根节点**先建、排数组里第一个 cc.Node** —— 根排后面时编辑器会把第一个子节点改名成 prefab 名（#1494）
 * - 节点必有 `PrefabInfo`、组件必有 `CompPrefabInfo`，且每条 Info 恰好被一个宿主引用（#1391）
 *
 * 与 #1572 内联版的差别：父子关系（`_children`）与宿主关系（`_components`）在创建时**自动接线**，
 * 生成器只描述「谁挂在谁下面、尺寸多少」，不再手写 `b.objs[id]._children = [...]`（那一步最容易漏）。
 * UI 零件全部走**组件载体**（`FillRect` / `FillCircle` / `RoundRect` / `VectorPlate` / `ToneButton`），
 * 因为 Graphics 的绘制指令不进 prefab（#1572 教训）：`executeInEditMode` 的组件才让编辑器看得见。
 */
const fs = require("fs");
const path = require("path");

const ASSETS = path.resolve(__dirname, "../../assets");
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Cocos 的「压缩 uuid」：前 5 位原样 + 每 3 个 hex 压成 2 个 base64（脚本组件的 __type__ 用它） */
function compressUuid(uuid) {
  const hex = uuid.replace(/-/g, "");
  let out = hex.slice(0, 5);
  for (let i = 5; i < hex.length; i += 3) {
    const v = parseInt(hex.slice(i, i + 3), 16);
    out += B64[v >> 6] + B64[v & 63];
  }
  return out;
}

/** 读 assets 下某个文件的 .meta（相对 `client/assets` 的路径） */
function metaOf(rel) {
  return JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8"));
}

/** 脚本组件的序列化类型名 = 它 .meta 里 uuid 的压缩形式（传相对 assets 的 .ts.meta 路径） */
function scriptType(rel) {
  return compressUuid(metaOf(rel).uuid);
}

const color = (r, g, b, a = 255) => ({ __type__: "cc.Color", r, g, b, a });
const vec3 = (x, y, z = 0) => ({ __type__: "cc.Vec3", x, y, z });
const vec2 = (x, y) => ({ __type__: "cc.Vec2", x, y });
const QUAT = { __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 };
const SCALE = { __type__: "cc.Vec3", x: 1, y: 1, z: 1 };
const EULER = { __type__: "cc.Vec3", x: 0, y: 0, z: 0 };
const size = (w, h) => ({ __type__: "cc.Size", width: w, height: h });
const fileId = () => Array.from({ length: 22 }, () => B64[Math.floor(Math.random() * B64.length)]).join("");

class PrefabBuilder {
  /**
   * @param {string} name prefab 名（= 根节点名 = 落盘文件名）
   */
  constructor(name) {
    this.name = name;
    this.objs = [null];
    this.nodeSlots = [];
    this.compSlots = [];
  }

  add(obj) {
    this.objs.push(obj);
    return this.objs.length - 1;
  }

  /** 裸节点（不带 UITransform）；父子关系自动接线 */
  node(name, parentId, opt = {}) {
    const id = this.add({
      __type__: "cc.Node",
      _name: name,
      _objFlags: 0,
      _parent: parentId === null ? null : { __id__: parentId },
      _children: [],
      _active: opt.active !== false,
      _components: [],
      _lpos: vec3(opt.x ?? 0, opt.y ?? 0),
      _lrot: QUAT,
      _lscale: SCALE,
      _layer: 33554432,
      _euler: EULER,
      _id: "",
      _prefab: null,
    });
    this.nodeSlots.push(id);
    if (parentId !== null) this.objs[parentId]._children.push({ __id__: id });
    return id;
  }

  /** 组件挂到节点上（`_components` 自动接线） */
  component(type, nodeId, extra = {}) {
    const id = this.add({
      __type__: type,
      _name: "",
      _objFlags: 0,
      __editorExtras__: {},
      node: { __id__: nodeId },
      _enabled: true,
      _id: "",
      ...extra,
      __prefab: null,
    });
    this.compSlots.push(id);
    this.objs[nodeId]._components.push({ __id__: id });
    return id;
  }

  /** 尺寸组件（anchor 默认 0.5/0.5，与 `UiHelper.createNode` 一致） */
  ui(nodeId, w, h, anchor = [0.5, 0.5]) {
    return this.component("cc.UITransform", nodeId, {
      _priority: 0,
      _contentSize: size(w, h),
      _anchorPoint: vec2(anchor[0], anchor[1]),
    });
  }

  /** 带 UITransform 的节点（容器 / 文本 / 色块的骨架） */
  group(name, parentId, opt = {}) {
    const id = this.node(name, parentId, opt);
    this.ui(id, opt.w ?? 0, opt.h ?? 0, opt.anchor);
    return id;
  }

  /** Graphics 壳（任何自绘组件都要它：FillRect / RoundRect / VectorPlate / ToneButton 都往这里画） */
  graphics(nodeId) {
    return this.component("cc.Graphics", nodeId, {
      _customMaterial: null,
      _srcBlendFactor: 2,
      _dstBlendFactor: 4,
      _color: color(255, 255, 255),
      _lineWidth: 1,
      _strokeColor: color(0, 0, 0),
      _lineJoin: 2,
      _lineCap: 0,
      _fillColor: color(255, 255, 255),
      _miterLimit: 10,
    });
  }

  /**
   * 文本节点（对齐/溢出口径与 `UiHelper.createLabel` 一致：默认 CLAMP + 不换行 + 行高 = 框高）
   *
   * @param opt.overflow 0=NONE 1=CLAMP 2=SHRINK 3=RESIZE_HEIGHT
   * @param opt.wrap 是否换行（RESIZE_HEIGHT 的段落必须 true）
   */
  label(name, parentId, opt = {}) {
    const id = this.group(name, parentId, { x: opt.x, y: opt.y, w: opt.w ?? 0, h: opt.h ?? 0, anchor: opt.anchor });
    const fontSize = opt.fontSize ?? 14;
    const overflow = opt.overflow ?? 1;
    // 行高口径跟 `UiHelper.createLabel` 一致（行高 = 框高）；按钮那种 overflow NONE 的
    // 自适应文字没有框，退回字号（否则单行文字会按框高撑出一个空的上下留白）
    const lineHeight = opt.lineHeight ?? (overflow === 0 ? fontSize : opt.h || fontSize);
    this.component("cc.Label", id, {
      _customMaterial: null,
      _srcBlendFactor: 2,
      _dstBlendFactor: 4,
      _color: opt.color ?? color(255, 255, 255),
      _string: opt.text ?? "",
      _horizontalAlign: opt.hAlign ?? 1,
      _verticalAlign: opt.vAlign ?? 1,
      _actualFontSize: fontSize,
      _fontSize: fontSize,
      _fontFamily: "Arial",
      _lineHeight: lineHeight,
      _overflow: overflow,
      _enableWrapText: opt.wrap === true,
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
      _shadowOffset: vec2(2, 2),
      _shadowBlur: 2,
    });
    return id;
  }

  /** 满色矩形（`FillRect` 组件载体：1px 分隔线 / 短金线 / 全屏遮罩都用它） */
  fillRect(name, parentId, opt = {}) {
    const id = this.group(name, parentId, opt);
    this.graphics(id);
    this.component(scriptType("ui/components/common/FillRect.ts.meta"), id, { fillColor: opt.fill });
    return id;
  }

  /** 圆点（`FillCircle` 组件载体） */
  fillCircle(name, parentId, opt = {}) {
    const id = this.group(name, parentId, opt);
    this.graphics(id);
    this.component(scriptType("ui/components/common/FillCircle.ts.meta"), id, { fillColor: opt.fill });
    return id;
  }

  /**
   * 圆角矩形（`RoundRect` 组件载体）
   *
   * `lineWidth: 0` = 只填充（死亡面板的底块 / 亮带）；`fill` 全透明 + `lineWidth > 0` = 只描边。
   * 组件的缺省 radius 是 6，这里显式写，免得与 `T.radius.r3` 脱钩。
   */
  roundRect(name, parentId, opt = {}) {
    const id = this.group(name, parentId, opt);
    this.graphics(id);
    this.component(scriptType("ui/components/common/RoundRect.ts.meta"), id, {
      fillColor: opt.fill,
      strokeColor: opt.stroke ?? color(0, 0, 0, 0),
      lineWidth: opt.lineWidth ?? 0,
      radius: opt.radius ?? 6,
    });
    return id;
  }

  /** 弹窗矢量底板（`VectorPlate` 组件载体；配色缺省取 configs 的 dialogFrame.panel） */
  vectorPlate(name, parentId, opt = {}) {
    const id = this.group(name, parentId, opt);
    this.graphics(id);
    this.component(scriptType("ui/components/common/VectorPlate.ts.meta"), id, {});
    return id;
  }

  /** 纵向 / 横向排列容器（`cc.Layout`；口径对齐 `UiHelper.applyFlexColStyle`） */
  layout(nodeId, opt = {}) {
    const vertical = opt.type !== "horizontal";
    return this.component("cc.Layout", nodeId, {
      _resizeMode: opt.resizeMode ?? 1,
      _layoutType: vertical ? 2 : 1,
      _cellSize: size(opt.cellWidth ?? 40, opt.cellHeight ?? 40),
      _startAxis: 0,
      _paddingLeft: opt.paddingLeft ?? 0,
      _paddingRight: opt.paddingRight ?? 0,
      _paddingTop: opt.paddingTop ?? 0,
      _paddingBottom: opt.paddingBottom ?? 0,
      _spacingX: opt.spacingX ?? 0,
      _spacingY: opt.spacingY ?? 0,
      _verticalDirection: 1,
      _horizontalDirection: vertical ? 0 : 1,
      _constraint: 0,
      _constraintNum: 2,
      _affectedByScale: false,
      // 3.8.7 存的是布尔（不是位掩码）：纵向容器不需要横向对齐（子件本来就在 x=0）
      _isAlign: opt.align === true,
    });
  }

  /**
   * 矢量底板按钮（`ToneButton` 组件载体，结构与 `ui/prefabs/lib/ToneButton.prefab` 一致）
   *
   * 外观由 `tone` 档位决定（`configs/layout/sizes.buttonTone`），圆角/线宽取组件缺省值
   * （= `buttonStyle`，与旧工厂 `createToneButton` 同源，**不在生成器里再抄一份数字**）。
   *
   * @returns `{ node, tone, label }` —— `node` 节点 id、`tone` 组件 id（Body 的 @property 引用它）、
   *          `label` 文案子件的 Label 组件 id
   */
  toneButton(name, parentId, opt = {}) {
    const w = opt.w ?? 123;
    const h = opt.h ?? 36;
    const node = this.node(name, parentId, { x: opt.x, y: opt.y });
    this.ui(node, w, h);
    this.graphics(node);
    this.component("cc.Button", node, {
      clickEvents: [],
      _interactable: true,
      _transition: 3,
      _normalColor: color(255, 255, 255),
      _hoverColor: color(232, 200, 135),
      _pressedColor: color(194, 146, 69),
      _disabledColor: color(110, 82, 40),
      _normalSprite: null,
      _hoverSprite: null,
      _pressedSprite: null,
      _disabledSprite: null,
      _duration: 0.1,
      _zoomScale: 1.05,
      _target: { __id__: node },
    });
    // 文案子件：overflow NONE（按文字自适应，与 ToneButton.prefab 一致）
    const labelId = this.label("ButtonLabel", node, {
      text: opt.text ?? "",
      fontSize: opt.fontSize ?? 14,
      w,
      h,
      overflow: 0,
      color: color(255, 255, 255),
    });
    const labelComp = this.objs[labelId]._components[1];
    const toneId = this.component(scriptType("ui/components/common/ToneButton.ts.meta"), node, {
      tone: opt.tone ?? "primary",
      fontSize: opt.fontSize ?? 14,
      label: { __id__: labelComp.__id__ },
    });
    return { node, tone: toneId, label: labelComp.__id__ };
  }

  /** 任意自定义组件（Body 组件 / 将来其它载体）；组件引用用 `{ __id__ }` 直接给 */
  custom(type, nodeId, extra = {}) {
    return this.component(type, nodeId, extra);
  }

  /** 收起：补 PrefabInfo / CompPrefabInfo、自检、落盘 */
  finish(outDir) {
    // #1426：data / PrefabInfo.root 必须指向无父 cc.Node，不能按 index 写死
    const rootIdx = this.objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    if (rootIdx < 1) throw new Error(`${this.name}: 找不到无父根节点`);
    // #1494：Cocos 编辑器按「数组里第一个 cc.Node」当根 —— 根必须排在最前
    const firstNode = this.objs.findIndex((o) => o && o.__type__ === "cc.Node");
    if (firstNode !== rootIdx) throw new Error(`${this.name}: 根节点不是第一个 cc.Node（首个 ${firstNode} / 根 ${rootIdx}）`);

    for (const nid of this.nodeSlots) {
      const pid = this.add({ __type__: "cc.PrefabInfo", root: { __id__: rootIdx }, asset: { __id__: 0 }, fileId: fileId(), instance: null, targetOverrides: null });
      this.objs[nid]._prefab = { __id__: pid };
    }
    for (const cid of this.compSlots) {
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
    objs.forEach((o, i) => {
      if (!o) return;
      for (const k of Object.keys(o)) {
        if (o[k] && typeof o[k] === "object" && "__id__" in o[k] && !valid(o[k])) errs.push(`${this.name} #${i}.${k} dangling`);
      }
      for (const k of ["_children", "_components"]) {
        if (Array.isArray(o[k])) o[k].forEach((r, j) => { if (!valid(r)) errs.push(`${this.name} #${i}.${k}[${j}] dangling`); });
      }
    });
    const nInfo = objs.filter((o) => o && o.__type__ === "cc.PrefabInfo").length;
    const cInfo = objs.filter((o) => o && o.__type__ === "cc.CompPrefabInfo").length;
    const nodes = objs.filter((o) => o && o.__type__ === "cc.Node").length;
    const comps = objs.filter((o) => o && !["cc.Prefab", "cc.Node", "cc.PrefabInfo", "cc.CompPrefabInfo"].includes(o.__type__)).length;
    if (nInfo !== nodes) errs.push(`${this.name}: PrefabInfo ${nInfo} != nodes ${nodes}`);
    if (cInfo !== comps) errs.push(`${this.name}: CompPrefabInfo ${cInfo} != comps ${comps}`);
    objs.forEach((o, i) => {
      if (o && o.__type__ !== "cc.Node" && o.node && objs[o.node.__id__] && !objs[o.node.__id__]._components.some((r) => r.__id__ === i)) {
        errs.push(`${this.name} #${i}(${o.__type__}) 未被宿主节点引用`);
      }
    });
    // 每条 Info 恰好一个宿主（#1391）
    const indegree = new Map();
    objs.forEach((o) => {
      if (!o) return;
      for (const k of ["_prefab", "__prefab"]) {
        if (o[k] && typeof o[k] === "object" && "__id__" in o[k]) indegree.set(o[k].__id__, (indegree.get(o[k].__id__) ?? 0) + 1);
      }
    });
    objs.forEach((o, i) => {
      if (o && (o.__type__ === "cc.PrefabInfo" || o.__type__ === "cc.CompPrefabInfo") && indegree.get(i) !== 1) {
        errs.push(`${this.name} #${i}(${o.__type__}) 宿主数 ${indegree.get(i) ?? 0} != 1`);
      }
    });
    if (errs.length) throw new Error(errs.join("\n"));

    const out = path.join(ASSETS, outDir ?? "ui/prefabs/dialogs", `${this.name}.prefab`);
    fs.writeFileSync(out, JSON.stringify(objs, null, 2) + "\n");
    return { path: out, objects: objs.length, root: rootIdx, nodes, components: comps };
  }
}

module.exports = { PrefabBuilder, compressUuid, metaOf, scriptType, color, vec2, vec3, size };
