#!/usr/bin/env node
/**
 * 地图预览的动态文字标记 prefab 化（#2213 P0）
 *
 * 改前 `MapPreviewDialog.buildMarkers` 用 `GameUiHelper.createText` 逐枚现造 NPC / 传送点 / 刷怪区
 * 名称，字号、颜色、描边、行高全写在 TS；`MapPreviewBody.ensureClip` 还在运行时 addComponent(Mask)。
 *
 * 现在静态外观唯一来源是生成器：
 * - 三枚标签 prefab（NPC 朱红 / 传送点绿 / 刷怪区两行金）把字号、颜色、描边、行高、框尺寸烘死；
 * - `MapPreviewDialog.prefab` 的 `map_viewport` 烘 cc.Mask，运行时不再补挂；
 * - `MapPreviewBody` 增三枚 Prefab 引用，缺件直接 fail-fast。
 *
 * 幂等：三枚 prefab + meta 已在位且 Mask / 引用齐全就只打印跳过，重跑零 diff。
 *
 * 用法：node client/tools/gen-map-marker-labels.cjs
 */
const fs = require("fs");
const path = require("path");
const patch = require("./lib/prefab-patch.cjs");
const { PrefabBuilder, scriptType, prefabRef, color, TOKENS } = require("./lib/prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;
const HOST = "ui/prefabs/dialogs/MapPreviewDialog.prefab";
const BODY_SCRIPT = "ui/components/dialogs/MapPreviewBody.ts.meta";

/** 标签样式快照 = MapPreviewDialog.MARKER_STYLE（#1865 内联） */
const LABELS = [
  {
    name: "MapNpcLabel",
    field: "npcLabelPrefab",
    uuid: "0c0f6a24-9b0e-4a51-8c3f-71a8a2f4e901",
    text: "比奇老兵",
    w: 160,
    h: 18,
    fontSize: 12,
    lineHeight: 18,
    fill: { r: 198, g: 58, b: 32, a: 255 }, // T.ember[2]
    sample: "标记名称",
  },
  {
    name: "MapTeleportLabel",
    field: "teleportLabelPrefab",
    uuid: "1d1a7b35-ac1f-4b62-9d40-82b9b3f5fa12",
    text: "传送点",
    w: 160,
    h: 18,
    fontSize: 12,
    lineHeight: 18,
    fill: { r: 111, g: 191, b: 142, a: 255 }, // T.jade
    sample: "标记名称",
  },
  {
    name: "MapSpawnAreaLabel",
    field: "spawnAreaLabelPrefab",
    uuid: "2e2b8c46-bd20-4c73-ae51-93caf406ab23",
    text: "沃玛森林\nLv.15",
    w: 160,
    h: 28,
    fontSize: 12,
    lineHeight: 14,
    fill: { r: 232, g: 200, b: 135, a: 255 }, // T.gold[4]
    sample: "区域名称",
  },
];

/** 描边：深色底在任何亮度底图上都读得清（与 MARKER_STYLE.npcLabelOutline 同口径） */
const OUTLINE = color(14, 9, 5, 255);

function metaPath(rel) {
  return path.join(ASSETS, rel + ".meta");
}

function ensureMeta(spec) {
  const rel = `ui/prefabs/dialogs/${spec.name}.prefab`;
  const file = metaPath(rel);
  const meta = {
    ver: "1.1.50",
    importer: "prefab",
    imported: true,
    uuid: spec.uuid,
    files: [".json"],
    subMetas: {},
    userData: { syncNodeName: spec.name },
  };
  if (fs.existsSync(file)) {
    const old = JSON.parse(fs.readFileSync(file, "utf8"));
    if (old.uuid !== spec.uuid) throw new Error(`${rel}.meta 的 uuid 与生成器常量不一致`);
    return false;
  }
  fs.writeFileSync(file, JSON.stringify(meta, null, 2) + "\n");
  return true;
}

function buildLabel(spec) {
  const rel = `ui/prefabs/dialogs/${spec.name}.prefab`;
  const file = path.join(ASSETS, rel);
  const createdMeta = ensureMeta(spec);
  if (fs.existsSync(file) && !createdMeta) return false;

  const b = new PrefabBuilder(spec.name);
  const root = b.label(spec.name, null, {
    x: 0,
    y: 0,
    w: spec.w,
    h: spec.h,
    anchor: [0.5, 0.5],
    fontSize: spec.fontSize,
    lineHeight: spec.lineHeight,
    color: color(spec.fill.r, spec.fill.g, spec.fill.b, spec.fill.a),
    text: spec.text,
    hAlign: 1,
    vAlign: 1,
    overflow: 1,
  });
  // b.label 不烘描边：标记文字在亮 / 暗底图上都要读得清，描边是静态外观，直接写进 prefab
  const label = b.objs[b.compIdOf(root, "cc.Label")];
  label._enableOutline = true;
  label._outlineColor = OUTLINE;
  label._outlineWidth = 2;
  const out = b.finish("ui/prefabs/dialogs");
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
  return true;
}

function patchHost() {
  const ctx = patch.load(HOST);
  const { b } = ctx;
  const objs = b.objs;

  const viewport = patch.findNode(objs, "map_viewport");
  if (viewport < 0) throw new Error(`${HOST}: 找不到 map_viewport`);
  const type = scriptType(BODY_SCRIPT);
  const body = objs.find((o) => o && o.__type__ === type);
  if (!body) throw new Error(`${HOST}: 找不到 MapPreviewBody 组件`);

  const hasMask = (objs[viewport]._components ?? []).some((r) => objs[r.__id__]?.__type__ === "cc.Mask");
  const wired = LABELS.every((s) => {
    const ref = body[s.field];
    return ref && ref.__uuid__ === specUuid(s);
  });
  if (hasMask && wired) {
    console.log(`${HOST}: Mask / 三枚标签引用已在位，跳过（幂等）`);
    return;
  }

  if (!hasMask) {
    b.component("cc.Mask", viewport, {
      _materials: [],
      _visFlags: 0,
      _srcBlendFactor: 2,
      _dstBlendFactor: 4,
      _color: color(255, 255, 255, 255),
      _type: 0,
      _inverted: false,
      _segments: 64,
    });
  }
  for (const s of LABELS) {
    body[s.field] = prefabRef(`ui/prefabs/dialogs/${s.name}.prefab`);
  }
  const r = patch.commit(ctx);
  console.log(`patch ${HOST} Mask / 标签引用已烘入（nodes=${r.nodes} comps=${r.comps}）`);
}

function specUuid(spec) {
  return spec.uuid;
}

for (const spec of LABELS) buildLabel(spec);
patchHost();
