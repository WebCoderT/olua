#!/usr/bin/env node
/**
 * 成长六窗「三态按钮」静态化迁移（2026-12-16）
 *
 * 把升级按钮（升级 / 已满级 / 不可续升）、总览佩戴 / 生效按钮的文案从
 * 运行时 `ToneButton.setText(config.text)` 改为 prefab 烘死的**三套静态按钮**：
 * 每态一枚完整的 ToneButton 实例（文案烘在 `text` + Label `_string` override），
 * 非默认态 `_active=false`，运行时 Body 只按状态切 `active`。
 *
 * 沿用 `migrate-guide-static-buttons.cjs` 的「克隆嵌套实例 + 改 override」做法，
 * 幂等：已存在的 `<base>_<suffix>` 节点跳过；`--check` 只校验不落盘。
 * 与旧生成器（gen-growth-upgrade-prefabs / gen-wardrobe-overview-prefabs）互不覆盖：
 * 本脚本在**编辑器手调后的 prefab 上追加节点**，不整窗重烘。
 *
 * 用法：
 *   node client/tools/gen-growth-button-states.cjs --check   # 校验三态节点齐全
 *   node client/tools/gen-growth-button-states.cjs           # 幂等追加
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const P = (rel) => path.join(ROOT, rel);

/** 每枚按钮：prefab 文件 / 默认态按钮节点名 / 追加的态（suffix + 烘死文案 + 是否禁用外观） */
const SPECS = [
  {
    prefab: "assets/ui/prefabs/dialogs/RankUpgradeDialog.prefab",
    base: "rank_upgrade_button",
    variants: [
      { suffix: "maxed", text: "已满衔", disabled: true },
      { suffix: "locked", text: "不可进阶", disabled: true },
    ],
  },
  {
    prefab: "assets/ui/prefabs/dialogs/TitleUpgradeDialog.prefab",
    base: "title_upgrade_button",
    variants: [
      { suffix: "maxed", text: "已满级", disabled: true },
      { suffix: "locked", text: "不可续升", disabled: true },
    ],
  },
  {
    prefab: "assets/ui/prefabs/dialogs/RebirthDialog.prefab",
    base: "rebirth_button",
    variants: [
      { suffix: "maxed", text: "已到最后转", disabled: true },
      { suffix: "locked", text: "暂未开放", disabled: true },
    ],
  },
  {
    prefab: "assets/ui/prefabs/dialogs/TitleWardrobeDialog.prefab",
    base: "title_wardrobe_wear_button",
    variants: [
      { suffix: "worn", text: "已佩戴", disabled: false },
      { suffix: "hide", text: "隐藏名牌", disabled: false },
    ],
  },
  {
    prefab: "assets/ui/prefabs/dialogs/TitleWardrobeDialog.prefab",
    base: "title_wardrobe_effective_button",
    variants: [{ suffix: "on", text: "生效中", disabled: false }],
  },
  {
    prefab: "assets/ui/prefabs/dialogs/SoulWardrobeDialog.prefab",
    base: "soul_wardrobe_wear_button",
    variants: [
      { suffix: "worn", text: "已佩戴", disabled: false },
      { suffix: "hide", text: "隐藏灵体", disabled: false },
    ],
  },
  {
    prefab: "assets/ui/prefabs/dialogs/SoulWardrobeDialog.prefab",
    base: "soul_wardrobe_effective_button",
    variants: [{ suffix: "on", text: "生效中", disabled: false }],
  },
];

/** Sprite 底板 fileId（PrimaryButton.prefab 的 Sprite 组件）——用于烘禁用态灰底 */
const SPRITE_FILE_ID = "dfCZSqt9FAYZXnWtFKDlJT";

/** Body 组件（压缩 uuid 由 .meta 现算）需要回填的「态节点字段 → 节点名」映射 */
const BODY_FIELDS = {
  RankUpgradeDialog: { body: "RankUpgradeBody", fields: { upgradeButtonMaxedNode: "rank_upgrade_button_maxed", upgradeButtonLockedNode: "rank_upgrade_button_locked" } },
  TitleUpgradeDialog: { body: "TitleUpgradeBody", fields: { upgradeButtonMaxedNode: "title_upgrade_button_maxed", upgradeButtonLockedNode: "title_upgrade_button_locked" } },
  RebirthDialog: { body: "RebirthBody", fields: { upgradeButtonMaxedNode: "rebirth_button_maxed", upgradeButtonLockedNode: "rebirth_button_locked" } },
  TitleWardrobeDialog: { body: "TitleWardrobeBody", fields: { wearButtonWornNode: "title_wardrobe_wear_button_worn", wearButtonHideNode: "title_wardrobe_wear_button_hide", effectiveButtonOnNode: "title_wardrobe_effective_button_on" } },
  SoulWardrobeDialog: { body: "SoulWardrobeBody", fields: { wearButtonWornNode: "soul_wardrobe_wear_button_worn", wearButtonHideNode: "soul_wardrobe_wear_button_hide", effectiveButtonOnNode: "soul_wardrobe_effective_button_on" } },
};
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function compressedUuid(uuid) {
  const s0 = uuid.replace(/-/g, "");
  let out = s0.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const a = parseInt(s0[i], 16), b = parseInt(s0[i + 1], 16), c = parseInt(s0[i + 2], 16);
    out += B64[(a << 2) | (b >> 2)] + B64[((b & 3) << 4) | c];
  }
  return out;
}
/** 把三态节点回填到 Body 组件的 @property 字段（幂等） */
function wireBodyFields(objs, prefabFile) {
  const name = path.basename(prefabFile, ".prefab");
  const spec = BODY_FIELDS[name];
  if (!spec) return false;
  const meta = JSON.parse(fs.readFileSync(P("assets/ui/components/dialogs/" + spec.body + ".ts.meta"), "utf8"));
  const type = compressedUuid(meta.uuid);
  const comp = objs.find((o) => o && o.__type__ === type);
  if (!comp) throw new Error(name + ": 找不到 Body 组件 " + spec.body + "（压缩 uuid " + type + "）");
  let changed = false;
  for (const [field, nodeName] of Object.entries(spec.fields)) {
    if (comp[field] && comp[field].__id__ >= 0) continue; // 幂等
    const idx = findButtonNode(objs, nodeName);
    if (idx < 0) throw new Error(name + ": 找不到态按钮 " + nodeName + "（无法回填 " + field + "）");
    comp[field] = { __id__: idx };
    changed = true;
    console.log("  WIRE " + name + "." + spec.body + "." + field + " -> #" + idx + " (" + nodeName + ")");
  }
  return changed;
}

const clone = (x) => JSON.parse(JSON.stringify(x));
const byId = (objs, r) => (r && Number.isInteger(r.__id__) ? objs[r.__id__] : null);
const ovValue = (ov, key) => {
  if (!ov) return null;
  if (JSON.stringify(ov.propertyPath) === JSON.stringify([key])) return ov.value;
  return null;
};

/** 按实例 override 的 _name 找按钮占位节点下标 */
function findButtonNode(objs, name) {
  for (let i = 0; i < objs.length; i++) {
    const o = objs[i];
    if (!o || o.__type__ !== "cc.Node") continue;
    const prefab = byId(objs, o._prefab);
    const inst = prefab && prefab.instance ? byId(objs, prefab.instance) : null;
    if (!inst) continue;
    for (const ref of inst.propertyOverrides || []) {
      if (ovValue(byId(objs, ref), "_name") === name) return i;
    }
  }
  return -1;
}

function bake(objs, baseName, variant) {
  const baseIdx = findButtonNode(objs, baseName);
  if (baseIdx < 0) throw new Error(`找不到按钮节点 ${baseName}`);
  const baseNode = objs[baseIdx];
  const newName = `${baseName}_${variant.suffix}`;
  if (findButtonNode(objs, newName) >= 0) return false; // 幂等

  const prefabInfo = byId(objs, baseNode._prefab);
  const inst = byId(objs, prefabInfo.instance);
  const rootInfo = objs.find((o) => o && o.__type__ === "cc.PrefabInfo" && o.nestedPrefabInstanceRoots);

  // 1) 克隆 PrefabInstance，逐条克隆 override 并改文案 / 名字 / 默认隐藏
  const instIdx = objs.push(clone(inst)) - 1;
  const newInst = objs[instIdx];
  newInst.propertyOverrides = (inst.propertyOverrides || []).map((ref) => {
    const ov = clone(byId(objs, ref));
    const key = JSON.stringify(ov.propertyPath);
    if (key === JSON.stringify(["_name"])) ov.value = newName;
    if (key === JSON.stringify(["text"]) || key === JSON.stringify(["_string"])) ov.value = variant.text;
    return { __id__: objs.push(ov) - 1 };
  });

  // 默认态之外的按钮首帧隐藏（targetInfo 指向根节点的那条 override）
  const templateOv = clone(byId(objs, (inst.propertyOverrides || [])[0]));
  templateOv.propertyPath = ["_active"];
  templateOv.value = false;
  newInst.propertyOverrides.push({ __id__: objs.push(templateOv) - 1 });

  // 禁用态：把 Sprite 底板染灰（烘进 prefab，运行时不再写 grayscale / color）
  if (variant.disabled) {
    const targetIdx = objs.push({ __type__: "cc.TargetInfo", localID: [SPRITE_FILE_ID] }) - 1;
    const colorOv = {
      __type__: "CCPropertyOverrideInfo",
      targetInfo: { __id__: targetIdx },
      propertyPath: ["_color"],
      value: { __type__: "cc.Color", r: 112, g: 108, b: 100, a: 255 },
    };
    newInst.propertyOverrides.push({ __id__: objs.push(colorOv) - 1 });
  }

  // 2) 克隆 PrefabInfo + 占位 Node
  const infoIdx = objs.push({ ...clone(prefabInfo), root: { __id__: -1 }, instance: { __id__: instIdx } }) - 1;
  const nodeIdx = objs.push({ ...clone(baseNode), _name: newName, _parent: baseNode._parent, _prefab: { __id__: infoIdx } }) - 1;
  objs[infoIdx].root = { __id__: nodeIdx };
  byId(objs, baseNode._parent)._children.push({ __id__: nodeIdx });
  if (rootInfo) rootInfo.nestedPrefabInstanceRoots.push({ __id__: nodeIdx });
  return true;
}

function main() {
  const checkOnly = process.argv.includes("--check");
  let missing = 0;
  let baked = 0;
  const dirty = new Set();
  const perFile = new Map();
  for (const spec of SPECS) {
    if (!perFile.has(spec.prefab)) perFile.set(spec.prefab, JSON.parse(fs.readFileSync(P(spec.prefab), "utf8")));
    const objs = perFile.get(spec.prefab);
    for (const variant of spec.variants) {
      const name = `${spec.base}_${variant.suffix}`;
      if (findButtonNode(objs, name) >= 0) continue;
      if (checkOnly) {
        missing += 1;
        console.log(`FAIL ${path.basename(spec.prefab)}: 缺静态按钮 ${name}（${variant.text}）`);
        continue;
      }
      bake(objs, spec.base, variant);
      baked += 1;
      dirty.add(spec.prefab);
      console.log(`BAKE ${path.basename(spec.prefab)}: ${name}（${variant.text}）`);
    }
  }
  if (!checkOnly) {
    for (const [rel, objs] of perFile) {
      if (wireBodyFields(objs, rel)) dirty.add(rel);
    }
  }
  if (checkOnly) {
    // Body @property 字段回填校验
    for (const [rel, objs] of perFile) {
      const name = path.basename(rel, ".prefab");
      const spec = BODY_FIELDS[name];
      if (!spec) continue;
      const meta = JSON.parse(fs.readFileSync(P("assets/ui/components/dialogs/" + spec.body + ".ts.meta"), "utf8"));
      const type = compressedUuid(meta.uuid);
      const comp = objs.find((o) => o && o.__type__ === type);
      for (const [field, nodeName] of Object.entries(spec.fields)) {
        const idx = findButtonNode(objs, nodeName);
        if (!comp || !comp[field] || comp[field].__id__ !== idx) {
          missing += 1;
          console.log(`FAIL ${name}: ${spec.body}.${field} 未回填到 ${nodeName}`);
        }
      }
    }
    if (missing) {
      console.error(`[check] 三态按钮 / Body 字段缺 ${missing} 处`);
      process.exitCode = 1;
    } else {
      console.log("[check] 六窗三态按钮与 Body 字段已全部烘进 prefab。");
    }
    return;
  }
  for (const [rel, objs] of perFile) {
    if (dirty.has(rel)) fs.writeFileSync(P(rel), `${JSON.stringify(objs, null, 2)}\n`);
  }
  console.log(baked ? `完成：新增 ${baked} 枚静态态按钮（幂等，可重跑）。` : "无变化：三态按钮均已在位（幂等）。");
}

main();
