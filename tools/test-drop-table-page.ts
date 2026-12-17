/**
 * 管理端「掉落配置」页分页检索的契约守点（#2181）
 *
 * 跑法：`node --experimental-strip-types tools/test-drop-table-page.ts`
 *
 * 钉三件会安静出错的事：
 * 1. 客户端快照仍走 listTables 全量（分页接口不能顶替它，否则客户端只拿到 20 张表）；
 * 2. 管理端分页接口的筛选字段 / 派生统计齐全（少一个筛选 = 页面条件白填）；
 * 3. 页面确实接了分页 + 多条件 + 更多信息列（不是只调了接口却没渲染）。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Windows 下 import.meta.url.pathname 带前导斜杠会拼出 C:\C:\...，用 fileURLToPath 才是本机真实路径
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// 统一行尾（CRLF 下断言里的 \n 匹配 0 次会误红）
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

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

const dto = read("server/src/modules/game-config/dto/drop.dto.ts");
const service = read("server/src/modules/game-config/drop-config.service.ts");
const controller = read("server/src/modules/game-config/admin-drop.controller.ts");
const swagger = read("server/src/swagger/models.ts");
const page = read("admin/src/pages/DropConfigPage.tsx");
const gameData = read("admin/src/api/gameData.ts");
const apiBarrel = read("admin/src/api/index.ts");
const endpoints = read("admin/src/api/endpoints.ts");
const clientSnapshot = read("server/src/modules/game-config/client-config.service.ts");

console.log("服务端 · 分页接口与快照分离");
ok("listTables 保持全量，未误改成分页", () => {
  assert.match(service, /listTables\(\): DropTableListDto \{\s*const rows = this\.dropTablesRepo\.list\(\);/);
  assert.match(clientSnapshot, /dropTables:\s*this\.drop\.listTables\(\)\.list/);
});
ok("新增管理端分页 service 方法（含 page/size 切片）", () => {
  assert.match(service, /listAdminTables\(query: DropTableQueryDto\): PageResult<AdminDropTableDto>/);
  assert.match(service, /const start = \(page - 1\) \* size;/);
});
ok("controller 暴露 listAdminTables（operationId 齐全）", () => {
  assert.match(controller, /operationId: "adminDrop\.listAdminTables"/);
  assert.match(controller, /@Get\("drop-tables\/page"\)/);
});

console.log("服务端 · 筛选条件与派生统计");
for (const field of ["keyword", "goodId", "referenced", "kind"]) {
  ok(`DropTableQueryDto 有 ${field} 筛选`, () => {
    assert.match(dto, new RegExp(`${field}\\??:`));
  });
}
ok("service 实现四个筛选分支", () => {
  assert.match(service, /query\.keyword/);
  assert.match(service, /query\.goodId/);
  assert.match(service, /query\.referenced === "referenced"/);
  assert.match(service, /query\.kind/);
});
for (const field of ["refCount", "totalWeight", "cardEntryCount"]) {
  ok(`AdminDropTableDto 带 ${field}`, () => {
    assert.match(dto, new RegExp(`${field}: number;`));
  });
}
ok("统计走 repo 现成的 countMonsterReferences（删表校验同口径）", () => {
  assert.match(service, /countMonsterReferences\(table\.id\)/);
});
ok("新 DTO 全部登记进 SWAGGER_MODELS（否则 $ref 悬空、生成物缺类型）", () => {
  for (const model of ["DropTableQueryDto", "AdminDropTableDto", "DropTablePageDto"]) {
    assert.match(swagger, new RegExp(`\\b${model}\\b`));
  }
});

console.log("管理端 · 页面与生成接口");
ok("页面走 dropApi.listAdminTables（分页），不再 listTables", () => {
  assert.match(page, /dropApi\.listAdminTables\(\{ page, size, \.\.\.applied \}\)/);
  assert.doesNotMatch(page, /dropApi\.listTables\(\)/);
});
ok("筛选表单与已应用查询分离、改条数回第一页", () => {
  assert.match(page, /const \[draft, setDraft\]/);
  assert.match(page, /const \[applied, setApplied\]/);
  assert.match(page, /setPage\(1\)/);
});
ok("四个筛选条件都渲染（关键字 / 物品 id / 引用状态 / 条目类型）", () => {
  for (const label of ["关键字", "掉落物品 id", "引用状态", "条目类型"]) {
    assert.ok(page.includes(label), `页面缺筛选：${label}`);
  }
});
ok("展示更多信息：条目预览 / 权重概率 / 引用数 / 抽取解读", () => {
  assert.match(page, /itemText\(entry\.goodId\)/);
  assert.match(page, /itemIconOf\(entry\.goodId\)/);
  assert.match(page, /weightLabel\(/);
  assert.match(page, /picksLabel\(/);
  assert.match(page, /table\.refCount/);
});
ok("条目预览按 kind 分流：card 走 cardText/cardIcon（#2183 不能显示「未知物品 card_xxxx」）", () => {
  assert.match(page, /const isCard = entry\.kind === "card"/);
  assert.match(page, /isCard \? cardText\(entry\.goodId\) : itemText\(entry\.goodId\)/);
  assert.match(page, /isCard \? cardIcon\(entry\.goodId\) : itemIconOf\(entry\.goodId\)/);
});
ok("gameData 索引快照里的 monsterCards 并提供查表函数（回落 id 不回落「未知物品」）", () => {
  assert.match(gameData, /monsterCards = new Map\(data\.monsterCards/);
  assert.match(gameData, /export function cardText\(id: string\): string/);
  assert.match(gameData, /export function cardIcon\(id: string\): string/);
  assert.match(gameData, /monsterCards\.get\(id\)\?\.label \?\? id/);
  assert.match(apiBarrel, /\bcardText,\n/);
  assert.match(apiBarrel, /\bcardIcon,\n/);
});
ok("分页控件接上（onSizeChange 回第一页）", () => {
  assert.match(page, /<Pagination[\s\S]*?onSizeChange=\{changeSize\}/);
});
ok("生成接口存在（listAdminTables）", () => {
  assert.match(endpoints, /listAdminTables:/);
});

console.log(`\n✅ 掉落配置分页契约：${passed} 项全部通过`);
