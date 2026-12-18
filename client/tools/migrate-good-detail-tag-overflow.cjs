#!/usr/bin/env node
/**
 * 给 GoodDetailDialog.prefab 的三枚标签补 `_overflow: 4`（RESIZE_WIDTH）。
 *
 * 与整份重跑 gen-good-detail-prefab.cjs 不同，这个补丁只改三枚 TextLabel 实例的
 * propertyOverrides，保留编辑器已算好的 Layout 坐标 / 尺寸，避免大范围序列化漂移。
 * 幂等：三次覆盖已在位时零 diff。
 */
const fs = require("fs");
const path = require("path");

const FILE = path.resolve(__dirname, "../assets/ui/prefabs/dialogs/GoodDetailDialog.prefab");
const NAMES = ["good_detail_tag_0", "good_detail_tag_1", "good_detail_tag_2"];
const OVERFLOW_RESIZE_WIDTH = 4;

const objs = JSON.parse(fs.readFileSync(FILE, "utf8"));
let changed = false;

for (const name of NAMES) {
  let target = null;
  let inst = null;
  for (const node of objs) {
    if (!node || !node._prefab) continue;
    const info = objs[node._prefab.__id__];
    if (!info || !info.instance) continue;
    const candidate = objs[info.instance.__id__];
    const hasName = (candidate.propertyOverrides || []).some((ref) => {
      const ov = objs[ref.__id__];
      return ov && JSON.stringify(ov.propertyPath) === '["_name"]' && ov.value === name;
    });
    if (hasName) {
      target = node;
      inst = candidate;
      break;
    }
  }
  if (!target || !inst) throw new Error(`找不到文字实例：${name}`);

  const overrides = inst.propertyOverrides || (inst.propertyOverrides = []);
  const existing = overrides
    .map((ref) => objs[ref.__id__])
    .find((ov) => ov && JSON.stringify(ov.propertyPath) === '["_overflow"]');
  if (existing) {
    if (existing.value !== OVERFLOW_RESIZE_WIDTH) {
      existing.value = OVERFLOW_RESIZE_WIDTH;
      changed = true;
    }
    continue;
  }

  // 复用同实例里任一 override 的 targetInfo（都指向 Label 组件），只新增 propertyPath。
  const donor = overrides.map((ref) => objs[ref.__id__]).find((ov) => ov && ov.targetInfo);
  if (!donor) throw new Error(`${name} 没有可复用的 targetInfo`);
  const entry = {
    __type__: "CCPropertyOverrideInfo",
    targetInfo: donor.targetInfo,
    propertyPath: ["_overflow"],
    value: OVERFLOW_RESIZE_WIDTH,
  };
  objs.push(entry);
  overrides.push({ __id__: objs.length - 1 });
  changed = true;
}

if (changed) {
  fs.writeFileSync(FILE, JSON.stringify(objs, null, 2) + "\n");
  console.log(`已补丁 ${NAMES.join(" / ")} -> _overflow=${OVERFLOW_RESIZE_WIDTH}`);
} else {
  console.log("三枚标签 _overflow 已在位，零 diff");
}
