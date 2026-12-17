/**
 * 管理端地图画布「刷怪区标签带区域名」的守点（#1778）
 *
 * 跑法：`node --experimental-strip-types tools/test-map-spawn-area-label.ts`
 * （由 `make admin-test` / `make ci-static` 自动带上）
 *
 * 现场：画布上每个刷怪区框里画的是 `#id 怪物名 Lv.x（key）`，**区域名只在 `<title>` 悬停提示里**。
 * 运营对着画布上的框认不出「这块地叫什么」，只能一个一个悬停去对 —— 而这块名字恰恰是
 * `map_spawn_areas` 里同图唯一的那一列（建区时必填）。
 *
 * 守三件事：
 * 1. 标签主体真的拼进了 `area.name`（且空名字时不留分隔符，避免出现「#12  · 鹿」）；
 * 2. 原有信息一个都不许丢（编号 / 怪物名 / 等级 / key 括注 / 数量那一段）；
 * 3. 画布上仍然把这段文案画进 `<text>`（拼好了却只塞进 tooltip 等于没做）。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Windows 下 import.meta.url.pathname 带前导斜杠会拼出 C://C://...，用 fileURLToPath 才是本机真实路径
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CANVAS = path.join(ROOT, "admin/src/components/map/MapCanvas.tsx");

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

const source = fs.readFileSync(CANVAS, "utf8");
/** 刷怪区那一段绘制（`detail.spawnAreas.map(` 到拆行判定之前） */
const spawnStart = source.indexOf("detail.spawnAreas.map((area) =>");
const spawnEnd = spawnStart >= 0 ? source.indexOf("{wide ? (", spawnStart) : -1;
const block = spawnStart >= 0 && spawnEnd > spawnStart ? source.slice(spawnStart, spawnEnd) : "";
/** 标签主体那几行（`const nameText` 到 `const countText`）—— 它不是函数，按大括号切会被模板串里的 `${` 截断 */
const nameStart = source.indexOf("const nameText");
const countStart = source.indexOf("const countText", nameStart);
const labelText = nameStart >= 0 && countStart > nameStart ? source.slice(nameStart, countStart) : "";

ok("能定位画布里的刷怪区绘制段", () => {
  assert.ok(block.length > 0, "找不到 detail.spawnAreas.map 那一段");
});

ok("区域名被拼进标签主体", () => {
  assert.ok(labelText.length > 0, "找不到 whoText 这一句");
  assert.match(labelText, /area\.name/, "whoText 里没有 area.name —— 区域名又只剩悬停提示了");
});

ok("空区域名时不留分隔符", () => {
  assert.match(labelText, /nameText\s*\?/, "没有「有名才加分隔符」的判定，空名字会画出「#12  · 鹿」");
  assert.match(labelText, /nameText\s*=\s*area\.name\?\.trim\(\)/, "nameText 不是 trim 过的区域名");
});

ok("原有信息一个都没丢（编号 / 怪物名 / 等级 / key / 数量）", () => {
  assert.match(labelText, /`#\$\{area\.id\}/, "编号段没了");
  assert.match(labelText, /area\.monsterLabel/, "怪物名没了");
  assert.match(labelText, /\$\{levelText\}/, "等级段没了");
  assert.match(labelText, /area\.monsterKey/, "key 括注没了");
  assert.match(block, /const countText = `\$\{area\.min\}~\$\{area\.max\}`/, "数量段没了");
});

ok("这段文案真的画进 <text>（不是只进 tooltip）", () => {
  assert.match(source, /\{whoText\}/, "whoText 没有被渲染进 tspan");
});

console.log(`\nPASS：管理端刷怪区标签（${passed} 项）。`);
