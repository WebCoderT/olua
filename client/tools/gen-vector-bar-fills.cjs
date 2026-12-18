#!/usr/bin/env node
/**
 * 矢量条静态件烘进既有 prefab（#2276）
 *
 * 旧 `createVectorBar` 在 onLoad 里 addComponent(Graphics) + 现画底槽/填充，编辑器打开
 * RoleExpBar / MonsterInfoPanel / NobleDialog 只看到空槽或重复样板。现在静态几何 / 配色
 * 全部烘进 prefab：填充节点挂 VectorBarFill 组件载体（Graphics + 序列化 @property），
 * View 只按业务比例调 setFill。
 *
 * 可重复执行：已有组件只更新固定属性，重复的旧样板条置灰，不再追加第二份。
 * 用法：node client/tools/gen-vector-bar-fills.cjs
 */
const fs = require("fs");
const path = require("path");
const patch = require("./lib/prefab-patch.cjs");
const { PrefabBuilder, scriptType, color, vec2, vec3, size, TOKENS } = require("./lib/prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const FILL_REL = "ui/components/hud/VectorBarFill.ts";
const FILL_UUID = "7a31c6d2-9e84-4b50-a3f7-2c6d81e0b4a9";
const GLASS_TYPE = scriptType("ui/components/common/GlassPanel.ts.meta");

function ensureFillMeta() {
  const file = path.join(ASSETS, `${FILL_REL}.meta`);
  if (fs.existsSync(file)) return;
  fs.writeFileSync(file, JSON.stringify({
    ver: "4.0.24", importer: "typescript", imported: true, uuid: FILL_UUID,
    files: [], subMetas: {}, userData: {},
  }, null, 2) + "\n");
}
ensureFillMeta();
const FILL_TYPE = scriptType(`${FILL_REL}.meta`);

function compOf(objs, nodeId, type) {
  const node = objs[nodeId];
  return (node?._components ?? []).map((r) => objs[r.__id__]).find((c) => c && c.__type__ === type) ?? null;
}
function nodesNamed(objs, name, parentId) {
  return objs.map((o, i) => o && o.__type__ === "cc.Node" && o._name === name && (parentId == null || o._parent?.__id__ === parentId) ? i : -1).filter((i) => i >= 0);
}
function setFill(ctx, fillId, props) {
  const comp = compOf(ctx.b.objs, fillId, FILL_TYPE);
  if (comp) Object.assign(comp, props);
  else ctx.b.custom(FILL_TYPE, fillId, props);
}
function centerFill(objs, fillId, w, h) {
  const node = objs[fillId];
  const ui = compOf(objs, fillId, "cc.UITransform");
  if (!ui) throw new Error(`填充节点 #${fillId} 缺 UITransform`);
  ui._contentSize = size(w, h);
  ui._anchorPoint = vec2(0.5, 0.5);
  node._lpos = vec3(0, 0, 0);
}
function dedupe(objs, ids) {
  ids.slice(1).forEach((id) => { objs[id]._active = false; });
}

function patchRoleExpBar() {
  const rel = "ui/prefabs/hud/RoleExpBar.prefab";
  const ctx = patch.load(rel);
  const objs = ctx.b.objs;
  const barId = patch.findNode(objs, "ExpBar");
  if (barId < 0) throw new Error(`${rel}: 找不到 ExpBar`);
  const ui = compOf(objs, barId, "cc.UITransform");
  const { width, height } = ui._contentSize;
  if (!compOf(objs, barId, "cc.Graphics")) ctx.b.graphics(barId);
  if (!compOf(objs, barId, GLASS_TYPE)) {
    ctx.b.component(GLASS_TYPE, barId, {
      fill: TOKENS.surface.scrim,
      border: TOKENS.line[1],
      radius: Math.min(height / 2, 4),
      swallowClick: false,
    });
  }
  let fillId = nodesNamed(objs, "exp_bar_fill", barId)[0];
  if (fillId === undefined) fillId = ctx.b.group("exp_bar_fill", barId, { w: width - 4, h: height - 2 });
  centerFill(objs, fillId, width - 4, height - 2);
  if (!compOf(objs, fillId, "cc.Graphics")) ctx.b.graphics(fillId);
  setFill(ctx, fillId, { fillColor: TOKENS.gold[3], radius: (height - 2) / 2, insetX: 0, insetY: 0, ratio: 1 });
  const view = objs.find((o) => o && "bar" in o && "levelLabelNode" in o);
  if (!view) throw new Error(`${rel}: 找不到 RoleExpBarView 组件`);
  view.barFillNode = { __id__: fillId };
  patch.commit(ctx);
}

function patchMonsterInfoPanel() {
  const rel = "ui/prefabs/hud/MonsterInfoPanel.prefab";
  const ctx = patch.load(rel);
  const objs = ctx.b.objs;
  const slotId = patch.findNode(objs, "MonsterHpBar");
  const bars = nodesNamed(objs, "monster_hp", slotId);
  if (!bars.length) throw new Error(`${rel}: 找不到 monster_hp`);
  dedupe(objs, bars);
  const fills = bars[0] !== undefined ? nodesNamed(objs, "monster_hp_fill", bars[0]) : [];
  if (!fills.length) throw new Error(`${rel}: 找不到 monster_hp_fill`);
  const ui = compOf(objs, fills[0], "cc.UITransform");
  const { width, height } = ui._contentSize;
  centerFill(objs, fills[0], width, height);
  setFill(ctx, fills[0], { fillColor: TOKENS.ember[2], radius: height / 2, insetX: 0, insetY: 0, ratio: 1 });
  const view = objs.find((o) => o && "avatarFrameNode" in o && "hpFill" in o);
  if (!view) throw new Error(`${rel}: 找不到 MonsterInfoPanelView 组件`);
  view.hpFillNode = { __id__: fills[0] };
  patch.commit(ctx);
}

function patchNobleDialog() {
  const rel = "ui/prefabs/dialogs/NobleDialog.prefab";
  const ctx = patch.load(rel);
  const objs = ctx.b.objs;
  const slotId = patch.findNode(objs, "noble_progress_bar_slot");
  const bars = nodesNamed(objs, "noble_recharge", slotId);
  if (!bars.length) throw new Error(`${rel}: 找不到 noble_recharge`);
  dedupe(objs, bars);
  const fills = nodesNamed(objs, "noble_recharge_fill", bars[0]);
  if (!fills.length) throw new Error(`${rel}: 找不到 noble_recharge_fill`);
  const ui = compOf(objs, fills[0], "cc.UITransform");
  const { width, height } = ui._contentSize;
  centerFill(objs, fills[0], width, height);
  setFill(ctx, fills[0], { fillColor: TOKENS.gold[3], radius: height / 2, insetX: 0, insetY: 0, ratio: 1 });
  const view = objs.find((o) => o && "bar" in o && "fillColor" in o && !("levelLabelNode" in o));
  if (!view) throw new Error(`${rel}: 找不到 NobleProgressView 组件`);
  view.barFillNode = { __id__: fills[0] };
  patch.commit(ctx);
}

patchRoleExpBar();
patchMonsterInfoPanel();
patchNobleDialog();
console.log("矢量条静态件已烘进 RoleExpBar / MonsterInfoPanel / NobleDialog（幂等）");
