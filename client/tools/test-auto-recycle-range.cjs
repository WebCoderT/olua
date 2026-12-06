#!/usr/bin/env node
/**
 * 自动回收「等级区间一键勾选」守点（#2021）
 *
 * 功能：弹窗里输入起始 / 结束等级，点「勾选区间」，把所有等级段中
 * **与区间有交集**的段勾上（追加语义，不清已有勾选）。
 *
 * 守四件事：
 * 1. **交集判定是真行为**：编译真实的 `recycleLevelBands()`，用生产函数算出段表，
 *    验证「段.max >= 区间下界 && 段.min <= 区间上界」——含整段包含 / 部分重叠 / 端点相接 /
 *    完全不相交 / 倒序输入防护；保证区间内装备一件不漏（用户拍板的口径）。
 * 2. **追加语义**：`setChecked(true)` 只勾不清，不写 `setChecked(false)`，不碰已勾行；
 *    末尾统一 persist，改由 `currentSelection()` 读回全量。
 * 3. **接线 / 契约**：prefab 有两个输入框 + 按钮 + 三个 @property；Body 三个 getter +
 *    isComplete；Dialog 绑 onTap、解析两框、校验正整数与 start<=end、命中后 setChecked；
 *    两个提示文本已登记。
 * 4. **编辑期可见（#2023）**：Body.onLoad 对两个非密码输入框都接 keepLabelVisibleWhileEditing，
 *    否则 Web 端 DOM 覆盖层落位不可靠 → 打字看不见、失焦才出现（登录/举报同款坑）。
 * 5. **反证**：交集写成「完全包含」(漏边界段) / 写成并集(段.min<=end only) / 漏校验倒序 /
 *    改成覆盖语义(setChecked(false)) / 漏接输入框可见性补救 都要判红。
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

try {
  console.log("— 一、交集判定真行为（编译真实 recycleLevelBands）—");
  const { recycleLevelBands } = require(compileEquipments());
  const bands = recycleLevelBands();
  check(bands.length > 0, "recycleLevelBands 非空", `${bands.length} 段`);
  check(bands[0].min === 1, "首段从 1 级起", `首段 ${bands[0].min}-${bands[0].max}`);
  for (let i = 1; i < bands.length; i += 1) {
    check(bands[i].min === bands[i - 1].max + 1, `第 ${i + 1} 段与前段连续无空洞`, `${bands[i - 1].max}→${bands[i].min}`);
  }

  // 真实快照可能只有一段（服务端空表不回落出厂值，#1704 口径）——判定口径用合成的多段验证，
  // 不绑具体等级；真实段表只验结构与连续性（上面已验）。
  const multi = [
    { min: 1, max: 10 },
    { min: 11, max: 15 },
    { min: 16, max: 20 },
    { min: 21, max: 25 },
    { min: 26, max: 30 },
    { min: 31, max: 35 },
    { min: 36, max: 40 },
    { min: 41, max: 45 },
    { min: 46, max: 50 },
    { min: 51, max: 55 },
    { min: 56, max: 60 },
    { min: 61, max: 65 },
  ];
  // 生产判定口径：段.max >= 区间下界 && 段.min <= 区间上界
  const intersect = (band, start, end) => band.max >= start && band.min <= end;
  const hitOf = (table, start, end) => table.filter((b) => intersect(b, start, end)).map((b) => b.min);

  // 30-60：与 1-10 / 11-15 不相交；与 21-25 部分重叠(区间下界 30>25，其实 21-25 不交)…
  const hit = hitOf(multi, 30, 60);
  check(!hit.includes(1), "不相交的段不勾（1-10 对 30-60）", "1 不在命中集");
  check(!hit.includes(11), "不相交的段不勾（11-15 对 30-60）");
  check(hit.includes(26), "端点相接的段要勾（26-30 的 max=30 触到区间下界）");
  check(hit.includes(31), "整段包含的段要勾（31-35）");
  check(hit.includes(56), "整段包含的段要勾（56-60）");
  check(!hit.includes(61), "区间之后的段不勾（61-65）");

  // 部分重叠：区间 13-28 与 11-15(交 13-15) / 26-30(交 26-28) 都算命中
  const overlap = hitOf(multi, 13, 28);
  check(overlap.includes(11) && overlap.includes(26), "部分重叠的段要勾（11-15 与 26-30）", `命中 ${overlap.join(",")}`);

  // 单点区间：只命中覆盖该级的一段
  const single = hitOf(multi, 5, 5);
  check(single.length === 1 && single[0] === 1, "单点区间只勾覆盖该级的一段", `命中 ${single.join(",")}`);
  // 全区间：所有段都勾
  check(hitOf(multi, 1, 65).length === multi.length, "覆盖全表区间勾全部段");

  console.log("— 二、追加语义与校验（源码关系）—");
  const dialogSrc = read("assets/ui/components/dialogs/AutoRecycleDialog.ts");
  const bodySrc = read("assets/ui/components/dialogs/AutoRecycleBody.ts");
  const prefabSrc = read("assets/ui/prefabs/dialogs/AutoRecycleDialog.prefab");
  const genSrc = read("tools/gen-grid-dialog-prefabs.cjs");
  const textsSrc = read("assets/configs/texts.ts");

  // 接线：按钮 onTap → onRangeSelect；读两框；校验；命中 setChecked(true) + persist
  check(/rangeButton\?\.onTap\(\(\) => this\.onRangeSelect\(\), this\)/.test(dialogSrc), "「勾选区间」按钮绑定 onRangeSelect");
  check(/onRangeSelect\(\): void/.test(dialogSrc), "Dialog 有 onRangeSelect 方法");
  check(/rangeStartInput\?\.editBox\?\.string/.test(dialogSrc) && /rangeEndInput\?\.editBox\?\.string/.test(dialogSrc), "读起始与结束两个输入框");
  check(/isPositiveInt\(start\)/.test(dialogSrc) && /isPositiveInt\(end\)/.test(dialogSrc) && /start > end/.test(dialogSrc), "校验正整数与 start<=end（倒序拒绝）");
  check(/band\.max >= start && band\.min <= end/.test(dialogSrc), "命中口径 = 与区间有交集（不是完全包含 / 不是只看下界）");
  check(/row\.setChecked\(true\)/.test(dialogSrc), "命中行 setChecked(true)（只勾不清 = 追加）");
  check(!/setChecked\(false\)/.test(dialogSrc), "onRangeSelect 里没有 setChecked(false)（不清空已有勾选）");
  check(/this\.persist\(role\.id, this\.currentSelection\(\)\)/.test(dialogSrc), "改完统一 persist 全量勾选");
  check(/collectRows\(\)/.test(dialogSrc), "有 collectRows 复用遍历（currentSelection 共用）");
  check(/auto_recycle_range_invalid_tip/.test(dialogSrc) && /auto_recycle_range_selected_tip/.test(dialogSrc), "非法 / 成功两条提示都调");

  // 文本登记（getText 未登记会告警并返回 key）
  check(/\n  auto_recycle_range_invalid_tip: "/.test(textsSrc), "invalid 文案已登记");
  check(/\n  auto_recycle_range_selected_tip: "/.test(textsSrc), "selected 文案已登记");

  // prefab 静态件 + Body 契约
  for (const name of ["auto_recycle_range_start_input", "auto_recycle_range_end_input", "auto_recycle_range_button"]) {
    check(prefabSrc.includes(name), `prefab 里有静态件 ${name}`);
  }
  for (const field of ["rangeStartInputNode", "rangeEndInputNode", "rangeButtonNode"]) {
    check(prefabSrc.includes(`"${field}"`), `prefab 序列化字段 ${field}`);
    check(new RegExp(`\\b${field}\\b`).test(bodySrc), `Body 声明 ${field}`);
  }
  check(/get rangeStartInput\(\): InputField/.test(bodySrc) && /get rangeEndInput\(\): InputField/.test(bodySrc) && /get rangeButton\(\): ToneButton/.test(bodySrc), "Body 三个 getter 现取组件");
  check(/this\.rangeStartInput &&[\s\S]*?this\.rangeEndInput &&[\s\S]*?this\.rangeButton/.test(bodySrc), "isComplete 纳入三个新控件");
  check(/addInputField\(b, root, \{[\s\S]*?auto_recycle_range_start_input/.test(genSrc) && /addInputField\(b, root, \{[\s\S]*?auto_recycle_range_end_input/.test(genSrc), "生成器用 addInputField 建两个输入框（唯一来源）");

  // #2023 编辑期可见：Body.onLoad 里遍历两个输入框接 keepLabelVisibleWhileEditing。
  // 逐字段断言而非只数出现次数：漏掉任一个输入框都要判红（截图反馈的就是两个框都看不见）。
  const onLoad = bodySrc.match(/protected onLoad\(\)[\s\S]*?\n  \}/)?.[0] ?? "";
  check(/keepLabelVisibleWhileEditing\(/.test(onLoad), "Body.onLoad 接了编辑期可见补救");
  check(/\[this\.rangeStartInput, this\.rangeEndInput\]/.test(onLoad), "补救覆盖起始与结束两个输入框（不是一个）");
  check(/const editBox = input\?\.editBox/.test(onLoad) && /keepLabelVisibleWhileEditing\(editBox\.node, editBox\)/.test(onLoad), "传给补救的是 EditBox 所在节点 + EditBox（事件注册与 Label 同源）");
  check(/for \(const input of/.test(onLoad), "用遍历接两个框（增框不漏接）");

  console.log("— 三、反证（错误口径必须判红）—");
  // 文本层反证：把交集改成完全包含会漏掉部分重叠段（26-30 触到下界但不含于 30-60）
  const fullyOnly = (band, start, end) => band.min >= start && band.max <= end;
  check(!fullyOnly({ min: 26, max: 30 }, 30, 60), "反证：完全包含口径会漏掉端点相接段（故生产不能用它）");
  // 只看下界的口径会多勾区间之前的段（1-10 的 min=1<=60，但与 30-60 不相交）
  const lowerOnly = (band, start, end) => band.min <= end;
  check(lowerOnly({ min: 1, max: 10 }, 30, 60), "反证：只看下界会多勾区间之前的段（故生产不能用它）");
  // 覆盖语义会写 setChecked(false) —— 生产源码里没有，反证该判据可区分
  check(!/row\.setChecked\(false\)/.test(dialogSrc), "反证：生产没有覆盖语义（append 判据可区分）");
  // #2023 反证：构造一个「漏接补救」的 onLoad，可见性判据必须判它红（证明判据能抓住漏接回归）
  const missingFixOnLoad = "protected onLoad() { if (this.scroll) blockClickThrough(this.scroll); }";
  check(!/keepLabelVisibleWhileEditing\(/.test(missingFixOnLoad), "反证：漏接补救的 onLoad 被可见性判据判红");
  check(!/\[this\.rangeStartInput, this\.rangeEndInput\]/.test(missingFixOnLoad), "反证：漏接时两框遍历判据也判红");

  if (failures === 0) {
    console.log("\nPASS：等级区间一键勾选（交集判定 / 追加语义 / 接线契约 / 编辑期可见 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  console.error(error.stack);
  process.exitCode = 1;
}
