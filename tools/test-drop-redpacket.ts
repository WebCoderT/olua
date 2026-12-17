/**
 * 怪物掉落红包（管理端）守点（#1802）
 *
 * 跑法：`node --experimental-strip-types tools/test-drop-redpacket.ts`
 * （由 `make admin-test` / `make ci-static` 自动收编）
 *
 * 服务端 `itemExists`（掉落条目校验）与客户端 `getItem`（掉落物图标 / 拾取入包）
 * 在 #1798 已认红包；缺口只在管理端字典 —— 快照里的 `redPackets` 没落进索引，
 * 于是掉落编辑器的物品选择器选不到红包、反查页显示「未知物品」。
 *
 * 守的是「运营能在掉落里挑红包，且一眼看得出面额」这条链：
 *  1. 字典接入：快照 redPackets 落库 + itemText / itemIds / itemIconOf / maxStackOf 四口都认
 *  2. 专用读口：text / icon / ids / amount 四个按 id 取值函数存在
 *  3. 候选摘要 / 分组：entityNote 说「面额 N 元 · 可叠 …」，itemGroupOf 归「红包」
 *  4. barrel 导出：catalog 需要的口子都从 api/index.ts 导出
 *  5. 服务端回归保护：itemExists / bindOnDropOf 已认红包（掉落校验与绑定走通用链）
 *
 * 全是源码级判据（页面是 React 组件），按「切片 → 断言」写，防止整文件 grep 到别处同名行算过。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

let passed = 0;
function ok(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

function source(relative: string): string {
  const file = path.join(process.cwd(), relative);
  assert.ok(fs.existsSync(file), `源文件不存在：${relative}`);
  // 统一行尾（#2177）：catalog.ts 等文件是 CRLF，断言里的 "\n" 切片会匹配 0 次导致误红。
  return fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
}

function slice(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  assert.ok(start >= 0, `切片起点不存在：${from}`);
  const rest = text.slice(start + from.length);
  const end = rest.indexOf(to);
  return end >= 0 ? rest.slice(0, end) : rest;
}

const gameData = source("admin/src/api/gameData.ts");
const catalog = source("admin/src/components/entity/catalog.ts");
const apiIndex = source("admin/src/api/index.ts");
const runtimeCache = source("server/src/common/runtime-config-cache.ts");
const dropConfig = source("server/src/modules/game-config/drop-config.service.ts");
const dropsService = source("server/src/modules/drops/drops.service.ts");
const settlementService = source("server/src/modules/realtime/combat-settlement.service.ts");

//#region 1. 字典接入

ok("快照里的 redPackets 落进索引", () => {
  const indexFn = slice(gameData, "function index(data: GameConfigSnapshot)", "\n}\n");
  assert.match(indexFn, /redPackets = new Map\(data\.redPackets/, "index() 没有把 redPackets 落库");
});

ok("通用口都认红包（名字 / id 清单 / 图标 / 堆叠）", () => {
  // 必须按函数体切片：全文件 grep 会把 redPacketIds() 助手里的 ...redPackets.keys()
  // 误算成 itemIds() 的，删掉 itemIds 里的那行仍绿（假绿）
  const textFn = slice(gameData, "export function itemText(", "\n}\n");
  assert.match(textFn, /redPackets\.get\(id\)\?\.label/, "itemText 没接红包");

  const idsFn = slice(gameData, "export function itemIds(", "\n}\n");
  assert.match(idsFn, /\.\.\.redPackets\.keys\(\)/, "itemIds 没接红包（掉落选择器选不到）");

  const iconFn = slice(gameData, "export function itemIconOf(", "\n}\n");
  assert.match(iconFn, /redPacketIcon\(id\)/, "itemIconOf 没接红包图标");

  const maxStackFn = slice(gameData, "export function maxStackOf(", "\n}\n");
  assert.match(maxStackFn, /redPackets\.get\(id\)\?\.maxStack/, "maxStackOf 没接红包");
});

ok("四个专用读口按 id 取值（名字 / 图标 / 清单 / 面额）", () => {
  for (const name of ["redPacketText", "redPacketIcon", "redPacketIds", "redPacketAmount"]) {
    assert.match(gameData, new RegExp(`export function ${name}\\(`), `缺少 ${name}()`);
  }
  assert.match(gameData, /return redPackets\.get\(id\)\?\.amountYuan \?\? 0/, "面额读口没落到 amountYuan");
});

//#endregion

//#region 2. 候选摘要与分组

ok("候选摘要说清「面额 N 元」（挑掉落时唯一关心的元数据）", () => {
  const noteFn = slice(catalog, 'case "item": {\n      const slot = equipmentSlot(id);', 'case "skill":');
  const packetBranch = slice(noteFn, "redPacketAmount(id)", "const description");
  assert.match(packetBranch, /面额 \$\{packetAmount\} 元/, "摘要没写面额");
  assert.match(packetBranch, /可叠 \$\{maxStackOf\(id\)\}/, "摘要没写可叠数量");
});

ok("分组归到「红包」（不在「其它」大杂烩里）", () => {
  assert.match(catalog, /if \(redPacketText\(id\)\) return "红包";/, "itemGroupOf 没有红包分组");
});

ok("卡片图标口径 itemLikeIcon 接了红包", () => {
  const iconFn = slice(catalog, "function itemLikeIcon(", "\n}");
  assert.match(iconFn, /redPacketIcon\(id\)/, "itemLikeIcon 没接红包（候选卡片没图标）");
});

//#endregion

//#region 3. barrel 导出

ok("api/index.ts 导出了 catalog 要用的红包读口", () => {
  for (const name of ["redPacketText", "redPacketIcon", "redPacketAmount"]) {
    assert.match(apiIndex, new RegExp(`\\b${name}\\b`), `index.ts 没导出 ${name}`);
  }
});

//#endregion

//#region 4. 服务端通用链回归保护

ok("掉落条目校验用的 itemExists 已认红包", () => {
  assert.match(dropConfig, /itemExists\(entry\.goodId\)/, "掉落校验没走 itemExists");
  const typeOf = slice(runtimeCache, "export function itemTypeOf(", "\n}");
  assert.match(typeOf, /redPacketRows\?\.has\(id\)/, "itemTypeOf 没认红包（红包 goodId 会被掉落校验拒）");
});

ok("掉落绑定判定走 bindOnDropOf，红包已接进该出口", () => {
  // #2177：掉落绑定判定已从 drops.service.ts 迁到 combat-settlement.service.ts 的 rollDrops，
  // 变量名也从 entry.goodId 变成 drop.goodId —— 守点跟着读新出口（两处任一命中即可）。
  assert.match(dropsService + settlementService, /bindOnDropOf\((?:entry|drop)\.goodId\)/, "掉落绑定没走 bindOnDropOf");
  const bindFn = slice(runtimeCache, "export function bindOnDropOf(", "\n}");
  assert.match(bindFn, /redPacketRows/, "bindOnDropOf 没认红包（红包的掉出即绑定不生效）");
});

//#endregion

console.log(`\n怪物掉落红包（管理端）：共 ${passed} 组断言全部通过`);
