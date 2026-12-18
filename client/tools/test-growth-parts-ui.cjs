#!/usr/bin/env node
/**
 * growth-parts 运行时 UI 收敛守点（#2275）
 *
 * 静态 UI 工厂全部退场：卡片 / 属性列表 / 军衔与转生徽记 / 动画槽位 / 总览卡 / 空态文字
 * 都已烘进各自 prefab。本文件只留数据格式化 / 状态切换 / 动画数据更新：
 * - growth-parts 不再 createNode / createLabel / addComponent 引擎 UI 组件 / 静态绘制；
 * - 主角与远端的称号、战魂外显复用 BasicRole.prefab 摆好的 title_show / soul_show，
 *   缺件 fail-fast，不留代码新建 + 摆位的兜底；
 * - 纯数据函数、常量、类型继续导出（保留既有调用方）。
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
  const gp = code(read("assets/ui/helpers/parts/growth-parts.ts"));
  const role = code(read("assets/ui/components/role/RoleDisplay.ts"));
  const helper = code(read("assets/ui/helpers/GameUiHelper.ts"));
  const prefab = JSON.parse(read("assets/ui/prefabs/role/BasicRole.prefab"));

  // 1. 无调用方的静态工厂已删（含只剩注释引用的徽记 / 卡片 / 属性列表）
  const removed = [
    "createChainEmptyLabel", "createGrowthCard", "paintGrowthCard", "createSoulCard",
    "createGrowthAttributeList", "createSoulAttributeList", "createTitleCard", "createTitleAttributeList",
    "createSoulAnimation", "createTitleAnimation", "createRankCard", "updateRankCard",
    "createRankAttributeList", "createRankBadge", "createRebirthCard", "createRebirthBadge",
    "createRebirthAttributeList", "createWardrobeCard", "paintWardrobeCard",
  ];
  for (const name of removed) check(!gp.includes(name), `${name} 已从 growth-parts 删除`);

  // 2. 运行时零手拼：只允许 instantiate / 写文本 / 切 active / 绑事件 / 数据驱动刷新
  check(!/\bcreate(Node|Label|ScrollView|Sprite|FlexCol|FlexRow)\s*\(/.test(gp), "growth-parts 不建 UI 节点");
  check(!/\baddComponent\s*\(/.test(gp), "growth-parts 不补挂引擎组件");
  check(!/\bsetContentSize\s*\(|\bsetAnchorPoint\s*\(/.test(gp), "growth-parts 不改几何");
  check(!/\b(roundRect|circle|fill|clear)\s*\(/.test(gp), "growth-parts 不静态绘制");
  check(!/\bfontSize\s*=|\.color\s*=/.test(gp), "growth-parts 不写字号 / 颜色");
  check(!/\bnew\s+(Graphics|Label|Sprite|UITransform|Layout|Mask)\s*\(/.test(gp), "growth-parts 不 new 引擎 UI 类");

  // 3. 保留的数据 / 状态 / 动画逻辑与类型（不为删文件误伤调用方）
  for (const name of [
    "formatSoulAttributeValue", "formatSoulAttributeDiff", "applySoulShow", "mountTitleShow",
    "reflowHead", "activateGrowthButtonState", "wardrobeDiff", "WardrobeBadge",
    "WardrobeDiffTone",
  ]) check(gp.includes(name), `${name} 保留`);
  check(gp.includes("export const TITLE_SHOW") && !/export const TITLE_SHOW[\s\S]{0,180}new Size\(/.test(gp), "#2295：TITLE_SHOW 仅作槽位契约记录，不再持有样式几何");
  check(/throw new Error\("\[title-show\] BasicRole prefab missing title_show \(fail fast\)"\)/.test(gp), "title_show 缺件 fail-fast");
  check(!/insertChild\(|\.destroy\(\)/.test(gp), "称号外显不摘旧重建");
  check(helper.includes('export * from "./parts/growth-parts"'), "GameUiHelper 通配透传保持（命名导出不丢）");
  check(fs.existsSync(path.join(PROJECT_ROOT, "assets/ui/helpers/parts/growth-parts.ts.meta")), "growth-parts.ts.meta 随文件保留");

  // 4. 主角侧：soul_show 只读 prefab 节点 + 动画数据更新，缺件 fail-fast
  check(!/createSoulAnimation|SOUL_SHOW/.test(role), "RoleDisplay 删除战魂动画手拼兜底与样式常量");
  check(/throw new Error\("\[RoleDisplay\] BasicRole prefab missing soul_show \(fail fast\)"\)/.test(role), "soul_show 缺件 fail-fast");
  check(/GameUiHelper\.applySoulShow\(prefabNode, config\)/.test(role), "战魂只更新 prefab 节点的动画数据");
  check(/GameUiHelper\.mountTitleShow\(head, role\.titleWorn\)/.test(role), "称号仍走共享件");

  // 5. BasicRole.prefab：两枚外显节点已烘 + 0 dangling
  const valid = (r) => r && Number.isInteger(r.__id__) && r.__id__ >= 0 && r.__id__ < prefab.length;
  let dangling = 0;
  prefab.forEach((o) => {
    if (!o) return;
    for (const k of Object.keys(o)) {
      if (o[k] && typeof o[k] === "object" && "__id__" in o[k] && !valid(o[k])) dangling += 1;
    }
    for (const k of ["_children", "_components"]) (o[k] ?? []).forEach((r) => { if (!valid(r)) dangling += 1; });
  });
  check(dangling === 0, "BasicRole.prefab 0 dangling 引用");
  const hasNode = (name) => prefab.some((o) => o && o.__type__ === "cc.Node" && o._name === name);
  check(hasNode("soul_show"), "soul_show 烘在 BasicRole.prefab");
  check(hasNode("title_show"), "title_show 烘在 BasicRole.prefab");

  if (failures === 0) {
    console.log("PASS：growth-parts 运行时 UI 收敛守点（静态工厂清零 / 数据逻辑保留 / prefab 缺件 fail-fast / 0 dangling）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
