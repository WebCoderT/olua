#!/usr/bin/env node
/**
 * 统一按钮 prefab 守点：全项目只有 lib/PrimaryButton.prefab 一枚按钮
 *
 * 原通用 ToneButton.prefab 与 9 枚档位按钮（Normal/Gold/Danger/Ghost/Disabled/
 * SolidJade/SolidEmber/SolidGold/SolidStone）均已删除，所有引用统一到 PrimaryButton，
 * 实例上的 tone override 全部清除（外观由 prefab 组件写死的 primary 决定）。
 *
 * 本守点查四件事：
 * A. PrimaryButton 存在、tone 写死 primary、结构完整（root + Graphics + Button + 内嵌 TextLabel）；
 * B. 其余 9 份按钮 prefab / meta 确实不在磁盘上；
 * C. 全项目 prefab/scene 没有任何按钮实例写 tone override，引用全部指向 PrimaryButton；
 * D. 所有按钮实例的静态 Label 文字与组件 text 一致（否则未走 onLoad 时会露出占位字）；
 * E. 旧通用 ToneButton.prefab 也没复活。
 *
 * 用法：node client/tools/test-tone-button-variants.cjs
 */
const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(PROJECT_ROOT, "assets");
const LIB = path.join(ASSETS, "ui/prefabs/lib");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8"));
const OTHER_BUTTONS = ["NormalButton", "GoldButton", "DangerButton", "GhostButton", "DisabledButton", "SolidJadeButton", "SolidEmberButton", "SolidGoldButton", "SolidStoneButton"];
/** 任一按钮 prefab 的 meta uuid（含已删除的，用来查残留引用） */
const BUTTON_UUIDS = new Set([
  "86f5e5ce-e290-44bb-b7c3-93cc9d33ab5c", // PrimaryButton
  "8eb86eb6-4137-4c63-b781-46be30dcf9d0", "627390cc-58c9-4487-bfa6-01c5b4e7c0a1",
  "ec847038-5a78-49f7-9f50-eb994cd1f9bc", "10bc8de7-a900-45d8-8b91-ba3c6fb29829",
  "4b48d884-80f4-4871-8f6b-dedfee516890", "e55e567b-ac25-4312-871b-1ab853affc94",
  "b0634b78-1ebc-4d8c-bdeb-a4ad2d966b8a", "35553716-368b-4b28-91aa-1bf5647e816a",
  "4685840a-3471-4c5a-8ca1-ea6f565635c2",
]);
const PRIMARY_UUID = "86f5e5ce-e290-44bb-b7c3-93cc9d33ab5c";
const OLD_UUID = "64e38a47-f8ec-4bde-8abb-a4040bbcb35b";
/** PrimaryButton 内 ToneButton 组件 / TextLabel 里 cc.Label 的 fileId（取自源 prefab） */
const TEXT_COMP_FILE_ID = "/4O2QIsO5RjyTd3m0+1RSE";
const LABEL_TARGET = ["Fvdst4X2cDv0rjLF52esUS", "E62v5OrrFj1hln+43HCFhk"];

const TONE_COMP = (o) =>
  o && o.labelNode !== undefined && o.__prefab !== undefined && typeof o.__type__ === "string" && !o.__type__.startsWith("cc.");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

function scan(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) scan(f, out);
    else if (/\.(prefab|scene)$/.test(e.name)) out.push(f);
  }
  return out;
}

try {
  console.log("\n— A. PrimaryButton —");
  const pbRel = "assets/ui/prefabs/lib/PrimaryButton.prefab";
  const pbMetaRel = pbRel + ".meta";
  check("PrimaryButton.prefab 存在", fs.existsSync(path.join(PROJECT_ROOT, pbRel)));
  check("PrimaryButton.prefab.meta 存在", fs.existsSync(path.join(PROJECT_ROOT, pbMetaRel)));
  if (fs.existsSync(path.join(PROJECT_ROOT, pbRel))) {
    const objs = readJson(pbRel);
    const comp = objs.find(TONE_COMP);
    const root = objs.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    check("有 ToneButton 组件", !!comp);
    check("tone 写死 = primary", comp?.tone === "primary", JSON.stringify(comp?.tone));
    check("根节点名 = PrimaryButton", root?._name === "PrimaryButton", root?._name);
    const types = objs.filter(Boolean).map((o) => o.__type__);
    for (const t of ["cc.UITransform", "cc.Button", "cc.PrefabInstance", "cc.PrefabInfo", "cc.CompPrefabInfo"]) {
      check(`保留 ${t}`, types.includes(t));
    }
    // 正式外观是 Sprite 图片底；Graphics 只给纯代码建的按钮兜底，不能出现在 prefab 源上
    check("保留图片底 cc.Sprite", types.includes("cc.Sprite"));
    check("prefab 源上没有多余 cc.Graphics", !types.includes("cc.Graphics"));
  }
  check("meta uuid = 迁移脚本常量", readJson(pbMetaRel).uuid === PRIMARY_UUID, readJson(pbMetaRel).uuid);

  console.log("\n— B. 其余 9 份已删除 —");
  const files = scan(LIB);
  for (const name of OTHER_BUTTONS) {
    check(`${name}.prefab 已删除`, !files.some((f) => path.basename(f) === `${name}.prefab`));
    check(`${name}.prefab.meta 已删除`, !fs.existsSync(path.join(LIB, `${name}.prefab.meta`)));
  }
  check("旧 ToneButton.prefab 已删除", !fs.existsSync(path.join(LIB, "ToneButton.prefab")));
  check("旧 ToneButton.prefab.meta 已删除", !fs.existsSync(path.join(LIB, "ToneButton.prefab.meta")));

  console.log("\n— C. 全项目引用统一 —");
  let instances = 0;
  let toneOverrides = 0;
  const stale = [];
  for (const file of scan(ASSETS)) {
    const text = fs.readFileSync(file, "utf8");
    if (![...BUTTON_UUIDS].some((u) => text.includes(u)) && !text.includes(OLD_UUID)) continue;
    if (text.includes(OLD_UUID) || [...BUTTON_UUIDS].some((u) => u !== PRIMARY_UUID && text.includes(u))) {
      stale.push(path.relative(ASSETS, file));
    }
    const objs = JSON.parse(text);
    for (const o of objs) {
      if (!o || o.__type__ !== "cc.PrefabInfo" || !o.asset || !BUTTON_UUIDS.has(o.asset.__uuid__)) continue;
      instances++;
      const inst = o.instance ? objs[o.instance.__id__] : null;
      for (const ref of inst?.propertyOverrides ?? []) {
        const ov = objs[ref.__id__];
        if (ov && Array.isArray(ov.propertyPath) && ov.propertyPath.join(".") === "tone") toneOverrides++;
      }
    }
  }
  check("没有任何 prefab/scene 引旧按钮 uuid", stale.length === 0, stale.join(", "));
  check("按钮实例仍有（活性证据）", instances >= 50, `${instances} 个`);
  check("按钮实例全部无 tone override", toneOverrides === 0, `${toneOverrides} 条`);
  const users = scan(ASSETS).filter((f) => fs.readFileSync(f, "utf8").includes(PRIMARY_UUID));
  check("PrimaryButton 被多份资源引用（活性证据）", users.length >= 15, `${users.length} 份`);

  console.log("\n— D. 静态文字 = 组件文字 —");
  const deref = (objs, ref) => (ref && typeof ref === "object" && "__id__" in ref ? objs[ref.__id__] : ref);
  const sameIds = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
  const pbObjs = readJson(pbRel);
  const sourceLabel = pbObjs.find(
    (o) => o && o.__type__ === "CCPropertyOverrideInfo" && o.propertyPath?.join(".") === "_string" && sameIds(deref(pbObjs, o.targetInfo)?.localID, [LABEL_TARGET[1]]),
  );
  check("PrimaryButton 源 prefab 无通用占位字", sourceLabel?.value === "", JSON.stringify(sourceLabel?.value));
  const badText = [];
  let labelOverrides = 0;
  for (const file of scan(ASSETS)) {
    const objs = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const info of objs) {
      if (!info || info.__type__ !== "cc.PrefabInfo" || info.asset?.__uuid__ !== PRIMARY_UUID) continue;
      const inst = info.instance ? objs[info.instance.__id__] : null;
      if (!inst) continue;
      let text = null;
      let label = null;
      for (const ref of inst.propertyOverrides ?? []) {
        const ov = objs[ref?.__id__];
        if (!ov || ov.__type__ !== "CCPropertyOverrideInfo") continue;
        const localID = deref(objs, ov.targetInfo)?.localID;
        if (sameIds(localID, [TEXT_COMP_FILE_ID]) && ov.propertyPath?.join(".") === "text") text = ov.value;
        if (sameIds(localID, LABEL_TARGET) && ov.propertyPath?.join(".") === "_string") label = ov.value;
      }
      if (label !== null) labelOverrides++;
      if (label !== (text ?? "")) {
        badText.push(`${path.relative(ASSETS, file)}: ${JSON.stringify(text)} → ${JSON.stringify(label)}`);
      }
    }
  }
  check("全部按钮实例静态文字与组件 text 一致", badText.length === 0, badText.join("; "));
  check("按钮实例带静态文字 override（活性证据）", labelOverrides >= 50, `${labelOverrides} 个`);

  if (failures === 0) {
    console.log("\nPASS：按钮统一（PrimaryButton 唯一 / 其余已删 / 引用、override 与静态文字干净）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
