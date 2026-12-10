#!/usr/bin/env node
/**
 * 通用右键菜单守点（#2058 建，#2061 改为「只渲染可用项 + 行式菜单」，#2064 加批量使用 / 按价签卖）
 *
 * 七路断言：
 * 1. 内容口径：只返回可用项（装备 3 项 / 其他物品按能否使用与有价与否），顺序稳定，全集 10 项仍可查；
 * 2. 高度公式：`contextMenuHeight(n)` 与 configs 几何一致；
 * 3. 单一来源：控制器 / 弹窗 / Body 不另写物品类型判断；
 * 4. prefab：10 行 MenuRow 实例 + Panel 底板 + 根尺寸 = 公式（生成器与配置表同源）；
 * 5. 接线：右键 → 菜单；仓库例外；批量使用 → bagUseBatch；标题走显示名；卖出走服务端；
 * 6. 关闭路径：全局监听的 handler 必须是箭头属性（第三参是 this 绑定）、菜单外判定走屏幕坐标 hitTest；
 * 7. 反证：改掉过滤 / 仓库例外 / 右键接线 / 骨架上限 / 价签 / 关闭路径，守点必红。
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
    `${enumMatch[0]}\nexport type Goods = { id: string; label?: string; sellPirce?: number; type: GOOD_TYPE };\nexport interface BagCell { id: string; count: number; bound?: boolean }\n`,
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
const {
  buildContextMenu,
  CONTEXT_MENU_ACTIONS,
  CONTEXT_MENU_AVAILABILITY,
  CONTEXT_MENU_LABELS,
  CONTEXT_MENU_GROUPS,
  CONTEXT_MENU_GEOMETRY: G,
  CONTEXT_MENU_RESUME_WHEN,
  CONTEXT_MENU_USE_ALL,
  contextMenuHeight,
} = menu;
const GOOD_TYPE = {
  EQUIPMENT: "equipment", DRUG: "drug", MATERIAL: "material", MONEY: "money",
  SCROLL: "scroll", RETURN_STONE: "return_stone", RED_PACKET: "red_packet", OTHER: "other",
};
const good = (type, extra = {}) => ({ id: "test_good", label: "测试物品", sellPirce: 0, type, ...extra });
const actions = (kind, count = 1, extra) => buildContextMenu(good(kind, extra), count).map((i) => i.action);
const item = (kind, action, count = 1, extra) =>
  buildContextMenu(good(kind, extra), count).find((i) => i.action === action);
//#endregion

//#region 1. 内容口径：只渲染可用项
checkEqual(CONTEXT_MENU_ACTIONS.length, 10, "候选全集 10 项（表要一眼看全）");
// 默认价签 0、数量 1：卖出一律不出现、批量使用也不出现
checkEqual(actions(GOOD_TYPE.EQUIPMENT, 1, { sellPirce: 120 }).join(","), "equip,sell,discard", "有价装备 = 穿戴/卖出/丢弃");
checkEqual(actions(GOOD_TYPE.EQUIPMENT).join(","), "equip,discard", "0 价装备不出现卖出（卖出按价签）");
checkEqual(actions(GOOD_TYPE.DRUG).join(","), "use,discard", "药品（数量 1）= 使用/丢弃");
checkEqual(actions(GOOD_TYPE.DRUG, 5).join(","), "use,useAll,discard", "药品（数量 5）= 使用/批量使用/丢弃");
checkEqual(actions(GOOD_TYPE.MATERIAL, 1, { sellPirce: 3 }).join(","), "sell,discard", "有价材料 = 卖出/丢弃");
checkEqual(actions(GOOD_TYPE.MATERIAL).join(","), "discard", "0 价材料只剩丢弃");
// 红包：用户点名口径 —— 使用 / 批量使用 / 丢弃（库里 sell_price=0，所以没有卖出）
checkEqual(actions(GOOD_TYPE.RED_PACKET, 12).join(","), "use,useAll,discard", "红包（12 个）= 使用/批量使用/丢弃");
for (const kind of [GOOD_TYPE.MONEY, GOOD_TYPE.SCROLL, GOOD_TYPE.RETURN_STONE, GOOD_TYPE.OTHER]) {
  checkEqual(actions(kind).join(","), "use,discard", `${kind}（数量 1）只有 使用/丢弃`);
  checkEqual(actions(kind, 9).join(","), "use,useAll,discard", `${kind}（数量 9）多一行 批量使用`);
}
// 批量使用只对可叠加物品：装备数量再多也不出现
checkEqual(item(GOOD_TYPE.EQUIPMENT, "useAll", 9), undefined, "装备不出现批量使用（不可叠加）");
// 未上线项一律不渲染（不是置灰）
for (const kind of Object.values(GOOD_TYPE)) {
  for (const act of ["split", "lock", "consign", "trade", "unequip"]) {
    checkEqual(item(kind, act), undefined, `${kind}：${act} 不出现（未上线/不适用）`);
  }
}
// 消耗品不出现穿戴 —— 用户明确否掉的项，单独兜一条
checkEqual(item(GOOD_TYPE.DRUG, "equip"), undefined, "消耗品不出现穿戴项（用户口径）");
// 每项都有完整展示数据（icon / label / hint / danger）
for (const kind of Object.values(GOOD_TYPE)) {
  for (const it of buildContextMenu(good(kind))) {
    check(!!it.icon && it.icon.length === 1, `${kind}/${it.action} 有单字图标`);
    check(!!it.label, `${kind}/${it.action} 有文案`);
    check(typeof it.hint === "string", `${kind}/${it.action} 有提示（可为空串）`);
    checkEqual(it.danger, it.action === "discard", `${kind}/${it.action} 危险档标记正确`);
  }
}
// 顺序稳定 = 全集顺序的子序列（sell / useAll 还有价签与数量两道额外条件，不能直接等值比）
for (const kind of Object.values(GOOD_TYPE)) {
  const full = CONTEXT_MENU_ACTIONS.filter((a) => CONTEXT_MENU_AVAILABILITY[kind][a]);
  let lastIndex = -1;
  const inOrder = actions(kind).every((a) => {
    const i = full.indexOf(a);
    if (i <= lastIndex) return false;
    lastIndex = i;
    return true;
  });
  check(inOrder, `${kind} 的项按全集顺序出现（无乱序/重复）`);
}
// 全覆盖：每种 GOOD_TYPE 的配置行必须列全 10 项
for (const kind of Object.values(GOOD_TYPE)) {
  const row = CONTEXT_MENU_AVAILABILITY[kind];
  check(!!row, `配置表覆盖 ${kind}`);
  if (!row) continue;
  for (const action of CONTEXT_MENU_ACTIONS) {
    check(typeof row[action] === "boolean", `${kind} 的 ${action} 有可用值`);
  }
}
// 每项都归属一个组；未上线项写明重开条件（文档里没有「不做」）
for (const action of CONTEXT_MENU_ACTIONS) {
  check(!!CONTEXT_MENU_GROUPS[action], `${action} 有分组`);
  check(!!CONTEXT_MENU_LABELS[action].icon, `${action} 有图标字`);
}
for (const act of ["split", "lock", "consign", "trade"]) {
  check(!!CONTEXT_MENU_RESUME_WHEN[act], `${act} 写明重开条件`);
}
// 批量使用 / 卖出的两条额外规则写在同一张表里（不散到控制器）
checkEqual(CONTEXT_MENU_LABELS.useAll.label, "批量使用", "批量使用文案");
checkEqual(CONTEXT_MENU_LABELS.useAll.icon, "批", "批量使用单字图标");
checkEqual(CONTEXT_MENU_LABELS.useAll.hint, "整格用完", "批量使用提示");
checkEqual(CONTEXT_MENU_USE_ALL.chunk, 64, "批量分块 = 服务端单次上限 64 件");
check(CONTEXT_MENU_USE_ALL.maxRounds > 1, "批量使用有轮数上限（超大堆叠不无限打请求）");
//#endregion

//#region 2. 高度公式（内容驱动尺寸）
checkEqual(contextMenuHeight(2), G.padY * 2 + G.headHeight + 2 * G.rowHeight + G.helpGap + G.helpHeight, "2 行高度 = 公式");
checkEqual(contextMenuHeight(2), 148, "2 行菜单高 148");
checkEqual(contextMenuHeight(3), 180, "3 行菜单高 180");
checkEqual(contextMenuHeight(9), 372, "9 行高 372");
checkEqual(contextMenuHeight(10), 404, "10 行（骨架全开）高 404");
check(contextMenuHeight(3) - contextMenuHeight(2) === G.rowHeight, "多一行正好多一个行高");
//#endregion

//#region 3. 单一来源（控制器 / 弹窗 / Body 不另写规则）
const cfgSrc = read("client/assets/configs/context-menu.ts");
const controllerSrc = read("client/assets/ui/components/dialogs/ContextMenu.ts");
const bodySrc = read("client/assets/ui/components/dialogs/ContextMenuBody.ts");
const dialogSrc = read("client/assets/ui/components/dialogs/BagDialog.ts");
check(cfgSrc.includes("CONTEXT_MENU_AVAILABILITY"), "配置表导出可用表");
check(cfgSrc.includes("CONTEXT_MENU_ACTIONS.filter"), "配置表按可用表过滤（不渲染不可用项）");
check(cfgSrc.includes('if (action === "sell") return Number(good.sellPirce) > 0'), "卖出按价签判定（不看类型）");
check(cfgSrc.includes('if (action === "useAll") return count > 1'), "批量使用只在数量 > 1 时出现");
check(controllerSrc.includes("buildContextMenu"), "控制器从配置表取内容");
check(!controllerSrc.includes("GOOD_TYPE."), "控制器不写物品类型判断（单一来源）");
check(!controllerSrc.includes('"equip"'), "控制器不写菜单项字面量");
check(controllerSrc.includes("getGoodDisplayName"), "菜单标题走全项目显示名（装备带词缀）");
check(!controllerSrc.includes("name ??"), "菜单标题不再用不存在的 name 字段兜 id");
check(dialogSrc.includes("getGoodDisplayName"), "丢弃/卖出确认框的物品名同样走显示名");
check(bodySrc.includes("CONTEXT_MENU_ACTIONS"), "Body 按全集长度校验骨架");
check(!bodySrc.includes("GOOD_TYPE."), "Body 不写物品类型判断");
check(!bodySrc.includes("ToneButton"), "Body 不再用按钮当行（改为 MenuRow）");
check(bodySrc.includes("contextMenuHeight"), "Body 用配置表的公式收高度");
check(!dialogSrc.includes("GOOD_TYPE."), "弹窗不写物品类型判断");
check(dialogSrc.includes("handleMenuAction"), "弹窗把菜单动作翻译成数据层调用");
//#endregion

//#region 4. prefab：行式 + Panel 底板 + 尺寸与公式同源
const gen = read("client/tools/gen-context-menu-prefab.cjs");
check(gen.includes("addMenuRow"), "生成器用 MenuRow 零件做行");
check(gen.includes("addPanel"), "生成器用 Panel 做底板（不是 GlassPanel）");
check(!gen.includes("addGlassPanel"), "生成器不再用玻璃面板（与设计稿 .ctx-menu 不符）");
check(gen.includes("showRivet: false"), "底板关掉铆钉");
check(gen.includes("itemNodes: rowNodes.map") && gen.includes("panelNode: { __id__: panel }"), "生成器回填 Body 的节点引用");
check(gen.includes('b.custom(scriptType("ui/components/dialogs/ContextMenuBody.ts.meta")'), "prefab 根部挂 Body 组件");
check(bodySrc.includes("this.itemNodes.length === CONTEXT_MENU_ACTIONS.length"), "Body 校验 10 行引用齐全");
check(bodySrc.includes("setContentSize(width, height)"), "Body 按行数收底板/根尺寸");

const prefab = JSON.parse(read("client/assets/ui/prefabs/dialogs/ContextMenuDialog.prefab"));
const nodeNames = prefab.filter((o) => o && o.__type__ === "cc.Node").map((o) => o._name);
for (let i = 1; i <= 10; i += 1) check(nodeNames.includes(`ctx_row_${i}`), `prefab 有 ctx_row_${i}`);
check(nodeNames.includes("ctx_panel"), "prefab 有底板 ctx_panel");
check(nodeNames.includes("ctx_title") && nodeNames.includes("ctx_count") && nodeNames.includes("ctx_help"), "prefab 有标题/数量/底部提示");
check(!nodeNames.some((n) => /^ctx_item_/.test(n || "")), "旧的按钮行 ctx_item_* 已全部换成 MenuRow 行");
check(!nodeNames.some((n) => /^ctx_hint_/.test(n || "")), "不再有独立小字节点（小字在 MenuRow 内）");

// 根尺寸 = 公式（生成器与配置表同源）
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const compressUuid = (uuid) => {
  const hex = uuid.replace(/-/g, "");
  let out = hex.slice(0, 5);
  for (let i = 5; i < hex.length; i += 3) {
    const v = parseInt(hex.slice(i, i + 3), 16);
    out += B64[v >> 6] + B64[v & 63];
  }
  return out;
};
const rootNode = prefab.find((o) => o && o.__type__ === "cc.Node" && o._name === "ContextMenuDialog");
const rootUi = prefab.find((o) => o && o.__type__ === "cc.UITransform" && o.node && o.node.__id__ === prefab.indexOf(rootNode));
checkEqual(rootUi._contentSize.width, G.width, "prefab 根宽 = 配置表 width");
checkEqual(rootUi._contentSize.height, contextMenuHeight(10), "prefab 根高 = 10 行公式");
// 9 行必须是 MenuRow 实例（PrefabInfo.asset 指向 MenuRow.prefab）
const menuRowAssetUuid = JSON.parse(read("client/assets/ui/prefabs/lib/MenuRow.prefab.meta")).uuid;
const rowNodes = prefab.filter((o) => o && o.__type__ === "cc.Node" && /^ctx_row_\d+$/.test(o._name || ""));
checkEqual(rowNodes.length, 10, "恰好 10 行");
const rowAssetUuids = rowNodes.map((n) => {
  const info = n._prefab && prefab[n._prefab.__id__];
  return info && info.asset ? info.asset.__uuid__ : null;
});
checkEqual(rowAssetUuids.filter((u) => u === menuRowAssetUuid).length, 10, "10 行都是 MenuRow 实例");
// 第 2 行坐标 = 公式（Body 的 relayout 与生成器同一套）；嵌套实例的坐标在 propertyOverrides 里
const overrideOf = (node, pathKey) => {
  const info = node._prefab && prefab[node._prefab.__id__];
  const inst = info && info.instance && prefab[info.instance.__id__];
  const ref = (inst && inst.propertyOverrides ? inst.propertyOverrides : []).find((r) => {
    const ov = prefab[r.__id__];
    return ov && ov.propertyPath && ov.propertyPath.join(".") === pathKey;
  });
  return ref ? prefab[ref.__id__].value : null;
};
const row2Pos = overrideOf(rowNodes[1], "_lpos");
checkEqual(row2Pos && row2Pos.y, contextMenuHeight(10) / 2 - G.padY - G.headHeight - G.rowHeight / 2 - G.rowHeight, "第 2 行纵坐标 = 公式");
// 行宽 = 菜单宽 - 两侧内缩
const rowSizes = rowNodes.map((n) => overrideOf(n, "_contentSize"));
check(rowSizes.every((s) => s && s.width === G.width - G.rowInset * 2), "行宽 = 菜单宽 - 两侧内缩");
// 行的初始文案与配置表同值（生成器烘值，运行时 Body 会覆盖）
const labelOverrides = rowNodes.map((n) => overrideOf(n, "labelText"));
checkEqual(labelOverrides.join(","), CONTEXT_MENU_ACTIONS.map((a) => CONTEXT_MENU_LABELS[a].label).join(","), "行初始文案顺序 = 配置表");
const iconOverrides = rowNodes.map((n) => overrideOf(n, "iconText"));
checkEqual(iconOverrides.join(","), CONTEXT_MENU_ACTIONS.map((a) => CONTEXT_MENU_LABELS[a].icon).join(","), "行初始图标顺序 = 配置表");

const catalog = read("client/tools/lib/prefab-catalog.cjs");
check(catalog.includes('ContextMenuDialog: "system"'), "菜单 prefab 已登记到 system 域");
check(catalog.includes('"MenuRow"'), "MenuRow 已登记为基础件");
const libParts = read("client/tools/lib/lib-parts.cjs");
check(libParts.includes("ui/prefabs/lib/MenuRow.prefab"), "lib-parts 登记 MenuRow 零件");
check(libParts.includes("addMenuRow"), "lib-parts 导出 addMenuRow");
const menuRowPrefab = JSON.parse(read("client/assets/ui/prefabs/lib/MenuRow.prefab"));
const mrNames = menuRowPrefab.filter((o) => o && o.__type__ === "cc.Node").map((o) => o._name);
check(mrNames.includes("MenuRow_icon") && mrNames.includes("MenuRow_label") && mrNames.includes("MenuRow_hint"), "MenuRow 有 图标/文案/小字 三个子件");
const mrSrc = read("client/assets/ui/components/common/MenuRow.ts");
check(mrSrc.includes("MOUSE_ENTER") && mrSrc.includes("MOUSE_LEAVE"), "MenuRow 悬停态由 MOUSE_ENTER/LEAVE 驱动");
check(mrSrc.includes("HAS_MOUSE"), "触屏环境不注册悬停");
check(/@property\s*\n\s*public hoverFill: Color/.test(mrSrc), "悬停配色是 @property（可由 prefab 覆盖，不在绘制里写死）");
check(mrSrc.includes("graphics.clear();") && mrSrc.includes("if (!this.hovering || !this.interactable) return;"), "未悬停时不画任何底色（设计稿的透明行）");
//#endregion

//#region 5. 接线（右键 → 菜单；仓库例外；场景注入）
const gridSrc = read("client/assets/ui/components/panel/BagGridView.ts");
check(gridSrc.includes('export type BagCellAction = "use" | "menu"'), "背包动作新增 menu（原 equip 去掉）");
check(gridSrc.includes('button === "right" ? "menu" : "use"'), "右键 → menu 动作");
check(gridSrc.includes("this.rightPress = getPointerButton(event) === \"right\""), "右键按住不拖动（rightPress 保留）");
check(dialogSrc.includes('if (action === "menu")'), "弹窗处理 menu 动作");
check(dialogSrc.includes("RoleUIManager.isWarehouseDialogOpen()"), "仓库打开判定仍在（例外）");
const depositBlock = /if \(action === "menu"\) \{[\s\S]{0,220}?isWarehouseDialogOpen\(\)[\s\S]{0,180}?depositToWarehouse\(row, col\)[\s\S]{0,80}?return;/.exec(dialogSrc);
check(!!depositBlock, "仓库打开时右键仍直接存入仓库（唯一例外，先 return 不弹菜单）");
check(dialogSrc.includes("new ContextMenu(good, count, row, col"), "非仓库场景右键弹菜单（带数量）");
check(dialogSrc.includes("this.closeContextMenu()"), "关弹窗/重弹时收旧菜单");
check(dialogSrc.includes('case "discard":') && dialogSrc.includes('case "sell":'), "丢弃/卖出走菜单回调");
check(dialogSrc.includes('case "useAll":'), "批量使用走菜单回调");
check(dialogSrc.includes("useBagCellAll"), "批量使用调数据层的整格使用（不在弹窗里写循环）");
check(dialogSrc.includes("confirmSellOrDiscard"), "丢弃/卖出二次确认");
const gameSrc = read("client/assets/ui/Game.ts");
check(gameSrc.includes("ContextMenuBody.setPrefab(this.contextMenuPrefab)"), "Game.start 注入菜单 prefab");
check(/@property\(\{ type: Prefab \}\)\s*\n\s*contextMenuPrefab/.test(gameSrc), "Game 有 contextMenuPrefab @property");
const scene = read("client/assets/scenes/Game.scene");
const prefabMeta = JSON.parse(read("client/assets/ui/prefabs/dialogs/ContextMenuDialog.prefab.meta"));
check(scene.includes(`"__uuid__": "${prefabMeta.uuid}"`), "Game.scene 的 contextMenuPrefab 指向菜单 prefab");
const managerSrc = read("client/assets/ui/core/StorageManager.ts");
check(managerSrc.includes("sellBagCell"), "StorageManager 暴露单格卖出");
check(managerSrc.includes("useBagCellAll"), "StorageManager 暴露整格使用");
const bagServiceSrc = read("client/assets/ui/core/storage/bag-service.ts");
check(bagServiceSrc.includes("static async sellBagCell"), "单格卖出走服务端 sellGoods（价格权威在服务端）");
check(bagServiceSrc.includes("RoleApi.sellGoods"), "卖出调用真实服务端接口");
check(bagServiceSrc.includes("static async useBagCellAll"), "整格使用有独立入口（按块循环）");
check(bagServiceSrc.includes("RoleApi.bagUseBatch"), "批量使用调用真实服务端批量接口（红包也在其内）");
check(bagServiceSrc.includes("CONTEXT_MENU_USE_ALL.chunk"), "分块大小来自配置表（与服务端上限同值）");
check(bagServiceSrc.includes("bag_use_all_tip"), "批量使用成功只飘一条合计提示");
check(!/for \(let i = 0; i < count; i \+= 1\)/.test(bagServiceSrc), "客户端不逐件循环调单条接口（批量一次落库）");
//#endregion

//#region 6. 关闭路径（#2093：this 绑定 + 触摸通道拿不到 event.target）
// `input.on(type, cb, target)` 的第三参是 this 绑定 —— 传哨兵时 handler 必须是箭头属性，
// 否则 `this` 变成那个空对象、`this.destroy` 不存在（预览里满屏 this.destroy is not a function）
const outsideArrowRule = (s) => /private readonly onOutsidePress = \(event: EventMouse \| EventTouch\): void => \{/.test(s);
check(outsideArrowRule(controllerSrc), "onOutsidePress 是箭头属性（this 不被 input.on 第三参顶掉）");
check(!/private onOutsidePress\s*\(/.test(controllerSrc), "onOutsidePress 不再是普通方法");
// 触摸通道上全局监听**先于**节点派发收到 TOUCH_START，event.target 是空的 → 必须自己按屏幕坐标打命中
const outsideHitRule = (s) => /if \(transform && transform\.hitTest\(event\.getLocation\(\), getHitWindowId\(\)\)\) return;/.test(s);
check(outsideHitRule(controllerSrc), "菜单外判定按屏幕坐标 hitTest（不依赖全局事件里为空的 target）");
check(controllerSrc.includes("notePointerWindowId(event)"), "命中检测复用 Pointer 的窗口 id 口径（#1328 原生包裸调必 miss）");
check(/from "\.\.\/\.\.\/utils\/input\/Pointer"/.test(controllerSrc), "窗口 id 取自 Pointer（不另写一份）");
checkEqual((controllerSrc.match(/input\.on\(Input\.EventType\./g) || []).length, 3, "三路全局监听：鼠标 / 触摸 / ESC");
checkEqual((controllerSrc.match(/input\.off\(Input\.EventType\./g) || []).length, 3, "关闭时三路都摘（不留悬挂回调）");
checkEqual((controllerSrc.match(/this\.outsideTarget\);/g) || []).length, 6, "on / off 挂在同一个哨兵 target 上（才能精确摘除）");
check(/private readonly escHandler = \(event: EventKeyboard\) => \{/.test(controllerSrc), "ESC 同样是箭头属性（同一坑）");
//#endregion

//#region 7. 反证（故意改坏关键片段 → 判红；证明守点不是摆设）
const neg = [];
// A：右键 → menu 的接线断言，改回 equip 后必须不再匹配
const rightRule = /button === "right" \? "menu" : "use"/;
neg.push(rightRule.test(gridSrc.replace('button === "right" ? "menu" : "use"', 'button === "right" ? "equip" : "use"')));
// B：仓库例外断言（含紧随的 return），删掉 return 后必须不再匹配
const warehouseRule = (s) => /if \(action === "menu"\) \{[\s\S]{0,220}?isWarehouseDialogOpen\(\)[\s\S]{0,180}?depositToWarehouse\(row, col\);\s*return;/.test(s);
const withoutReturn = dialogSrc.replace("depositToWarehouse(row, col);\n        return;", "depositToWarehouse(row, col);");
neg.push(warehouseRule(withoutReturn));
// C：过滤口径 —— 去掉「不可用直接返回 false」后，消耗品穿戴会重新出现（断言必须失效）
const filterRule = (s) => s.includes("if (!availability[action]) return false;");
neg.push(filterRule(cfgSrc.replace("if (!availability[action]) return false;", "")));
// D：把装备的 use 改成 true 后，装备菜单必须不再是 3 行（真模块复编验证）
const src = read("client/assets/configs/context-menu.ts");
const brokenSrc = src.replace(
  "[GOOD_TYPE.EQUIPMENT]: {\n    use: false,",
  "[GOOD_TYPE.EQUIPMENT]: {\n    use: true,",
);
const brokenCfgRel = "client/assets/configs/context-menu.broken.ts";
fs.writeFileSync(path.join(ROOT, brokenCfgRel), brokenSrc);
try {
  const sandbox = path.join(os.tmpdir(), "olua-context-menu-client");
  const out = path.join(sandbox, "out");
  fs.copyFileSync(path.join(ROOT, brokenCfgRel), path.join(out, "configs/context-menu.ts"));
  const tsc = findTsc();
  spawnSync(process.execPath, [tsc, "-p", path.join(out, "tsconfig.json")], { encoding: "utf8" });
  const brokenPath = path.join(out, "compiled/configs/context-menu.js");
  delete require.cache[require.resolve(brokenPath)];
  const brokenMenu = require(brokenPath);
  neg.push(brokenMenu.buildContextMenu(good(GOOD_TYPE.EQUIPMENT)).map((i) => i.action).join(",") === actions(GOOD_TYPE.EQUIPMENT).join(","));
} finally {
  fs.copyFileSync(path.join(ASSETS, "configs/context-menu.ts"), path.join(os.tmpdir(), "olua-context-menu-client/out/configs/context-menu.ts"));
  fs.rmSync(path.join(ROOT, brokenCfgRel), { force: true });
}
// E：骨架上限 —— 骨架数少于全集时 isComplete 的校验断言必须失效（改 10 为 9 后不匹配）
const skeletonRule = (s) => s.includes("this.itemNodes.length === CONTEXT_MENU_ACTIONS.length");
neg.push(skeletonRule(bodySrc.replace("this.itemNodes.length === CONTEXT_MENU_ACTIONS.length", "this.itemNodes.length === 9")));
// G：价签口径 —— 去掉「卖出的价签判定」后，0 价物品会重新出现卖出（断言必须失效）
const priceRule = (s) => s.includes('if (action === "sell") return Number(good.sellPirce) > 0');
neg.push(priceRule(cfgSrc.replace('if (action === "sell") return Number(good.sellPirce) > 0;', "")));
// H：标题口径 —— 把显示名换回 id 后，标题断言必须失效
const titleRule = (s) => s.includes("getGoodDisplayName(good)");
neg.push(titleRule(controllerSrc.replace("getGoodDisplayName(good) || good.id", "good.id")));
// I：this 绑定 —— 把箭头改回普通方法后，箭头断言必须失效
neg.push(
  outsideArrowRule(
    controllerSrc.replace(
      "private readonly onOutsidePress = (event: EventMouse | EventTouch): void => {",
      "private onOutsidePress(event: EventMouse | EventTouch): void {",
    ),
  ),
);
// J：触摸命中 —— 删掉 hitTest（只留「无脑关」）后，命中口径断言必须失效
neg.push(
  outsideHitRule(controllerSrc.replace("if (transform && transform.hitTest(event.getLocation(), getHitWindowId())) return;", "")),
);
check(
  neg.every((v) => v === false),
  "反证：改坏过滤/仓库例外/右键接线/骨架上限/价签/标题/关闭路径后守点判红",
  JSON.stringify(neg),
);

// F：守点反证 —— 豁免只放「摆位」，且必须只此一处
const auditSrc = read("tools/audit-ui-prefab-only.cjs");
check(auditSrc.includes('"client/assets/ui/components/dialogs/ContextMenu.ts"'), "守点豁免明确登记 ContextMenu.ts");
const positions = (controllerSrc.match(/\.setPosition\s*\(/g) || []).length;
checkEqual(positions, 1, "豁免文件只有 1 处摆位（setPosition），没借豁免手拼界面");
// Body 的 relayout 会写坐标，但它必须在豁免名单里（否则 audit-ui-prefab-only 会红）
const bodyPositions = (bodySrc.match(/\.setPosition\s*\(/g) || []).length;
check(bodyPositions > 0, "Body 按行数重排坐标（内容驱动）");
check(auditSrc.includes('"client/assets/ui/components/dialogs/ContextMenuBody.ts"'), "Body 的重排已在守点里登记为豁免（仅尺寸/坐标）");
//#endregion

console.log(`右键菜单守点：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
