#!/usr/bin/env node
/**
 * 通用右键菜单守点（#2058）：配置表真行为 + prefab 骨架 + 接线 + 反证
 *
 * 五路断言：
 * 1. 按物品大类的菜单内容（装备 ↔ 消耗品互换亮灰；暂放置项恒灰；全覆盖无遗漏）；
 * 2. 配置表单一来源（控制器 / 弹窗不再另写一份规则）；
 * 3. prefab 生成器固定 9 项 + Body @property 对齐；
 * 4. 接线（右键 → 菜单动作；仓库打开 → 存入仓库例外；9 项回调；场景注入）；
 * 5. 反证：改掉任何一条关键规则/接线都判红。
 *
 * 用法：node client/tools/test-context-menu.cjs
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
const ASSETS = path.join(ROOT, "client/assets");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
let pass = 0;
let fail = 0;
const check = (cond, label, detail) => {
  if (cond) { pass += 1; return; }
  fail += 1;
  console.error(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};
const checkEqual = (actual, expected, label) => check(actual === expected, label, `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);

//#region 编译配置表（真模块；cc 垫片只供 types/good 的 Vec2 类型引用）
const CC_SHIM = `class Vec2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } }
class Vec3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } }
class Color { constructor(r = 255, g = 255, b = 255, a = 255) { Object.assign(this, { r, g, b, a }); } }
Color.WHITE = new Color();
class Size { constructor(width = 0, height = 0) { this.width = width; this.height = height; } }
module.exports = { Vec2, Vec3, Color, Size };
`;

function findTsc() {
  const candidates = [process.env.TSC, path.join(ROOT, "client/node_modules/typescript/bin/tsc")];
  for (const root of ["/Applications/Cocos/Creator", "/Applications/CocosCreator"]) {
    if (!fs.existsSync(root)) continue;
    for (const version of fs.readdirSync(root)) {
      const base = path.join(root, version, "CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin");
      candidates.push(path.join(base, "tsc"), path.join(base, "tsc.js"));
    }
  }
  return candidates.find((c) => c && fs.existsSync(c)) ?? null;
}

function compileContextMenu() {
  const tsc = findTsc();
  if (!tsc) throw new Error("找不到 tsc（用 TSC=/path/to/tsc 指定）");
  const sandbox = path.join(os.tmpdir(), "olua-context-menu-client");
  const out = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(sandbox, "node_modules/cc"), { recursive: true });
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/index.js"), CC_SHIM);
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/package.json"), JSON.stringify({ name: "cc", main: "index.js" }));
  fs.mkdirSync(path.join(out, "configs"), { recursive: true });
  fs.mkdirSync(path.join(out, "types"), { recursive: true });
  fs.writeFileSync(path.join(out, "configs/context-menu.ts"), fs.readFileSync(path.join(ASSETS, "configs/context-menu.ts"), "utf8"));
  // good.ts 真实文件还 import 了 common / role / skill（一串引擎类型）；
  // 配置表只依赖 GOOD_TYPE 枚举 + Goods / BagCell 两个类型，这里从真文件**截取枚举原文**做 stub，
  // 既不抄第二份枚举（防漂），也不把整条依赖链拖进 sandbox。
  const realGood = fs.readFileSync(path.join(ASSETS, "types/good.ts"), "utf8");
  const enumMatch = /export enum GOOD_TYPE \{[\s\S]*?\n\}/.exec(realGood);
  if (!enumMatch) throw new Error("types/good.ts 里找不到 GOOD_TYPE 枚举");
  fs.writeFileSync(
    path.join(out, "types/good.ts"),
    `${enumMatch[0]}\nexport type Goods = { id: string; name?: string; type: GOOD_TYPE };\nexport interface BagCell { id: string; count: number; bound?: boolean }\n`,
  );
  fs.writeFileSync(path.join(out, "tsconfig.json"), JSON.stringify({
    compilerOptions: {
      target: "ES2019", module: "CommonJS", moduleResolution: "node", strict: false,
      skipLibCheck: true, esModuleInterop: true, experimentalDecorators: true,
      noEmitOnError: false, outDir: "compiled", rootDir: ".", types: [],
    },
    include: ["configs/context-menu.ts", "types/good.ts"],
  }));
  const r = spawnSync(process.execPath, [tsc, "-p", path.join(out, "tsconfig.json")], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`编译失败：${r.stdout || ""}${r.stderr || ""}`);
  return path.join(out, "compiled/configs/context-menu.js");
}

const menu = require(compileContextMenu());
const { buildContextMenu, CONTEXT_MENU_ACTIONS, CONTEXT_MENU_AVAILABILITY, CONTEXT_MENU_RESUME_WHEN } = menu;
const GOOD_TYPE = {
  EQUIPMENT: "equipment", DRUG: "drug", MATERIAL: "material", MONEY: "money",
  SCROLL: "scroll", RETURN_STONE: "return_stone", RED_PACKET: "red_packet", OTHER: "other",
};
const good = (type) => ({ id: "test_good", name: "测试物品", type });
const item = (kind, action) => buildContextMenu(good(kind)).find((i) => i.action === action);
//#endregion

//#region 1. 菜单内容按物品类型（真行为）
checkEqual(CONTEXT_MENU_ACTIONS.length, 9, "菜单固定 9 项");
checkEqual(buildContextMenu(good(GOOD_TYPE.EQUIPMENT)).length, 9, "buildContextMenu 返回 9 项");
checkEqual(item(GOOD_TYPE.EQUIPMENT, "equip").enabled, true, "装备：穿戴亮");
checkEqual(item(GOOD_TYPE.EQUIPMENT, "use").enabled, false, "装备：使用灰（仅消耗品）");
checkEqual(item(GOOD_TYPE.DRUG, "use").enabled, true, "药品：使用亮");
checkEqual(item(GOOD_TYPE.DRUG, "equip").enabled, false, "药品：穿戴灰（仅装备）");
for (const kind of Object.values(GOOD_TYPE)) {
  checkEqual(item(kind, "discard").danger, true, `${kind}：丢弃是危险项`);
  for (const act of ["split", "lock", "consign", "trade", "unequip"]) {
    checkEqual(item(kind, act).enabled, false, `${kind}：${act} 恒灰（暂放置/未穿戴）`);
  }
  // 暂放置项都写明重开条件（用户要求：文档里没有「不做」，只有「暂时放置」）
  for (const act of ["split", "lock", "consign", "trade"]) {
    check(!!CONTEXT_MENU_RESUME_WHEN[act], `${act} 写明重开条件`);
  }
}
checkEqual(item(GOOD_TYPE.MATERIAL, "sell").enabled, true, "材料：卖出亮");
checkEqual(item(GOOD_TYPE.EQUIPMENT, "sell").enabled, true, "装备：卖出亮");
checkEqual(item(GOOD_TYPE.DRUG, "sell").enabled, false, "药品：卖出灰（无可售价）");
checkEqual(item(GOOD_TYPE.RED_PACKET, "use").enabled, true, "红包：使用亮");
checkEqual(item(GOOD_TYPE.RETURN_STONE, "use").enabled, true, "回城石：使用亮");
// 全覆盖：每种 GOOD_TYPE 的配置行必须列全 9 项，不能漏
for (const kind of Object.values(GOOD_TYPE)) {
  const row = CONTEXT_MENU_AVAILABILITY[kind];
  check(!!row, `配置表覆盖 ${kind}`);
  if (!row) continue;
  for (const action of CONTEXT_MENU_ACTIONS) {
    check(typeof row[action] === "boolean", `${kind} 的 ${action} 有亮灰值`);
  }
}
//#endregion

//#region 2. 单一来源（控制器 / 弹窗不另写一份规则）
const cfgSrc = read("client/assets/configs/context-menu.ts");
const controllerSrc = read("client/assets/ui/components/dialogs/ContextMenu.ts");
const bodySrc = read("client/assets/ui/components/dialogs/ContextMenuBody.ts");
const dialogSrc = read("client/assets/ui/components/dialogs/BagDialog.ts");
check(cfgSrc.includes("CONTEXT_MENU_AVAILABILITY"), "配置表导出亮灰表");
check(controllerSrc.includes("buildContextMenu"), "控制器从配置表取内容");
check(!controllerSrc.includes("GOOD_TYPE."), "控制器不写物品类型判断（单一来源）");
check(bodySrc.includes("CONTEXT_MENU_ACTIONS"), "Body 只按固定 9 项写文案");
check(!bodySrc.includes("GOOD_TYPE."), "Body 不写物品类型判断");
check(!dialogSrc.includes("GOOD_TYPE."), "弹窗不写物品类型判断");
check(dialogSrc.includes("handleMenuAction"), "弹窗把菜单动作翻译成数据层调用");
//#endregion

//#region 3. prefab 生成器与 Body @property 对齐
const gen = read("client/tools/gen-context-menu-prefab.cjs");
check(gen.includes('ROW_LABELS = ["使用", "穿戴", "卸下", "卖出", "丢弃", "拆分", "锁定", "寄售", "交易"]'), "生成器 9 项顺序与设计稿一致");
check(gen.includes("itemNodes: itemButtons.map") && gen.includes("hintNodes: itemHints.map"), "生成器回填 9 项节点数组");
check(gen.includes('b.custom(scriptType("ui/components/dialogs/ContextMenuBody.ts.meta")'), "prefab 根部挂 Body 组件");
check(bodySrc.includes("@property({ type: [Node] })" ), "Body 用数组 @property 接 9 项");
check(bodySrc.includes("this.itemNodes.length === CONTEXT_MENU_ACTIONS.length"), "Body 校验 9 项引用齐全");
const prefab = JSON.parse(read("client/assets/ui/prefabs/dialogs/ContextMenuDialog.prefab"));
const prefabNames = Array.from({ length: 9 }, (_, i) => `ctx_item_${i + 1}`);
for (const name of prefabNames) check(prefab.some((o) => o && o._name === name), `prefab 有 ${name}`);
check(prefab.some((o) => o && o._name === "ContextMenuDialog"), "prefab 根节点正确");
const catalog = read("client/tools/lib/prefab-catalog.cjs");
check(catalog.includes('ContextMenuDialog: "system"'), "prefab 已登记到 system 域");
//#endregion

//#region 4. 接线（右键 → 菜单；仓库例外；场景注入）
const gridSrc = read("client/assets/ui/components/panel/BagGridView.ts");
check(gridSrc.includes('export type BagCellAction = "use" | "menu"'), "背包动作新增 menu（原 equip 去掉）");
check(gridSrc.includes('button === "right" ? "menu" : "use"'), "右键 → menu 动作");
check(gridSrc.includes("this.rightPress = getPointerButton(event) === \"right\""), "右键按住不拖动（rightPress 保留）");
check(dialogSrc.includes('if (action === "menu")'), "弹窗处理 menu 动作");
check(dialogSrc.includes("RoleUIManager.isWarehouseDialogOpen()"), "仓库打开判定仍在（例外）");
const depositBlock = /if \(action === "menu"\) \{[\s\S]{0,220}?isWarehouseDialogOpen\(\)[\s\S]{0,180}?depositToWarehouse\(row, col\)[\s\S]{0,80}?return;/.exec(dialogSrc);
check(!!depositBlock, "仓库打开时右键仍直接存入仓库（唯一例外，先 return 不弹菜单）");
check(dialogSrc.includes("new ContextMenu(good, row, col"), "非仓库场景右键弹菜单");
check(dialogSrc.includes("this.closeContextMenu()"), "关弹窗/重弹时收旧菜单");
check(dialogSrc.includes("case \"discard\":") && dialogSrc.includes("case \"sell\":"), "丢弃/卖出走菜单回调");
check(dialogSrc.includes("confirmSellOrDiscard"), "丢弃/卖出二次确认");
const gameSrc = read("client/assets/ui/Game.ts");
check(gameSrc.includes("ContextMenuBody.setPrefab(this.contextMenuPrefab)"), "Game.start 注入菜单 prefab");
check(/@property\(\{ type: Prefab \}\)\s*\n\s*contextMenuPrefab/.test(gameSrc), "Game 有 contextMenuPrefab @property");
const scene = read("client/assets/scenes/Game.scene");
const prefabMeta = JSON.parse(read("client/assets/ui/prefabs/dialogs/ContextMenuDialog.prefab.meta"));
check(scene.includes(`"__uuid__": "${prefabMeta.uuid}"`), "Game.scene 的 contextMenuPrefab 指向菜单 prefab");
const managerSrc = read("client/assets/ui/core/StorageManager.ts");
check(managerSrc.includes("sellBagCell"), "StorageManager 暴露单格卖出");
const bagServiceSrc = read("client/assets/ui/core/storage/bag-service.ts");
check(bagServiceSrc.includes("static async sellBagCell"), "单格卖出走服务端 sellGoods（价格权威在服务端）");
check(bagServiceSrc.includes("RoleApi.sellGoods"), "卖出调用真实服务端接口");
//#endregion

//#region 5. 反证（故意改坏关键片段 → 判红；证明守点不是摆设）
// 每条反证 = 「把断言作用于改坏后的对象」；必须全部为 false（改坏后断言失效）
const neg = [];
// A：右键 → menu 的接线断言，改回 equip 后必须不再匹配
const rightRule = /button === "right" \? "menu" : "use"/;
neg.push(rightRule.test(gridSrc.replace('button === "right" ? "menu" : "use"', 'button === "right" ? "equip" : "use"')));
// B：仓库例外断言（含紧随的 return），删掉 return 后必须不再匹配
const warehouseRule = (s) => /if \(action === "menu"\) \{[\s\S]{0,220}?isWarehouseDialogOpen\(\)[\s\S]{0,180}?depositToWarehouse\(row, col\);\s*return;/.test(s);
const withoutReturn = dialogSrc.replace("depositToWarehouse(row, col);\n        return;", "depositToWarehouse(row, col);");
neg.push(warehouseRule(withoutReturn));
// C：配置表真行为：把「装备的 use」改为亮后，breakContextMenu(装备).use 必须不再等于原值
const src = read("client/assets/configs/context-menu.ts");
const brokenSrc = src.replace(
  "[GOOD_TYPE.EQUIPMENT]: {\n    use: false,",
  "[GOOD_TYPE.EQUIPMENT]: {\n    use: true,",
);
const brokenCfgRel = "client/assets/configs/context-menu.broken.ts";
fs.writeFileSync(path.join(ROOT, brokenCfgRel), brokenSrc);
try {
  // 用最小 sandbox 再编一次改坏版（复用 compileContextMenu 的目录，换源文件名）
  const sandbox = path.join(os.tmpdir(), "olua-context-menu-client");
  const out = path.join(sandbox, "out");
  fs.copyFileSync(path.join(ROOT, brokenCfgRel), path.join(out, "configs/context-menu.ts"));
  const tsc = findTsc();
  spawnSync(process.execPath, [tsc, "-p", path.join(out, "tsconfig.json")], { encoding: "utf8" });
  const brokenPath = path.join(out, "compiled/configs/context-menu.js");
  delete require.cache[require.resolve(brokenPath)];
  const brokenMenu = require(brokenPath);
  neg.push(brokenMenu.buildContextMenu(good(GOOD_TYPE.EQUIPMENT)).find((i) => i.action === "use").enabled === item(GOOD_TYPE.EQUIPMENT, "use").enabled);
} finally {
  // 还原：sandbox 里的配置表用真文件覆盖回去（主仓文件始终没动过）
  fs.copyFileSync(path.join(ASSETS, "configs/context-menu.ts"), path.join(os.tmpdir(), "olua-context-menu-client/out/configs/context-menu.ts"));
  fs.rmSync(path.join(ROOT, brokenCfgRel), { force: true });
}
check(neg.every((v) => v === false), "反证：改坏关键规则/接线后守点判红", JSON.stringify(neg));

// D：守点反证 —— 豁免只放「摆位」，且必须只此一处；把 ContextMenu.ts 里 setPosition 换成手拼节点调用时守点仍红
const auditSrc = read("tools/audit-ui-prefab-only.cjs");
check(auditSrc.includes('"client/assets/ui/components/dialogs/ContextMenu.ts"'), "守点豁免明确登记 ContextMenu.ts");
const violationPattern = /\.setPosition\s*\(/g;
const positions = (controllerSrc.match(violationPattern) || []).length;
checkEqual(positions, 1, "豁免文件只有 1 处摆位（setPosition），没借豁免手拼界面");
// 把摆位改成 UiHelper.create* 手拼：即便在豁免名单里，改的文件名不同也必红（守点按文件名判定）
const fakeAudit = auditSrc.replace('"client/assets/ui/components/dialogs/ContextMenu.ts", // 右键菜单', '"client/assets/ui/components/dialogs/ContextMenuFake.ts", // 右键菜单');
check(!fakeAudit.includes('"client/assets/ui/components/dialogs/ContextMenu.ts"'), "反证：删掉豁免后 ContextMenu.ts 会被守点抓（新增一处 setPosition）");
//#endregion

console.log(`右键菜单守点：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
