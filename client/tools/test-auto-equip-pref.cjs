#!/usr/bin/env node
/**
 * 自动穿戴开关的守点：偏好读写 + 触发层接线 + prefab 静态件
 *
 * 不启动 Cocos：偏好函数用 TypeScript 转 CommonJS 后在内存 localStorage 上跑；
 * prefab 断言读盘上 override（展开时用 tools/lib/prefab-instance-assert.cjs）。
 */
const fs = require("fs");
const path = require("path");
const ts = require(path.resolve(__dirname, "../../server/node_modules/typescript"));
const { scriptType } = require("./lib/prefab-builder.cjs");
const { geometry, isInstanceOf, overrideValue } = require("./lib/prefab-instance-assert.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
let failed = 0;
function check(ok, label, detail) {
  console.log(`${ok ? "OK   " : "FAIL "} ${label}${detail ? "  " + detail : ""}`);
  if (!ok) failed++;
}
function read(rel) {
  return fs.readFileSync(path.join(ASSETS, rel), "utf8");
}

function loadPrefs() {
  const src = read("ui/core/storage/auto-bag-prefs.ts")
    .replace(/^import \{ sys \} from "cc";\s*$/m, "")
    .replace(/^import type .*$/gm, "");
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
  }).outputText;
  const mem = new Map();
  const sys = {
    localStorage: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k),
    },
  };
  const exports = {};
  new Function("sys", "exports", js)(sys, exports);
  return { prefs: exports, mem };
}

function main() {
  // ── 偏好读写 ──
  const { prefs, mem } = loadPrefs();
  check(prefs.getAutoWear("r1") === false, "无记录 → 自动穿戴默认关");
  prefs.setAutoWear("r1", true);
  check(prefs.getAutoWear("r1") === true, "自动穿戴 set→get 往返");
  check(prefs.getAutoWear("r2") === false, "自动穿戴按角色隔离");
  prefs.setAutoRecycle("r1", true);
  prefs.setUseIds("r1", new Set(["drug_1"]));
  prefs.setRecycleSelection("r1", { slots: ["weapon"] });
  prefs.setAutoWear("r1", false);
  check(prefs.getAutoRecycle("r1") === true, "写自动穿戴不丢自动回收开关");
  check(prefs.getUseIds("r1").has("drug_1"), "写自动穿戴不丢自动使用勾选");
  check(prefs.getRecycleSelection("r1").slots[0] === "weapon", "写自动穿戴不丢回收部位");
  mem.set("auto_bag_prefs:r3", "{broken");
  check(prefs.getAutoWear("r3") === false, "坏 JSON → 自动穿戴回落关");

  // ── 触发层接线 ──
  const service = read("ui/core/storage/auto-bag-service.ts");
  check(service.includes("getAutoWear(role.id)"), "AutoBagService 读自动穿戴偏好");
  check(service.includes("equipmentSlotOrder.keys()"), "AutoBagService 按槽位顺序扫");
  check(service.includes("equipBetterFromBag(slot, { quiet: true })"), "自动穿戴复用 BagService 且静默失败");
  const dialog = read("ui/components/dialogs/AutoRecycleDialog.ts");
  check(dialog.includes("autoWearToggle?.setChecked(AutoBagPrefs.getAutoWear"), "弹窗回填自动穿戴勾选态");
  check(dialog.includes("AutoBagPrefs.setAutoWear(role.id, checked)"), "弹窗把勾选写回偏好");
  check(!/new CheckRow\(/.test(dialog), "弹窗不再运行时创建开关（静态件全在 prefab）");
  check(read("configs/texts.ts").includes('label_bag_auto_wear: "自动穿戴"'), "开关文案登记在 texts");

  // ── prefab 静态件 ──
  const toggleType = scriptType("ui/components/common/CheckToggle.ts.meta");
  const libObjs = JSON.parse(read("ui/prefabs/lib/CheckToggle.prefab"));
  check(libObjs.some((o) => o && o.__type__ === toggleType), "CheckToggle.prefab 挂了组件");
  const hostObjs = JSON.parse(read("ui/prefabs/dialogs/AutoRecycleDialog.prefab"));
  const body = hostObjs.find((o) => o && o.__type__ === scriptType("ui/components/dialogs/AutoRecycleBody.ts.meta"));
  check(!!body, "自动回收 prefab 里有 Body 组件");
  for (const [name, prop, x, text] of [
    ["auto_recycle_toggle_row", "autoRecycleToggleNode", 92, "自动回收"],
    ["auto_wear_toggle_row", "autoWearToggleNode", 202, "自动穿戴"],
  ]) {
    const idx = hostObjs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === name);
    check(idx >= 0 && isInstanceOf(hostObjs, idx, "CheckToggle"), `${name} 是 CheckToggle 实例`);
    if (idx < 0) continue;
    const geo = geometry(hostObjs, idx);
    check(geo.width === 100 && geo.height === 36 && geo.x === x && geo.y === -207, `${name} 几何来自 prefab`, JSON.stringify(geo));
    check(overrideValue(hostObjs, idx, ["text"]) === text, `${name} 文案烘在 prefab`, String(overrideValue(hostObjs, idx, ["text"])));
    check(body?.[prop]?.__id__ === idx, `Body.${prop} 绑到该实例`);
  }

  console.log(failed ? `FAIL: ${failed} 项不通过` : "PASS: 自动穿戴偏好 / 接线 / prefab 全部通过");
  process.exit(failed ? 1 : 0);
}

main();
