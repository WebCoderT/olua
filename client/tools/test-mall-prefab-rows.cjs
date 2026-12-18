#!/usr/bin/env node
/**
 * 商城卡片 / 页签 prefab 化的逻辑守点（#2220）
 *
 * 只校验源码里的逻辑接线，不读 prefab / 场景 / meta 的外观数据：
 * 卡片与页签由 prefab 实例化，运行时只填动态文本 / 切 active / 绑事件；
 * prefab 未注入或缺件 fail-fast，不再保留手拼兜底。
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
  const dialog = code(read("assets/ui/components/dialogs/MallDialog.ts"));
  const card = code(read("assets/ui/components/dialogs/MallCard.ts"));
  const tab = code(read("assets/ui/components/dialogs/MallTab.ts"));
  const body = read("assets/ui/components/dialogs/MallBody.ts");
  const catalog = read("tools/lib/prefab-catalog.cjs");
  const baseline = read("tools/lib/prefab-composition-baseline.json");
  const generator = read("tools/gen-mall-row-prefabs.cjs");

  // 1. 不再运行时拼 UI / 改静态几何
  const uiBuild = /UiHelper\.createNode|UiHelper\.createLabel|UiHelper\.createSprite|GameUiHelper\.createGlassPlate|GameUiHelper\.createToneButton|addComponent\((Graphics|UIOpacity|UITransform)|setContentSize\(|setPosition\(|restyleGlassPlate\(/;
  check(!uiBuild.test(dialog), "MallDialog 无运行时拼 UI / 改几何");
  check(!uiBuild.test(card), "MallCard 无运行时拼 UI / 改几何");
  check(!uiBuild.test(tab), "MallTab 无运行时拼 UI / 改几何");
  check(!/private buildParts\(|private buildCard\(|private applyCard\(|private buildPagination\(|private createPageButton\(/.test(dialog), "旧手拼分支整段删除");

  // 2. prefab 实例化 + apply 填数据
  check(/(?:instantiate|mountPrefab)\(prefab\)/.test(dialog), "卡片 / 页签走 instantiate(prefab)");
  check(/getComponent\(MallCard\)/.test(dialog) && /getComponent\(MallTab\)/.test(dialog), "实例化后取组件");
  check(/card\.apply\(data, \{/.test(dialog), "卡片只调 apply 写动态数据");
  check(/tab\.apply\(category\.label/.test(dialog), "页签只调 apply 写动态数据");
  check(/hideStaticPreview\(view\.cardGridNode\)/.test(dialog), "卡片网格静态样例运行时隐藏");

  // 3. fail-fast：缺 prefab / 缺件直接抛错
  check(/throw new Error\("MallDialog: mallDialogPrefab 未注入/.test(dialog), "本体 prefab 未注入直接抛错");
  check(/throw new Error\("MallDialog: cardPrefab 未绑定/.test(dialog), "卡片 prefab 未绑定直接抛错");
  check(/throw new Error\("MallDialog: tabPrefab 未绑定/.test(dialog), "页签 prefab 未绑定直接抛错");
  check(/throw new Error\("MallDialog: MallCard @property 引用不全/.test(dialog), "卡片缺件直接抛错");
  check(/throw new Error\("MallDialog: MallTab @property 引用不全/.test(dialog), "页签缺件直接抛错");
  check(!/console\.warn\([\s\S]{0,120}退回/.test(dialog), "没有退回手拼的 warn 分支");

  // 4. 两态切换只切 active；按钮禁用态交组件处理
  check(/this\.bgNode\.active = !data\.locked/.test(card) && /this\.bgLockedNode\.active = data\.locked/.test(card), "卡片锁定态切 prefab 两态底板");
  check(/this\.buy\.setInteractable\(!data\.locked\)/.test(card), "购买按钮禁用态交 ToneButton");
  check(/this\.bgActiveNode\.active = active/.test(tab), "页签选中态切 prefab 两态底板");
  check(/this\.view\?\.firstPageButton\?\.setInteractable\(!atFirstPage\)/.test(dialog), "翻页按钮禁用态交 ToneButton");
  check(!/opacity\s*=/.test(dialog + card + tab), "运行时不写 opacity");

  // 5. 契约登记
  for (const key of ["cardGridNode", "cardPrefab", "tabPrefab"]) {
    check(new RegExp(`public ${key}:`).test(body), `MallBody 声明 ${key}`);
    check(new RegExp(`this\\.${key},`).test(body), `MallBody.isComplete 校验 ${key}`);
  }
  check(/MallCard: "item"/.test(catalog) && /MallTab: "item"/.test(catalog), "prefab 分类登记");
  check(/"dialogs\/MallCard\.prefab": 0/.test(baseline) && /"dialogs\/MallTab\.prefab": 0/.test(baseline), "prefab 组合基线登记");
  check(/buildCardPrefab\(\)/.test(generator) && /buildTabPrefab\(\)/.test(generator) && /patchDialogPrefab\(\)/.test(generator), "生成器一次生成两枚 prefab 并 patch 本体");

  if (failures === 0) {
    console.log("PASS：商城卡片 / 页签 prefab 化逻辑守点（实例化 / apply / fail-fast / 两态切换 / 登记）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
