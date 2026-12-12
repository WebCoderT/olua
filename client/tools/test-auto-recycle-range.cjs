#!/usr/bin/env node
/**
 * 自动回收「只按部位勾选」守点（#2139）
 *
 * 文件名沿用历史 range，避免改套件名引起计数文档漂移；守点对象已是新口径：
 * 1. **偏好真行为**：编译真实 `auto-bag-prefs.ts`，验部位列表写入读回 / 按角色分键 /
 *    去重与坏值过滤；旧档「部位 → 等级段下界数组」迁移成部位列表（勾过任意段即勾中）；
 *    写勾选不抹掉同 blob 的其它字段。
 * 2. **筛选纯函数口径**：`BagRecycleSelection.slots` 是部位列表，收集只按部位匹配，
 *    不再调 `recycleBandOfLevel` / 不再看装备等级；空清单 = 不回收。
 * 3. **弹窗与 prefab**：无等级输入框 / 无区间回显 / 无 EditBox 监听；
 *    勾选行初始态来自部位列表、勾选切换只写部位；Body 契约与 prefab 无区间槽位；
 *    生成器不再烘输入框；说明文案不提等级输入。
 * 4. **反证**：坏偏好写法（不迁移旧档）、坏筛选写法（按等级段）、旧弹窗写法（输入区间）
 *    都必须被对应判据判红。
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

/**
 * 编译 auto-bag-prefs 到独立沙箱并加载（每次换 tag，避开 require 缓存）
 *
 * 目录镜像仓库：`assets/ui/core/storage/auto-bag-prefs.ts` 的 `../../../configs/items`
 * 正好落在 `assets/configs/items.ts`（类型桩），运行时 `cc` 由沙箱根 node_modules 提供。
 */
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
const ITEMS_TYPE_STUB = `export interface BagRecycleSelection {
  slots: readonly string[];
}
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

function compilePrefs(sourceText, tag) {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), `olua-recycle-slots-${tag}`);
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

try {
  console.log("— 一、偏好真行为（编译真实 auto-bag-prefs）—");
  const prefsSrc = read("assets/ui/core/storage/auto-bag-prefs.ts");
  const prefs = compilePrefs(prefsSrc, "real");
  const prefStore = globalThis[PREFS_STORE_KEY];
  const clearPrefs = () => prefStore.clear();
  const rawWrite = (roleId, value) => prefStore.set(`auto_bag_prefs:${roleId}`, JSON.stringify(value));
  const rawRead = (roleId) => JSON.parse(prefStore.get(`auto_bag_prefs:${roleId}`));

  clearPrefs();
  prefs.setRecycleSelection("role-a", { slots: ["weapon", "cloth", "weapon", "", 7] });
  check(
    JSON.stringify(prefs.getRecycleSelection("role-a").slots) === JSON.stringify(["weapon", "cloth"]),
    "写部位列表读回（去重 / 过滤空串与非字符串）",
    JSON.stringify(prefs.getRecycleSelection("role-a")),
  );
  check(JSON.stringify(prefs.getRecycleSelection("role-b").slots) === "[]", "按角色分键（另一个角色默认全不勾）");

  // 旧档：曾勾过任意段的部位迁移为勾中；空段部位不算；写回不抹掉 use / autoRecycle
  rawWrite("role-old", {
    recycle: { slots: { weapon: [1, 11], cloth: [], boot: "bad" }, range: { start: 1, end: 20 } },
    use: ["drug_1"],
    autoRecycle: true,
  });
  check(
    JSON.stringify(prefs.getRecycleSelection("role-old").slots) === JSON.stringify(["weapon"]),
    "旧档段下界迁移成部位列表（空段 / 坏值不算勾中）",
    JSON.stringify(prefs.getRecycleSelection("role-old")),
  );
  prefs.setRecycleSelection("role-old", { slots: ["weapon"] });
  check(JSON.stringify(rawRead("role-old").use) === JSON.stringify(["drug_1"]), "写勾选不抹掉同 blob 的 use");
  check(rawRead("role-old").autoRecycle === true, "写勾选不抹掉自动回收开关");

  // 坏数据一律回落全不勾（手改 / 旧形状 / 版本变更）
  const badSlots = [
    ["字符串", "weapon"],
    ["数组里套对象", [{ slot: "weapon" }]],
    ["空段对象", { weapon: [] }],
    ["数字", 42],
  ];
  for (const [label, slots] of badSlots) {
    rawWrite("role-bad", { recycle: { slots } });
    check(JSON.stringify(prefs.getRecycleSelection("role-bad").slots) === "[]", `坏数据回落全不勾（${label}）`);
  }

  console.log("— 二、筛选口径与弹窗接线（源码关系）—");
  const itemsSrc = read("assets/configs/items.ts");
  const dialogSrc = read("assets/ui/components/dialogs/AutoRecycleDialog.ts");
  const bodySrc = read("assets/ui/components/dialogs/AutoRecycleBody.ts");
  const prefabSrc = read("assets/ui/prefabs/dialogs/AutoRecycleDialog.prefab");
  const genSrc = read("tools/gen-grid-dialog-prefabs.cjs");
  const textsSrc = read("assets/configs/texts.ts");
  const bagServiceSrc = read("assets/ui/core/storage/bag-service.ts");

  // 数据结构：只有部位，没有等级段 / 等级区间
  check(/slots: readonly string\[\]/.test(itemsSrc), "BagRecycleSelection.slots 是部位列表");
  check(!/recycleBandOfLevel|recycleLevelBands/.test(itemsSrc), "items 不再按等级段筛选");
  check(/return selection\.slots\.length > 0/.test(itemsSrc), "空清单 = 不回收");
  check(/selection\.slots\.indexOf\(good\.slot\) === -1/.test(itemsSrc), "收集按部位匹配");
  const collectBody = itemsSrc.split("export function collectBagRecycleEntries")[1].split("\n}")[0];
  check(!/good\.level/.test(collectBody), "收集函数不再看装备等级");

  // 弹窗：没有等级输入框 / 回显 / 解析，勾选行直接写部位
  check(!/EditBox|parseRange|restoreRange|bindRangeInput|onRangeInput|rangeStartInput|rangeEndInput/.test(dialogSrc), "弹窗无等级输入链路");
  check(!/setRecycleRange|getRecycleRange|RecycleRangeHit/.test(dialogSrc), "弹窗不读写等级区间偏好");
  check(/selection\.slots\.indexOf\(slot\) !== -1/.test(dialogSrc), "勾选行初始态来自部位列表");
  check(/slots\.push\(slot\)/.test(dialogSrc), "勾选切换只把部位写进列表");
  check(/this\.collectRows\(\)/.test(dialogSrc) && /private collectRows\(\)/.test(dialogSrc), "保留统一遍历入口");
  check(/persist\(roleId, this\.currentSelection\(\)\)/.test(dialogSrc), "勾选变化统一落盘");

  // Body 契约 / prefab / 生成器：输入框与等级槽位全部下线
  check(!/InputField|rangeStartInputNode|rangeEndInputNode|keepLabelVisibleWhileEditing/.test(bodySrc), "Body 不再持有输入框契约");
  check(/isComplete\(\): boolean[\s\S]*?this\.recycleButton/.test(bodySrc), "isComplete 只留实际存在的静态件");
  check(!/auto_recycle_range|rangeStartInputNode|rangeEndInputNode/.test(prefabSrc), "prefab 无等级输入静态件与槽位");
  check(!/addInputField|const RANGE/.test(genSrc), "生成器不再烘等级输入框");
  check(/勾选要回收的部位/.test(textsSrc) && !/auto_recycle_band/.test(textsSrc), "说明文案不提等级输入，段文案下线");
  check(/Array\.from\(equipmentBySlot\.keys\(\)\)/.test(bagServiceSrc), "背包页「一键回收全部装备」按全部部位构造勾选");

  console.log("— 三、反证（坏写法必须判红）—");
  // 坏偏好：不迁移旧档
  const brokenPrefsSrc = prefsSrc.replace(
    /function slotListOf\(raw: unknown\): string\[\] \{[\s\S]*?\n\}/,
    "function slotListOf(raw: unknown): string[] { return Array.isArray(raw) ? stringListOf(raw) : []; }",
  );
  check(brokenPrefsSrc !== prefsSrc, "反证可达：偏好源码有旧档迁移分支可替换");
  const brokenPrefs = compilePrefs(brokenPrefsSrc, "broken-prefs");
  rawWrite("role-x", { recycle: { slots: { weapon: [1] } } });
  check(
    JSON.stringify(brokenPrefs.getRecycleSelection("role-x").slots) === "[]",
    "反证：不做旧档迁移时勾中部位丢失（守点确实能区分）",
  );

  // 坏筛选：退回按等级段判断
  const brokenItems = itemsSrc.replace("if (selection.slots.indexOf(good.slot) === -1) return;", "if (good.level <= 0) return;");
  check(brokenItems !== itemsSrc, "反证可达：筛选源码有按部位判据可替换");
  check(!/selection\.slots\.indexOf\(good\.slot\) === -1/.test(brokenItems), "反证：按等级筛选写回时判红");

  // 坏弹窗：退回不读部位列表
  const brokenDialog = dialogSrc.replace("selection.slots.indexOf(slot) !== -1", "false");
  check(brokenDialog !== dialogSrc, "反证可达：勾选初始态判据可替换");
  check(!/selection\.slots\.indexOf\(slot\) !== -1/.test(brokenDialog), "反证：旧口径的勾选初始态判红");
  check(!/起始等级/.test(genSrc), "反证：生成器里没有旧输入框文案残留");

  if (failures) {
    console.error(`\n✗ ${failures} 项守点失败`);
    process.exitCode = 1;
  } else {
    console.log("\n✓ 自动回收只按部位勾选：守点全绿");
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  console.error(error.stack);
  process.exitCode = 1;
}
