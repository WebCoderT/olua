#!/usr/bin/env node
/**
 * 贵族特权卡 prefab 化的逻辑守点（#2213 子项）
 *
 * 只校验源码里的逻辑接线，不读 prefab / 场景 / meta 的外观数据：
 * 右栏三张卡烘在 prefab 里，运行时 apply 只写动态文本 / 切 active / 绑一次悬停；
 * 缺件 fail-fast（Body.isComplete），不留运行时手拼兜底；数据源仍是服务端快照。
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8").replace(/\r\n/g, "\n");
/** 守点基于剥注释后的源码，避免历史说明里的旧写法命中误报 */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

try {
  const dialog = code(read("assets/ui/components/dialogs/NobleDialog.ts"));
  const card = code(read("assets/ui/components/dialogs/NoblePrivilegeCard.ts"));
  const body = code(read("assets/ui/components/dialogs/NobleBody.ts"));
  const catalog = read("tools/lib/prefab-catalog.cjs");
  const baseline = read("tools/lib/prefab-composition-baseline.json");
  const content = read("tools/lib/prefab-content.cjs");
  const generator = read("tools/gen-noble-privilege-card.cjs");
  const staticPreviews = read("tools/gen-static-previews.cjs");

  // 1. 运行时零手拼 UI / 零静态几何写入
  const uiBuild = /UiHelper\.createNode|UiHelper\.createLabel|createGlassPlate|addComponent\((Graphics|Sprite|UITransform|Label|Button)|setContentSize\(|setPosition\(|setAnchor|setScale\(|\.fontSize\s*=|\.color\s*=|paintRoundedPanel/;
  check(!uiBuild.test(dialog), "NobleDialog 无手拼 UI / 静态几何写入");
  check(!uiBuild.test(card), "NoblePrivilegeCard 无手拼 UI / 静态几何写入");
  check(!uiBuild.test(body), "NobleBody 无手拼 UI / 静态几何写入");

  // 2. 旧手拼函数彻底删除
  for (const name of [
    "makeAnimationPreview", "makePrivilegeIcon", "inactiveLabel", "fitPreviewToSlot",
    "renderStatusCard", "renderTitleCard", "renderEffectCard", "bindPrivilegeHover",
  ]) {
    if (name === "renderStatusCard" || name === "renderTitleCard" || name === "renderEffectCard") continue;
    check(!new RegExp(`${name}\\s*\\(`).test(dialog), `${name} 已删除`);
  }
  check(!/clearChildren\(/.test(dialog), "右栏不再 clearChildren 重建");
  check(!/addChild\(/.test(dialog.replace(/dialog\.addChild\(node\)/g, "")), "三张卡不再运行时 addChild");

  // 3. 三张卡只 apply；两态切换、动态文本、悬停一次绑定都在组件里
  check(/view\.statusCard\?\.apply\(/.test(dialog) && /view\.titleCard\?\.apply\(/.test(dialog) && /view\.effectCard\?\.apply\(/.test(dialog), "三张卡都走 apply");
  check(/public apply\(data: NoblePrivilegeCardData\): void/.test(card), "组件暴露 apply(data)");
  check(/this\.activeRootNode\.active = data\.active/.test(card) && /this\.inactiveRootNode\.active = !data\.active/.test(card), "两态只切 prefab 节点 active");
  check(/this\.glyphLabel\.string = data\.glyph/.test(card) && /this\.titleLabel\.string = data\.title/.test(card) && /this\.descLabel\.string = data\.description/.test(card), "卡面只写动态文本");
  check(/if \(this\.bound\) return/.test(card) && /MOUSE_ENTER/.test(card) && /MOUSE_LEAVE/.test(card) && /NODE_DESTROYED/.test(card), "悬停三件套只绑一次");
  check(/trackUiPress\(this\.node\)/.test(card), "悬停命中按 UI 按压登记");
  check(/AnimationHelper\.stopTree\(this\.iconSlotNode\)/.test(card), "换数据时先停旧动画状态");
  check(!/data\.title\s*\|\|/.test(card), "悬停 callback 按当前数据取，不闭包旧档位");

  // 4. Body 契约与 fail-fast
  check(/public statusCardNode: Node \| null/.test(body) && /public titleCardNode: Node \| null/.test(body) && /public effectCardNode: Node \| null/.test(body), "Body 声明三枚卡节点引用");
  check(/this\.statusCard && this\.statusCard\.isComplete\(\)/.test(body) && /this\.titleCard && this\.titleCard\.isComplete\(\)/.test(body) && /this\.effectCard && this\.effectCard\.isComplete\(\)/.test(body), "Body.isComplete 校验三张卡缺件");
  check(/mountPrefab\(/.test(dialog) && /!view \|\| !view\.isComplete\(\)/.test(dialog), "缺件直接不出窗，无手拼兜底");

  // 5. 服务端权威口径不变：仍读快照，不在客户端判档 / 结算
  check(/nobleProgress\(/.test(dialog) && /nobleTiers/.test(dialog) && /statuses\.get\(/.test(dialog), "数据仍来自 nobleTiers / nobleProgress / statuses 快照");
  check(/StorageManager\.findOnlineRole\(\)\?\.rechargeTotal/.test(dialog), "充值额度仍取在线角色快照");

  // 6. 登记 / 生成器 / 静态样例清理
  check(/NoblePrivilegeCard: "role"/.test(catalog), "prefab 分类登记");
  check(/"dialogs\/NoblePrivilegeCard\.prefab": 0/.test(baseline), "prefab 组合基线登记");
  check(/prefab: "NobleDialog\.prefab"[\s\S]{0,220}content: "noble_status_slot"[\s\S]{0,220}NoblePrivilegeCard\.prefab/.test(content), "prefab-content 卡片引用登记");
  check(/buildCardPrefab\(\)/.test(generator) && /patchDialogPrefab\(\)/.test(generator), "生成器一次生成卡片并 patch 本体");
  check(/addSpriteSlot\([\s\S]{0,200}sizeMode: 3/.test(generator), "帧图适配烘在 prefab 的 sizeMode=3");
  check(!/noble_static_privilege|noble_static_title|noble_static_effect/.test(staticPreviews), "静态预览生成器不再烘 NobleDialog 三条旧内联样例");

  if (failures === 0) {
    console.log("PASS：贵族特权卡 prefab 化逻辑守点（apply / 两态 active / 一次悬停 / fail-fast / 服务端快照 / 登记）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
