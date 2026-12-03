// #1490 小地图弹窗本体 prefab 生成器（预览图 + 三层绘制层 + 提示行）
// 复用 #1422 PrefabBuilder 模板；#1426 教训：data / PrefabInfo.root 必须指向「无父 cc.Node」真实 id
//
// 用法：node client/tools/gen-map-preview-prefab.cjs（在仓库任意目录跑都行，路径按脚本位置解析）
const fs = require("fs");
const { convertTextNodes } = require("./lib/text-instance-convert.cjs");
const { appendPrefabInstance, shellOverrides, scriptType } = require("./lib/prefab-builder.cjs");
const { addSpriteSlot } = require("./lib/lib-parts.cjs");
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
const uuidOf = (rel) => compressUuid(JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8")).uuid);
const BODY = uuidOf("ui/components/dialogs/MapPreviewBody.ts.meta");
const TONE_BUTTON_COMP = scriptType("ui/components/common/ToneButton.ts.meta");
/** 说明行行首小圆 i 的素材（`resources/ui/icon/icon-info.png`，运行时也按同一路径取帧） */
const ICON_INFO_UUID = JSON.parse(fs.readFileSync(path.join(ASSETS, "resources/ui/icon/icon-info.png.meta"), "utf8")).uuid;

const vec3 = (x, y) => ({ __type__: "cc.Vec3", x, y, z: 0 });
const quat = { __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 };
const scale = { __type__: "cc.Vec3", x: 1, y: 1, z: 1 };
const euler = { __type__: "cc.Vec3", x: 0, y: 0, z: 0 };
const anchor = { __type__: "cc.Vec2", x: 0.5, y: 0.5 };
const white = { __type__: "cc.Color", r: 255, g: 255, b: 255, a: 255 };
const color = (r, g, b, a = 255) => ({ __type__: "cc.Color", r, g, b, a });
const size = (w, h) => ({ __type__: "cc.Size", width: w, height: h });
const fileId = () => Array.from({ length: 22 }, () => B64[Math.floor(Math.random() * B64.length)]).join("");

class PrefabBuilder {
  constructor(name) {
    this.name = name;
    this.objs = [null];
    this.nodePrefabSlots = [];
    this.compPrefabSlots = [];
    this.nestedRoots = []; // #1717：嵌套真壳实例占位节点
  }
  add(o) { this.objs.push(o); return this.objs.length - 1; }
  instance(parentId, opt) { return appendPrefabInstance(this, parentId, opt); }
  node(name, parentId, children, components, x = 0, y = 0) {
    const id = this.add({
      __type__: "cc.Node", _name: name, _objFlags: 0,
      _parent: parentId === null ? null : { __id__: parentId },
      _children: children.map((c) => ({ __id__: c })),
      _active: true,
      _components: components.map((c) => ({ __id__: c })),
      _lpos: vec3(x, y), _lrot: quat, _lscale: scale, _layer: 33554432, _euler: euler, _id: "", _prefab: null,
    });
    this.nodePrefabSlots.push(id);
    return id;
  }
  uiTransform(w, h, nodeId, a = anchor) {
    const id = this.add({ __type__: "cc.UITransform", _name: "", _objFlags: 0, node: { __id__: nodeId }, _enabled: true, _priority: 0, _contentSize: size(w, h), _anchorPoint: a, _id: "", __prefab: null });
    this.compPrefabSlots.push(id);
    return id;
  }
  sprite(nodeId, w, h, tint = white) {
    const id = this.add({
      __type__: "cc.Sprite", _name: "", _objFlags: 0, node: { __id__: nodeId }, _enabled: true,
      __editorExtras__: {}, _customMaterial: null, _srcBlendFactor: 2, _dstBlendFactor: 4, _color: tint,
      _spriteFrame: null, _type: 0, _fillType: 0, _sizeMode: 0,
      _fillCenter: { __type__: "cc.Vec2", x: 0, y: 0 }, _fillStart: 0, _fillRange: 0,
      _isTrimmedMode: true, _useGrayscale: false, _atlas: null, _id: "", __prefab: null,
    });
    this.compPrefabSlots.push(id);
    return id;
  }
  graphics(nodeId) {
    const id = this.add({
      __type__: "cc.Graphics", _name: "", _objFlags: 0, __editorExtras__: {}, node: { __id__: nodeId }, _enabled: true,
      __prefab: null, _customMaterial: null, _srcBlendFactor: 2, _dstBlendFactor: 4, _color: white,
      _lineWidth: 1, _strokeColor: color(0, 0, 0), _lineJoin: 2, _lineCap: 0, _fillColor: white, _miterLimit: 10, _id: "",
    });
    this.compPrefabSlots.push(id);
    return id;
  }
  label(nodeId, text, fontSize, lineHeight, hAlign = 2, vAlign = 1, tint = white) {
    const id = this.add({
      __type__: "cc.Label", _name: "", _objFlags: 0, node: { __id__: nodeId }, _enabled: true,
      __editorExtras__: {}, _customMaterial: null, _srcBlendFactor: 2, _dstBlendFactor: 4, _color: tint,
      _string: text, _horizontalAlign: hAlign, _verticalAlign: vAlign,
      _actualFontSize: fontSize, _fontSize: fontSize, _fontFamily: "Arial", _lineHeight: lineHeight,
      _overflow: 0, _enableWrapText: false, _font: null, _isSystemFontUsed: true,
      _spacingX: 0, _isItalic: false, _isBold: false, _isUnderline: false, _underlineHeight: 2,
      _cacheMode: 0, _enableOutline: false,
      _outlineColor: color(0, 0, 0), _outlineWidth: 2,
      _enableShadow: false, _shadowColor: color(0, 0, 0),
      _shadowOffset: { __type__: "cc.Vec2", x: 2, y: 2 }, _shadowBlur: 2, _id: "", __prefab: null,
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
    if (rootIdx < 1) { console.log("ERROR: 找不到无父根节点"); process.exit(1); }
    for (const nid of this.nodePrefabSlots) {
      const info = { __type__: "cc.PrefabInfo", root: { __id__: rootIdx }, asset: { __id__: 0 }, fileId: fileId(), instance: null, targetOverrides: null };
      // #1717：根节点的 PrefabInfo 要列出嵌进来的实例（引擎只从根那份展开，#1686）
      if (nid === rootIdx && this.nestedRoots.length) {
        info.nestedPrefabInstanceRoots = this.nestedRoots.map((id) => ({ __id__: id }));
      }
      const pid = this.add(info);
      this.objs[nid]._prefab = { __id__: pid };
    }
    for (const cid of this.compPrefabSlots) {
      const pid = this.add({ __type__: "cc.CompPrefabInfo", fileId: fileId() });
      this.objs[cid].__prefab = { __id__: pid };
    }
    this.objs[0] = { __type__: "cc.Prefab", _name: this.name, _objFlags: 0, _native: "", data: { __id__: rootIdx }, optimizationPolicy: 0, asyncLoadAssets: false, persistent: false, __editorExtras__: {} };
    // #1676：裸 `cc.Label` 节点就地换成 `TextLabel.prefab` 实例（值逐项搬进 override）
    convertTextNodes(this.objs, { label: this.name });
    const objs = this.objs;
    const errs = [];
    const valid = (ref) => ref && Number.isInteger(ref.__id__) && ref.__id__ >= 0 && ref.__id__ < objs.length;
    const refKeys = [
      "_prefab", "__prefab", "node", "_parent", "_target",
      "viewport", "preview", "previewSpriteNode", "routeLayer", "dotsLayer", "markerLayer",
      "hintNode", "hintIconNode", "hintLabelNode", "worldMapButton",
    ];
    objs.forEach((o, i) => {
      if (!o) return;
      for (const k of refKeys) if (o[k] && !valid(o[k])) errs.push(`${this.name} #${i}.${k} dangling`);
      for (const k of ["_children", "_components"]) {
        if (Array.isArray(o[k])) o[k].forEach((r, j) => { if (!valid(r)) errs.push(`${this.name} #${i}.${k}[${j}] dangling`); });
      }
    });
    const nInfo = objs.filter((o) => o && o.__type__ === "cc.PrefabInfo").length;
    const cInfo = objs.filter((o) => o && o.__type__ === "cc.CompPrefabInfo").length;
    const nodes = objs.filter((o) => o && o.__type__ === "cc.Node").length;
    // 「组件」= 挂在节点上的对象（有 `node` 字段）。按类型排除会漏掉嵌套实例的
    // `cc.PrefabInstance` / `cc.TargetInfo` / `CCPropertyOverrideInfo`（它们不挂节点）
    const comps = objs.filter((o) => o && o.node).length;
    if (nInfo !== nodes) errs.push(`${this.name} PrefabInfo ${nInfo} != nodes ${nodes}`);
    if (cInfo !== comps) errs.push(`${this.name} CompPrefabInfo ${cInfo} != comps ${comps}`);
    objs.forEach((o, i) => {
      if (o && o.__type__ !== "cc.Node" && o.node && objs[o.node.__id__] && objs[o.node.__id__]._components && !objs[o.node.__id__]._components.some((r) => r.__id__ === i)) {
        errs.push(`${this.name} #${i}(${o.__type__}) 未被宿主节点引用`);
      }
    });
    if (errs.length) { errs.forEach((e) => console.log("ERROR:", e)); process.exit(1); }
    fs.writeFileSync(path.join(BASE, `prefabs/dialogs/${this.name}.prefab`), JSON.stringify(objs, null, 2) + "\n");
    console.log("written", this.name, objs.length, "objects, self-check OK, root", rootIdx);
  }
}

// ── MapPreviewDialog：本体（预览图 + 三层 + 提示行） ──
// 弹窗外壳（底板 / 眉题 / 标题 / 关闭键）与页脚不在这里：外壳由 DialogFrame prefab 承载（页脚是它的 Foot 子树，#1669）。
{
  // 稿 19-map：弹窗 600×360，地图画布 558×266 贴头部（headDrag 56）下沿
  // @(0,-9)，提示行在画布下方一行 @(0,-158)，世界地图按钮与其同线靠右
  const MAX_W = 558;
  const MAX_H = 266;
  const b = new PrefabBuilder("MapPreviewDialog");

  // 根节点**先建**：仓库里其它 prefab 的根都是数组里第一个 cc.Node，
  // 而 Cocos 编辑器按「第一个节点」当根 —— 根排最后时它会把第一个子节点
  // （`map_preview`）改名成 prefab 名 `MapPreviewDialog`（#1494 实测两次，
  // 每次开 prefab 保存都会把工作区弄脏、prefab 结构守点假红）
  const root = b.node("MapPreviewDialog", null, [], [], 0, 0);
  const rootUt = b.uiTransform(600, 360, root);

  // 裁剪视口（#1506）：固定尺寸，放大后的图溢出这里被 Mask 裁掉，不会盖到标题栏/页脚。
  // Mask 不进 prefab（同 SmallMap：「不猜引擎的 Mask 默认类型枚举」），由 MapPreviewBody.ensureClip 运行时补挂
  const viewport = b.node("map_viewport", root, [], [], 0, -9);
  const viewportUt = b.uiTransform(MAX_W, MAX_H, viewport);
  b.objs[viewport]._components = [{ __id__: viewportUt }];

  // 预览图（Sprite，CUSTOM 尺寸；实际尺寸由组件按图比例算；缩放/平移改它的 scale / position）
  // #1807：preview 的 _parent 指向 viewport 只是单向引用，必须同时写进 viewport._children，
  // 否则它是游离节点 —— Cocos 按 _children 遍历渲染，整块预览图（含贴图与三层）根本不显示。
  // #1795 改 SpriteSlot 实例时漏了这一行，地图全白。
  const preview = b.node("map_preview", viewport, [], [], 0, 0);
  const previewUt = b.uiTransform(MAX_W, MAX_H, preview);
  const previewSpriteNode = addSpriteSlot(b, preview, { name: "map_preview_sprite", x: 0, y: 0, w: MAX_W, h: MAX_H, index: 0 });
  b.objs[preview]._components = [{ __id__: previewUt }];
  b.objs[viewport]._children = [{ __id__: preview }];

  // 三层：路线（最下）→ 点位 → 静态标记（最上）
  const route = b.node("small_map_route", preview, [], [], 0, 0);
  const routeUt = b.uiTransform(MAX_W, MAX_H, route);
  const routeGfx = b.graphics(route);
  b.objs[route]._components = [{ __id__: routeUt }, { __id__: routeGfx }];

  const dots = b.node("small_map_dots", preview, [], [], 0, 0);
  const dotsUt = b.uiTransform(MAX_W, MAX_H, dots);
  const dotsGfx = b.graphics(dots);
  b.objs[dots]._components = [{ __id__: dotsUt }, { __id__: dotsGfx }];

  // 静态标记层：NPC 白点画在本层 Graphics 上，名称是运行期加的 Label 子节点
  const markers = b.node("small_map_markers", preview, [], [], 0, 0);
  const markersUt = b.uiTransform(MAX_W, MAX_H, markers);
  const markersGfx = b.graphics(markers);
  b.objs[markers]._components = [{ __id__: markersUt }, { __id__: markersGfx }];

  b.objs[preview]._children = [{ __id__: previewSpriteNode }, { __id__: route }, { __id__: dots }, { __id__: markers }];

  // 提示行（稿 19-map 的 `.notice-row`：画布**下沿紧贴**的一行「小圆 i + 说明文字」，左对齐）
  // 容器只负责定位；图标是一枚 SpriteSlot 实例（素材烘在 override 里，编辑器可见），
  // 文字是 TextLabel 实例（convertTextNodes 在 finish 前换掉）。两者都挂在容器下。
  // 稿实测：icon 左缘 = 画布左缘 -279，15 宽 → 右缘 -264，gap 6（--sp-3）→ 文字左缘 -258；
  // 文字框右缘让开世界地图按钮（左缘 192）留 8 → 宽 442、中心 -37。
  // 画布底 -142 = 提示行顶（inset 0），行高 17 → 中心 -150.5。
  const hint = b.node("map_preview_hint", root, [], [], 0, -150.5);
  const hintUt = b.uiTransform(558, 17, hint);
  const hintIcon = addSpriteSlot(b, hint, {
    name: "map_preview_hint_icon",
    x: -271.5, y: 0, w: 15, h: 15,
    frame: { __uuid__: `${ICON_INFO_UUID}@f9941`, __expectedType__: "cc.SpriteFrame" },
    color: color(194, 146, 69),
  });
  const hintLabelNode = b.node("map_preview_hint_label", hint, [], [], -37, 0);
  const hintLabelUt = b.uiTransform(442, 17, hintLabelNode);
  const hintLabel = b.label(hintLabelNode, "左键 点击自动寻路 · 右键 点击直接传送", 11, 13, 0, 1, color(237, 226, 204, 148));
  b.objs[hintLabelNode]._components = [{ __id__: hintLabelUt }, { __id__: hintLabel }];
  b.objs[hint]._components = [{ __id__: hintUt }];
  b.objs[hint]._children = [{ __id__: hintIcon }, { __id__: hintLabelNode }];

  // 「世界地图」入口（#1845）：弹窗右下角一枚 ToneButton 嵌套实例（外观/文案/摆位全在 prefab，
  // 与弹窗里其它静态按钮同一套 lib 件——不照着画第二份）。运行时 MapPreviewDialog 只接线：
  // onTap → SmallMap 传入的 openWorldMapDialog 回调（M 键同一条路）。
  // 摆位：与提示行**顶边对齐**（画布底 -142 = 按钮顶 → 中心 -155，26 高），右缘贴内容右缘 280
  // （600/2 - 20）：x = 280 - 88/2 = 236；字号 12 与提示行同档小字。
  const worldButton = appendPrefabInstance(b, root, {
    rel: "ui/prefabs/lib/ToneButton.prefab",
    name: "map_world_button",
    overrides: [
      { node: "ToneButton", path: ["_name"], value: "map_world_button" },
      { node: "ToneButton", path: ["_lpos"], value: vec3(236, -155) },
      { comp: "ToneButton|cc.UITransform", path: ["_contentSize"], value: size(88, 26) },
      { comp: `ToneButton|${TONE_BUTTON_COMP}`, path: ["tone"], value: "normal" },
      { comp: `ToneButton|${TONE_BUTTON_COMP}`, path: ["fontSize"], value: 12 },
      { comp: `ToneButton|${TONE_BUTTON_COMP}`, path: ["text"], value: "世界地图" },
    ],
  });

  // 本体组件
  const body = b.custom(BODY, root, {
    viewport: null, preview: null, previewSpriteNode: null, routeLayer: null, dotsLayer: null, markerLayer: null,
    hintNode: null, hintIconNode: null, hintLabelNode: null, worldMapButton: null,
    previewY: -9, previewMaxWidth: MAX_W, previewMaxHeight: MAX_H,
    hintInset: 8, hintWidth: 558, hintHeight: 17, hintFontSize: 11,
    zoomMin: 1, zoomMax: 4, zoomStep: 0.15,
  });

  b.objs[root]._children = [{ __id__: viewport }, { __id__: hint }, { __id__: worldButton }];
  // #1717 编辑时可见真壳：root 的 children 在上方整段覆盖，故在此处插入并置首位（底板垫底）
  appendPrefabInstance(b, root, {
    rel: "ui/prefabs/dialogs/DialogFrame.prefab",
    name: "dialog_frame",
    index: 0,
    overrides: shellOverrides(600, 360, "小地图", "MAP · V"),
  });
  b.objs[root]._components = [{ __id__: rootUt }, { __id__: body }];
  b.objs[body].viewport = { __id__: viewport };
  b.objs[body].preview = { __id__: preview };
  b.objs[body].previewSpriteNode = { __id__: previewSpriteNode };
  b.objs[body].routeLayer = { __id__: routeGfx };
  b.objs[body].dotsLayer = { __id__: dotsGfx };
  b.objs[body].markerLayer = { __id__: markers };
  b.objs[body].hintNode = { __id__: hint };
  b.objs[body].hintIconNode = { __id__: hintIcon };
  b.objs[body].hintLabelNode = { __id__: hintLabelNode };
  b.objs[body].worldMapButton = { __id__: worldButton };
  b.finish();
}
console.log("ALL OK");
