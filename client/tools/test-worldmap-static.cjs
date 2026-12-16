#!/usr/bin/env node
/**
 * worldmap-static 守点：世界地图图例/高亮圈/连线层与右键菜单行骨架的静态化口径。
 *
 * · prefab 烘固定图例文案 + 连线/选中圈的 Graphics 样式（色/线宽/半径）；
 * · TS 只填动态文字（texts.ts getText 模板）、切 active、摆位，不写样式、不造骨架节点；
 * · prefab 引用缺失必须 fail-fast，不留手拼兜底。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
let failed = 0;
const check = (label, ok, detail = "") => {
  if (ok) return;
  failed += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
function methodBody(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) return "";
  const open = src.indexOf("{", start + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") { depth -= 1; if (depth === 0) return src.slice(start, i + 1); }
  }
  return "";
}
const nodeById = (objs, ref) => ref && typeof ref.__id__ === "number" ? objs[ref.__id__] : null;
const compOf = (objs, node, type) => (node?._components || []).map((r) => objs[r.__id__]).find((o) => o && o.__type__ === type);
const nearest = (got, want, tol = 0.01) => Math.abs(got - want) <= tol;

console.log("\n— 一、WorldMapDialog.prefab：图例 / 常驻连线层 / 高亮圈 —");
const wmPrefab = JSON.parse(read("assets/ui/prefabs/dialogs/WorldMapDialog.prefab"));
const findNode = (name) => wmPrefab.find((o) => o && o.__type__ === "cc.Node" && o._name === name);
const area = findNode("world_map_area");
check("地图区容器在 prefab 里", !!area);

// 固定图例文字烘进 prefab（property override 的 _string）
const bakedStrings = wmPrefab
  .filter((o) => o && o.__type__ === "CCPropertyOverrideInfo" && o.propertyPath?.[0] === "_string")
  .map((o) => o.value);
for (const s of ["主城", "野外", "高段 55+", "步行链路"]) {
  check(`图例「${s}」烘进 prefab`, bakedStrings.includes(s));
}

for (const [name, want] of [
  ["world_map_route", { stroke: [194, 146, 69, 132], width: 1.6 }],
  ["world_map_selected", { stroke: [232, 200, 135, 255], width: 1.4 }],
]) {
  const node = findNode(name);
  check(`${name} 是 prefab 常驻节点（不再运行时 new）`, !!node && area?._children.some((r) => r.__id__ === wmPrefab.indexOf(node)));
  const g = compOf(wmPrefab, node, "cc.Graphics");
  check(`${name} 带烘好样式的 Graphics`, !!g);
  if (g) {
    const c = g._strokeColor || {};
    check(`${name} 描边色烘在 prefab`, [c.r, c.g, c.b, c.a].every((v, i) => v === want.stroke[i]), JSON.stringify(c));
    check(`${name} 线宽烘在 prefab`, nearest(g._lineWidth, want.width), String(g._lineWidth));
  }
}
const selected = findNode("world_map_selected");
check("高亮圈默认隐藏（选中时才 active）", selected?._active === false);

// Body @property 接线
const body = wmPrefab.find((o) => o && o.mapArea && o.hereBar && o.hereLabelNode && o.routeNode && o.selectedNode);
check("WorldMapBody 序列化了 routeNode / selectedNode 引用", !!body);
if (body) {
  const rn = nodeById(wmPrefab, body.routeNode);
  const sn = nodeById(wmPrefab, body.selectedNode);
  check("body.routeNode 指向 world_map_route", rn?._name === "world_map_route");
  check("body.selectedNode 指向 world_map_selected", sn?._name === "world_map_selected");
  check("body.selectedRadius 烘进 prefab", body.selectedRadius === 7, String(body.selectedRadius));
}

console.log("\n— 二、WorldMapDialog.ts：只画几何 / 切显隐 / 填动态文案 —");
const wmSrc = stripComments(read("assets/ui/components/dialogs/WorldMapDialog.ts"));
const paintRoute = methodBody(wmSrc, "private paintRoute()");
check("paintRoute 取 prefab 常驻 Graphics", /routeGraphics/.test(paintRoute), paintRoute.slice(0, 160));
check("paintRoute 不再写 strokeColor / lineWidth", !/strokeColor\s*=/.test(paintRoute) && !/lineWidth\s*=/.test(paintRoute));
check("paintRoute 不再 new Node", !/new Node\(/.test(paintRoute));
const paintSelected = methodBody(wmSrc, "private paintSelected(mapId: string)");
check("paintSelected 只切显隐 + 摆位", /showSelectedAt\(/.test(paintSelected) && /hideSelected\(/.test(paintSelected));
check("paintSelected 不再造圈 / 写样式", !/new Node\(/.test(paintSelected) && !/strokeColor\s*=/.test(paintSelected) && !/lineWidth\s*=/.test(paintSelected) && !/\.circle\(/.test(paintSelected));
check("带参提示走 texts.ts 模板（不在 TS 拼中文）",
  /getText\("world_map_here_current"/.test(wmSrc) &&
  /getText\("world_map_node_locked"/.test(wmSrc) &&
  /getText\("world_map_node_detail"/.test(wmSrc) &&
  /getText\("world_map_preview_go"/.test(wmSrc));
check("不再拼 herePrefix / lockedTip 字符串", !/herePrefix|lockedTip\s*\.replace|`\$\{mapLabelOf/.test(wmSrc));
check("prefab 缺失仍 fail-fast", /WorldMapDialog\.prefab not injected/.test(wmSrc) && /isComplete\(\)/.test(wmSrc));
const texts = read("assets/configs/texts.ts");
for (const key of ["world_map_here_current:", "world_map_node_locked:", "world_map_node_detail:", "world_map_preview_go:"]) {
  check(`texts.ts 登记 ${key}`, texts.includes(key));
}

const bodySrc = stripComments(read("assets/ui/components/dialogs/WorldMapBody.ts"));
check("WorldMapBody 暴露 routeGraphics / showSelectedAt / hideSelected",
  /get routeGraphics\(/.test(bodySrc) && /showSelectedAt\(point: Vec2\)/.test(bodySrc) && /hideSelected\(\)/.test(bodySrc));
check("showSelectedAt 只 setPosition，不写样式",
  !/strokeColor\s*=/.test(methodBody(bodySrc, "public showSelectedAt(point: Vec2)")) &&
  !/lineWidth\s*=/.test(methodBody(bodySrc, "public showSelectedAt(point: Vec2)")));

console.log("\n— 三、ContextMenuDialog.prefab：行骨架静态 / TS 只填动态文字 —");
const ctxPrefab = JSON.parse(read("assets/ui/prefabs/dialogs/ContextMenuDialog.prefab"));
const ctxRows = ctxPrefab.filter((o) => o && o.__type__ === "cc.Node" && /^ctx_row_\d+$/.test(o._name));
check("菜单 10 行骨架烘进 prefab", ctxRows.length === 10, `实际 ${ctxRows.length}`);
check("标题 / 底板 / 提示都是 prefab 常驻节点",
  ["ctx_panel", "ctx_title", "ctx_count", "ctx_help"].every((n) => ctxPrefab.some((o) => o && o.__type__ === "cc.Node" && o._name === n)));
const ctxBodySrc = stripComments(read("assets/ui/components/dialogs/ContextMenuBody.ts"));
check("ContextMenuBody 不造节点 / 不画 Graphics / 不 createLabel",
  !/new Node\(/.test(ctxBodySrc) && !/addComponent\(Graphics\)/.test(ctxBodySrc) && !/createLabel\(/.test(ctxBodySrc));
check("ContextMenuBody 只按项切 active + 写行文案", /node\.active\s*=\s*!!item/.test(ctxBodySrc) && /setRow\(/.test(ctxBodySrc));
const ctxSrc = stripComments(read("assets/ui/components/dialogs/ContextMenu.ts"));
check("右键菜单 prefab 缺失仍 fail-fast", /ContextMenuDialog\.prefab not injected/.test(ctxSrc));

if (failed) {
  console.error(`\nworldmap-static 守点失败：${failed} 项`);
  process.exit(1);
}
console.log("worldmap-static 守点通过");
