#!/usr/bin/env node
/**
 * 给成长弹窗 prefab 补「编辑器可见的预览数据」（原位补丁，不重烘结构）
 *
 * 生成器烘出来的 card_sample 是 _active:false 的空卡、信息三行是空串，运行时靠 Dialog 的
 * applyData / 文本填充才有内容 —— 但那样在 Cocos 编辑器里打开 prefab 只能看到空白，没法
 * 可视化调样式。本脚本只往样例实例里塞**示例数据**（激活 card_sample + 两张预览卡 +
 * 信息三行示例文案 + 中栏示例帧），不改节点结构/几何，运行时仍会被真实数据覆盖。
 *
 * 幂等：已有 card_preview_1 的 prefab 直接跳过（用户手调过的 title 不会被重复加）。
 *
 * 用法：node client/tools/patch-growth-upgrade-previews.cjs [--only rank|title|soul]
 *   --only 省略时处理全部三个；已带预览的自动跳过。
 */
const fs = require("fs");
const {
  prefabFileIds, nestedCompFileId, scriptType, appendPrefabInstance,
} = require("./lib/prefab-builder.cjs");

const vec3 = (x, y) => ({ __type__: "cc.Vec3", x, y, z: 0 });
const size = (w, h) => ({ __type__: "cc.Size", width: w, height: h });

/** 各弹窗的预览配置：卡片示例文案 + 信息三行示例 + 中栏示例帧（称号图集里取一帧当占位） */
const SPECS = {
  rank: {
    file: "client/assets/ui/features/growth-rank/RankUpgradeDialog.prefab",
    cards: [
      { name: "card_sample", step: 1, label: "初入江湖", state: "已授予", activated: true, selected: true, y: -23 },
      { name: "card_preview_1", step: 2, label: "小有名气", state: "未授予", activated: false, selected: false, y: -75 },
      { name: "card_preview_2", step: 3, label: "威震一方", state: "已授予", activated: true, selected: false, y: -127 },
    ],
    info: { info_name: "初入江湖", info_desc: "初入江湖，锋芒渐露。", info_current: "当前军衔：初入江湖" },
    frame: null, // 军衔中栏是徽记（文字示例已在生成器烘「王」），无需图集帧
  },
  soul: {
    file: "client/assets/ui/features/growth-soul/WarSoulDialog.prefab",
    cards: [
      { name: "card_sample", step: 1, label: "战魂·壹阶", state: "已激活", activated: true, selected: true, y: -23 },
      { name: "card_preview_1", step: 2, label: "战魂·贰阶", state: "未激活", activated: false, selected: false, y: -75 },
      { name: "card_preview_2", step: 3, label: "战魂·叁阶", state: "已激活", activated: true, selected: false, y: -127 },
    ],
    info: { info_name: "战魂·壹阶", info_desc: "战魂初醒，附体增援。", info_current: "当前战魂：壹阶 · 战魂·壹阶" },
    // 战魂立绘：用 resources/soul/13001 首帧当编辑器占位（运行时按配置加载对应档的真实帧覆盖）
    frame: { rel: "client/assets/resources/soul/13001.plist.meta" },
    animName: "soul_animation",
  },
  title: {
    file: "client/assets/ui/features/growth-title/TitleUpgradeDialog.prefab",
    cards: [], // 已在编辑器里手调过，幂等跳过
    info: {},
    frame: null,
  },
};

function patch(kind) {
  const spec = SPECS[kind];
  const path = spec.file;
  const doc = JSON.parse(fs.readFileSync(path, "utf8"));
  const by = (id) => (typeof id === "number" ? doc[id] : null);
  const add = (o) => { doc.push(o); return doc.length - 1; };

  // 已有预览卡 → 跳过（保护用户手调）
  const hasPreview = doc.some((o) => o && o.__type__ === "CCPropertyOverrideInfo" && o.propertyPath.join(".") === "_name" && o.value === "card_preview_1");
  if (hasPreview) {
    console.log(`${kind}: 已有预览卡，跳过（幂等）`);
    return;
  }

  // 找 card_sample 的 PrefabInstance
  const sampleInstIdx = doc.findIndex((o) => o && o.__type__ === "cc.PrefabInstance" &&
    (o.propertyOverrides || []).some((r) => {
      const ov = by(r.__id__);
      return ov && ov.propertyPath.join(".") === "_name" && ov.value === "card_sample";
    }));
  if (sampleInstIdx < 0) throw new Error(`${kind}: 找不到 card_sample 实例`);

  const cardIds = prefabFileIds("ui/features/card/Card.prefab");
  const labelComp = nestedCompFileId("ui/features/base/TextLabel.prefab", "cc.Label");
  const spriteComp = nestedCompFileId("ui/features/base/SpriteSlot.prefab", "cc.Sprite");
  const cardRoot = [cardIds.nodes.Card];
  const cardComp = [cardIds.comps[`Card|${scriptType("ui/features/card/Card.ts.meta")}`]];
  const textSlot = (slotId) => [slotId, labelComp];
  // Card.prefab 的三个 TextLabel 槽位 localID（从 PrefabInfo.fileId 读，稳定）
  const stepSlot = "K9FWKj1987RCxfMaF1HOfm";
  const nameSlot = "1IkhrP6Ep2dGN9zjGUkSzI";
  const stateSlot = "yys01dINNRAh+kH+MBvZ8k";

  function overridesOf(instIdx) {
    return (doc[instIdx].propertyOverrides || []).map((r) => by(r.__id__));
  }
  function setOverride(instIdx, localID, propertyPath, value) {
    const key = JSON.stringify(localID) + "|" + propertyPath.join(".");
    for (const ov of overridesOf(instIdx)) {
      const cur = by(ov.targetInfo.__id__);
      if (!cur) continue;
      if (JSON.stringify(cur.localID) + "|" + ov.propertyPath.join(".") === key) {
        ov.value = value;
        return;
      }
    }
    const ti = add({ __type__: "cc.TargetInfo", localID });
    const oi = add({ __type__: "CCPropertyOverrideInfo", targetInfo: { __id__: ti }, propertyPath, value });
    doc[instIdx].propertyOverrides.push({ __id__: oi });
  }
  function paintCard(instIdx, c) {
    setOverride(instIdx, cardRoot, ["_active"], true);
    setOverride(instIdx, cardRoot, ["_lpos"], vec3(0, c.y));
    setOverride(instIdx, cardComp, ["step"], c.step);
    setOverride(instIdx, cardComp, ["label"], c.label);
    setOverride(instIdx, cardComp, ["stateText"], c.state);
    setOverride(instIdx, cardComp, ["activated"], c.activated);
    setOverride(instIdx, cardComp, ["selected"], c.selected);
    setOverride(instIdx, textSlot(stepSlot), ["_string"], String(c.step));
    setOverride(instIdx, textSlot(nameSlot), ["_string"], c.label);
    setOverride(instIdx, textSlot(stateSlot), ["_string"], c.state);
  }

  // 1) 样例卡填示例数据
  if (spec.cards.length) {
    paintCard(sampleInstIdx, spec.cards[0]);
    // 2) 复制样例卡的子节点 contentSize 到两张预览卡（保持编辑器里样式一致）
    const childSizes = overridesOf(sampleInstIdx)
      .filter((ov) => ov.propertyPath.join(".") === "_contentSize")
      .filter((ov) => {
        const ti = by(ov.targetInfo.__id__);
        return ti && JSON.stringify(ti.localID) !== JSON.stringify(cardRoot);
      })
      .map((ov) => ({ localID: by(ov.targetInfo.__id__).localID, value: ov.value }));

    const contentIdx = doc.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === `${kind}_list_content`);
    if (contentIdx < 0) throw new Error(`${kind}: 找不到 ${kind}_list_content`);
    const rootNode = doc.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    const rootInfo = by(rootNode._prefab.__id__);
    if (!rootInfo.nestedPrefabInstanceRoots) rootInfo.nestedPrefabInstanceRoots = [];
    const builder = { objs: doc, name: kind, nestedRoots: rootInfo.nestedPrefabInstanceRoots, add };

    for (const c of spec.cards.slice(1)) {
      const stub = appendPrefabInstance(builder, contentIdx, { rel: "ui/features/card/Card.prefab", name: c.name });
      const instIdx = by(by(stub)._prefab.__id__).instance.__id__;
      for (const child of childSizes) setOverride(instIdx, child.localID, ["_contentSize"], child.value);
      paintCard(instIdx, c);
    }
  }

  // 3) 信息三行示例文案
  for (const [name, text] of Object.entries(spec.info)) {
    const instIdx = doc.findIndex((o) => o && o.__type__ === "cc.PrefabInstance" &&
      (o.propertyOverrides || []).some((r) => {
        const ov = by(r.__id__);
        return ov && ov.propertyPath.join(".") === "_name" && ov.value === name;
      }));
    if (instIdx < 0) throw new Error(`${kind}: 找不到 ${name}`);
    setOverride(instIdx, [labelComp], ["_string"], text);
  }

  // 4) 中栏示例帧
  if (spec.frame) {
    const meta = JSON.parse(fs.readFileSync(spec.frame.rel, "utf8"));
    const firstFrame = Object.values(meta.subMetas)[0];
    if (!firstFrame || !firstFrame.uuid) throw new Error(`${kind}: 示例帧不存在`);
    const frame = { __uuid__: firstFrame.uuid, __expectedType__: "cc.SpriteFrame" };
    const instIdx = doc.findIndex((o) => o && o.__type__ === "cc.PrefabInstance" &&
      (o.propertyOverrides || []).some((r) => {
        const ov = by(r.__id__);
        return ov && ov.propertyPath.join(".") === "_name" && ov.value === spec.animName;
      }));
    if (instIdx < 0) throw new Error(`${kind}: 找不到 ${spec.animName}`);
    setOverride(instIdx, [spriteComp], ["_spriteFrame"], frame);
  }

  // 归一化根 PrefabInfo 的 nestedPrefabInstanceRoots：Cocos 要求 {__id__} 形式，
  // appendPrefabInstance 可能登记成裸数字（编辑器不认成实例 / 审计会红）。
  const rootNode = doc.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  const rootInfo = by(rootNode._prefab.__id__);
  if (Array.isArray(rootInfo.nestedPrefabInstanceRoots)) {
    rootInfo.nestedPrefabInstanceRoots = rootInfo.nestedPrefabInstanceRoots.map((r) =>
      typeof r === "number" ? { __id__: r } : r);
  }

  fs.writeFileSync(path, JSON.stringify(doc, null, 2) + "\n", "utf8");
  console.log(`${kind}: 已补预览数据 → ${path}`);
}

const onlyIdx = process.argv.indexOf("--only");
const only = onlyIdx >= 0 ? process.argv[onlyIdx + 1] : null;
if (only && !SPECS[only]) throw new Error(`--only 只接受 rank|title|soul，收到：${only}`);
for (const kind of Object.keys(SPECS)) {
  if (!only || only === kind) patch(kind);
}
