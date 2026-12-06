#!/usr/bin/env node
/**
 * 自动回收「等级区间输入即生效 + 区间回显」守点（#2029 简化；#2045 回显）
 *
 * 功能：弹窗只列装备部位（勾 = 该部位参与），上方两个等级输入框输入合法时自动把
 * **命中段覆盖写到所有已勾部位**（区间决定段、勾选决定部位），无「勾选区间」按钮；
 * 区间同时落本机偏好，重开弹窗回显（#2045）。
 *
 * 守六件事：
 * 1. **交集判定是真行为**：编译真实 `recycleLevelBands()`，验证段表结构；用合成多段验证
 *    「段.max >= 区间下界 && 段.min <= 区间上界」——含整段包含 / 部分重叠 / 端点相接 /
 *    不相交 / 倒序拒绝；保证区间内装备一件不漏。
 * 2. **覆盖语义**：合法区间 → 命中段写进所有已勾部位（`slots[slot] = Array.from(hitMin)`），
 *    部位取消勾选 → 不写；非法输入静默忽略（`!hit` 时 return，不弹提示不清空）。
 * 3. **输入即生效接线**：两个 EditBox 都绑 `TEXT_CHANGED → onRangeInput`；没有「勾选区间」
 *    按钮 / onTap；`parseRange` 校验正整数 + start<=end + 交集口径。
 * 4. **契约 / 编辑期可见（#2023）**：prefab 有两个输入框、无按钮；Body 两字段 + 两 getter +
 *    isComplete；生成器用 addInputField 建两框且不建按钮；onLoad 对两框接可见性补救。
 * 5. **区间回显真行为（#2045）**：编译真实 `auto-bag-prefs.ts`（cc 垫片提供 localStorage 内存实现），
 *    验写入读回 / 按角色分键 / 区间与勾选互不覆盖 / 坏数据回落 null / 老档兼容；
 *    再把「整块替换」写法编译一遍，验它确实会抹掉区间（守点能区分）。
 * 6. **反证**：交集写完全包含 / 只看下界 / 漏倒序校验 / 恢复按钮 onTap / 漏接可见性 /
 *    删区间落盘 / 回显挪到绑事件之后，都要判红。
 *
 * 只守关系与判定口径，不锁注释 / 像素 / 具体文案。
 * 用法：node client/tools/test-auto-recycle-range.cjs（找不到 tsc 时用 TSC=/path/to/tsc）
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

//#region 编译 equipments（cc 垫片；recycleLevelBands 不依赖引擎行为）
const CC_SHIM = `class Color {
  constructor(r = 255, g = 255, b = 255, a = 255) {
    if (typeof r === "string") { this.hex = r; this.r = 0; this.g = 0; this.b = 0; this.a = 255; return; }
    this.r = r; this.g = g; this.b = b; this.a = a;
  }
}
Color.WHITE = new Color(255, 255, 255, 255);
Color.BLACK = new Color(0, 0, 0, 255);
class Vec2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } }
class Vec3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } }
class Size { constructor(width = 0, height = 0) { this.width = width; this.height = height; } }
module.exports = { Color, Vec2, Vec3, Size };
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
  return candidates.find((c) => c && fs.existsSync(c)) ?? null;
}

function compileEquipments() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), "olua-recycle-range-client");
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
      files: [path.join(PROJECT_ROOT, "assets/configs/equipments.ts")],
    }),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", configPath], { encoding: "utf8" });
  if (result.status !== 0 && !fs.existsSync(path.join(outDir, "configs/equipments.js"))) {
    throw new Error(`equipments 编译失败（tsc ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  }
  return path.join(outDir, "configs/equipments.js");
}
//#endregion

//#region 编译 auto-bag-prefs（cc 垫片：sys.localStorage 用内存 Map 顶替）
/** 内存存储挂在 globalThis 上：编译出的模块与测试共用同一个 Map */
const PREFS_STORE_KEY = "__olua_prefs_store";

const CC_PREFS_SHIM = `const store = (globalThis.${PREFS_STORE_KEY} = globalThis.${PREFS_STORE_KEY} || new Map());
module.exports = {
  sys: {
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => { store.set(key, String(value)); },
      removeItem: (key) => { store.delete(key); },
    },
  },
};
`;

/** 类型依赖桩：auto-bag-prefs 只把 BagRecycleSelection 当类型用（编译期要能解析到） */
const ITEMS_TYPE_STUB = `export interface BagRecycleSelection {
  slots: Record<string, number[]>;
}
`;

/**
 * 编译一份 auto-bag-prefs 源码到独立沙箱并加载（每次换 tag，避开 require 缓存）
 *
 * 目录镜像仓库：`assets/ui/core/storage/auto-bag-prefs.ts` 的 `../../../configs/items`
 * 正好落在 `assets/configs/items.ts`（类型桩），运行时 `cc` 由沙箱根 node_modules 提供。
 */
function compilePrefs(sourceText, tag) {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), `olua-prefs-${tag}`);
  const outDir = path.join(sandbox, "out");
  const assetsDir = path.join(sandbox, "assets");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(sandbox, "node_modules/cc"), { recursive: true });
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/index.js"), CC_PREFS_SHIM);
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/package.json"), JSON.stringify({ name: "cc", main: "index.js" }));
  fs.mkdirSync(path.join(assetsDir, "ui/core/storage"), { recursive: true });
  fs.mkdirSync(path.join(assetsDir, "configs"), { recursive: true });
  const entry = path.join(assetsDir, "ui/core/storage/auto-bag-prefs.ts");
  fs.writeFileSync(entry, sourceText);
  fs.writeFileSync(path.join(assetsDir, "configs/items.ts"), ITEMS_TYPE_STUB);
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
        noEmitOnError: false,
        rootDir: assetsDir,
        outDir,
        baseUrl: PROJECT_ROOT,
        paths: { cc: [path.join(PROJECT_ROOT, "temp/declarations/cc.d.ts")] },
        types: [],
      },
      files: [entry],
    }),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", configPath], { encoding: "utf8" });
  const outFile = path.join(outDir, "ui/core/storage/auto-bag-prefs.js");
  if (!fs.existsSync(outFile)) {
    throw new Error(`auto-bag-prefs 编译失败（tsc ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  }
  return require(outFile);
}
//#endregion

try {
  console.log("— 一、交集判定真行为（编译真实 recycleLevelBands）—");
  const { recycleLevelBands } = require(compileEquipments());
  const bands = recycleLevelBands();
  check(bands.length > 0, "recycleLevelBands 非空", `${bands.length} 段`);
  check(bands[0].min === 1, "首段从 1 级起", `首段 ${bands[0].min}-${bands[0].max}`);
  for (let i = 1; i < bands.length; i += 1) {
    check(bands[i].min === bands[i - 1].max + 1, `第 ${i + 1} 段与前段连续无空洞`, `${bands[i - 1].max}→${bands[i].min}`);
  }

  // 真实快照可能只有一段（服务端空表不回落出厂值，#1704 口径）——判定口径用合成的多段验证。
  const multi = [
    { min: 1, max: 10 }, { min: 11, max: 15 }, { min: 16, max: 20 }, { min: 21, max: 25 },
    { min: 26, max: 30 }, { min: 31, max: 35 }, { min: 36, max: 40 }, { min: 41, max: 45 },
    { min: 46, max: 50 }, { min: 51, max: 55 }, { min: 56, max: 60 }, { min: 61, max: 65 },
  ];
  const intersect = (band, start, end) => band.max >= start && band.min <= end;
  const hitOf = (table, start, end) => table.filter((b) => intersect(b, start, end)).map((b) => b.min);

  const hit = hitOf(multi, 30, 60);
  check(!hit.includes(1), "不相交的段不命中（1-10 对 30-60）");
  check(!hit.includes(11), "不相交的段不命中（11-15 对 30-60）");
  check(hit.includes(26), "端点相接的段要命中（26-30 的 max=30 触到区间下界）");
  check(hit.includes(31), "整段包含的段要命中（31-35）");
  check(hit.includes(56), "整段包含的段要命中（56-60）");
  check(!hit.includes(61), "区间之后的段不命中（61-65）");
  const overlap = hitOf(multi, 13, 28);
  check(overlap.includes(11) && overlap.includes(26), "部分重叠的段要命中（11-15 与 26-30）");
  const single = hitOf(multi, 5, 5);
  check(single.length === 1 && single[0] === 1, "单点区间只命中覆盖该级的一段");
  check(hitOf(multi, 1, 65).length === multi.length, "覆盖全表区间命中全部段");

  console.log("— 二、覆盖语义与输入即生效（源码关系）—");
  const dialogSrc = read("assets/ui/components/dialogs/AutoRecycleDialog.ts");
  const bodySrc = read("assets/ui/components/dialogs/AutoRecycleBody.ts");
  const prefabSrc = read("assets/ui/prefabs/dialogs/AutoRecycleDialog.prefab");
  const genSrc = read("tools/gen-grid-dialog-prefabs.cjs");

  // 两个输入框都绑 TEXT_CHANGED → onRangeInput（输入即生效），没有「勾选区间」按钮
  check(/bindRangeInput\(this\.view\.rangeStartInput\?\.editBox\)/.test(dialogSrc), "起始框绑输入即生效");
  check(/bindRangeInput\(this\.view\.rangeEndInput\?\.editBox\)/.test(dialogSrc), "结束框绑输入即生效");
  check(/private bindRangeInput\(editBox: EditBox \| null\)/.test(dialogSrc) && /EditBox\.EventType\.TEXT_CHANGED/.test(dialogSrc), "绑的是 EditBox 的 TEXT_CHANGED");
  check(/onRangeInput\(\): void/.test(dialogSrc), "Dialog 有 onRangeInput 方法");
  check(!/rangeButton\?\.onTap/.test(dialogSrc) && !/onRangeSelect/.test(dialogSrc), "旧「勾选区间」按钮 / onRangeSelect 已移除");

  // 解析口径：正整数 + start<=end + 交集（#2045：一次解析同时给出区间与命中段）
  check(/private static parseRange\(/.test(dialogSrc), "有 parseRange 统一解析");
  check(/isPositiveInt\(start\)/.test(dialogSrc) && /isPositiveInt\(end\)/.test(dialogSrc) && /start > end/.test(dialogSrc), "校验正整数与 start<=end（倒序拒绝）");
  check(/band\.max >= start && band\.min <= end/.test(dialogSrc), "命中口径 = 与区间有交集（不是完全包含 / 不是只看下界）");
  check(/RecycleRangeHit \| null/.test(dialogSrc) && /return \{ start, end, bands \}/.test(dialogSrc), "parseRange 返回区间 + 命中段（非法 null）");
  check(/\?\.bands \?\? \[\]/.test(dialogSrc), "currentSelection 从解析结果的 bands 取命中段");

  // 覆盖语义：命中段写到所有已勾部位；非法输入静默忽略；部位取消不写
  check(/slots\[slot\] = Array\.from\(hitMin\)/.test(dialogSrc), "命中段覆盖写到已勾部位（不是追加 / 不解析行名里的段）");
  check(/if \(!row\.isChecked\(\)\) return/.test(dialogSrc), "未勾部位不写（取消勾选即不回收该部位）");
  check(/if \(!hit\) return/.test(dialogSrc), "非法区间静默忽略（打字中间态不清空、不弹提示）");
  check(!/auto_recycle_range_invalid_tip/.test(dialogSrc) && !/auto_recycle_range_selected_tip/.test(dialogSrc), "输入即生效不再弹区间提示（逐字符触发会骚扰）");
  check(/this\.persist\(role\.id, this\.currentSelection\(\)\)/.test(dialogSrc), "改完统一 persist 全量勾选");
  check(/collectRows\(\)/.test(dialogSrc), "有 collectRows 复用遍历");

  // prefab 静态件 + Body 契约：两输入框在、按钮不在
  for (const name of ["auto_recycle_range_start_input", "auto_recycle_range_end_input"]) {
    check(prefabSrc.includes(name), `prefab 里有静态件 ${name}`);
  }
  check(!prefabSrc.includes("auto_recycle_range_button"), "prefab 里不再有「勾选区间」按钮");
  check(!prefabSrc.includes("rangeButtonNode"), "prefab 不再序列化 rangeButtonNode");
  for (const field of ["rangeStartInputNode", "rangeEndInputNode"]) {
    check(prefabSrc.includes(`"${field}"`), `prefab 序列化字段 ${field}`);
    check(new RegExp(`\\b${field}\\b`).test(bodySrc), `Body 声明 ${field}`);
  }
  check(!/\brangeButtonNode\b/.test(bodySrc) && !/get rangeButton\(/.test(bodySrc), "Body 不再有按钮字段 / getter");
  check(/get rangeStartInput\(\): InputField/.test(bodySrc) && /get rangeEndInput\(\): InputField/.test(bodySrc), "Body 两个 getter 现取组件");
  check(/this\.rangeStartInput &&[\s\S]*?this\.rangeEndInput/.test(bodySrc), "isComplete 纳入两个输入框");
  check(/addInputField\(b, root, \{[\s\S]*?auto_recycle_range_start_input/.test(genSrc) && /addInputField\(b, root, \{[\s\S]*?auto_recycle_range_end_input/.test(genSrc), "生成器用 addInputField 建两个输入框（唯一来源）");
  check(!/toneButton\("auto_recycle_range_button"/.test(genSrc), "生成器不再建「勾选区间」按钮");

  // #2023 编辑期可见：Body.onLoad 遍历两个输入框接 keepLabelVisibleWhileEditing。
  const onLoad = bodySrc.match(/protected onLoad\(\)[\s\S]*?\n  \}/)?.[0] ?? "";
  check(/keepLabelVisibleWhileEditing\(/.test(onLoad), "Body.onLoad 接了编辑期可见补救");
  check(/\[this\.rangeStartInput, this\.rangeEndInput\]/.test(onLoad), "补救覆盖起始与结束两个输入框");
  check(/const editBox = input\?\.editBox/.test(onLoad) && /keepLabelVisibleWhileEditing\(editBox\.node, editBox\)/.test(onLoad), "传给补救的是 EditBox 所在节点 + EditBox");
  check(/for \(const input of/.test(onLoad), "用遍历接两个框（增框不漏接）");

  console.log("— 三、区间回显：落盘 / 读回真行为（编译真实 auto-bag-prefs，#2045）—");
  const prefsSrc = read("assets/ui/core/storage/auto-bag-prefs.ts");
  const prefs = compilePrefs(prefsSrc, "real");
  const prefStore = globalThis[PREFS_STORE_KEY];
  const clearPrefs = () => prefStore.clear();
  const rawWrite = (roleId, value) => prefStore.set(`auto_bag_prefs:${roleId}`, JSON.stringify(value));

  clearPrefs();
  prefs.setRecycleRange("role-a", { start: 3, end: 8 });
  check(JSON.stringify(prefs.getRecycleRange("role-a")) === JSON.stringify({ start: 3, end: 8 }), "写区间后能读回");
  check(prefs.getRecycleRange("role-b") === null, "按角色分键（另一个角色读不到）");

  prefs.setRecycleSelection("role-a", { slots: { weapon: [1, 11] } });
  check(JSON.stringify(prefs.getRecycleSelection("role-a").slots) === JSON.stringify({ weapon: [1, 11] }), "写勾选后勾选可读");
  check(JSON.stringify(prefs.getRecycleRange("role-a")) === JSON.stringify({ start: 3, end: 8 }), "写勾选不抹掉区间（整块替换写法会红）");

  prefs.setRecycleRange("role-a", { start: 1, end: 20 });
  check(JSON.stringify(prefs.getRecycleSelection("role-a").slots) === JSON.stringify({ weapon: [1, 11] }), "写区间不抹掉勾选");

  prefs.setRecycleRange("role-a", { start: 20, end: 1 });
  check(JSON.stringify(prefs.getRecycleRange("role-a")) === JSON.stringify({ start: 1, end: 20 }), "非法区间（倒序）不覆盖上次的正确值");

  // 坏数据（手改 / 旧版本）一律回落 null —— 输入框留空，不把脏值回显给玩家
  const badRanges = [
    ["倒序", { start: 10, end: 5 }],
    ["字符串", { start: "3", end: 8 }],
    ["零 / 负", { start: 0, end: 5 }],
    ["小数", { start: 1.5, end: 5 }],
    ["数组", [1, 5]],
    ["缺字段", { start: 3 }],
  ];
  for (const [label, range] of badRanges) {
    rawWrite("role-bad", { recycle: { range } });
    check(prefs.getRecycleRange("role-bad") === null, `坏数据回落 null（${label}）`);
  }

  // 老档（只有 slots、没有 range）兼容：勾选照旧读到，区间为 null
  rawWrite("role-old", { recycle: { slots: { cloth: [11] } } });
  check(JSON.stringify(prefs.getRecycleSelection("role-old").slots) === JSON.stringify({ cloth: [11] }), "老档勾选照旧可读");
  check(prefs.getRecycleRange("role-old") === null, "老档没有区间 → null（输入框留空）");

  // 真反证：把「保留同段其它字段」退回整块替换，编译一遍验证它确实会抹掉区间
  const replacedSrc = prefsSrc.replace("{ ...recycleSectionOf(blob), slots }", "{ slots }");
  check(replacedSrc !== prefsSrc, "反证可达：源码里有「整块替换」的对照点");
  const brokenPrefs = compilePrefs(replacedSrc, "broken");
  clearPrefs();
  brokenPrefs.setRecycleRange("role-x", { start: 3, end: 8 });
  brokenPrefs.setRecycleSelection("role-x", { slots: { weapon: [1] } });
  check(brokenPrefs.getRecycleRange("role-x") === null, "反证：整块替换写法会抹掉区间（守点确实能区分）");

  console.log("— 四、回显接线（源码关系）—");
  const restoreIdx = dialogSrc.indexOf("this.restoreRange(role.id)");
  const bindIdx = dialogSrc.indexOf("this.bindRangeInput(this.view.rangeStartInput");
  check(/private restoreRange\(roleId: string\): void/.test(dialogSrc), "Dialog 有 restoreRange(roleId)");
  check(restoreIdx > 0 && bindIdx > restoreIdx, "回显在绑 TEXT_CHANGED 之前（不依赖引擎 setter 是否派发事件）");
  check(/AutoBagPrefs\.getRecycleRange\(roleId\)/.test(dialogSrc), "回显读本机偏好里的区间");
  check(/startBox\.string = String\(range\.start\)/.test(dialogSrc) && /endBox\.string = String\(range\.end\)/.test(dialogSrc), "起始 / 结束各写各的框");
  check(/AutoBagPrefs\.setRecycleRange\(role\.id, \{ start: hit\.start, end: hit\.end \}\)/.test(dialogSrc), "区间合法即落盘（不是只在勾选变化时写）");
  check(/if \(hit\.bands\.length === 0\) return/.test(dialogSrc), "段表为空时只落区间、不写空勾选");

  console.log("— 五、反证（错误口径必须判红）—");
  const fullyOnly = (band, start, end) => band.min >= start && band.max <= end;
  check(!fullyOnly({ min: 26, max: 30 }, 30, 60), "反证：完全包含口径会漏掉端点相接段（故生产不能用它）");
  const lowerOnly = (band, start, end) => band.min <= end;
  check(lowerOnly({ min: 1, max: 10 }, 30, 60), "反证：只看下界会多勾区间之前的段（故生产不能用它）");
  check(!/slots\[slot\]\.push\(bandMin\)/.test(dialogSrc), "反证：生产没有逐段追加语义（覆盖判据可区分）");
  check(!/rangeButton\?\.onTap/.test(dialogSrc), "反证：生产没有旧按钮绑定（按钮移除判据可区分）");
  const missingFixOnLoad = "protected onLoad() { if (this.scroll) blockClickThrough(this.scroll); }";
  check(!/keepLabelVisibleWhileEditing\(/.test(missingFixOnLoad), "反证：漏接补救的 onLoad 被可见性判据判红");
  check(!/\[this\.rangeStartInput, this\.rangeEndInput\]/.test(missingFixOnLoad), "反证：漏接时两框遍历判据也判红");

  // 删掉区间落盘 → 对应判据判红
  const noRangePersist = dialogSrc.replace("AutoBagPrefs.setRecycleRange(role.id, { start: hit.start, end: hit.end });", "");
  check(!/setRecycleRange\(role\.id/.test(noRangePersist) && /setRecycleRange\(role\.id/.test(dialogSrc), "反证：不落区间会被「区间合法即落盘」判据判红");
  // 把回显挪到绑事件之后 → 顺序判据判红
  const lateRestore = dialogSrc.replace("this.restoreRange(role.id);", "").replace(
    "this.bindRangeInput(this.view.rangeStartInput?.editBox);",
    "this.bindRangeInput(this.view.rangeStartInput?.editBox);\n      this.restoreRange(role.id);",
  );
  const lateIdx = lateRestore.indexOf("this.restoreRange(role.id)");
  const lateBind = lateRestore.indexOf("this.bindRangeInput(this.view.rangeStartInput");
  check(lateIdx > 0 && lateBind > 0 && lateIdx > lateBind, "反证：回显挪到绑事件之后会被顺序判据判红");

  if (failures === 0) {
    console.log("\nPASS：等级区间输入即生效 + 回显（交集判定 / 覆盖语义 / 输入接线 / 契约可见性 / 落盘回读 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  console.error(error.stack);
  process.exitCode = 1;
}
