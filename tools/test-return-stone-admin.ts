/**
 * 回城石（管理端）守点（#1780）
 *
 * 跑法：`node --experimental-strip-types tools/test-return-stone-admin.ts`
 * （也由 `make admin-test` / `make ci-static` 自动带上）
 *
 * 守的是「运营能按图管石头，且只会选到安全图」这一条链：
 *
 * 1. **字典接入**：`gameData` 真的把快照里的 `returnStones` 落进索引（`index()` 那一行），
 *    而且 `itemText` / `itemIds` / `itemLikeIcon` / `maxStackOf` 四条通用口都认它 ——
 *    少一条的表现是「背包道具/候选框里这颗石头叫不出名字」，不报错。
 * 2. **候选摘要**：`entityNote("item", id)` 说「回 X 图 · 可叠 N · id」，`itemGroupOf` 归到
 *    「回城石」分组 —— 运营在掉落 / 商城 / 邮件这些选物品的地方才认得出它。
 * 3. **只列安全图**：新建/编辑弹窗的目标图下拉**按 `mapSummary(id)?.type === "0"` 过滤**。
 *    服务端也会拒（50158），但下拉里能选到野外图 = 运营反复撞 409。
 * 4. **没设复活点要提醒**：目标图没点复活点就用不了（服务端 20035），页面上必须黄字提示，
 *    否则「石头配好了却不能用」查不到原因。
 * 5. **页面与入口登记**：路由带 `GAME_CONFIG_READ` 权限、侧边栏有「回城石」一项。
 *
 * 这些都是源码级判据（页面是 React 组件，纯函数部分没有可单测的算法）；
 * 每条都按「切片 → 断言」写，防止整文件 grep 到别处同名行算过。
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
  // 统一行尾（#2177）：catalog.ts 等是 CRLF，切片起点的 "\n" 会匹配 0 次导致误红。
  return fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
}

/** 按「起始标记 → 结束标记」切一段（结束标记不含在结果里；找不到结束标记就取到末尾） */
function slice(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  assert.ok(start >= 0, `切片起点不存在：${from}`);
  const rest = text.slice(start + from.length);
  const end = rest.indexOf(to);
  return end >= 0 ? rest.slice(0, end) : rest;
}

const gameData = source("admin/src/api/gameData.ts");
const catalog = source("admin/src/components/entity/catalog.ts");
const page = source("admin/src/pages/ReturnStonesPage.tsx");
const app = source("admin/src/App.tsx");
const layout = source("admin/src/components/Layout.tsx");
const apiIndex = source("admin/src/api/index.ts");

//#region 1. 字典接入

ok("快照里的 returnStones 落进索引（index() 是按 id 建 Map）", () => {
  const indexFn = slice(gameData, "function index(data: GameConfigSnapshot)", "\n}\n");
  assert.match(indexFn, /returnStones = new Map\(data\.returnStones/, "index() 没有把 returnStones 落库");
});

ok("四条通用口都认回城石（名字 / id 清单 / 图标 / 堆叠）", () => {
  assert.match(gameData, /returnStones\.get\(id\)\?\.label/, "itemText 没接回城石");
  assert.match(gameData, /\.\.\.returnStones\.keys\(\)/, "itemIds 没接回城石（候选框里搜不到）");
  assert.match(gameData, /returnStoneIcon\(id\)/, "itemLikeIcon 没接回城石图标");
  const maxStackFn = slice(gameData, "export function maxStackOf(", "\n}\n");
  assert.match(maxStackFn, /returnStones\.get\(id\)\?\.maxStack/, "maxStackOf 没接回城石（背包折堆会按缺省走）");
});

ok("四个专用读口按 id 取值（名字 / 图标 / 目标图 / 清单）", () => {
  for (const name of ["returnStoneText", "returnStoneIcon", "returnStoneTargetMap", "returnStoneIds"]) {
    assert.match(gameData, new RegExp(`export function ${name}\\(`), `缺少 ${name}()`);
  }
  assert.match(gameData, /return returnStones\.get\(id\)\?\.targetMapId \?\? ""/, "目标图读口没落到 targetMapId");
});

ok("api/index.ts 导出了页面要用的口子", () => {
  assert.match(apiIndex, /returnStonesApi/, "没有导出 returnStonesApi（页面 import 会红）");
  assert.match(apiIndex, /returnStoneTargetMap/, "没有导出 returnStoneTargetMap");
});

//#endregion

//#region 2. 候选摘要与分组

ok("候选摘要说清「回哪张图」（挑石头时唯一关心的元数据）", () => {
  // 文件里有两个 `case "item"` 分支（类型判定 / 摘要），摘要那个紧跟 `const slot = equipmentSlot(id)`
  const noteFn = slice(catalog, 'case "item": {\n      const slot = equipmentSlot(id);', 'case "skill":');
  const stoneBranch = slice(noteFn, "returnStoneTargetMap(id)", "const description");
  assert.match(stoneBranch, /回 \$\{mapText\(targetMap\)\}/, "摘要没写「回 X 图」");
  assert.match(stoneBranch, /可叠 \$\{maxStackOf\(id\)\}/, "摘要没写可叠数量");
});

ok("分组归到「回城石」（不在「物品」大杂烩里）", () => {
  assert.match(catalog, /if \(returnStoneText\(id\)\) return "回城石";/, "itemGroupOf 没有回城石分组");
});

//#endregion

//#region 3. 目标图只列安全图

ok("目标图下拉只列 type === \"0\" 的安全图", () => {
  const safeLine = page.match(/const safeMapIds = [^\n]*/);
  assert.ok(safeLine, "找不到 safeMapIds 这一行（下拉的数据源）");
  assert.match(safeLine![0], /mapSummary\(id\)\?\.type === "0"/, `下拉没有按地图类型过滤：${safeLine![0]}`);
  assert.match(page, /safeMapIds\.map\(/, "下拉没有用过滤后的清单");
});

ok("地图清单走异步缓存（不是每次渲染现拉，也不是同步读空表）", () => {
  assert.match(page, /ensureMapCatalog\(\)/, "页面没有触发地图清单预拉");
  assert.match(page, /mapCatalogReady\(\)/, "页面没有区分「正在读取」与「没有安全地图」");
});

ok("目标图没设复活点时有黄字提醒（否则石头配好了也不能用）", () => {
  assert.match(page, /hasRevivePoint === false/, "页面没检查目标图有没有复活点");
  assert.match(page, /没设复活点/, "没有把「没设复活点」写出来");
});

//#endregion

//#region 4. 增删改查接的是生成的接口

ok("页面只经 returnStonesApi 读写（不裸 fetch）", () => {
  assert.match(page, /returnStonesApi\.list\(/, "列表没有走生成接口");
  assert.match(page, /returnStonesApi\.create\(/, "新建没有走生成接口");
  assert.match(page, /returnStonesApi\.update\(/, "编辑没有走生成接口");
  assert.match(page, /returnStonesApi\.delete\(/, "删除没有走生成接口");
  assert.ok(!/fetch\(/.test(page), "页面里出现了裸 fetch");
});

ok("删除有二次确认（删石头不会碰存档，但背包里的 id 会变成认不出的格子）", () => {
  assert.match(page, /removing/, "没有删除确认态");
  assert.match(page, /确认|确定删除|后果/, "确认框里没有说明后果");
});

//#endregion

//#region 5. 路由与入口

ok("路由带 GAME_CONFIG_READ 权限", () => {
  const route = slice(app, 'path="return-stones"', "</Route>");
  assert.match(route, /RequirePermission/, "路由没有权限包裹");
  assert.match(route, /GAME_CONFIG_READ/, "路由权限不是 GAME_CONFIG_READ");
  assert.match(route, /ReturnStonesPage/, "路由没有挂页面组件");
});

ok("侧边栏有「回城石」一项且在物品组内", () => {
  assert.match(layout, /\{ to: "\/return-stones", label: "回城石"/, "侧边栏没有回城石入口");
  const menuLine = layout.match(/\{ to: "\/return-stones"[^\n]*/);
  assert.match(menuLine![0], /GAME_CONFIG_READ/, "菜单项没有权限（点了会 403）");
});

//#endregion

console.log(`\n回城石（管理端）：字典接入 / 候选摘要 / 只列安全图 / 增删改查 / 入口登记，共 ${passed} 组断言全部通过`);
