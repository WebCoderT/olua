#!/usr/bin/env node
/**
 * 物品格右下角角标（GoodSlot 的 good_stack_badge）逻辑守点
 *
 * 用户口径：所有装备不允许重叠，右下角原本显数量的位置改显装备等级（Lv.2 这种）；
 * 普通可叠加物品继续显数量，数量 ≤ 1 与其余不可叠加物不显。
 * 这条口径的单一出口是 `configs/items.getStackBadge`，由 `GoodSlotView.apply` 唯一消费，
 * 因此背包 / 仓库 / 身上装备槽 / 首饰盒 / 商城 / 抽奖全部同步生效。
 *
 * 盯的不变量：
 * 1. 装备（isEquipment）恒返回 `Lv.{level}`，full=false，不受 count 影响；
 * 2. 可叠加物品：count > 1 显数量，达到 maxStack 时 full=true，count ≤ 1 不显；
 * 3. 其余不可叠加物与 null 一律不显；
 * 4. GoodSlotView.apply 把 getStackBadge 的结果写进角标 Label 并激活角标节点。
 *
 * 用法：node client/tools/test-good-stack-badge.cjs（找不到 tsc 时用 TSC=/path/to/tsc 指定）
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const CC_SHIM = `/** cc 垫片：configs 只用这四个类做数据构造 */
class Vec2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } clone() { return new Vec2(this.x, this.y); } set(x = 0, y = 0) { this.x = x; this.y = y; return this; } }
Vec2.ZERO = new Vec2(0, 0);
class Vec3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } clone() { return new Vec3(this.x, this.y, this.z); } set(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; return this; } }
Vec3.ZERO = new Vec3(0, 0, 0);
class Size { constructor(width = 0, height = 0) { this.width = width; this.height = height; } clone() { return new Size(this.width, this.height); } set(width = 0, height = 0) { this.width = width; this.height = height; return this; } }
Size.ZERO = new Size(0, 0);
class Color {
  constructor(r = 255, g = 255, b = 255, a = 255) {
    if (typeof r === "string") { this.hex = r; this.r = 0; this.g = 0; this.b = 0; this.a = 255; return; }
    this.r = r; this.g = g; this.b = b; this.a = a;
  }
  clone() { return new Color(this.r, this.g, this.b, this.a); }
  set(r = 255, g = 255, b = 255, a = 255) { this.r = r; this.g = g; this.b = b; this.a = a; return this; }
  setFromString(hex) { this.hex = hex; this.r = 0; this.g = 0; this.b = 0; this.a = 255; return this; }
}
Color.fromHEX = (out, hex) => out.setFromString(hex);
Color.WHITE = new Color(255, 255, 255, 255);
Color.BLACK = new Color(0, 0, 0, 255);
module.exports = { Vec2, Vec3, Size, Color };
`;

const CC_TYPES = `declare module "cc" {
  export class Vec2 { x: number; y: number; constructor(x?: number, y?: number); clone(): Vec2; set(x?: number, y?: number): Vec2; static ZERO: Vec2; }
  export class Vec3 { x: number; y: number; z: number; constructor(x?: number, y?: number, z?: number); clone(): Vec3; set(x?: number, y?: number, z?: number): Vec3; static ZERO: Vec3; }
  export class Size { width: number; height: number; constructor(w?: number, h?: number); clone(): Size; set(w?: number, h?: number): Size; static ZERO: Size; }
  export class Color { r: number; g: number; b: number; a: number; constructor(r?: number | string, g?: number, b?: number, a?: number); clone(): Color; set(r?: number, g?: number, b?: number, a?: number): Color; setFromString(hex: string): Color; static fromHEX(out: Color, hex: string): Color; static WHITE: Color; static BLACK: Color; }
  export class Node { name: string; }
}
`;

function findTsc() {
  const candidates = [
    process.env.TSC,
    path.join(ROOT, "node_modules/typescript/bin/tsc"),
    path.join(os.homedir(), ".workbuddy/binaries/node/workspace/node_modules/typescript/bin/tsc"),
    "/Applications/Cocos/Creator/3.8.7/CocosCreator.app/Contents/Resources/resources/3d/engine/node_modules/typescript/bin/tsc",
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

function compileItems() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), "olua-good-stack-badge");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(sandbox, "node_modules/cc"), { recursive: true });
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/index.js"), CC_SHIM);
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/index.d.ts"), CC_TYPES);
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/package.json"), JSON.stringify({ name: "cc", main: "index.js" }));
  const configPath = path.join(sandbox, "tsconfig.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      compilerOptions: {
        target: "ES2019",
        module: "CommonJS",
        moduleResolution: "node",
        strict: false,
        skipLibCheck: true,
        esModuleInterop: true,
        experimentalDecorators: true,
        noEmitOnError: false,
        rootDir: path.join(ROOT, "assets"),
        outDir,
        baseUrl: sandbox,
        paths: { cc: [path.join(sandbox, "node_modules/cc/index.d.ts")] },
        types: [],
      },
      files: [path.join(ROOT, "assets/configs/items.ts")],
    }),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", configPath], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`items 编译失败（tsc 退出码 ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  }
  return path.join(outDir, "configs/items.js");
}

let failed = 0;
function check(ok, label, detail = "") {
  if (ok) console.log(`  [OK] ${label}`);
  else {
    failed++;
    console.log(`  [!!] ${label}${detail ? " —— " + detail : ""}`);
  }
}
function checkEqual(actual, expected, label) {
  check(actual === expected, label, `${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
}
function checkDeep(actual, expected, label) {
  check(JSON.stringify(actual) === JSON.stringify(expected), label, `${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
}

const { getStackBadge } = require(compileItems());
const GOOD_TYPE_EQUIPMENT = "equipment";

const equipment = (level) => ({ id: "eq_test", type: GOOD_TYPE_EQUIPMENT, level, stackable: false });
const stackable = (maxStack = 99) => ({ id: "drug_test", type: "drug", level: 1, stackable: true, maxStack });

console.log("[good-stack-badge] 右下角角标：装备显等级，物品显数量");
checkDeep(getStackBadge(equipment(2), 1), { text: "Lv.2", full: false }, "装备 Lv.2 显 Lv.2 且 non-full");
checkDeep(getStackBadge(equipment(17), 5), { text: "Lv.17", full: false }, "装备不受 count 影响（不允许重叠）");
checkDeep(getStackBadge({ ...equipment(0), stackable: true }, 3), { text: "Lv.0", full: false }, "装备即便被误标 stackable 仍按等级显示");
checkEqual(getStackBadge(stackable(), 12)?.text, "12", "可叠加物品显示当前数量");
checkEqual(getStackBadge(stackable(), 12)?.full, false, "未满叠 full=false");
checkDeep(getStackBadge(stackable(), 99), { text: "99", full: true }, "满叠 full=true");
checkEqual(getStackBadge(stackable(), 1), null, "可叠加物品数量为 1 不显角标");
checkEqual(getStackBadge(stackable()), null, "可叠加物品数量缺省不显角标");
checkEqual(getStackBadge({ id: "other", type: "other" }, 3), null, "其余不可叠加物不显角标");
checkEqual(getStackBadge(null, 1), null, "识别不出的物品不显角标");

// 文案出口：等级模板登记在 configs/texts，不在 TS 里拼 "Lv."
const texts = read("assets/configs/texts.ts");
check(/good_slot_equip_level:\s*"Lv\.\{level\}"/.test(texts), "装备等级角标文案走 texts 模板");

// 渲染接线：GoodSlotView.apply 唯一消费 getStackBadge，写进角标 Label 并激活
const view = read("assets/ui/components/common/GoodSlotView.ts");
check(/getStackBadge\(data\.good, data\.count\)/.test(view), "GoodSlotView 调用 getStackBadge");
check(
  /const badge = getStackBadge\(data\.good, data\.count\);\s*if \(badge\) \{\s*badgeLabel\.string = badge\.text;\s*this\.badgeNode!\.active = true;\s*\}/.test(view),
  "角标文字写入 badgeLabel 并激活角标节点",
);

if (failed) {
  console.error(`✗ ${failed} 项断言失败`);
  process.exit(1);
}
console.log("✔ 全部断言通过");
