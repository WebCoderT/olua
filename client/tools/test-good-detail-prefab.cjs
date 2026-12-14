#!/usr/bin/env node
/**
 * 物品详情弹窗逻辑守点（只验逻辑，不验 UI / 数据）
 *
 * 本脚本只检验行为逻辑：Body 源码结构（不克隆模板、只写 value 子节点、填完重排 Layout）、
 * dialog-builder 的数据传递（只传结构化数值、不拼整行文案）、职业剥离纯函数、Game.ts 注入、
 * catalog 登记，以及 prefab 未注入时的 throw 兜底。
 *
 * prefab / scene 的节点形状、几何尺寸、组件类型、override、uuid、文案 key 与具体配置数值
 * 一律不检查——UI 形状由编辑器保证，不在测试里复刻；数据取值也不在本脚本断言范围内。
 *
 * 用法：node client/tools/test-good-detail-prefab.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) { failures += 1; console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`); }
  else console.log(`  [ok] ${name}`);
};

const BODY_TS = "assets/ui/components/dialogs/GoodDetailBody.ts";
const BUILDER = "assets/ui/helpers/parts/dialog-builder.ts";
const GAME_TS = "assets/ui/Game.ts";
const CATALOG = "tools/lib/prefab-catalog.cjs";

const bodySrc = read(BODY_TS);

console.log("— A. Body 源码逻辑 —");
check("不再克隆模板行", !/instantiate\(this\.tpl|cloneLine\(|cloneAttrRow\(/.test(bodySrc));
check("只写 value 子节点、不再按 name 取节点", !/getChildByName\("name"\)/.test(bodySrc) && /getChildByName\("value"\)/.test(bodySrc));
check("填完强制重排父 Layout（显隐静态行后 CONTAINER 高度不自动变）", /content\.getComponent\(Layout\)\?\.updateLayout\(true\)/.test(bodySrc));
check("属性行 key 顺序固定（physicalAttack → hpRecover）", /GOOD_DETAIL_ATTRIBUTE_ROWS[\s\S]*?physicalAttack[\s\S]*?hpRecover/.test(bodySrc));

console.log("— B. dialog-builder 只传结构化数值 —");
const builder = read(BUILDER);
check("调用 GoodDetailBody.mount", /GoodDetailBody\.mount\(data\)/.test(builder));
check("组装 GoodDetailData", /const data:\s*GoodDetailData\s*=/.test(builder));
check("import GoodDetailBody", /import GoodDetailBody[,\s]/.test(builder));
const dataStart = builder.indexOf("function buildGoodDetailData");
const fnStart = builder.indexOf("export function createGoodDetailDialog");
const fnEnd = builder.indexOf("\n  /**", fnStart + 10);
// 数据组装（buildGoodDetailData）+ 弹窗创建（createGoodDetailDialog）整段，纯逻辑体
const fnBody = builder.slice(dataStart, fnEnd > 0 ? fnEnd : builder.length);
check("不再逐个 createLabel / createSprite 拼行", !/UiHelper\.createLabel\(|UiHelper\.createSprite\(/.test(fnBody));
check("不再取属性显示名", !/goodShowAttributesLabel/.test(fnBody));
check("传 level / slotLabel / recyclePrice", /data\.level\s*=/ .test(fnBody) && /data\.slotLabel\s*=/.test(fnBody) && /data\.recyclePrice\s*=/.test(fnBody));
check("绑定与 Ctrl 提示只传布尔", /data\.bound\s*=\s*true/.test(fnBody) && /data\.compareHint\s*=\s*true/.test(fnBody));
check("溯源只传原始值", /data\.origins\s*=\s*\{/.test(fnBody) && /role:\s*origin\.role/.test(fnBody) && /monster:\s*origin\.monster/.test(fnBody));
check("属性 / 对比只传 key + 值", /key:\s*attr as GoodDetailAttributeKey/.test(fnBody) && /key:\s*key as GoodDetailAttributeKey/.test(fnBody));
check("不再拼写死标签的文案 key", !/label_good_detail_info|label_good_detail_recycle|label_good_detail_bound|label_good_detail_origin_role|label_good_detail_compare_hint|label_good_detail_compare_title|label_combat/.test(fnBody));
check("边框填充复用背包格同一入口 applyEquipmentBorderTo", /import\s*\{[^}]*applyEquipmentBorderTo[^}]*\}\s*from\s*"\.\/item-parts"/.test(builder) && /applyEquipmentBorderTo\(mounted\.border,\s*good\)/.test(fnBody));
check("Body mount 返回 border 节点", /return \{[^}]*body\.backgroundNode[^}]*body\.borderNode[^}]*\}/.test(bodySrc));

console.log("— C. 职业剥离纯函数与数据传递 —");
const equipmentsSrc = read("assets/configs/equipments.ts");
check("equipments 有职业剥离纯函数", /export function splitEquipmentNameOccupation\(/.test(equipmentsSrc) && /·\$\{occupation\}/.test(equipmentsSrc));
check("三种职业后缀齐全", ["魔法师", "战士", "道士"].every((s) => equipmentsSrc.includes(`"${s}"`)));
check("builder import 职业剥离函数", /import\s*\{[^}]*splitEquipmentNameOccupation[^}]*\}\s*from\s*"\.\.\/\.\.\/\.\.\/configs\/equipments"/.test(builder));
check("标题用剥掉职业后的纯名", /name:\s*nameParts\.label/.test(fnBody) && /splitEquipmentNameOccupation\(parts\.label\)/.test(fnBody));
check("职业单独传给 data.occupation", /if \(nameParts\.occupation\) data\.occupation\s*=\s*nameParts\.occupation/.test(fnBody));
check("Body 按职业值显隐职业行", /this\.occupationNode!\.active\s*=\s*!!data\.occupation/.test(bodySrc) && /this\.setLabel\(this\.occupationValueNode!/.test(bodySrc));

console.log("— D. 静态注入 + 登记 + 无手拼兜底 —");
const gameTs = read(GAME_TS);
check("Game.ts 有 @property goodDetailDialogPrefab", /@property\(\{ type: Prefab \}\)\s*goodDetailDialogPrefab/.test(gameTs));
check("Game.ts start 注入 GoodDetailBody.setPrefab", /GoodDetailBody\.setPrefab\(this\.goodDetailDialogPrefab\)/.test(gameTs));
const catalog = read(CATALOG);
check("catalog 登记 GoodDetailDialog: item", /GoodDetailDialog:\s*"item"/.test(catalog));
check("mount 未注入时直接抛错（无代码手拼兜底）", /throw new Error\("GoodDetailDialog\.prefab 未注入/.test(bodySrc));

if (failures === 0) {
  console.log("\nPASS：物品详情弹窗逻辑断言（源码结构 / 数据传递 / 职业剥离 / 注入登记 / 兜底）全部通过。");
} else {
  console.log(`\nFAIL：${failures} 项未通过。`);
  process.exit(1);
}
