/**
 * #2214（#2213 P1.5）：删除 PartyDialog.prefab 里的 party_member_row_sample 嵌套实例
 *
 * ListRow 死代码链路整体下线（ListRow.ts / ListRow.prefab / Game 注入一并删除），
 * 这枚静态样例行是它在场景里的最后一处序列化引用，必须同步移除，否则 prefab 指向失效 prefab。
 *
 * 手法照 migrate-quest-row-sample.cjs：找到 _name override = party_member_row_sample 的实例，
 * 连根带 PrefabInfo / TargetInfo / Override 一并删除，父节点 _children 摘除，
 * 全量重映射 __id__ 后做 dangling 反证。
 *
 * 幂等：找不到该实例时直接退出。
 */
const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "../assets/ui/prefabs/dialogs/PartyDialog.prefab");
const SAMPLE_NAME = "party_member_row_sample";

function read() {
  return JSON.parse(fs.readFileSync(FILE, "utf8"));
}

function findSample(objs) {
  for (let i = 0; i < objs.length; i += 1) {
    const ov = objs[i];
    if (!ov || ov.__type__ !== "CCPropertyOverrideInfo") continue;
    if ((ov.propertyPath || []).join(".") !== "_name" || ov.value !== SAMPLE_NAME) continue;
    const inst = objs.findIndex(
      (o) => o && o.__type__ === "cc.PrefabInstance" && (o.propertyOverrides || []).some((r) => r.__id__ === i),
    );
    if (inst < 0) continue;
    const node = objs.findIndex(
      (o) => o && o._prefab && objs[o._prefab.__id__] && objs[o._prefab.__id__].instance?.__id__ === inst,
    );
    if (node >= 0) return { node, inst, nameOverride: i };
  }
  return null;
}

function main() {
  const before = read();
  const found = findSample(before);
  if (!found) {
    console.log(`PartyDialog.prefab 已无 ${SAMPLE_NAME}，无需改动`);
    return;
  }

  const remove = new Set([found.node, found.inst]);
  const info = before[found.node]._prefab;
  if (info) remove.add(info.__id__);
  for (const ref of before[found.inst].propertyOverrides || []) {
    remove.add(ref.__id__);
    const ov = before[ref.__id__];
    if (ov && ov.targetInfo) remove.add(ov.targetInfo.__id__);
  }

  const parent = before.find(
    (o) => o && Array.isArray(o._children) && o._children.some((c) => c.__id__ === found.node),
  );
  if (!parent) throw new Error(`找不到 ${SAMPLE_NAME} 的父节点`);
  parent._children = parent._children.filter((c) => c.__id__ !== found.node);

  before.forEach((o) => {
    if (o && Array.isArray(o.nestedPrefabInstanceRoots)) {
      o.nestedPrefabInstanceRoots = o.nestedPrefabInstanceRoots.filter((r) => r.__id__ !== found.node);
    }
  });

  const map = new Map();
  let next = 0;
  for (let i = 0; i < before.length; i += 1) {
    if (!remove.has(i)) map.set(i, next++);
  }

  const remap = (value) => {
    if (Array.isArray(value)) return value.map(remap);
    if (value && typeof value === "object") {
      const out = {};
      Object.keys(value).forEach((key) => {
        out[key] = key === "__id__" && typeof value[key] === "number" ? map.get(value[key]) : remap(value[key]);
      });
      return out;
    }
    return value;
  };

  const after = remap(before.filter((_, i) => !remove.has(i)));

  const valid = new Set(after.map((_, i) => i));
  const check = (value) => {
    if (Array.isArray(value)) value.forEach(check);
    else if (value && typeof value === "object") {
      Object.keys(value).forEach((key) => {
        if (key === "__id__" && typeof value[key] === "number" && !valid.has(value[key])) {
          throw new Error(`迁移后留下 dangling __id__: ${value[key]}`);
        }
        check(value[key]);
      });
    }
  };
  check(after);

  fs.writeFileSync(FILE, `${JSON.stringify(after, null, 2)}\n`);
  console.log(`PartyDialog.prefab 已移除 ${SAMPLE_NAME}（${remove.size} 个对象，剩余 ${after.length} 个）`);
}

main();
