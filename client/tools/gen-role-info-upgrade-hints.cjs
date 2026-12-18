#!/usr/bin/env node
/**
 * 角色信息装备槽「更好装备」角标烘进 prefab（#2276）
 *
 * 旧 `RoleInfoBody.fillSlot` 在运行时 createNode + Graphics 画圆牌 + createLabel，
 * 13 个槽各画一份；现在每枚槽 prefab 实例下挂一枚 mountedChildren 角标（圆牌 + 文案），
 * 默认隐藏，运行时只切 active 与绑左键一键换装。
 *
 * 幂等：按槽名与 `equipment_upgrade_hint` 子节点判重，重跑不追加。
 * 用法：node client/tools/gen-role-info-upgrade-hints.cjs
 */
const fs = require("fs");
const path = require("path");
const patch = require("./lib/prefab-patch.cjs");
const { TOKENS, color, stableFileId } = require("./lib/prefab-builder.cjs");

const PREFAB = "ui/prefabs/dialogs/RoleInfoDialog.prefab";
const SLOT_TYPES = new Set([
  "cloth", "accessories", "belt", "helmet", "necklace", "ring", "scapular",
  "shinguard", "shoes", "weapon", "wristband", "other1", "other2",
]);
const HINT = { x: 19, y: 19, w: 24, h: 24, fontSize: TOKENS.fontSize.f13, text: "换" };
const FILE = path.join(__dirname, "../assets", PREFAB);

function effectiveName(objs, id) {
  const node = objs[id];
  if (!node || node.__type__ !== "cc.Node") return null;
  if (typeof node._name === "string" && node._name) return node._name;
  const info = node._prefab && objs[node._prefab.__id__];
  const inst = info?.instance && objs[info.instance.__id__];
  return (inst?.propertyOverrides ?? [])
    .map((r) => objs[r.__id__])
    .find((o) => o && o.propertyPath?.[0] === "_name")?.value ?? null;
}

/** RoleInfoDialog 里历史嵌套实例本来就带一批无 CompPrefabInfo 的组件，patch.commit 的全局计数会误报；这里只补本次新增件的 Info */
function commitLoose(ctx) {
  const { b, rootIdx, rootInfo } = ctx;
  const objs = b.objs;
  for (const slot of b.nodeSlots) {
    const pid = b.add({ __type__: "cc.PrefabInfo", root: { __id__: rootIdx }, asset: { __id__: 0 }, fileId: stableFileId(slot.key), instance: null, targetOverrides: null });
    objs[slot.id]._prefab = { __id__: pid };
  }
  for (const slot of b.compSlots) {
    const pid = b.add({ __type__: "cc.CompPrefabInfo", fileId: stableFileId(slot.key) });
    objs[slot.id].__prefab = { __id__: pid };
  }
  if (rootInfo && b.nestedRoots.length) {
    rootInfo.nestedPrefabInstanceRoots = [...new Set(b.nestedRoots)].map((id) => ({ __id__: id }));
  }
  const valid = (r) => r && Number.isInteger(r.__id__) && r.__id__ >= 0 && r.__id__ < objs.length;
  const bad = [];
  objs.forEach((o, i) => {
    if (!o) return;
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (v && typeof v === "object" && "__id__" in v && !valid(v)) bad.push(`#${i}.${k}`);
    }
    for (const k of ["_children", "_components"]) (o[k] ?? []).forEach((r, j) => { if (!valid(r)) bad.push(`#${i}.${k}[${j}]`); });
  });
  if (bad.length) throw new Error(`RoleInfoDialog dangling: ${bad.slice(0, 8).join(",")}`);
  fs.writeFileSync(FILE, JSON.stringify(objs, null, 2) + "\n");
  return { nodes: b.nodeSlots.length, comps: b.compSlots.length };
}

function main() {
  const ctx = patch.load(PREFAB);
  const objs = ctx.b.objs;
  const groups = ["equipment_slots_left", "equipment_slots_right", "equipment_slots_bottom"];
  let added = 0;
  for (const groupName of groups) {
    const groupId = patch.findNode(objs, groupName);
    if (groupId < 0) throw new Error(`${PREFAB}: 找不到 ${groupName}`);
    for (const ref of objs[groupId]._children ?? []) {
      const slotId = ref.__id__;
      if (!SLOT_TYPES.has(effectiveName(objs, slotId))) continue;
      if (patch.hasChild(objs, slotId, "equipment_upgrade_hint")) continue;
      ctx.b.mountChildren(slotId, (host) => {
        const hint = ctx.b.group("equipment_upgrade_hint", host, { x: HINT.x, y: HINT.y, w: HINT.w, h: HINT.h, active: false });
        ctx.b.glassPanel("equipment_upgrade_hint_plate", hint, {
          w: HINT.w, h: HINT.h, fill: color(53, 112, 79, 255), border: color(111, 191, 142, 255), radius: HINT.w / 2,
        });
        ctx.b.text("equipment_upgrade_hint_text", hint, {
          x: 0, y: 0, w: HINT.w, h: HINT.h, text: HINT.text, fontSize: HINT.fontSize, color: TOKENS.text[1],
        });
      });
      added += 1;
    }
  }
  const r = commitLoose(ctx);
  console.log(`patch ${PREFAB} 新增角标=${added}（幂等，总 new nodes=${r.nodes} comps=${r.comps}）`);
}

main();
