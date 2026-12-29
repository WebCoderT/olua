#!/usr/bin/env node
/**
 * A 类整改（TS 只写逻辑、不改 UI）：给 rank/title 升级弹窗的 card_sample 实例挂
 * mounted cc.Button（transition=SCALE, zoomScale=1.05），让运行时 cloneCard() 不再
 * addComponent(Button) / 设 transition。
 *
 * 最小补丁：只在这两个弹窗的样例实例上加一个 mounted component，不重烘、不碰手调样式。
 * Card.prefab 全局不动（其他调用点仍各自 addComponent，避免重复组件）。
 * 幂等：已有 mounted Button 则跳过。
 *
 * 用法：node client/tools/patch-upgrade-card-button.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const TARGETS = [
  "assets/ui/features/growth-rank/RankUpgradeDialog.prefab",
  "assets/ui/features/growth-title/TitleUpgradeDialog.prefab",
];
const CARD_ROOT_FILEID = "DQJr9LuuRSXUGkGMMemuyd"; // Card.prefab 根节点 fileId（样例实例的 source）

// 照抄 DialogFrame.prefab 的 cc.Button（transition=3=SCALE, zoomScale=1.05, duration=0.1）
function makeButton() {
  return {
    __type__: "cc.Button",
    _name: "",
    _objFlags: 0,
    __editorExtras__: {}, // 下面填 mountedRoot
    node: null,
    _enabled: true,
    __prefab: null,
    clickEvents: [],
    _interactable: true,
    _transition: 3,
    _normalColor: { __type__: "cc.Color", r: 255, g: 255, b: 255, a: 255 },
    _hoverColor: { __type__: "cc.Color", r: 232, g: 200, b: 135, a: 255 },
    _pressedColor: { __type__: "cc.Color", r: 194, g: 146, b: 69, a: 255 },
    _disabledColor: { __type__: "cc.Color", r: 110, g: 82, b: 40, a: 255 },
    _normalSprite: null,
    _hoverSprite: null,
    _pressedSprite: null,
    _disabledSprite: null,
    _duration: 0.1,
    _zoomScale: 1.05,
    _target: null,
    _id: "",
  };
}

let changed = 0;
for (const rel of TARGETS) {
  const file = path.join(ROOT, rel);
  const objs = JSON.parse(fs.readFileSync(file, "utf8"));

  // 1) 找样例节点：其 _prefab.instance 是 PrefabInstance，propertyOverrides 含 _name=card_sample
  let sampleNodeIdx = -1;
  let piIdx = -1;
  for (let i = 0; i < objs.length; i++) {
    const o = objs[i];
    if (o.__type__ !== "cc.Node" || !o._prefab) continue;
    const pf = objs[o._prefab.__id__];
    if (!pf || !pf.instance) continue;
    const pi = objs[pf.instance.__id__];
    if (!pi || pi.__type__ !== "cc.PrefabInstance") continue;
    const hasSampleName = (pi.propertyOverrides || []).some((r) => {
      const ov = objs[r.__id__];
      return ov && Array.isArray(ov.propertyPath) && ov.propertyPath[0] === "_name" && ov.value === "card_sample";
    });
    if (hasSampleName) { sampleNodeIdx = i; piIdx = pf.instance.__id__; break; }
  }
  if (sampleNodeIdx < 0) throw new Error(`${rel}: card_sample 实例未找到`);

  const pi = objs[piIdx];
  const mounted = pi.mountedComponents || [];
  // 幂等：已有 mounted Button 则跳过整个文件
  let hasButton = false;
  for (const r of mounted) {
    const info = objs[r.__id__];
    for (const c of info?.components || []) {
      if (objs[c.__id__]?.__type__ === "cc.Button") hasButton = true;
    }
  }
  if (hasButton) {
    console.log(`${rel}: card_sample 已有 mounted Button，跳过`);
    continue;
  }
  if (mounted.length) throw new Error(`${rel}: card_sample 已有非 Button 的 mountedComponents，需人工检查`);

  // 2) append: TargetInfo -> cc.Button -> MountedComponentsInfo
  const tiIdx = objs.push({ __type__: "cc.TargetInfo", localID: [CARD_ROOT_FILEID] }) - 1;
  const btn = makeButton();
  btn.__editorExtras__.mountedRoot = { __id__: sampleNodeIdx };
  const btnIdx = objs.push(btn) - 1;
  const mciIdx = objs.push({
    __type__: "cc.MountedComponentsInfo",
    targetInfo: { __id__: tiIdx },
    components: [{ __id__: btnIdx }],
  }) - 1;

  pi.mountedComponents = [{ __id__: mciIdx }];
  fs.writeFileSync(file, JSON.stringify(objs, null, 2) + "\n");
  changed += 1;
  console.log(`${rel}: card_sample(node#${sampleNodeIdx}) 挂 mounted Button #${btnIdx} OK`);
}
console.log(`完成：${changed} 个 prefab 已更新`);
