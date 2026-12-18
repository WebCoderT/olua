#!/usr/bin/env node
/**
 * 回城石（客户端侧）守点单测（#1780）
 *
 * 现场：新增一个物品大类「回城石」，服务端一张独立表（`return_stones`）→ 快照 `returnStones`
 * → 客户端物品总表 → 背包使用 → 切图。客户端这条链断在哪都表现为「背包里一颗点不动的石头」，
 * 而且**不报错**，所以每一跳都钉一个断言。
 *
 * 盯的不变量：
 *
 * 一、**快照落表是真行为**（跑编译后的 `applyReturnStoneRows`，不是复刻）：
 *    - 两行不同 `targetMapId` 各自保留 —— 「不同的石头回不同的安全图」在客户端也成立；
 *    - `type` 归一到 `GOOD_TYPE.RETURN_STONE`、`level` 恒 1（不给排序添乱）、
 *      堆叠缺省 9999（与服务端 `RETURN_STONE_STACK_DEFAULT` 同口径）、售价透传；
 *    - **没有 `targetMapId` 的行整条丢弃**：服务端会拒用（20035），留着是「点了没反应」的幽灵道具；
 *    - 整表重建：后一份快照把上一份整个换掉，不滚雪球；老服务端不带这一段 → 空表、不抛。
 * 二、**契约两侧都钉**：`SNAPSHOT_SECTIONS` 有 `returnStones` 段，服务端 `snapshot()` 也下发这个键
 *    （少一边，客户端永远是空表）。
 * 三、**物品总表登记**：`rebuildItemIndex` 把 `returnStones` 登记进总表（键 → 分类 `return_stone`）。
 * 四、**使用分发与切图**（守点看的是方法体，不是整文件）：
 *    - `useGood` 有一支 `isReturnStone` 分发到 `useReturnStone`；
 *    - `useReturnStone` 请求 `RoleApi.returnStoneUse`，并**用回执里的 `mapId / landingX / landingY`
 *      调 `MapTransition.changeOnMap`** —— 目标和落点都来自服务端，客户端不自己算；
 *    - 本地只做「格子空 / 不是回城石」这一层预检（`return_stone_use_invalid_tip`）。
 *
 * 用法：node client/tools/test-return-stone.cjs（找不到 tsc 时用 TSC=/path/to/tsc 指定）
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const SERVER_ROOT = path.resolve(PROJECT_ROOT, "..", "server");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
const readServer = (rel) => fs.readFileSync(path.join(SERVER_ROOT, rel), "utf8");

//#region 编译 game-config（cc 垫片；配置层没有引擎行为）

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

function findTsc() {
  const candidates = [process.env.TSC, path.join(PROJECT_ROOT, "node_modules/typescript/bin/tsc")];
  for (const creatorRoot of ["/Applications/Cocos/Creator", "/Applications/CocosCreator"]) {
    if (!fs.existsSync(creatorRoot)) continue;
    for (const version of fs.readdirSync(creatorRoot)) {
      const base = path.join(
        creatorRoot,
        version,
        "CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin",
      );
      candidates.push(path.join(base, "tsc"), path.join(base, "tsc.js"));
    }
  }
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? null;
}

/** 编译 `assets/configs/game-config.ts`，返回产物目录 */
function compileConfigs() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), "olua-return-stone-client");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(sandbox, "node_modules/cc"), { recursive: true });
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/index.js"), CC_SHIM);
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
        rootDir: path.join(PROJECT_ROOT, "assets"),
        outDir,
        baseUrl: PROJECT_ROOT,
        paths: { cc: [path.join(PROJECT_ROOT, "temp/declarations/cc.d.ts")] },
        types: [],
      },
      files: [path.join(PROJECT_ROOT, "assets/configs/game-config.ts")],
    }),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", configPath], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`configs 编译失败（tsc 退出码 ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  }
  return outDir;
}

//#endregion

//#region 断言小工具

let failed = 0;

function check(ok, label, detail = "") {
  if (ok) console.log(`  [OK] ${label}${detail ? " —— " + detail : ""}`);
  else {
    failed++;
    console.log(`  [!!] ${label}${detail ? " —— " + detail : ""}`);
  }
}

function checkEqual(actual, expected, label) {
  check(actual === expected, label, `${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
}

/**
 * 切出某个方法的实现体（按大括号配对）
 *
 * 守点必须切方法体再断言：`bag-service` 里 `useDrug` / `useMoneyItem` / `useLevelScroll`
 * 长得几乎一样，整文件 grep 会让「分发写错了但别处有这行」也算过。
 */
function methodBody(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) return "";
  // 参数表里就有 `{}`（`opts: UseOptions = {}`），所以先按圆括号配平找到参数结束，
  // 再取它后面第一个 `{` —— 否则切出来的是那个空对象字面量
  const parenOpen = source.indexOf("(", start);
  if (parenOpen < 0) return "";
  let parens = 0;
  let parenClose = -1;
  for (let index = parenOpen; index < source.length; index += 1) {
    if (source[index] === "(") parens += 1;
    else if (source[index] === ")") {
      parens -= 1;
      if (parens === 0) { parenClose = index; break; }
    }
  }
  if (parenClose < 0) return "";
  const open = source.indexOf("{", parenClose);
  if (open < 0) return "";
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  return "";
}

//#endregion

function main() {
  const outDir = compileConfigs();
  // eslint-disable-next-line import/no-dynamic-require
  const configs = require(path.join(outDir, "configs/game-config.js"));

  console.log("— 一、快照 → 运行时表（真跑 applyReturnStoneRows）—");

  configs.applyReturnStoneRows([
    {
      id: "return_stone_0",
      label: "回城石·青溪村",
      description: "使用后回到「青溪村」的复活点。",
      icon: "item/consumable/return-stone",
      targetMapId: "0",
      maxStack: 9999,
      sellPrice: 100,
    },
    {
      id: "return_stone_luoxia",
      label: "回城石·落霞城",
      description: "",
      icon: "",
      targetMapId: "921",
      maxStack: 999,
      sellPrice: 0,
    },
  ]);

  const rows = configs.returnStones;
  checkEqual(rows.length, 2, "两行都进了运行时表");
  checkEqual(rows[0].type, configs.GOOD_TYPE ? configs.GOOD_TYPE.RETURN_STONE : "return_stone", "type 归一到回城石分类");
  checkEqual(rows[0].targetMapId, "0", "第一颗指向青溪村");
  checkEqual(rows[0].label, "回城石·青溪村", "名称原样");
  checkEqual(rows[0].icon, "item/consumable/return-stone", "图标原样（空串也允许：先配石头后补素材）");
  checkEqual(rows[0].sellPirce, 100, "售价原样（字段名沿用 CommonAttributes 的拼写）");
  checkEqual(rows[0].maxStack, 9999, "堆叠 9999 原样");
  checkEqual(rows[1].targetMapId, "921", "第二颗指向落霞城（不同石头回不同图）");
  checkEqual(rows[1].maxStack, 999, "自定义堆叠原样");
  check(rows[0].level === 1 && rows[1].level === 1, "等级统一 1（目标图是安全图，本就没有等级门槛）");
  check(rows[0].stackable === true, "可叠加（背包按 maxStack 折堆）");

  configs.applyReturnStoneRows([
    { id: "return_stone_0", label: "回城石", description: "", icon: "", targetMapId: "", maxStack: 9999, sellPrice: 0 },
    { id: "return_stone_921", label: "回城石·野外", description: "", icon: "", targetMapId: "  ", maxStack: 9999, sellPrice: 0 },
    { id: "", label: "无 id", description: "", icon: "", targetMapId: "0", maxStack: 9999, sellPrice: 0 },
    { id: "return_stone_ok", label: "回城石·青溪村", description: "", icon: "", targetMapId: "0", maxStack: 0, sellPrice: 0 },
  ]);

  checkEqual(configs.returnStones.length, 1, "没有 targetMapId / 没有 id 的行整条丢弃（不留点不动的幽灵道具）");
  checkEqual(configs.returnStones[0].id, "return_stone_ok", "留下的是唯一合法那行");
  checkEqual(configs.returnStones[0].maxStack, 9999, "maxStack 为 0 时按 9999 兜底（与服务端缺省同口径）");

  configs.applyReturnStoneRows([]);
  checkEqual(configs.returnStones.length, 0, "整表重建：空快照把上一份整个换掉（不滚雪球）");

  console.log("\n— 二、契约两侧都钉（少一边客户端就是空表）—");

  const sections = configs.SNAPSHOT_SECTIONS || [];
  const section = sections.find((item) => item.key === "returnStones");
  check(!!section, "SNAPSHOT_SECTIONS 有 returnStones 段");
  check(!!section && section.kind === "array", "这一段是数组（整表重建）", section && section.kind);
  check(!!section && section.label === "回城石", "段名是「回城石」", section && section.label);

  const serverSnapshot = readServer("src/modules/game-config/client-config.service.ts");
  check(/returnStones\s*:/.test(serverSnapshot), "服务端 snapshot() 也下发 returnStones 键");
  check(
    /returnStones\s*:[\s\S]{0,80}?listReturnStoneRows\(\)/.test(serverSnapshot),
    "下发的是现读库（listReturnStoneRows），不是常量",
  );
  const serverDto = readServer("src/modules/game-config/dto/client-config.dto.ts");
  check(/returnStones/.test(serverDto), "快照 DTO 里声明了 returnStones（openapi 会生成给客户端）");

  console.log("\n— 三、物品总表登记 —");

  const itemsSource = read("assets/configs/items.ts");
  check(
    /registerItems\(returnStones,\s*"return_stone"\)/.test(itemsSource),
    "rebuildItemIndex 把回城石登记进物品总表（分类 return_stone）",
  );
  check(/import[^;]*returnStones/.test(itemsSource), "登记的数据源是 configs/game-config 的 returnStones");

  const applySnapshot = read("assets/configs/apply-snapshot.ts");
  check(
    /applyReturnStoneRows\(\s*snapshot\.returnStones\s*\)/.test(applySnapshot),
    "apply-snapshot 把快照这一段喂给 applyReturnStoneRows",
  );
  check(
    applySnapshot.indexOf("applyReturnStoneRows") < applySnapshot.indexOf("rebuildItemIndex()"),
    "顺序：先落表再重建物品总表（反了就永远查不到这颗石头）",
  );

  console.log("\n— 四、使用分发与切图（切方法体断言）—");

  const goodTypes = read("assets/types/good.ts");
  check(/RETURN_STONE\s*=\s*"return_stone"/.test(goodTypes), "GOOD_TYPE 里有 return_stone 分类");
  check(
    /export function isReturnStone\(good: Goods\): good is ReturnStone \{\s*return good\.type === GOOD_TYPE\.RETURN_STONE;/.test(goodTypes),
    "isReturnStone 按 type 判（不是按 id 前缀猜）",
  );
  check(/interface ReturnStone extends Good/.test(goodTypes), "ReturnStone 接口继承 Good（背包按通用物品处理）");
  check(/targetMapId:\s*string/.test(goodTypes), "接口带 targetMapId（陈列文案要用）");

  const bagSource = read("assets/ui/core/storage/bag-service.ts");
  const useGoodBody = methodBody(bagSource, "static async useGood(");
  check(!!useGoodBody, "切到了 useGood 方法体");
  check(/isReturnStone\(good\)/.test(useGoodBody), "useGood 里有回城石这一支");
  check(
    /if \(isReturnStone\(good\)\)\s*return await BagService\.useReturnStone\(row, col, opts\);/.test(useGoodBody),
    "分发到 useReturnStone（与药品 / 货币 / 卷轴同一形态）",
  );

  const useBody = methodBody(bagSource, "static async useReturnStone(");
  check(!!useBody, "切到了 useReturnStone 方法体");
  check(/RoleApi\.returnStoneUse\(role\.id, \{ row, col, revision \}\)/.test(useBody), "只报「哪一格」给服务端");
  check(/withRevision\(role/.test(useBody), "走统一 revision 壳（乐观锁 20006 由它对齐）");
  check(
    /MapTransition\.changeOnMap\(\s*result\.mapId as MapId,\s*\{\s*x:\s*Number\(result\.landingX\),\s*y:\s*Number\(result\.landingY\)\s*\}/.test(
      useBody,
    ),
    "切图用回执里的 mapId + landingX/Y（目标与落点都来自服务端）",
  );
  check(!/targetMapId/.test(useBody), "客户端不读本地 targetMapId 去算目的地（改包跳不过去）");
  check(/return_stone_use_invalid_tip/.test(useBody), "本地只做「不是回城石」这一层预检并提示");
  check(/Array\.isArray\(data\.bag\)/.test(useBody), "以服务端回的 bag 整体替换（不本地 -1）");

  const storageManager = read("assets/ui/core/StorageManager.ts");
  check(
    /static async useReturnStone\(row: number, col: number\): Promise<boolean> \{ return BagService\.useReturnStone\(row, col\); \}/.test(
      storageManager,
    ),
    "StorageManager 有门面转发（调用方不直接摸 BagService）",
  );

  const texts = read("assets/configs/texts.ts");
  check(/return_stone_use_success_tip/.test(texts), "成功提示文案登记");
  check(/return_stone_use_invalid_tip/.test(texts), "「不是回城石」提示文案登记");

  if (failed) {
    console.log(`\n!! 有 ${failed} 项断言不通过`);
    process.exitCode = 1;
    return;
  }
  console.log("\n回城石（客户端）：快照落表 / 契约 / 物品总表 / 使用分发 / 服务端权威切图，全部通过");
}

try {
  main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
