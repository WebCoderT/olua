/**
 * #2203：把 lib/ListRow.prefab 烘成任务弹窗下方三行静态样例的外观
 *
 * 静态样例口径：542×70、圆角 6、fill(34,26,17)/border(110,82,40)、
 * 名称与 meta 左缘 -207（y=16 / -14）、奖励右缘 186（避开行内按钮）、字号 14/11/12。
 * 幂等：值已在目标形态时不写盘。
 */
const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "../assets/ui/prefabs/lib/ListRow.prefab");
const COLOR = (r, g, b, a = 255) => ({ __type__: "cc.Color", r, g, b, a });

function read() {
  return JSON.parse(fs.readFileSync(FILE, "utf8"));
}

function overridesOf(objs, nodeIdx) {
  const node = objs[nodeIdx];
  const info = node && node._prefab && objs[node._prefab.__id__];
  const inst = info && info.instance && objs[info.instance.__id__];
  if (!inst) return [];
  return (inst.propertyOverrides || []).map((r) => objs[r.__id__]).filter(Boolean);
}

function setOverride(objs, nodeIdx, propPath, value) {
  const ov = overridesOf(objs, nodeIdx).find((o) => (o.propertyPath || []).join(".") === propPath);
  if (!ov) throw new Error(`ListRow.prefab 缺少 ${nodeIdx} 的 ${propPath} override`);
  if (JSON.stringify(ov.value) === JSON.stringify(value)) return false;
  ov.value = value;
  return true;
}

function main() {
  const objs = read();
  let changed = false;

  const rootIdx = objs.findIndex((o) => o && o.__type__ === "cc.UITransform" && o._name === "ListRow");
  if (rootIdx < 0) throw new Error("找不到 ListRow 根 UITransform");
  const rootNode = objs[rootIdx].node.__id__;

  const size = { __type__: "cc.Size", width: 542, height: 70 };
  if (JSON.stringify(objs[rootIdx]._contentSize) !== JSON.stringify(size)) {
    objs[rootIdx]._contentSize = size;
    changed = true;
  }

  const gfx = objs.find((o) => o && o.__type__ === "cc.Graphics" && o.node?.__id__ === rootNode);
  if (gfx && JSON.stringify(gfx._fillColor) !== JSON.stringify(COLOR(34, 26, 17))) {
    gfx._fillColor = COLOR(34, 26, 17);
    changed = true;
  }

  const comp = objs.find((o) => o && "nameText" in o && "rewardX" in o);
  if (!comp) throw new Error("找不到 ListRow 组件序列化");
  const props = {
    fill: COLOR(34, 26, 17),
    border: COLOR(110, 82, 40),
    readyFill: COLOR(111, 191, 142, 26),
    readyBorder: COLOR(111, 191, 142, 115),
    nameColor: COLOR(237, 226, 204),
    metaColor: COLOR(237, 226, 204),
    readyColor: COLOR(111, 191, 142),
    rewardColor: COLOR(232, 200, 135),
    readyRewardColor: COLOR(111, 191, 142),
    radius: 6,
    nameFontSize: 14,
    textFontSize: 11,
    rewardFontSize: 12,
    nameX: -57,
    nameY: 16,
    metaX: -57,
    metaY: -14,
    rewardX: 121,
    nameWidth: 300,
    metaWidth: 300,
    rewardWidth: 130,
    rewardHeight: 34,
  };
  Object.entries(props).forEach(([key, value]) => {
    if (JSON.stringify(comp[key]) === JSON.stringify(value)) return;
    comp[key] = value;
    changed = true;
  });

  const nameIdx = objs.findIndex((o) => o && o._name === "ListRow_name");
  const metaIdx = objs.findIndex((o) => o && o._name === "ListRow_meta");
  const rewardIdx = objs.findIndex((o) => o && o._name === "ListRow_reward");
  if (nameIdx < 0 || metaIdx < 0 || rewardIdx < 0) throw new Error("ListRow 文字槽位缺失");

  changed = setOverride(objs, nameIdx, "_lpos", { __type__: "cc.Vec3", x: -57, y: 16, z: 0 }) || changed;
  changed = setOverride(objs, nameIdx, "_contentSize", { __type__: "cc.Size", width: 300, height: 20 }) || changed;
  changed = setOverride(objs, nameIdx, "_lineHeight", 14) || changed;
  changed = setOverride(objs, nameIdx, "_color", COLOR(237, 226, 204)) || changed;

  changed = setOverride(objs, metaIdx, "_lpos", { __type__: "cc.Vec3", x: -57, y: -14, z: 0 }) || changed;
  changed = setOverride(objs, metaIdx, "_contentSize", { __type__: "cc.Size", width: 300, height: 18 }) || changed;
  changed = setOverride(objs, metaIdx, "_lineHeight", 11) || changed;
  changed = setOverride(objs, metaIdx, "_color", COLOR(237, 226, 204)) || changed;

  changed = setOverride(objs, rewardIdx, "_lpos", { __type__: "cc.Vec3", x: 121, y: 0, z: 0 }) || changed;
  changed = setOverride(objs, rewardIdx, "_contentSize", { __type__: "cc.Size", width: 130, height: 34 }) || changed;
  changed = setOverride(objs, rewardIdx, "_lineHeight", 12) || changed;
  changed = setOverride(objs, rewardIdx, "_color", COLOR(232, 200, 135)) || changed;

  if (!changed) {
    console.log("ListRow.prefab 已是静态三行样式，无需改动");
    return;
  }
  fs.writeFileSync(FILE, `${JSON.stringify(objs, null, 2)}\n`);
  console.log("ListRow.prefab 已烘成静态三行样式");
}

main();
