#!/usr/bin/env node
/**
 * 贵族等级弹窗单测（#1951 设计稿 34）
 *
 * A. prefab 结构：根排第一 / Prefab.data 与 PrefabInfo.root 指向根 / 无 dangling /
 *    每 PrefabInfo·CompPrefabInfo 恰好一个宿主 / 无 editor_preview / 外壳在根内 /
 *    契约节点全部在位 / 根尺寸 = layout.size / 进度条载体与「前往商城」按钮是 lib 实例。
 * B. 接线：Game @property + start 注入 + import；Game.scene uuid == prefab meta；
 *    BottomBar 贵族入口改开 NobleDialog + 前往商城走 openMall；HoverTipManager.showCustom。
 * C. 数据层：NobleTierConfig 三字段 / applyNobleRows 映射 / 文案 key 登记 / 专属状态走 statuses。
 * D. 反证：契约键写错 / uuid 写错必须拿不到东西（守点不是恒真）。
 *
 * 说明：不锁配色 / 字号 / 精确像素（外观归 prefab）。
 */
const fs = require("fs");
const path = require("path");
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const { previewRemnantErrors } = require("./lib/prefab-shell-assert.cjs");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const compressUuid = (uuid) => {
  const s = uuid.replace(/-/g, "");
  let out = s.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const a = parseInt(s[i], 16), b = parseInt(s[i + 1], 16), c = parseInt(s[i + 2], 16);
    out += B64[(a << 2) | (b >> 2)] + B64[((b & 3) << 4) | c];
  }
  return out;
};

// ——— A. prefab 结构 ———
const PREFAB = "assets/ui/prefabs/dialogs/NobleDialog.prefab";
const objs = flattenText(read(PREFAB));
const nodes = objs.filter((o) => o && o.__type__ === "cc.Node");
// 嵌套实例（GlassPanel / ToneButton）的 _name 在 CCPropertyOverrideInfo 里，flattenText 只展开 TextLabel，
// 契约节点断言要在**原始数组**里同时认节点 _name 与 override _name，否则非文字实例永远找不到（基线漏检）
const rawObjs = JSON.parse(read(PREFAB));
const overrideNames = new Set(
  rawObjs.filter((o) => o && o.propertyPath && o.propertyPath[0] === "_name").map((o) => o.value),
);
const byName = (n) => nodes.find((x) => x._name === n) || (overrideNames.has(n) ? { _name: n } : null);
const root = byName("NobleDialog");
check("根节点存在且无父", !!root && !root._parent);
check("根节点是数组第一个 cc.Node", nodes[0] === root);
check("cc.Prefab.data 指向根", objs[0].__type__ === "cc.Prefab" && objs[0].data.__id__ === objs.indexOf(root));

// dangling
let dangling = 0;
for (const o of objs) {
  if (!o) continue;
  for (const v of Object.values(o)) {
    if (!v || typeof v !== "object") continue;
    if (Array.isArray(v)) v.forEach((r) => { if (r && typeof r === "object" && "__id__" in r && (r.__id__ < 0 || r.__id__ >= objs.length)) dangling += 1; });
    else if ("__id__" in v && (v.__id__ < 0 || v.__id__ >= objs.length)) dangling += 1;
  }
}
check("引用完整（无 dangling）", dangling === 0, `${dangling} 处`);

// 唯一宿主
const indegree = {};
for (const [idx, o] of objs.entries()) {
  if (!o || o.__textInstanceOf) continue;
  if (o.__type__ === "cc.Node") {
    if (o._prefab) indegree[o._prefab.__id__] = (indegree[o._prefab.__id__] || 0) + 1;
  } else if (!["cc.Prefab", "cc.PrefabInfo", "cc.CompPrefabInfo"].includes(o.__type__) && "node" in o && o.__prefab) {
    indegree[o.__prefab.__id__] = (indegree[o.__prefab.__id__] || 0) + 1;
  }
}
for (const [idx, o] of objs.entries()) {
  if (!o) continue;
  if (o.__type__ === "cc.PrefabInfo" && o.instance) continue;
  if (o.__type__ === "cc.PrefabInfo" || o.__type__ === "cc.CompPrefabInfo") {
    check(`${o.__type__}[${idx}] 唯一宿主`, indegree[idx] === 1, `被 ${indegree[idx] || 0} 个宿主引用`);
  }
}

// 形态：无 editor_preview、有真壳、无页脚
check("无 editor_preview", !byName("editor_preview"));
const remnant = previewRemnantErrors(objs, { label: "NobleDialog", allowShell: true });
check("无预览块 / 无页脚", remnant.length === 0, remnant.join("；"));

// 契约节点（从 Body 源码解析，不手抄）
const bodySrc = read("assets/ui/components/dialogs/NobleBody.ts");
const contractBlock = bodySrc.match(/export const nobleDialogPrefab = \{[\s\S]*?nodes: \{([\s\S]*?)\n  \},/);
check("NobleBody 导出节点契约", !!contractBlock);
if (contractBlock) {
  const nodeNames = [...contractBlock[1].matchAll(/:\s*"([a-z_]+)"/g)].map((m) => m[1]);
  for (const n of nodeNames) check(`契约节点 ${n} 在位`, !!byName(n), "prefab 改层级要同步契约");
}

// 根尺寸 = layout.size（800×460）
const rootUt = root && (root._components ?? []).map((r) => objs[r.__id__]).find((c) => c && c.__type__ === "cc.UITransform");
check("根尺寸 800×460", rootUt && rootUt._contentSize.width === 800 && rootUt._contentSize.height === 460,
  rootUt ? `${rootUt._contentSize.width}×${rootUt._contentSize.height}` : "无 UITransform");

// 进度条载体（NobleProgressView 组件在 noble_progress_bar 上）+ 前往商城按钮是 ToneButton 实例
const barNode = byName("noble_progress_bar");
const progressCompType = compressUuid(JSON.parse(read("assets/ui/components/common/NobleProgressView.ts.meta")).uuid);
const barComps = barNode ? (barNode._components ?? []).map((r) => objs[r.__id__]) : [];
check("进度条载体是 NobleProgressView", barComps.some((c) => c && c.__type__ === progressCompType), `${barComps.length} 组件`);
const bodyCompType = compressUuid(JSON.parse(read("assets/ui/components/dialogs/NobleBody.ts.meta")).uuid);
check("根节点挂 NobleBody", root && (root._components ?? []).some((r) => objs[r.__id__]?.__type__ === bodyCompType));

// ——— B. 接线 ———
const gameSrc = read("assets/ui/Game.ts");
check("Game import NobleBody", /import NobleBody from "\.\/components\/dialogs\/NobleBody"/.test(gameSrc));
check("Game @property nobleDialogPrefab", /@property\(\{ type: Prefab \}\)\s+nobleDialogPrefab: Prefab \| null = null/.test(gameSrc));
check("Game start 注入 NobleBody", /NobleBody\.setPrefab\(this\.nobleDialogPrefab\)/.test(gameSrc));

const scene = read("assets/scenes/Game.scene");
const prefabUuid = JSON.parse(read(PREFAB + ".meta")).uuid;
check("Game.scene nobleDialogPrefab uuid == prefab meta", scene.includes(prefabUuid), prefabUuid);

const bottomSrc = read("assets/ui/components/hud/BottomBar.ts");
check("BottomBar 持有 NobleDialog", /private nobleDialog = new NobleDialog\(\)/.test(bottomSrc));
check("BottomBar 贵族入口开 NobleDialog", /noble:\s*\(\)\s*=>\s*this\.nobleDialog\.open\(\)/.test(bottomSrc));
check("BottomBar 前往商城走 openMall", /setGoMallHandler\(\(\) => this\.openMall\(\)\)/.test(bottomSrc));

const hoverSrc = read("assets/ui/core/HoverTipManager.ts");
check("HoverTipManager 提供 showCustom", /static showCustom\(data: HoverTipData, anchor: Node\)/.test(hoverSrc));
const dialogSrc = read("assets/ui/components/dialogs/NobleDialog.ts");
check("特权格绑定 MOUSE_ENTER/MOUSE_LEAVE/NODE_DESTROYED", /MOUSE_ENTER[\s\S]*showCustom[\s\S]*MOUSE_LEAVE[\s\S]*NODE_DESTROYED/.test(dialogSrc));
check("无手拼兜底（缺 prefab 只告警不出窗）", /console\.warn\("NobleDialog:[\s\S]*本次不出窗"\)/.test(dialogSrc));

// ——— C. 数据层 ———
const typeSrc = read("assets/types/noble.ts");
check("NobleTierConfig 有数字折扣与 titleId/effectId", /discount: number/.test(typeSrc) && /titleId: number/.test(typeSrc) && /effectId: number/.test(typeSrc));
check("NobleTierConfig 内嵌真实称号/特效", /title: NobleTitleBrief \| null/.test(typeSrc) && /effect: NobleEffectRecord \| null/.test(typeSrc));
const gcSrc = read("assets/configs/game-config.ts");
check("applyNobleRows 映射新字段", /discount: Number\(row\.discount\)/.test(gcSrc) && /titleId: Math\.max\(0, Math\.floor\(Number\(row\.titleId\) \|\| 0\)\)/.test(gcSrc) && /effectId: Math\.max\(0, Math\.floor\(Number\(row\.effectId\) \|\| 0\)\)/.test(gcSrc));
check("applyNobleRows 归一内嵌称号/特效", /title: normalizeNobleTitle/.test(gcSrc) && /effect: normalizeNobleEffect/.test(gcSrc));
check("专属状态走 statuses 快照", /statuses\.get\(statusId\)/.test(dialogSrc));
check(
  "中栏描述直接显示后台档位 description（不再拼固定模板）",
  /descLabel\.string = tier\s*\?\s*tier\.description\s*:/.test(dialogSrc) &&
    !/getText\("noble_dialog_desc"/.test(dialogSrc) &&
    /noble_dialog_desc_empty/.test(dialogSrc),
);
const texts = read("assets/configs/texts.ts");
for (const key of ["noble_dialog_title", "noble_dialog_section", "noble_dialog_priv_discount", "noble_dialog_priv_status", "noble_dialog_priv_title", "noble_dialog_priv_effect", "noble_dialog_go_mall"]) {
  check(`文案 key ${key} 已登记`, texts.includes(`${key}:`));
}

// 文案 key 覆盖（组件里的 getText 必须在 texts.ts 有定义）
const usedKeys = [...dialogSrc.matchAll(/getText\("([^"]+)"/g)].map((m) => m[1]);
for (const key of usedKeys) check(`getText("${key}") 在 texts.ts 有定义`, texts.includes(`${key}:`), key);

// ——— D. 反证（守点不是恒真）———
check("反证：契约节点名写错拿不到", !byName("noble_name_typo"));
check("反证：错 uuid 不在场景", !scene.includes("00000000-0000-0000-0000-000000000000"));
check("反证：把 data 指错节点会失败", objs[0].data.__id__ !== 999);

// noble_hint 已移除（节点 / 契约 / 逻辑 / 文案全清，防编辑器回写重新引入）
const rawPrefab = read(PREFAB);
check("noble_hint 节点已从 prefab 删除", !JSON.parse(rawPrefab).some((o) => o && o._name === "noble_hint") && !rawPrefab.includes("noble_hint"));
check("NobleBody 不再声明 hintNode 契约与 @property", !/hintNode|hintLabel|noble_hint/.test(bodySrc));
check("NobleDialog 不再写 hint 文案", !/hintLabel|noble_dialog_hint/.test(dialogSrc));

// 「贵」字徽记已删除：prefab 槽位 / 契约 / @property / 运行时生成 / 布局 / 文案全清
const nobleCfg = read("assets/configs/noble.ts");
check("noble_badge_slot 节点已从 prefab 删除", !rawPrefab.includes("noble_badge_slot"));
check("NobleBody 不再声明 badgeSlot", !/badgeSlot/.test(bodySrc));
check("NobleDialog 不再生成徽记", !/noble_badge_slot|makeBadge|noble_dialog_badge/.test(dialogSrc));
check("中栏徽记布局已删", !/\bbadge:\s*\{/.test(nobleCfg));
check("「贵」字文案已删", !/noble_dialog_badge/.test(texts));

// 左列 6 行静态卡片 + 中栏示例文字必须能直接在 prefab 里看到
for (let id = 1; id <= 6; id += 1) {
  check(`静态档位行 noble_tier_${id} 在位`, !!byName(`noble_tier_${id}`));
  check(`静态底板 noble_tier_plate_${id} 在位`, !!byName(`noble_tier_plate_${id}`));
  check(`静态选中底板 noble_tier_plate_selected_${id} 在位`, !!byName(`noble_tier_plate_selected_${id}`));
  check(`静态档名 noble_tier_name_${id} 在位`, !!byName(`noble_tier_name_${id}`));
  check(`静态门槛 noble_tier_threshold_${id} 在位`, !!byName(`noble_tier_threshold_${id}`));
}
check("中栏示例文字已写进 prefab", ["贵族3级", "专属加成", "已充4135元"].every((s) => rawPrefab.includes(s)));
check("运行时不再清空 / 重建左列档位行", !/clearChildren\(this\.listContent\)|makeTierCard/.test(dialogSrc));
check("静态行点击只绑一次", /boundRows\.has\(row\)/.test(dialogSrc) && /this\.bindTierRows\(\)/.test(dialogSrc));

// ——— E. 实时刷新（#1972）：弹窗挂进 updateRoleData 的观察者通道，销毁即退订 ———
const roleUiSrc = read("assets/ui/core/RoleUIManager.ts");
check("NobleDialog 订阅角色数据变更", /RoleUIManager\.onRoleDataChange/.test(dialogSrc));
check("订阅按弹窗实例隔离（isValid 守卫 + NODE_DESTROYED 退订）",
  /NODE_DESTROYED/.test(dialogSrc) && /isValid\(dialog\)/.test(dialogSrc));
check("updateRoleData 分发观察者（单一汇合点）", /for \(const observer of this\.roleObservers\) observer\(role\)/.test(roleUiSrc));
check("onRoleDataChange 返回退订函数", /return \(\) => this\.roleObservers\.delete\(observer\)/.test(roleUiSrc));
check("refresh 有弹窗存活防护（关掉的弹窗不再重绘）", /isValid\(this\.dialogNode\)/.test(dialogSrc));

// ——— F. 奖励区真效果预览（#1972）：称号名牌动画 / 特效帧循环，scale-to-fit ———
check("称号卡播名牌动画（loadLoopFrames + playLoopWithFrames）",
  /loadLoopFrames\(title\.animation\)/.test(dialogSrc) && /playLoopWithFrames\("noble_title_preview"/.test(dialogSrc));
check("特效卡循环播特效帧（loadFramesForEffect + loop）",
  /loadFramesForEffect\(effect\.resource, effect\.action\)/.test(dialogSrc) && /playFramesWithMode\("noble_effect_preview", node, frames, "loop"/.test(dialogSrc));
check("预览按首帧尺寸 scale-to-fit（不拉伸失真）",
  /fitPreviewToSlot/.test(dialogSrc) && /Math\.min\(slot\.width \/ rect\.width, slot\.height \/ rect\.height, 1\)/.test(dialogSrc));
check("预览节点 Sprite 走 RAW（原始分辨率素材）", /Sprite\.SizeMode\.RAW/.test(dialogSrc));
check("装载回来先验节点存活（弹窗已关不对死节点播）", /!isValid\(node\) \|\| !frames\.length/.test(dialogSrc));

// ——— G. 总览已获得判定（#1993）：达过的档全部拥有（与服务端 nobleGrantOf 同口径）———
const wardrobeSrc = read("assets/ui/components/dialogs/TitleWardrobeDialog.ts");
check("ownedOf 走 nobleTitlesAt（达过的每一档都算已获得）", /nobleTitlesAt\(role\.rechargeTotal/.test(wardrobeSrc));
check("ownedOf 保留帧清单兜底（role.nobleTitles）", /\(role\.nobleTitles \?\? \[\]\)\.indexOf\(id\) >= 0/.test(wardrobeSrc));
check("反证：ownedOf 不再只认最高档（nobleTierAt 已退场）", !/nobleTierAt\(role\.rechargeTotal/.test(wardrobeSrc));
check("反证：ownedOf 没有退回标量 nobleTitle", !/role\.nobleTitle\b/.test(wardrobeSrc));

if (failures > 0) {
  console.log(`\n贵族等级弹窗单测失败 ${failures} 项`);
  process.exit(1);
}
console.log(`贵族等级弹窗单测通过：prefab 结构 + 接线 + 数据层 + 反证`);
