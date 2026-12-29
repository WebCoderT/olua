#!/usr/bin/env node
/**
 * 把全项目所有档位按钮引用统一到唯一的 `lib/PrimaryButton.prefab`
 *
 * 背景：10 枚档位按钮（Primary/Normal/Gold/Danger/Ghost/Disabled/SolidJade/SolidEmber/SolidGold/
 * SolidStone）曾按 override 的 tone 分流。现在只保留 PrimaryButton，按钮外观统一为 primary，
 * 因此实例上的 `tone` override 必须一并清除（否则 override 会盖掉 prefab 写死的 primary）。
 *
 * 做法：
 *   1. 所有 cc.PrefabInfo.asset.__uuid__ 指向任一档位按钮 → 改成 PrimaryButton；
 *   2. 组件字段直接引用（Game.scene 的 toneButtonPrefab 通用模板）→ 改成 PrimaryButton；
 *   3. 按钮实例上 propertyPath = ["tone"] 的 CCPropertyOverrideInfo → 删除，并对序列化数组
 *      全量重排 __id__（Cocos 要求对象引用连续，留空洞会错位）；
 *   4. 不碰任何非按钮组件上的 tone override（审计已确认全项目没有其它组件用 tone）。
 *
 * 幂等：已是 PrimaryButton 且没有 tone override 的文件不动；重跑不换任何 uuid。
 *
 * 用法：node client/tools/replace-tone-button-refs.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(ROOT, "assets");
const LIB = path.join(ASSETS, "ui/features/base");
const PRIMARY = "86f5e5ce-e290-44bb-b7c3-93cc9d33ab5c";
/** 10 枚档位按钮的 uuid（迁移时可能出现在磁盘上，含已删除的 9 份的 meta uuid） */
const ALL_BUTTON_UUIDS = new Set([
  PRIMARY,
  "8eb86eb6-4137-4c63-b781-46be30dcf9d0", // NormalButton
  "627390cc-58c9-4487-bfa6-01c5b4e7c0a1", // GoldButton
  "ec847038-5a78-49f7-9f50-eb994cd1f9bc", // DangerButton
  "10bc8de7-a900-45d8-8b91-ba3c6fb29829", // GhostButton
  "4b48d884-80f4-4871-8f6b-dedfee516890", // DisabledButton
  "e55e567b-ac25-4312-871b-1ab853affc94", // SolidJadeButton
  "b0634b78-1ebc-4d8c-bdeb-a4ad2d966b8a", // SolidEmberButton
  "35553716-368b-4b28-91aa-1bf5647e816a", // SolidGoldButton
  "4685840a-3471-4c5a-8ca1-ea6f565635c2", // SolidStoneButton
]);

// 校验脚本里写死的 uuid 与磁盘一致（源还在时），避免手抄错
{
  const diskPrimary = JSON.parse(fs.readFileSync(path.join(LIB, "PrimaryButton.prefab.meta"), "utf8")).uuid;
  if (diskPrimary !== PRIMARY) throw new Error(`PrimaryButton uuid 不匹配：脚本=${PRIMARY} 磁盘=${diskPrimary}`);
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out);
    else if (/\.(prefab|scene)$/.test(e.name)) out.push(f);
  }
  return out;
}

/** 删除一组对象并重排所有 __id__ 引用（Cocos 序列化约束） */
function pruneAndRemap(objs, remove) {
  const map = new Map();
  let next = 0;
  for (let i = 0; i < objs.length; i++) {
    if (remove.has(i)) continue;
    map.set(i, next++);
  }
  const remap = (v) => {
    if (Array.isArray(v)) return v.map(remap);
    if (v && typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v)) {
        const val = v[k];
        if (k === "__id__") {
          if (!map.has(val)) throw new Error(`悬空 __id__ 引用 ${val}（指向已删除对象）`);
          out[k] = map.get(val);
        } else {
          out[k] = remap(val);
        }
      }
      return out;
    }
    return v;
  };
  const out = [];
  for (let i = 0; i < objs.length; i++) {
    if (remove.has(i)) continue;
    out.push(remap(objs[i]));
  }
  return out;
}

const stats = { files: 0, instances: 0, fields: 0, toneOverridesRemoved: 0, idRemapped: 0 };
for (const file of walk(ASSETS)) {
  const text = fs.readFileSync(file, "utf8");
  if (![...ALL_BUTTON_UUIDS].some((u) => text.includes(u))) continue;
  const objs = JSON.parse(text);
  let changed = false;
  const remove = new Set();

  // A. 按钮实例：统一 asset uuid + 摘掉 tone override
  for (const info of objs) {
    if (!info || info.__type__ !== "cc.PrefabInfo" || !info.asset || !ALL_BUTTON_UUIDS.has(info.asset.__uuid__)) continue;
    if (info.asset.__uuid__ !== PRIMARY) {
      info.asset.__uuid__ = PRIMARY;
      changed = true;
      stats.instances++;
    }
    const inst = info.instance ? objs[info.instance.__id__] : null;
    if (!inst || !Array.isArray(inst.propertyOverrides)) continue;
    const keep = [];
    for (const ref of inst.propertyOverrides) {
      const ov = objs[ref.__id__];
      if (ov && Array.isArray(ov.propertyPath) && ov.propertyPath.join(".") === "tone") {
        remove.add(ref.__id__);
        if (ov.targetInfo && ov.targetInfo.__id__ != null) remove.add(ov.targetInfo.__id__);
        changed = true;
        stats.toneOverridesRemoved++;
      } else {
        keep.push(ref);
      }
    }
    inst.propertyOverrides = keep;
  }

  // B. 组件字段直接引用（Game.toneButtonPrefab 等模板）
  for (const o of objs) {
    if (!o || typeof o !== "object") continue;
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (v && typeof v === "object" && ALL_BUTTON_UUIDS.has(v.__uuid__) && v.__uuid__ !== PRIMARY) {
        v.__uuid__ = PRIMARY;
        changed = true;
        stats.fields++;
      }
    }
  }

  // C. 保护共享的 targetInfo（理论上不会共享，防御性检查）
  objs.forEach((o, i) => {
    if (!o || remove.has(i) || !o.targetInfo || o.targetInfo.__id__ == null) return;
    if (remove.has(o.targetInfo.__id__)) remove.delete(o.targetInfo.__id__);
  });

  if (!changed) continue;
  if (remove.size) {
    stats.idRemapped += remove.size;
    const remapped = pruneAndRemap(objs, remove);
    fs.writeFileSync(file, JSON.stringify(remapped, null, 2) + "\n");
  } else {
    fs.writeFileSync(file, JSON.stringify(objs, null, 2) + "\n");
  }
  stats.files++;
  console.log("统一 " + path.relative(ASSETS, file));
}

console.log("\n==== 汇总 ====");
console.log(JSON.stringify(stats, null, 2));
