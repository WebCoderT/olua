#!/usr/bin/env node
/**
 * 物品详情弹窗「静态标签槽」守点
 *
 * 背景：详情弹窗原来纯代码逐行拼装；第一轮 prefab 化仍把「等级 / 掉落者 / 物理攻击 /
 * 战斗力」这些标签当字符串由代码填写，编辑器里看不到也改不了。现在所有必要标签都
 * 烘进 GoodDetailDialog.prefab 的真实节点，Body 只填数值 / 动态色 / 显隐。
 *
 * 守六件事：
 * 1. prefab 结构齐全（底板 / 背景 / 图标边框 / 标题 / 固定行含职业 / 3 溯源 / 3 标签槽 / 8+8 属性行 / 战斗力）；
 * 2. 必要标签确实写死在 prefab 的 TextLabel override 里（不是运行时字符串）；
 * 3. Body 的 49 个 @property 在 prefab 里都指向真实节点，且不再 clone 模板；
 * 4. dialog-builder 只传结构化数值，不再拼整行文案 / 不再按名字找属性标签；
 * 5. 装备边框节点烘在图标下（56×56 / CUSTOM / trim / inactive），填充复用背包格同一入口；
 * 6. Game.scene 静态注入 + catalog 登记 + 无代码手拼兜底。
 *
 * 只守形状与接线，不锁具体像素（改字号换配色断言照样过）。
 * 用法：node client/tools/test-good-detail-prefab.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const json = (rel) => JSON.parse(read(rel));

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) { failures += 1; console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`); }
  else console.log(`  [ok] ${name}`);
};
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function compressUuid(uuid) {
  const s = uuid.replace(/-/g, "");
  let out = s.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const a = parseInt(s[i], 16), b = parseInt(s[i + 1], 16), c = parseInt(s[i + 2], 16);
    out += BASE64[(a << 2) | (b >> 2)] + BASE64[((b & 3) << 4) | c];
  }
  return out;
}

const PREFAB = "assets/ui/prefabs/dialogs/GoodDetailDialog.prefab";
const BODY_TS = "assets/ui/components/dialogs/GoodDetailBody.ts";
const BUILDER = "assets/ui/helpers/parts/dialog-builder.ts";
const GAME_TS = "assets/ui/Game.ts";
const GAME_SCENE = "assets/scenes/Game.scene";
const CATALOG = "tools/lib/prefab-catalog.cjs";
const ATTR_KEYS = [
  "physicalAttack", "magicAttack", "taoistAttack",
  "maxHp", "physicalDefense", "magicDefense", "taoistDefense", "hpRecover",
];

console.log("— A. prefab 静态结构 —");
const objs = json(PREFAB);
const nodes = objs.filter((o) => o && o.__type__ === "cc.Node");
const byName = new Map(nodes.map((n) => [n._name, n]));
const requiredNodes = [
  "GoodDetailDialog", "good_detail_background", "good_detail_content",
  "header", "good_detail_image", "good_detail_border", "good_detail_title_equip",
  "good_detail_title_prefix", "good_detail_title_name", "good_detail_title_suffix", "good_detail_title_plain",
  "good_detail_info", "good_detail_occupation", "good_detail_recycle", "good_detail_bound",
  "good_detail_origin_role", "good_detail_origin_monster", "good_detail_origin_time",
  "good_detail_tag_row", "good_detail_tag_0", "good_detail_tag_1", "good_detail_tag_2",
  "good_detail_description", "good_detail_content_body", "good_detail_compare_hint",
  "good_detail_compare_section", "good_detail_compare_title", "compare_combat",
  ...ATTR_KEYS.flatMap((key) => [`attr_${key}`, `compare_${key}`]),
];
for (const name of requiredNodes) check(`节点 ${name} 存在`, byName.has(name));
check("旧模板区已删除（没有可克隆的模板）", !byName.has("good_detail_templates") && ![...byName.keys()].some((n) => n.startsWith("good_detail_tpl_")));
check("背景空槽在最底（root 首个子节点）", objs[1]._children[0] && objs[objs[1]._children[0].__id__]._name === "good_detail_background");
// 职业行紧跟等级下方
const contentOrder = (byName.get("good_detail_content")?._children ?? []).map((r) => objs[r.__id__]?._name);
check("职业行紧跟等级下方", contentOrder.indexOf("good_detail_info") >= 0 && contentOrder.indexOf("good_detail_occupation") === contentOrder.indexOf("good_detail_info") + 1, contentOrder.slice(0, 4).join(" → "));
// 装备边框节点：挂在图标下、56×56 / CUSTOM / trim / inactive（与 Slot.prefab 同口径）
const borderNode = byName.get("good_detail_border");
const iconNode = byName.get("good_detail_image");
const borderParentName = borderNode && borderNode._parent && objs[borderNode._parent.__id__]?._name;
check("边框挂在 good_detail_image 下（不是动态建）", borderParentName === "good_detail_image", `父节点 ${borderParentName}`);
check("边框默认 inactive", borderNode && borderNode._active === false);
const borderComps = (borderNode?._components ?? []).map((r) => objs[r.__id__]?.__type__);
check("边框挂 cc.UITransform + cc.Sprite（不挂 Graphics）", borderComps.includes("cc.UITransform") && borderComps.includes("cc.Sprite") && !borderComps.includes("cc.Graphics"));
const borderTransform = borderNode && objs.find((o) => o && o.__type__ === "cc.UITransform" && (borderNode._components ?? []).some((r) => objs[r.__id__] === o));
check("边框 56×56 包在 40×40 图标外", borderTransform && borderTransform._contentSize?.width === 56 && borderTransform._contentSize?.height === 56);
const borderSprite = borderNode && objs.find((o) => o && o.__type__ === "cc.Sprite" && (borderNode._components ?? []).some((r) => objs[r.__id__] === o));
check("边框 Sprite CUSTOM + trim（与装备边框图集同口径）", borderSprite && borderSprite._sizeMode === 1 && borderSprite._isTrimmedMode === true);
const rootComps = (objs[1]._components ?? []).map((r) => objs[r.__id__]?.__type__);
check("根节点挂 VectorPlate 底板", rootComps.some((t) => t && t !== "cc.UITransform" && t !== "cc.Graphics" && t !== "cc.Layout"));
for (const name of ["good_detail_content_body", "good_detail_compare_section"]) {
  const group = byName.get(name);
  const layout = group && objs.find((o) => o && o.__type__ === "cc.Layout" && (group._components ?? []).some((r) => r.__id__ === objs.indexOf(o)));
  check(`${name} 是 VERTICAL/CONTAINER/spacingY=3`,
    !!group && !!layout && layout._layoutType === 2 && layout._resizeMode === 1 && layout._spacingY === 3,
    layout ? `${layout._layoutType}/${layout._resizeMode}/${layout._spacingY}` : "无 Layout");
}

console.log("— B. 必要标签写死在 prefab —");
const baked = new Set(objs.filter((o) => o && Array.isArray(o.propertyPath) && o.propertyPath[0] === "_string").map((o) => o.value));
const requiredLabels = [
  "等级", "职业", "回收价", "绑定元宝", "已绑定 · 不可交易",
  "掉落者", "怪物", "掉落于",
  "物理攻击", "魔法攻击", "道术攻击", "最大血量", "物理防御", "魔法防御", "道术防御", "每秒回血",
  "按住 Ctrl 与身上装备对比", "对比 · 身上穿戴", "战斗力",
];
for (const text of requiredLabels) check(`标签写死「${text}」`, baked.has(text));

console.log("— C. Body @property 与 prefab 引用对齐 —");
const bodyType = compressUuid(json("assets/ui/components/dialogs/GoodDetailBody.ts.meta").uuid);
const bodyComp = objs.find((o) => o && o.__type__ === bodyType);
check("Body 组件实例存在", !!bodyComp);
const refKeys = bodyComp ? Object.keys(bodyComp).filter((k) => k.endsWith("Node")) : [];
check("Body 有 49 个节点引用", refKeys.length === 49, `实际 ${refKeys.length}`);
check("Body 引用 borderNode", refKeys.includes("borderNode"));
check("Body 引用职业行的节点与值节点", refKeys.includes("occupationNode") && refKeys.includes("occupationValueNode"));
let dangling = 0;
for (const key of refKeys) {
  const ref = bodyComp[key];
  const target = ref && objs[ref.__id__];
  if (!target || target.__type__ !== "cc.Node") { dangling += 1; console.log(`    ${key} → 悬空`); }
}
check("所有节点引用指向真实 cc.Node", dangling === 0, `${dangling} 个悬空`);
const bodySrc = read(BODY_TS);
for (const key of refKeys) check(`Body 源码声明 @property ${key}`, new RegExp(`@property\\(\\{ type: Node \\}\\) public ${key}\\b`).test(bodySrc));
check("不再克隆模板行", !/instantiate\(this\.tpl|cloneLine\(|cloneAttrRow\(/.test(bodySrc));
check("不碰写死的名称节点（只写 value 子节点）", !/getChildByName\("name"\)/.test(bodySrc) && /getChildByName\("value"\)/.test(bodySrc));
check("填完强制重排父 Layout（显隐静态行后 CONTAINER 高度不自动变）", /content\.getComponent\(Layout\)\?\.updateLayout\(true\)/.test(bodySrc));
check("属性 key 顺序与 prefab 节点命名同源", /GOOD_DETAIL_ATTRIBUTE_ROWS[\s\S]*?physicalAttack[\s\S]*?hpRecover/.test(bodySrc));

console.log("— D. dialog-builder 只传结构化数值 —");
const builder = read(BUILDER);
check("调用 GoodDetailBody.mount", /GoodDetailBody\.mount\(data\)/.test(builder));
check("组装 GoodDetailData", /const data:\s*GoodDetailData\s*=/.test(builder));
check("import GoodDetailBody", /import GoodDetailBody[,\s]/.test(builder));
const fnStart = builder.indexOf("export function createGoodDetailDialog");
const fnEnd = builder.indexOf("\n  /**", fnStart + 10);
const fnBody = builder.slice(fnStart, fnEnd > 0 ? fnEnd : undefined);
check("不再逐个 createLabel / createSprite 拼行", !/UiHelper\.createLabel\(|UiHelper\.createSprite\(/.test(fnBody));
check("不再取属性显示名（标签已在 prefab）", !/goodShowAttributesLabel/.test(fnBody));
check("传 level / slotLabel / recyclePrice", /data\.level\s*=/ .test(fnBody) && /data\.slotLabel\s*=/.test(fnBody) && /data\.recyclePrice\s*=/.test(fnBody));
check("绑定与 Ctrl 提示只传布尔", /data\.bound\s*=\s*true/.test(fnBody) && /data\.compareHint\s*=\s*true/.test(fnBody));
check("溯源只传原始值", /data\.origins\s*=\s*\{/.test(fnBody) && /role:\s*origin\.role/.test(fnBody) && /monster:\s*origin\.monster/.test(fnBody));
check("属性 / 对比只传 key + 值", /key:\s*attr as GoodDetailAttributeKey/.test(fnBody) && /key:\s*key as GoodDetailAttributeKey/.test(fnBody));
check("不再拼写死标签的文案 key", !/label_good_detail_info|label_good_detail_recycle|label_good_detail_bound|label_good_detail_origin_role|label_good_detail_compare_hint|label_good_detail_compare_title|label_combat/.test(fnBody));
check("边框填充复用背包格同一入口 applyEquipmentBorderTo", /import\s*\{[^}]*applyEquipmentBorderTo[^}]*\}\s*from\s*"\.\/item-parts"/.test(builder) && /applyEquipmentBorderTo\(mounted\.border,\s*good\)/.test(fnBody));
check("Body mount 返回 border 节点", /return \{ node, background: body\.backgroundNode, border: body\.borderNode \}/.test(bodySrc));
// 职业：从装备名后缀剥出、单独传值、标题只留纯名称
const equipmentsSrc = read("assets/configs/equipments.ts");
check("equipments 有职业剥离纯函数", /export function splitEquipmentNameOccupation\(/.test(equipmentsSrc) && /·\$\{occupation\}/.test(equipmentsSrc));
check("三种职业后缀齐全", ["魔法师", "战士", "道士"].every((s) => equipmentsSrc.includes(`"${s}"`)));
check("builder import 职业剥离函数", /import\s*\{[^}]*splitEquipmentNameOccupation[^}]*\}\s*from\s*"\.\.\/\.\.\/\.\.\/configs\/equipments"/.test(builder));
check("标题用剥掉职业后的纯名", /name:\s*nameParts\.label/.test(fnBody) && /splitEquipmentNameOccupation\(parts\.label\)/.test(fnBody));
check("职业单独传给 data.occupation", /if \(nameParts\.occupation\) data\.occupation\s*=\s*nameParts\.occupation/.test(fnBody));
check("Body 按职业值显隐职业行", /this\.occupationNode!\.active\s*=\s*!!data\.occupation/.test(bodySrc) && /this\.setLabel\(this\.occupationValueNode!/.test(bodySrc));

console.log("— E. 静态注入 + 登记 + 无手拼兜底 —");
const gameTs = read(GAME_TS);
check("Game.ts 有 @property goodDetailDialogPrefab", /@property\(\{ type: Prefab \}\)\s*goodDetailDialogPrefab/.test(gameTs));
check("Game.ts start 注入 GoodDetailBody.setPrefab", /GoodDetailBody\.setPrefab\(this\.goodDetailDialogPrefab\)/.test(gameTs));
const scene = read(GAME_SCENE);
check("Game.scene 引用 prefab uuid", scene.includes(json(`${PREFAB}.meta`).uuid));
const catalog = read(CATALOG);
check("catalog 登记 GoodDetailDialog: item", /GoodDetailDialog:\s*"item"/.test(catalog));
check("mount 未注入时直接抛错（无代码手拼兜底）", /throw new Error\("GoodDetailDialog\.prefab 未注入/.test(bodySrc));

if (failures === 0) {
  console.log("\nPASS：物品详情弹窗静态标签槽（结构 / 标签 / 引用 / 数据 / 注入）全部通过。");
} else {
  console.log(`\nFAIL：${failures} 项未通过。`);
  process.exit(1);
}
