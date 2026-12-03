/**
 * 客户端 PathGrid ↔ 服务端 path.service 的 A* 口径守点（#1857 批 3）
 *
 * 为什么不是「物理合一」：原计划让 client 直引 `server/src/common/constants/pathfinding.ts`，
 * 实测 tsc 能编过（client-check 0 错），但 Cocos 资产系统只认 `assets/` 内的脚本，
 * 真打包时外部模块不在 AssetDB 里会断链；仓库里也零跨端 import 先例 —— 既有做法是
 * `polygon.util.ts` ↔ `PathGrid.ts` 的「两端各一份 + 逐行同形」。所以这里锁**口径**：
 * 只改一边就红，等价于「改碰撞 / 寻路规则必须两端同批」，且零构建风险。
 *
 * 刻意允许的差异（不算不一致）：
 * - 客户端用代次戳复用数组（每帧寻路，#1352），服务端每次新建（一次点击）；
 * - 客户端烙动态障碍（场上怪物碰撞盒），服务端只烙静态几何（刻意不做）；
 * - 客户端 `simplifyIndices` 只供展示拉直，行走数据仍是逐格格心。
 *
 * 反证：改任一端的 √2 / 吸附半径 / 禁切角判定，同一判定必须红。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let failures = 0;
function check(name, ok, detail) {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
}

/** 取两个标记之间的文本（含起点、不含终点），用于圈定某一段实现 */
function slice(src, from, to) {
  const a = src.indexOf(from);
  if (a < 0) return "";
  const b = src.indexOf(to, a + from.length);
  return b < 0 ? src.slice(a) : src.slice(a, b);
}

const CLIENT = "client/assets/ui/utils/map/PathGrid.ts";
const SERVER = "server/src/modules/realtime/path.service.ts";
const sides = { client: read(CLIENT), server: read(SERVER) };

console.log("— A. 八方向表（4 正交代价 1 + 4 对角代价 √2）—");
for (const [side, src] of Object.entries(sides)) {
  // 从「= [」之后取，别把声明行的类型注释 `{ dc: number; ... }` 算成一条
  const table = slice(src, "NEIGHBOR_OFFSETS", "];").split("= [").slice(1).join("= [");
  check(`${side}: 八方向表有 8 条`, (table.match(/dc: -?\d, dr: -?\d, cost:/g) || []).length === 8, `实际 ${(table.match(/dc: -?\d, dr: -?\d, cost:/g) || []).length}`);
  check(`${side}: 4 条对角代价是 Math.SQRT2`, (table.match(/cost: Math\.SQRT2/g) || []).length === 4);
  check(`${side}: 4 条正交代价是 1`, (table.match(/cost: 1\b/g) || []).length === 4);
}
check(
  "反证：对角代价被改成近似值必须红",
  !/cost: 1\.414/.test(sides.server) && /cost: Math\.SQRT2/.test(sides.server),
);

console.log("— B. octile 启发式（两端同式）—");
const OCTILE = "dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy)";
for (const [side, src] of Object.entries(sides)) {
  check(`${side}: 启发式是 octile 同式`, src.includes(OCTILE));
}
check("反证：改服务端启发式后断言必须红", !sides.server.replace(OCTILE, "dx + dy").includes(OCTILE));

console.log("— C. 禁止切角（两个正交邻格都要可走）—");
for (const [side, src] of Object.entries(sides)) {
  const walkable = side === "client" ? "isWalkableCell" : "isWalkable";
  check(`${side}: 有对角判定`, /offset\.dc !== 0 && offset\.dr !== 0/.test(src));
  // 客户端是 this.isWalkableCell(col, ...)、服务端是 isWalkable(grid, col, ...)，
  // 只认参数表达式本身（上面已确认有对角判定），不把接收者 / grid 前缀写死
  const cornerBody = slice(src, "offset.dc !== 0 && offset.dr !== 0", "\n        const nextIndex");
  check(`${side}: 对角判定查横向邻格`, cornerBody.includes("col + offset.dc, row"), `${walkable}`);
  check(`${side}: 对角判定查纵向邻格`, cornerBody.includes("col, row + offset.dr"), `${walkable}`);
}
check(
  "反证：删掉服务端禁切角后断言必须红",
  !/offset\.dc !== 0 && offset\.dr !== 0/.test(sides.server.replace(/if \(offset\.dc !== 0 && offset\.dr !== 0\) \{[\s\S]*?\n      \}/, "")),
);

console.log("— D. 吸附半径（起点 4 圈 / 目标 6 圈）—");
for (const [side, src] of Object.entries(sides)) {
  check(`${side}: 起点吸附 4 圈`, /nearestWalkableCell\([^)]*startCell\.col, startCell\.row, 4\)/.test(src));
  check(`${side}: 目标吸附 6 圈`, /nearestWalkableCell\([^)]*goalCell\.col, goalCell\.row, 6\)/.test(src));
  check(`${side}: 就近按切比雪夫距离逐圈外扩`, /Math\.max\(Math\.abs\(dc\), Math\.abs\(dr\)\) !== ring/.test(src));
}
check("反证：把服务端起点半径改成 5 后断言必须红", !/startCell\.row, 4\)/.test(sides.server.replace(/startCell\.row, 4\)/, "startCell.row, 5)")));

console.log("— E. 结果口径（逐格格心、不拉直、不可达空数组）—");
for (const [side, src] of Object.entries(sides)) {
  check(`${side}: 路点取 cellCenter`, /cellCenter\(/.test(src));
  check(`${side}: 两端都保留回溯 reverse`, /cells\.reverse\(\)/.test(src));
  check(`${side}: 不可达返回空`, side === "client" ? /return \[\];/.test(src) : /unreachable: true/.test(src));
}
check("服务端不做展示层拉直（与客户端 simplifyIndices 的刻意差异）", !/simplifyIndices|hasLineOfSight/.test(sides.server));
check("客户端拉直只用于展示（行走仍逐格）", /simplifyIndices\(points: Vec2\[\]\)/.test(sides.client) && /只影响显示，行走数据仍走逐格路径/.test(sides.client));

if (failures === 0) {
  console.log("\nPASS：A* 两端口径一致（八方向 / 启发式 / 禁切角 / 吸附 / 结果 / 反证）全部通过。");
} else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
