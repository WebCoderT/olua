/**
 * 文字实例的断言辅助（#1676）
 *
 * 文字统一改成 `TextLabel.prefab` 的嵌套实例后，文案 / 字号 / 行高 / 颜色 / 对齐 / 尺寸 / 位置
 * 全在 `CCPropertyOverrideInfo` 里，宿主 prefab 里既没有 `cc.Label` 组件、也没有真实的
 * `_lpos` / `_contentSize`。单测若还按「找 cc.Label 组件、读 `label._fontSize`」写就会全线崩。
 *
 * `textView()` 把「实例的 stub 节点」读成一个**伪 Label 视图**（字段名与 `cc.Label` 对齐），
 * 缺项回退到 `TextLabel.prefab` 本体的默认值 —— 断言写法基本不用改形状，只换取值入口。
 *
 * ⚠️ 只用于单测 / 审计脚本；运行时不要用（运行时直接 `node.getComponent(Label)`）。
 */
const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "../..");
const TEXT_LABEL_META = path.join(PROJECT_ROOT, "assets/ui/features/base/TextLabel.prefab.meta");

/** `TextLabel.prefab` 的 uuid（实例的 `PrefabInfo.asset` 必须等于它） */
function textLabelUuid() {
  return JSON.parse(fs.readFileSync(TEXT_LABEL_META, "utf8")).uuid;
}

/** 读 `TextLabel.prefab` 本体里 Label 的字段，作为「缺省值」 */
function textLabelDefaults() {
  const objs = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, "assets/ui/features/base/TextLabel.prefab"), "utf8"));
  const label = objs.find((o) => o && o.__type__ === "cc.Label");
  const ui = objs.find((o) => o && o.__type__ === "cc.UITransform");
  const node = objs.find((o) => o && o.__type__ === "cc.Node");
  return {
    _string: label._string,
    _fontSize: label._fontSize,
    _lineHeight: label._lineHeight,
    _color: label._color,
    _font: label._font,
    _horizontalAlign: label._horizontalAlign,
    _verticalAlign: label._verticalAlign,
    _overflow: label._overflow,
    _enableWrapText: label._enableWrapText,
    _isBold: label._isBold,
    contentSize: ui._contentSize,
    anchorPoint: ui._anchorPoint,
    lpos: node._lpos,
    active: node._active,
  };
}

/** 该节点是不是 `TextLabel.prefab` 的实例根（stub） */
function isTextNode(objs, node) {
  const info = node && node._prefab ? objs[node._prefab.__id__] : null;
  if (!info || !info.instance) return false;
  return (info.asset || {}).__uuid__ === textLabelUuid();
}

/**
 * 把 stub 节点读成伪 Label 视图
 *
 * @returns `{ string, fontSize, lineHeight, color, hAlign, vAlign, overflow, wrap, bold,
 *             contentSize, anchorPoint, lpos, active, overrides }`；不是文字实例时返回 null
 */
function textView(objs, node) {
  if (!isTextNode(objs, node)) return null;
  const info = objs[node._prefab.__id__];
  const inst = objs[info.instance.__id__];
  const d = textLabelDefaults();
  const map = new Map();
  for (const ref of inst.propertyOverrides ?? []) {
    const ov = objs[ref.__id__];
    if (ov) map.set(JSON.stringify(ov.propertyPath), ov.value);
  }
  const ov = (k) => (map.has(JSON.stringify([k])) ? map.get(JSON.stringify([k])) : undefined);
  return {
    string: ov("_string") ?? d._string,
    fontSize: ov("_fontSize") ?? d._fontSize,
    lineHeight: ov("_lineHeight") ?? d._lineHeight,
    color: ov("_color") ?? d._color,
    hAlign: ov("_horizontalAlign") ?? d._horizontalAlign,
    vAlign: ov("_verticalAlign") ?? d._verticalAlign,
    overflow: ov("_overflow") ?? d._overflow,
    wrap: ov("_enableWrapText") ?? d._enableWrapText,
    bold: ov("_isBold") ?? d._isBold,
    contentSize: ov("_contentSize") ?? d.contentSize,
    anchorPoint: ov("_anchorPoint") ?? d.anchorPoint,
    lpos: ov("_lpos") ?? d.lpos,
    active: ov("_active") ?? d.active,
    /** 原始 override 条数（审计用：太多说明该往本体收） */
    overrideCount: (inst.propertyOverrides ?? []).length,
    /** 实例指向的目标 prefab uuid */
    assetUuid: (info.asset || {}).__uuid__,
  };
}

/**
 * 把 prefab 里的文字实例**展开成实体节点 + UITransform + Label**（#1676）
 *
 * 单测过去一律「按节点名找节点、读 `_lpos` / `_contentSize`、找 `cc.Label` 读 `_fontSize`」。
 * 文字改成嵌套实例后这些字段全在 override 里，若不展开，8 份 prefab 单测的几百条断言
 * 都得改成「去 override 里翻」—— 改的是断言写法，测的东西没变，很容易在改写中放松标准。
 *
 * 所以这里做**运行时那件事**：把 stub 原地换成实体节点（值来自 override，缺项回退本体默认），
 * 组件追加到数组末尾。索引不变 → `byName` / `compOf` / `sizeOf` / `indexOf` 全部照旧。
 *
 * 它不是「造数据」：读的就是盘上 override 的真实值。override 少了 / 写错了，展开出来的视图
 * 就是错的，断言照样红。另外 `__textInstanceOf` 标记了来源 uuid，结构类断言可以据此确认
 * 「这确实是一枚 `TextLabel` 实例」。
 *
 * ⚠️ 只有单测 / 审计用。扁平化之后 stub 的 `_prefab` 没了，**不能再拿它做实例结构断言**
 * （要查结构就用原始数组）。
 */
function flattenText(input) {
  // 兼容两种调用：传文件内容字符串（单测里 `read(...)` 直接给）或已解析的数组
  const objs = typeof input === "string" ? JSON.parse(input) : input;
  const out = objs.slice();
  const uuid = textLabelUuid();
  const d = textLabelDefaults();
  for (let i = 0; i < out.length; i += 1) {
    const node = out[i];
    if (!node || node.__type__ !== "cc.Node") continue;
    const info = node._prefab ? out[node._prefab.__id__] : null;
    if (!info || !info.instance || (info.asset || {}).__uuid__ !== uuid) continue;
    const inst = out[info.instance.__id__];
    const map = new Map();
    for (const ref of inst.propertyOverrides ?? []) {
      const ov = out[ref.__id__];
      if (ov) map.set(JSON.stringify(ov.propertyPath), ov.value);
    }
    const ov = (k) => map.get(JSON.stringify([k]));
    const fontSize = ov("_fontSize") ?? d._fontSize;

    const uiIdx =
      out.push({
        __type__: "cc.UITransform",
        _name: "",
        _objFlags: 0,
        node: { __id__: i },
        _enabled: true,
        _priority: 0,
        _contentSize: ov("_contentSize") ?? d.contentSize,
        _anchorPoint: ov("_anchorPoint") ?? d.anchorPoint,
        _id: "",
        __prefab: null,
        /** 展开产物（结构类断言据此跳过：它的 CompPrefabInfo 在 TextLabel.prefab 里） */
        __textInstanceOf: uuid,
      }) - 1;
    const labelIdx =
      out.push({
        __type__: "cc.Label",
        _name: "",
        _objFlags: 0,
        node: { __id__: i },
        _enabled: true,
        _srcBlendFactor: 2,
        _dstBlendFactor: 4,
        _color: ov("_color") ?? d._color,
        _sharedMaterial: null,
        _useOriginalSize: true,
        _string: ov("_string") ?? d._string,
        _horizontalAlign: ov("_horizontalAlign") ?? d._horizontalAlign,
        _verticalAlign: ov("_verticalAlign") ?? d._verticalAlign,
        _actualFontSize: fontSize,
        _fontSize: fontSize,
        _fontFamily: "Arial",
        _lineHeight: ov("_lineHeight") ?? d._lineHeight,
        _overflow: ov("_overflow") ?? d._overflow,
        _enableWrapText: ov("_enableWrapText") ?? d._enableWrapText,
        _font: d._font,
        _isSystemFontUsed: false,
        _isItalic: false,
        _isBold: ov("_isBold") ?? d._isBold,
        _isUnderline: false,
        _cacheMode: 0,
        _id: "",
        _spacingX: ov("_spacingX") ?? 0,
        // 描边 / 阴影（`label()` 时代建完再改的字段，现在走 override）
        _enableOutline: ov("_enableOutline") ?? false,
        _outlineColor: ov("_outlineColor") ?? { __type__: "cc.Color", r: 0, g: 0, b: 0, a: 255 },
        _outlineWidth: ov("_outlineWidth") ?? 2,
        __prefab: null,
        /** 展开产物（结构类断言据此跳过） */
        __textInstanceOf: uuid,
      }) - 1;

    out[i] = {
      __type__: "cc.Node",
      _name: ov("_name") ?? node._name ?? "",
      _objFlags: 0,
      _parent: node._parent,
      _children: node._children ?? [],
      _active: ov("_active") ?? d.active,
      _components: [{ __id__: uiIdx }, { __id__: labelIdx }],
      _lpos: ov("_lpos") ?? d.lpos,
      _lrot: { __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 },
      _lscale: { __type__: "cc.Vec3", x: 1, y: 1, z: 1 },
      _layer: 33554432,
      _euler: { __type__: "cc.Vec3", x: 0, y: 0, z: 0 },
      _id: "",
      /** 展开前的来源：`TextLabel.prefab` 的 uuid（结构类断言可据此确认这是文字实例） */
      __textInstanceOf: uuid,
    };
  }
  return out;
}

module.exports = { textView, isTextNode, textLabelUuid, textLabelDefaults, flattenText };
