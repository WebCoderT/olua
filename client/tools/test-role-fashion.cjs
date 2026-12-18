#!/usr/bin/env node
/**
 * 时装收权 · 客户端接线守点（#596）
 *
 * 服务端侧的购买 / 穿脱 / 独占清单语义由 server/test/e2e-role-fashion.cjs 钉死；
 * 这里只钉客户端的**接线**：
 * · 购买 / 穿脱必须走服务端接口（RoleApi.fashionBuy / fashionWear），成功才改本地
 * · 拥有清单只读 role.fashionsOwned（独占字段，本地不造）
 * · 衣柜卡片按获取渠道分流：可购买显示价格并接购买，未开放置灰
 * · roleUpdate 帧带回的时装字段要落本地档（换设备云同步）
 *
 * 用法：先 `make client-config-compile`（或 make client-check，会顺带编译），再 node 本文件
 */
const fs = require("fs");
const path = require("path");

let passed = 0;
const failures = [];

function check(condition, label, extra) {
  if (condition) {
    passed += 1;
    console.log(`  [OK] ${label}`);
    return true;
  }
  failures.push(extra === undefined ? label : `${label}（实际：${extra}）`);
  console.log(`  [!!] ${failures[failures.length - 1]}`);
  return false;
}

const root = path.join(__dirname, "..");

const storageSource = require("./lib/storage-src.cjs").storageSourceFor(path.join(root, "assets/ui/core/StorageManager.ts"));
const dialogSource = fs.readFileSync(path.join(root, "assets/ui/components/dialogs/FashionDialog.ts"), "utf8");
const layoutSource = fs.readFileSync(path.join(root, "assets/ui/components/dialogs/FashionDialog.ts"), "utf8");
const apiSource = fs.readFileSync(path.join(root, "assets/ui/utils/net/Api.ts"), "utf8");
const channelSource = fs.readFileSync(path.join(root, "assets/ui/utils/net/CombatChannel.ts"), "utf8");
const configSource = fs.readFileSync(path.join(root, "assets/configs/game-config.ts"), "utf8");
const appearanceSource = fs.readFileSync(path.join(root, "assets/ui/components/role/RoleAppearance.ts"), "utf8");
const inShowSource = fs.readFileSync(path.join(root, "assets/ui/components/panel/RoleInShowView.ts"), "utf8");

console.log("— 购买 / 穿脱走服务端（StorageManager）—");
check(/RoleApi\.fashionBuy\(role\.id/.test(storageSource), "buyFashion 调用 RoleApi.fashionBuy（扣费与清单在服务端）");
check(/RoleApi\.fashionWear\(role\.id/.test(storageSource), "wearFashion / unwearFashion 走 RoleApi.fashionWear");
check(/result\.owned/.test(storageSource) && /result\.bindGold/.test(storageSource), "购买后照搬服务端返回的清单与余额");
check(/ownsFashion/.test(storageSource) && /const owned = this\.findOnlineRole\(\)\?\.fashionsOwned/.test(storageSource), "拥有判断只读 role.fashionsOwned（独占字段）");

console.log("— 衣柜按渠道分流（FashionDialog）—");
check(/acquireChannel === "upgrade"/.test(dialogSource), "可购买分支认 upgrade 渠道");
check(/stateText\.buyable/.test(dialogSource) && /\{price\}/.test(layoutSource), "可购买卡片显示价格（{price} 占位）");
check(/stateText\.locked/.test(dialogSource) && /lockedTint/.test(layoutSource), "未开放卡片置灰（lockedTint / locked 文案）");
check(/StorageManager\.buyFashion\(fashion\.id\)/.test(dialogSource), "点卡片购买接到 StorageManager.buyFashion");
check(/ok && this\.refresh\(\)/.test(dialogSource.replace(/\s+/g, " ")), "购买 / 穿脱成功后才整批刷新（失败不动卡片）");
check(/stateText\.wearable.*穿戴|wearable:\s*"穿戴"/.test(dialogSource), "已拥有的卡片显示「穿戴」入口");
check(/stateText\.equipped.*脱下|equipped:\s*"已穿戴 · 脱下"/.test(dialogSource), "已穿戴的卡片显示「脱下」入口");
check(/StorageManager\.wearFashion\(fashion\.id\)/.test(dialogSource) && /StorageManager\.unwearFashion\(\)/.test(dialogSource), "卡片点击分别接穿 / 脱服务端接口");

console.log("— 时装覆盖原始外观（地图与角色信息弹窗一致）—");
check(/fashion\?\.outPositions \? fashion :/.test(appearanceSource), "外观穿时装优先用工作台保存过的几何，没调过才回落默认身体");
check(/source\.fashionCloth \? "" : \(weapon\?\.out \?\? ""\)/.test(appearanceSource), "外观穿时装时武器帧目录清空（原武器整节点隐藏）");
check(/role\.fashionCloth \|\| !weapon/.test(inShowSource), "内观穿时装时移除原武器节点");
check(/inPosition: fashion\?\.inPosition/.test(inShowSource), "内观穿时装用工作台保存过的几何（没调过则画布中心/不缩放），不继承原衣服");

console.log("— 帧云同步（roleUpdate 带回时装）—");
check(/fashionCloth\?:/.test(channelSource) && /fashionsOwned\?:/.test(channelSource), "RoleAuthorityUpdate 带时装字段");
check(/update\.fashionCloth !== undefined/.test(storageSource) && /Array\.isArray\(update\.fashionsOwned\)/.test(storageSource), "applyServerRoleUpdate 落账时装字段");
check(/fashionChanged\) this\.applyFashionChange\(role\)/.test(storageSource), "穿着态变化走 applyFashionChange（换外观不换数值）");

console.log("— 渠道进配置（game-config）—");
check(/acquireChannel: string/.test(configSource) && /FashionSeedLike/.test(configSource), "FashionDataEntry 带 acquireChannel（快照整表重建）");
check(/fashionBuy: \(id: string/.test(apiSource) && /fashionWear: \(id: string/.test(apiSource), "RoleApi.fashionBuy / fashionWear 已由 gen-api 生成");

console.log("— 衣柜按价格升序 —");
const applyAt = configSource.indexOf("export function applyFashionData");
const applyFashion = configSource.slice(applyAt, configSource.indexOf("//#region 读取", applyAt));
check(
  applyFashion.includes("const byPrice = (Number(a.sellPrice) || 0) - (Number(b.sellPrice) || 0)"),
  "快照重建时装时按价格升序",
);
check(applyFashion.includes("for (const row of ordered)"), "排序后才推入 fashionData（保持同一数组引用）");

console.log("— 时装网格 prefab 化（#2222）—");
const cardSource = fs.readFileSync(path.join(root, "assets/ui/components/dialogs/FashionCard.ts"), "utf8");
const bodySource = fs.readFileSync(path.join(root, "assets/ui/components/dialogs/FashionBody.ts"), "utf8");
const catalog = fs.readFileSync(path.join(root, "tools/lib/prefab-catalog.cjs"), "utf8");
const baseline = fs.readFileSync(path.join(root, "tools/lib/prefab-composition-baseline.json"), "utf8");
const generator = fs.readFileSync(path.join(root, "tools/gen-fashion-row-prefabs.cjs"), "utf8");
/** 基于剥注释后的源码判断，避免历史说明里的旧写法命中误报 */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const dialogCode = code(dialogSource);
const cardCode = code(cardSource);
const buildPattern = /UiHelper\.createNode|UiHelper\.createLabel|UiHelper\.createSprite|GameUiHelper\.createImage|paintRoundedPanel|addComponent\(Graphics\)|setContentSize\(|setAnchorPoint\(|setPosition\(|\.fontSize\s*=/;

check(/(?:instantiate|mountPrefab)\(prefab\)/.test(dialogCode) && /getComponent\(FashionBody\)/.test(dialogCode), "本体走 instantiate(prefab) + 取 Body");
check(/(?:instantiate|mountPrefab)\(prefab\)/.test(dialogCode) && /getComponent\(FashionCard\)/.test(dialogCode), "卡片走 instantiate(prefab) + 取 FashionCard");
check(/card\.apply\(data, \{ onTap:/.test(dialogCode), "卡片只调 apply 写动态数据");
check(!buildPattern.test(dialogCode), "FashionDialog 无运行时拼 UI / 改几何");
check(!buildPattern.test(cardCode), "FashionCard 无运行时拼 UI / 改几何");
check(!/private createCard\(fashion:/.test(dialogSource), "旧逐卡手拼分支已删");
check(/throw new Error\("FashionDialog: fashionDialogPrefab 未注入/.test(dialogCode) && /throw new Error\("FashionDialog: FashionBody @property 引用不全/.test(dialogCode), "本体 prefab 未注入 / 缺件直接抛错");
check(/throw new Error\("FashionDialog: cardPrefab 未绑定/.test(dialogCode) && /throw new Error\("FashionDialog: FashionCard @property 引用不全/.test(dialogCode), "卡片 prefab 未绑定 / 缺件直接抛错");
check(!/console\.warn\([\s\S]{0,120}退回/.test(dialogCode), "没有退回手拼的 warn 分支");
check(/hideStaticPreview\(view\.cardGridNode\)/.test(dialogCode), "网格静态样例运行时隐藏");
check(/this\.bgNode\.active/.test(cardCode) && /this\.bgEquippedNode\.active/.test(cardCode) && /this\.bgLockedNode\.active/.test(cardCode), "三态底板只切 active");
check(!/opacity\s*=/.test(dialogCode + cardCode), "运行时不写 opacity");
check(/stateText\.buyable[\s\S]{0,180}formatGameAmount/.test(dialogCode), "可购买状态字仍按渠道分流拼价格");
check(/stateText\.locked/.test(dialogCode) && /stateText\.wearable/.test(dialogCode) && /stateText\.equipped/.test(dialogCode), "穿戴 / 未开放 / 已穿戴状态字仍在");
check(/public cardGridNode:/.test(bodySource) && /public cardPrefab:/.test(bodySource) && /this\.cardGridNode && this\.cardPrefab/.test(code(bodySource)), "FashionBody 声明并校验两个新 @property");
check(/FashionCard: "role"/.test(catalog), "prefab 分类登记 FashionCard: role");
check(/"dialogs\/FashionCard\.prefab": 0/.test(baseline), "prefab 组合基线登记 FashionCard");
check(/buildCardPrefab\(\)/.test(generator) && /patchDialogPrefab\(\)/.test(generator), "生成器一次生成卡片并 patch 本体");

console.log("");
if (failures.length === 0) {
  console.log(`PASS：时装收权客户端接线（共 ${passed} 条断言）`);
  process.exit(0);
}
console.log(`FAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
process.exit(1);
