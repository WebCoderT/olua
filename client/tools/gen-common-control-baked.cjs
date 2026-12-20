#!/usr/bin/env node
/**
 * 通用控件静态几何烘焙生成器（#2283）
 *
 * `ui/components/common/` 下仍被业务调用的控件，把圆角底板 / 描边 / 圆点 / 竖线 / 玻璃面板 /
 * 弹窗矢量底等**静态几何**烘成 prefab 里的静态 `cc.Sprite` 子件：PNG 掩码 + `_color` 着色，
 * 绘制指令不再依赖运行时 `Graphics`。组件退化为 View：只写动态文本、切 active、绑事件。
 * 状态色（选中 / 危险 / hover / 关系 / 血量类数据色）走白掩码 + 数据着色，见各 View 注释。
 *
 * 幂等：形状 PNG 内容 hash → 文件名 / uuid；已烘组件写 `__bakedCommon: true`，重跑跳过。
 * 写盘前 CRLF→LF 规范化，`node gen-common-control-baked.cjs` 连跑两次 hash 一致。
 *
 * 用法：node client/tools/gen-common-control-baked.cjs
 */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { scriptType, color, vec2, vec3, size } = require("./lib/prefab-builder.cjs");
const patch = require("./lib/prefab-patch.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const SHAPE_REL = "resources/ui/shapes";
const SHAPE_DIR = path.join(ASSETS, SHAPE_REL);

/** 与 configs/tokens.ts 同源（生成器不能 require TS，颜色在此逐值镜像；test-token-parity 守两边一致） */
const T = {
  surface: {
    1: [18, 12, 7, 255], 2: [25, 18, 9, 255], 3: [34, 26, 17, 255],
    4: [44, 33, 22, 255], 5: [55, 42, 28, 255], panelDeep: [21, 15, 8, 255],
    glass: [25, 18, 9, 219], input: [0, 0, 0, 87], sunken: [14, 9, 5, 140],
  },
  line: { 1: [194, 146, 69, 36], 2: [194, 146, 69, 66], 3: [194, 146, 69, 122], 4: [232, 200, 135, 199] },
  gold: { 2: [140, 106, 51, 255], 3: [194, 146, 69, 255], 4: [232, 200, 135, 255], 5: [247, 233, 198, 255] },
  ember: { 2: [198, 58, 32, 255], 3: [224, 86, 47, 255], 4: [255, 138, 98, 255], border: [232, 115, 77, 255] },
  text: { 1: [237, 226, 204, 255], 2: [237, 226, 204, 204], 3: [237, 226, 204, 148], 4: [237, 226, 204, 87], onGold: [26, 18, 6, 255], onEmber: [255, 246, 232, 255] },
  jade: [111, 191, 142, 255],
  overlay: { highlight: [255, 255, 255, 46], emberHover: [198, 58, 32, 46] },
  radius: { r1: 2, r2: 4, r3: 6, rPill: 999 },
  border: { width: 1, rivet: 9 },
  badge: {
    default: { fill: [0, 0, 0, 128], border: [194, 146, 69, 66] },
    gold: { fill: [194, 146, 69, 255], border: [232, 200, 135, 255] },
    jade: { fill: [111, 191, 142, 51], border: [111, 191, 142, 153] },
    ember: { fill: [198, 58, 32, 61], border: [224, 86, 47, 153] },
    amber: { fill: [217, 162, 39, 46], border: [217, 162, 39, 140] },
    muted: { fill: [0, 0, 0, 102], border: [194, 146, 69, 36] },
  },
};
const WHITE = [255, 255, 255, 255];

/** Cocos 色对象 → [r,g,b,a]；缺省给回退值 */
function cval(v, fallback) {
  if (Array.isArray(v)) return v;
  if (v && typeof v.r === "number") return [v.r, v.g, v.b, v.a ?? 255];
  return Array.isArray(fallback) ? fallback : [fallback ?? 0, fallback ?? 0, fallback ?? 0, 255];
}
function cocosColor(c) { return color(c[0], c[1], c[2], c[3] ?? 255); }
function sizeOf(objs, nodeId) {
  const n = objs[nodeId];
  const ut = objs.find((o) => o && o.__type__ === "cc.UITransform" && o.node?.__id__ === nodeId);
  const s = ut?._contentSize;
  return { w: Math.max(0, Math.round(s?.width ?? n?._contentSize?.width ?? 0)), h: Math.max(0, Math.round(s?.height ?? n?._contentSize?.height ?? 0)) };
}
function compOf(objs, nodeId, type) {
  return objs.findIndex((o) => o && o.__type__ === type && o.node?.__id__ === nodeId);
}

// ── PNG 编码（RGBA8，无第三方依赖） ────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** 4x 超采样覆盖率：roundRect / rect / circle / ellipse 共用一个 SDF 口径 */
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function cover(kind, px, py, g) {
  const hw = g.w / 2, hh = g.h / 2;
  const dx = Math.abs(px - (g.cx ?? 0)), dy = Math.abs(py - (g.cy ?? 0));
  let d;
  if (kind === "rect") d = Math.max(dx - hw, dy - hh);
  else if (kind === "circle") d = Math.hypot(px - (g.cx ?? 0), py - (g.cy ?? 0)) - g.r;
  else if (kind === "ellipse") {
    const rx = g.rx || 1, ry = g.ry || 1;
    d = (Math.hypot((px - (g.cx ?? 0)) / rx, (py - (g.cy ?? 0)) / ry) - 1) * Math.min(rx, ry);
  } else {
    const r = clamp(g.r ?? 0, 0, Math.min(hw, hh));
    const bx = hw - r, by = hh - r;
    d = Math.hypot(Math.max(dx - bx, 0), Math.max(dy - by, 0)) + Math.min(Math.max(dx - bx, dy - by), 0) - r;
  }
  return clamp(0.5 - d, 0, 1);
}
function raster(layers, w, h) {
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (const l of layers) {
        let cov = 0;
        for (let sy = 0; sy < 2; sy++) for (let sx = 0; sx < 2; sx++) cov += cover(l.kind, x + 0.25 + sx * 0.5 - w / 2, h / 2 - y - 0.25 - sy * 0.5, l);
        cov /= 4;
        if (l.kind === "ring") {
          const inner = { ...l, w: l.w - 2 * l.lineWidth, h: l.h - 2 * l.lineWidth, r: Math.max(0, (l.r ?? 0) - l.lineWidth) };
          let ic = 0;
          for (let sy = 0; sy < 2; sy++) for (let sx = 0; sx < 2; sx++) ic += cover("round", x + 0.25 + sx * 0.5 - w / 2, h / 2 - y - 0.25 - sy * 0.5, inner);
          cov = Math.max(0, cov - ic / 4);
          l.kind = "round";
        }
        let col = l.color;
        if (l.gradient) {
          const t = clamp((h / 2 - (y + 0.5)) / h, 0, 1);
          const stops = l.gradient;
          let i = 1;
          while (i < stops.length - 1 && stops[i].t < t) i++;
          const lo = stops[i - 1], hi = stops[i];
          const k = clamp((t - lo.t) / Math.max(1e-6, hi.t - lo.t), 0, 1);
          col = lo.color.map((v, j) => Math.round(v + (hi.color[j] - v) * k));
        }
        const la = cov * (col[3] / 255);
        r = col[0] * la + r * (1 - la);
        g = col[1] * la + g * (1 - la);
        b = col[2] * la + b * (1 - la);
        a = 255 * la + a * (1 - la);
      }
      const i = (y * w + x) * 4;
      rgba[i] = Math.round(a > 0 ? r / (a / 255) : 0);
      rgba[i + 1] = Math.round(a > 0 ? g / (a / 255) : 0);
      rgba[i + 2] = Math.round(a > 0 ? b / (a / 255) : 0);
      rgba[i + 3] = Math.round(a);
    }
  }
  return rgba;
}

/** 写形状资源（内容 hash 决定文件名 / uuid，重复写覆盖但字节一致） */
const shapeCache = new Map();
function writeShape(spec) {
  const key = JSON.stringify(spec);
  if (shapeCache.has(key)) return shapeCache.get(key);
  const { w, h, layers, mask = false, slice = 0 } = spec;
  const border = typeof slice === "number"
    ? { left: slice, right: slice, top: slice, bottom: slice }
    : { left: 0, right: 0, top: 0, bottom: 0, ...slice };
  const pixels = raster(layers.map((l) => ({ ...l, color: mask ? WHITE : l.color })), w, h);
  const png = encodePng(w, h, pixels);
  const crypto = require("crypto");
  // 九宫格 border 只写 meta、不改 PNG 像素；digest 必须把 slice 一起算进去，否则边框变化会复用旧 meta。
  const digest = crypto.createHash("sha256").update(png).update(JSON.stringify(spec)).digest("hex");
  const name = `shape_${digest.slice(0, 16)}`;
  const uuid = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
  fs.mkdirSync(SHAPE_DIR, { recursive: true });
  const pngFile = path.join(SHAPE_DIR, `${name}.png`);
  if (!fs.existsSync(pngFile)) fs.writeFileSync(pngFile, png);
  const meta = {
    ver: "1.0.27", importer: "image", imported: true, uuid,
    files: [".json", ".png"],
    subMetas: {
      "6c48a": {
        importer: "texture", uuid: `${uuid}@6c48a`, displayName: name, id: "6c48a", name: "texture",
        userData: {
          wrapModeS: "clamp-to-edge", wrapModeT: "clamp-to-edge", imageUuidOrDatabaseUri: uuid, isUuid: true,
          visible: false, minfilter: "linear", magfilter: "linear", mipfilter: "none", anisotropy: 0,
        },
        ver: "1.0.22", imported: true, files: [".json"], subMetas: {},
      },
      f9941: {
        importer: "sprite-frame", uuid: `${uuid}@f9941`, displayName: name, id: "f9941", name: "spriteFrame",
        userData: {
          trimThreshold: 1, rotated: false, offsetX: 0, offsetY: 0, trimX: 0, trimY: 0,
          width: w, height: h, rawWidth: w, rawHeight: h,
          borderTop: border.top, borderBottom: border.bottom, borderLeft: border.left, borderRight: border.right,
          packable: true, pixelsToUnit: 100, pivotX: 0.5, pivotY: 0.5, meshType: 0,
          vertices: {
            rawPosition: [-w / 2, -h / 2, 0, w / 2, -h / 2, 0, -w / 2, h / 2, 0, w / 2, h / 2, 0],
            indexes: [0, 1, 2, 2, 1, 3],
            uv: [0, h, w, h, 0, 0, w, 0],
            nuv: [0, 0, 1, 0, 0, 1, 1, 1],
            minPos: [-w / 2, -h / 2, 0], maxPos: [w / 2, h / 2, 0],
          },
          isUuid: true, imageUuidOrDatabaseUri: `${uuid}@6c48a`, atlasUuid: "", trimType: "auto",
        },
        ver: "1.0.12", imported: true, files: [".json"], subMetas: {},
      },
    },
    userData: { type: "sprite-frame", hasAlpha: true, fixAlphaTransparencyArtifacts: false, redirect: `${uuid}@6c48a` },
  };
  const metaFile = `${pngFile}.meta`;
  // 始终写 meta：同一 PNG 若九宫格 border 不同，必须刷新 SpriteFrame 的 border 字段。
  fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2) + "\n");
  shapeCache.set(key, { frame: `${uuid}@f9941`, rel: `${SHAPE_REL}/${name}.png` });
  return shapeCache.get(key);
}

function spriteProps(frameUuid, tint, sliced = false) {
  return {
    _customMaterial: null, _srcBlendFactor: 2, _dstBlendFactor: 4,
    _color: cocosColor(tint), _spriteFrame: { __uuid__: frameUuid, __expectedType__: "cc.SpriteFrame" },
    // 1 = SLICED：四角与四边按 SpriteFrame.meta 的 border 九宫格渲染，不随节点尺寸变形。
    _type: sliced ? 1 : 0, _fillType: 0, _sizeMode: 0, _fillCenter: vec2(0, 0), _fillStart: 0, _fillRange: 0,
    _trim: false, _isFlipX: false, _isFlipY: false,
  };
}

/** 加一枚烘焙静态节点，插到宿主 children 最前（底板在文字下面） */
function addBaked(ctx, hostId, name, spec, tint, active = true, reuseId = -1) {
  // spec.shape 是固定基准图（九宫格），spec.w/h 才是目标节点尺寸；没有 shape 时仍按原尺寸烘一张。
  const rasterSpec = spec.shape ?? spec;
  const shape = writeShape(rasterSpec);
  const { w, h } = spec;
  const sliced = Boolean(rasterSpec.slice);
  // v2 迁移：按名字复用已烘节点，避免旧 __bakedCommon 组件重烘时重复叠层。
  const existing = (ctx.b.objs[hostId]?._children ?? [])
    .map((r) => r.__id__)
    .find((id) => ctx.b.objs[id]?._name === name) ?? -1;
  const targetId = reuseId >= 0 ? reuseId : existing;
  const id = targetId >= 0 && ctx.b.objs[targetId] ? targetId : ctx.b.group(name, hostId, { w, h, anchor: [0.5, 0.5], active });
  if (targetId >= 0 && ctx.b.objs[targetId]) {
    // v1 → v2 迁移：保留节点与 fileId，只换 SpriteFrame 并切 SLICED，避免重复底板。
    const sprite = ctx.b.objs.find((o) => o && o.__type__ === "cc.Sprite" && o.node?.__id__ === id);
    const transform = ctx.b.objs.find((o) => o && o.__type__ === "cc.UITransform" && o.node?.__id__ === id);
    if (sprite) Object.assign(sprite, spriteProps(shape.frame, tint, sliced));
    if (transform) transform._contentSize = { __type__: "cc.Size", width: w, height: h };
  } else {
    ctx.b.component("cc.Sprite", id, spriteProps(shape.frame, tint, sliced));
  }
  // Widget 拉伸：宿主节点被 prefab override / 调用方改尺寸时，烘焙层自动跟随父节点，
  // 不会留下「底板还是 prefab 原尺寸」的半残画面（#2283；静态行为，TS 不写几何）。
  const widgetProps = {
    _alignFlags: 45, _target: null, _left: 0, _right: 0, _top: 0, _bottom: 0,
    _horizontalCenter: 0, _verticalCenter: 0,
    _isAbsLeft: true, _isAbsRight: true, _isAbsTop: true, _isAbsBottom: true,
    _isAbsHorizontalCenter: true, _isAbsVerticalCenter: true,
    _originalWidth: w, _originalHeight: h, _alignMode: 2, _lockFlags: 0,
  };
  const widget = ctx.b.objs.find((o) => o && o.__type__ === "cc.Widget" && o.node?.__id__ === id);
  if (widget) Object.assign(widget, widgetProps);
  else ctx.b.component("cc.Widget", id, widgetProps);
  const children = ctx.b.objs[hostId]._children;
  const idx = children.findIndex((r) => r.__id__ === id);
  if (idx >= 0) { children.splice(idx, 1); children.unshift({ __id__: id }); }
  return id;
}

/** 从组件节点上摘掉运行时 Graphics（保留对象本体，避免 fileId / 引用漂移） */
function detachGraphics(ctx, nodeId) {
  const g = compOf(ctx.b.objs, nodeId, "cc.Graphics");
  if (g < 0) return;
  const comps = ctx.b.objs[nodeId]._components ?? [];
  const i = comps.findIndex((r) => r.__id__ === g);
  if (i >= 0) comps.splice(i, 1);
  ctx.b.objs[g]._enabled = false;
}

function mask(kind, w, h, extra = {}) {
  return { w: Math.max(1, w), h: Math.max(1, h), mask: true, layers: [{ kind, w, h, color: WHITE, ...extra }] };
}

const STYLE_KEYS = new Set([
  "fill", "fillSelected", "borderColor", "borderSelected", "selectedColor", "activeColor", "lockedColor",
  "stepRing", "stepFill", "stepText", "stepFillSelected", "stepTextSelected", "ownedColor", "noneColor",
  "stepTextColor", "radius", "borderWidth", "stepSize", "stepFontSize", "cardFontSize", "stateFontSize",
  "fillColor", "strokeColor", "lineWidth", "fontSize", "fillTopColor", "fillTopRatio", "gradientBottomColor",
  "gradientSteps", "innerHighlightColor", "showRivet", "rivetSize", "rivetColor", "rivetInset",
  "rivetTrailSize", "rivetTrailOffset", "dashLength", "hoverFill", "hoverDangerFill", "iconColor",
  "iconDangerColor", "textColor", "textHoverColor", "textDangerColor", "hintColor", "fadeRange", "steps",
  "bgGfx", "stepGfx", "graphics",
]);

function bakeCardLike(ctx, comp, nodeId, compName, size) {
  const { w, h } = size;
  const r = cval(comp.radius, T.radius.r2)[0];
  const step = cval(comp.stepSize, 26)[0];
  const normal = {
    fill: cval(comp.fill, T.surface.input), border: cval(comp.borderColor, T.line[2]),
    stepOuter: cval(comp.stepRing, T.line[2]), stepInner: cval(comp.stepFill, T.surface[3]),
  };
  const selected = {
    fill: cval(comp.fillSelected, T.line[1]), border: cval(comp.borderSelected, T.gold[3]),
    stepOuter: cval(comp.stepFillSelected, T.gold[3]), stepInner: cval(comp.stepFillSelected, T.gold[3]),
  };
  const ids = [];
  [["normal", normal, compName === "WardrobeCard" ? !(comp.selected === true) : !(comp.selected === true)],
   ["selected", selected, comp.selected === true]].forEach(([key, p, active]) => {
    const g = compName === "GlassPanel" ? [1, 1] : [1, 1];
    const layers = [
      { kind: "round", w, h, r, color: p.fill },
      { kind: "rect", w, h: g[1], cy: h / 2 - g[1] / 2, color: p.border },
      { kind: "rect", w, h: g[1], cy: -h / 2 + g[1] / 2, color: p.border },
      { kind: "rect", w: g[0], h: h - 2 * g[1], cx: -w / 2 + g[0] / 2, color: p.border },
      { kind: "rect", w: g[0], h: h - 2 * g[1], cx: w / 2 - g[0] / 2, color: p.border },
    ];
    const spec = { w, h, layers };
    ids.push(addBaked(ctx, nodeId, `baked_${compName}_${key}`, spec, WHITE, active));
  });
  // 阶号圆徽：两态各两枚圆（环 + 内底），尺寸取 stepSize
  const stepIds = [];
  [[normal, "normal"], [selected, "selected"]].forEach(([p, key]) => {
    const outer = addBaked(ctx, nodeId, `baked_${compName}_step_outer_${key}`,
      mask("circle", step, step, { r: step / 2 }), p.stepOuter, key === "normal" ? comp.selected !== true : comp.selected === true);
    const inner = addBaked(ctx, nodeId, `baked_${compName}_step_inner_${key}`,
      mask("circle", step - 2, step - 2, { r: (step - 2) / 2 }), p.stepInner, key === "normal" ? comp.selected !== true : comp.selected === true);
    stepIds.push(outer, inner);
  });
  return { bakedNodes: [...ids, ...stepIds], normal: ids[0], selected: ids[1] };
}

/**
 * 圆角底板九宫格（#2298 后续修正）
 *
 * 旧口径按目标节点尺寸各烘一张整图 + Widget 拉伸，圆角/描边会随尺寸变形。
 * 现在只烘一张固定基准图（96×96），用 SpriteFrame.meta 的 borderLeft/Right/Top/Bottom
 * 声明四角；渲染时 Cocos SLICED 保持四角不变、四边单向拉伸、中间填充。
 * 同款底板所有尺寸共用这一张图，既通用也不变形。
 */
const PLATE_BASE = 96;
function bakeVectorPlate(ctx, nodeId, comp, size) {
  const { w, h } = size;
  const fill = cval(comp.fillColor, T.surface[2]);
  const top = cval(comp.fillTopColor, T.surface[3]);
  const bottom = cval(comp.gradientBottomColor, T.surface.panelDeep);
  const border = cval(comp.borderColor, T.line[3]);
  const bw = Math.max(1, comp.borderWidth ?? 1);
  const r = clamp(comp.radius ?? T.radius.r3, 0, PLATE_BASE / 2);
  const inset = comp.rivetInset ?? 9;
  const rivetSize = comp.rivetSize ?? T.border.rivet;
  // 九宫格边框要覆盖圆角 + 描边 + 铆钉；小图时按半宽/半高夹住，避免 border 超过尺寸。
  // 九宫格边框必须完整包住「铆钉点 + 内移横线」：只包住铆钉点会让 trail 落在可拉伸边里被拉长（#2309）。
  const rivetReach = inset + (comp.rivetTrailOffset ?? 14) + (comp.rivetTrailSize ?? 3) + 1;
  const b = clamp(
    Math.max(Math.ceil(r + bw + 1), comp.showRivet === false ? 0 : Math.ceil(rivetReach)),
    1,
    PLATE_BASE / 2,
  );
  const blend = (fg, bg) => {
    const a = fg[3] / 255;
    return [0, 1, 2].map((i) => Math.round(fg[i] * a + bg[i] * (1 - a))).concat([255]);
  };
  const PW = PLATE_BASE, PH = PLATE_BASE;
  const layers = [
    { kind: "round", w: PW, h: PH, r, color: blend(border, fill) },
    { kind: "round", w: PW - 2 * bw, h: PH - 2 * bw, r: Math.max(0, r - bw), color: fill },
    { kind: "round", w: PW - 2 * bw, h: PH - 2 * bw, r: Math.max(0, r - bw), gradient: [
      { t: 0, color: top }, { t: comp.fillTopRatio ?? 0.42, color: fill }, { t: 1, color: bottom },
    ], color: WHITE },
    { kind: "rect", w: PW - 2 * (bw + 1), h: 1, cy: PH / 2 - bw - 2, color: T.overlay.highlight },
  ];
  if (comp.showRivet !== false) {
    const rr = rivetSize / 2;
    for (const [x, y, dir] of [[-PW / 2 + inset, PH / 2 - inset, 1], [-PW / 2 + inset, -PH / 2 + inset, 1], [PW / 2 - inset, -PH / 2 + inset, -1]]) {
      layers.push({ kind: "circle", cx: x, cy: y, r: rr, color: cval(comp.rivetColor, T.gold[3]) });
      layers.push({ kind: "circle", cx: x + dir * (comp.rivetTrailOffset ?? 14), cy: y, r: (comp.rivetTrailSize ?? 3) / 2, color: cval(comp.rivetColor, T.gold[3]) });
    }
  }
  const shape = { w: PW, h: PH, layers, slice: { left: b, right: b, top: b, bottom: b } };
  const reuseId = (comp.bakedNodes ?? [])
    .map((r) => r.__id__)
    .find((id) => ctx.b.objs[id]?._name === "baked_vector_plate") ?? -1;
  return [addBaked(ctx, nodeId, "baked_vector_plate", { w, h, shape }, WHITE, true, reuseId)];
}

function findChildId(objs, parentId, name) {
  return (objs[parentId]?._children ?? [])
    .map((r) => r.__id__)
    .find((id) => objs[id]?._name === name) ?? -1;
}

// #2312：用户已删除 RoleCard 职业色点，生成器不再补烘；setDotColor 保留兼容空实现。

function bakeGlass(ctx, nodeId, comp, size) {
  const { w, h } = size;
  const border = cval(comp.border, T.line[1]);
  const fill = cval(comp.fill, T.surface.sunken);
  const r = comp.radius ?? T.radius.r2;
  const borderNode = addBaked(ctx, nodeId, "baked_glass_border", mask("round", w, h, { r }), border, true,
    findChildId(ctx.b.objs, nodeId, "baked_glass_border"));
  const fillNode = addBaked(ctx, nodeId, "baked_glass_fill", mask("round", Math.max(1, w - 2), Math.max(1, h - 2), { r: Math.max(0, r - 1) }), fill, true,
    findChildId(ctx.b.objs, nodeId, "baked_glass_fill"));
  // GlassPanel.ts 现在要求 bakedNodes 两层；borderNode/fillNode 仅为旧兼容字段。
  return { bakedNodes: [borderNode, fillNode], borderNode, fillNode };
}

function bakeBadge(ctx, nodeId, comp, size) {
  const { w, h } = size;
  const tone = comp.tone ?? "default";
  const p = T.badge[tone] ?? T.badge.default;
  const r = Math.min(comp.radius ?? T.radius.rPill, h / 2);
  const borderNode = addBaked(ctx, nodeId, "baked_badge_border", mask("round", w, h, { r }), cval(p.border), comp.showPlate === true);
  const fillNode = addBaked(ctx, nodeId, "baked_badge_fill", mask("round", Math.max(1, w - 2), Math.max(1, h - 2), { r: Math.max(0, r - 1) }), cval(p.fill), comp.showPlate === true);
  return { bakedNodes: [borderNode, fillNode], borderNode, fillNode };
}

function bakeRoundRect(ctx, nodeId, comp, size) {
  const { w, h } = size;
  const r = Math.max(0, Math.min(comp.radius ?? 6, Math.min(w, h) / 2));
  const layers = [{ kind: "round", w, h, r, color: cval(comp.fillColor, T.badge.muted.fill) }];
  const lw = comp.lineWidth ?? 0;
  if (lw > 0 && (comp.strokeColor?.a ?? 0) > 0) {
    layers.push({ kind: "ring", w, h, r, lineWidth: lw, color: cval(comp.strokeColor, T.line[2]) });
  }
  // 静态填充 + 描边合成一张 PNG；308 格仓库每格只加一枚节点（#2276 最小补丁）
  return [addBaked(ctx, nodeId, "baked_round_plate", { w, h, layers }, WHITE)];
}

function bakeSimple(ctx, nodeId, comp, size, kind) {
  const { w, h } = size;
  if (kind === "FillRect") return [addBaked(ctx, nodeId, "baked_fill_rect", mask("rect", w, h), cval(comp.fillColor, T.gold[3]))];
  const d = Math.min(w, h);
  return [addBaked(ctx, nodeId, "baked_fill_circle", mask("circle", d, d, { r: d / 2 }), cval(comp.fillColor, T.gold[3]))];
}

function bakeDot(ctx, nodeId, comp, size) {
  const { w, h } = size;
  const d = Math.min(w, h);
  const tone = comp.tone ?? "ember";
  const palette = {
    ember: { fill: T.ember[2], border: T.ember[3] },
    gold: { fill: T.gold[3], border: T.gold[4] },
    jade: { fill: T.jade, border: [111, 191, 142, 115] },
    muted: { fill: T.surface[5], border: T.line[2] },
  }[tone] ?? { fill: T.ember[2], border: T.ember[3] };
  return [addBaked(ctx, nodeId, "baked_dot", mask("circle", d, d, { r: d / 2 }), cval(palette.fill))];
}

function bakeGuide(ctx, nodeId, comp, size) {
  const { w, h } = size;
  const r = comp.radius ?? 6;
  const layers = [
    { kind: "round", w, h, r, color: cval(comp.fill, [16, 12, 24, 220]) },
    { kind: "ring", w, h, r, lineWidth: comp.borderWidth ?? 1, color: cval(comp.border, T.gold[3]) },
  ];
  return [addBaked(ctx, nodeId, "baked_guide_bubble", { w, h, layers }, WHITE)];
}

function bakeMenuRow(ctx, nodeId, comp, size) {
  const { w, h } = size;
  const r = comp.radius ?? T.radius.r1;
  const normal = addBaked(ctx, nodeId, "baked_menu_hover", mask("round", w, h, { r }), cval(comp.hoverFill, T.line[1]), false);
  const danger = addBaked(ctx, nodeId, "baked_menu_hover_danger", mask("round", w, h, { r }), cval(comp.hoverDangerFill, T.overlay.emberHover), false);
  return { normal, danger };
}

/** 遍历所有 prefab / scene，烘焙其中序列化的通用控件 */
function eachSerializedFile() {
  const out = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) walk(p);
      else if (/\.(prefab|scene)$/.test(name)) out.push(path.relative(ASSETS, p).replace(/\\/g, "/"));
    }
  };
  walk(ASSETS);
  return out.sort();
}

const ALL_TYPES = [
  "VectorPlate", "GlassPanel", "Card", "WardrobeCard", "Badge", "Dot", "RoundRect", "FillCircle", "FillRect",
  "GuideBubbleBg", "MenuRow", "ToneButton", "Slot", "RelationLabel", "CheckToggle", "RoleCard",
].map((name) => scriptType(`ui/components/common/${name}.ts.meta`));

function bakeFile(rel) {
  const text = fs.readFileSync(path.join(ASSETS, rel), "utf8");
  if (!ALL_TYPES.some((t) => text.includes(t))) return false;
  const ctx = patch.load(rel, true);
  const objs = ctx.b.objs;
  const handlers = [
    ["VectorPlate", "VectorPlate", (c, n, s) => ({ bakedNodes: bakeVectorPlate(ctx, n, c, s) })],
    ["GlassPanel", "GlassPanel", (c, n, s) => bakeGlass(ctx, n, c, s)],
    ["Card", "Card", (c, n, s) => bakeCardLike(ctx, c, n, "Card", s)],
    ["WardrobeCard", "WardrobeCard", (c, n, s) => bakeCardLike(ctx, c, n, "WardrobeCard", s)],
    ["Badge", "Badge", (c, n, s) => bakeBadge(ctx, n, c, s)],
    ["Dot", "Dot", (c, n, s) => ({ bakedNodes: bakeDot(ctx, n, c, s) })],
    ["RoundRect", "RoundRect", (c, n, s) => ({ bakedNodes: bakeRoundRect(ctx, n, c, s) })],
    ["FillCircle", "FillCircle", (c, n, s) => ({ bakedNodes: bakeSimple(ctx, n, c, s, "FillCircle") })],
    ["FillRect", "FillRect", (c, n, s) => ({ bakedNodes: bakeSimple(ctx, n, c, s, "FillRect") })],
    ["GuideBubbleBg", "GuideBubbleBg", (c, n, s) => ({ bakedNodes: bakeGuide(ctx, n, c, s) })],
    ["MenuRow", "MenuRow", (c, n, s) => bakeMenuRow(ctx, n, c, s)],
    ["ToneButton", "ToneButton", () => ({ bakedNodes: [] })],
    ["Slot", "Slot", () => ({ bakedNodes: [] })],
    ["RelationLabel", "RelationLabel", () => ({ bakedNodes: [] })],
    ["CheckToggle", "CheckToggle", () => ({ bakedNodes: [] })],
    ["RoleCard", "RoleCard", () => ({})],
  ];
  let changed = false;
  for (const [name, file, handler] of handlers) {
    const type = scriptType(`ui/components/common/${file}.ts.meta`);
    for (const comp of objs.slice()) {
      if (!comp || comp.__type__ !== type) continue;
      // VectorPlate 从 v1 整图拉伸迁到 v2 九宫格：只在已标记 v2 时跳过，复用旧节点改 SpriteFrame。
      const marker = name === "VectorPlate" ? "__bakedPlateV4"
        : name === "GlassPanel" ? "__bakedGlassV3"
          : name === "RoleCard" ? "__bakedRoleCardV2" : "__bakedCommonV2";
      if (comp[marker] === true) continue;
      const nodeId = comp.node?.__id__;
      if (!Number.isInteger(nodeId) || !objs[nodeId]) continue;
      const size = sizeOf(objs, nodeId);
      const refs = handler(comp, nodeId, size);
      if (refs.bakedNodes) comp.bakedNodes = refs.bakedNodes.map((id) => ({ __id__: id }));
      for (const [k, v] of Object.entries(refs)) if (k !== "bakedNodes" && Number.isInteger(v)) comp[k] = { __id__: v };
      comp[marker] = true;
      for (const key of STYLE_KEYS) delete comp[key];
      detachGraphics(ctx, nodeId);
      changed = true;
    }
  }
  // RoleCard 的职业色点：把 FillCircle 烘出的静态圆点接到 RoleCard 的 View 上
  const roleType = scriptType("ui/components/common/RoleCard.ts.meta");
  const fillType = scriptType("ui/components/common/FillCircle.ts.meta");
  const findChild = (nodeId, name, depth = 0) => {
    if (depth > 6) return -1;
    for (const r of objs[nodeId]?._children ?? []) {
      const child = objs[r.__id__];
      if (!child) continue;
      if (child._name === name) return r.__id__;
      const hit = findChild(r.__id__, name, depth + 1);
      if (hit >= 0) return hit;
    }
    return -1;
  };
  for (const comp of objs.slice()) {
    if (!comp || comp.__type__ !== roleType) continue;
    const nodeId = comp.node?.__id__;
    if (!Number.isInteger(nodeId)) continue;
    const dot = findChild(nodeId, "class_dot");
    const dotComp = dot >= 0 ? objs.find((o) => o && o.__type__ === fillType && o.node?.__id__ === dot) : null;
    if (dotComp?.bakedNodes?.[0]?.__id__ != null) {
      comp.bakedDotNode = { __id__: dotComp.bakedNodes[0].__id__ };
      changed = true;
    }
  }
  if (changed) patch.commit(ctx);
  return changed;
}

function main() {
  if (!fs.existsSync(path.join(ASSETS, "resources/ui/shapes.meta"))) {
    const crypto = require("crypto");
    const uuid = crypto.createHash("sha256").update(SHAPE_REL).digest("hex").slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-4$3-a$4-$5");
    fs.writeFileSync(path.join(ASSETS, "resources/ui/shapes.meta"), JSON.stringify({ ver: "1.2.0", importer: "directory", imported: true, uuid, files: [], subMetas: {}, userData: {} }, null, 2) + "\n");
  }
  let n = 0;
  for (const rel of eachSerializedFile()) if (bakeFile(rel)) n++;
  console.log(`[common-controls] 烘焙 ${n} 份 prefab/scene；形状资源 ${shapeCache.size} 枚`);
}

if (require.main === module) main();
module.exports = { main, writeShape, raster };
