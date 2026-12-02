#!/usr/bin/env node
/**
 * NPC 商店弹窗 prefab 单测（#1820 设计稿）
 *
 * A. 结构（两份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 / 每条
 *    PrefabInfo·CompPrefabInfo 恰好一个宿主 / 无 dangling 引用；本体在真壳清单
 *    （#1717）且无 editor_preview；契约节点全部在位（configs 是单一真相）；
 *    滚动三件套（Mask + ScrollView + 顶对齐纵向 Layout）+ _content 指内容容器；
 *    根 / 列表 / 行尺寸与 configs 一致（结构，不是外观）
 * B. 样板行：滚动框里恰好一枚 NpcShopRow 实例（#1667），`_name` override 是
 *    npc_shop_row_sample；文案 / 图标 / 按钮档位 override 都落在行实例上
 * C. 组件：NpcShopBody / NpcShopRow 的 @property 全绑且 rowPrefab uuid == 行 prefab meta；
 *    生成器几何镜像（L）与 economy.ts 逐 key 一致（改 configs 先改生成器）
 * D. 接线：Game @property + import + start 注入；Game.scene uuid == 本体 prefab meta
 *
 * 说明：**不锁**配色 / 字号 / 精确像素外观 —— 外观归 prefab（#1810 口径）。
 *
 * 用法：node client/tools/test-npc-shop-dialog.cjs
 */
const fs = require("fs");
const path = require("path");
const { NESTED_SHELL_PREFABS } = require("./lib/prefab-shell-assert.cjs");
const { scriptType, compressUuid } = require("./lib/prefab-builder.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
const readJson = (rel) => JSON.parse(read(rel));

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

/** 契约节点名（唯一真相在 configs，解析法与 test-simple-list 同款） */
const contractOf = (source, name) => {
  const m = new RegExp(`export const ${name} = \\{\\n  name: "([^"]+)",\\n  nodes: \\{([\\s\\S]*?)\\n  \\},`).exec(source);
  if (!m) throw new Error(`configs 里找不到 ${name} 契约`);
  return { name: m[1], nodes: Object.fromEntries([...m[2].matchAll(/(\w+): "([^"]+)"/g)].map(([, k, v]) => [k, v])) };
};
const blockOf = (source, name) => {
  const m = new RegExp(`(?:export const|const) ${name}[ =]+\\{([\\s\\S]*?)\\n\\};`).exec(source);
  if (!m) throw new Error(`源码里找不到 ${name}`);
  return m[1];
};
const num = (src, re, label) => {
  const m = re.exec(src);
  if (!m) throw new Error(`读不到 ${label}`);
  return Number(m[1]);
};

/** 节点 UITransform 的 contentSize（序列化键是 width / height，不是 _width） */
function contentSizeOf(objs, node) {
  const ui = (node._components ?? [])
    .map((r) => objs[r.__id__])
    .find((c) => c && c.__type__ === "cc.UITransform");
  return ui?._contentSize ?? null;
}

/** 样板行 stub：名字写在 stub 的 `_name` 上（appendPrefabInstance 形态，运行时有效），
 *  且必须仍是干净占位节点（无 `_children` / `_components`，#1667 判据 1） */
function sampleStubOf(objs, contentId) {
  const kids = (objs[contentId]._children ?? []).map((r) => objs[r.__id__]);
  if (kids.length !== 1) return { count: kids.length, stub: null };
  const stub = kids[0];
  const info = stub._prefab && objs[stub._prefab.__id__];
  const inst = info?.instance && objs[info.instance.__id__];
  return { count: 1, stub, inst, name: stub._name ?? null };
}

/** 实例 override 列表（展开 CCPropertyOverrideInfo，带 TargetInfo.localID） */
function overridesOf(objs, inst) {
  return (inst?.propertyOverrides ?? []).map((r) => {
    const ov = objs[r.__id__];
    const ti = objs[ov.targetInfo.__id__];
    return { path: ov.propertyPath.join("."), localID: ti.localID, value: ov.value };
  });
}

/** 滚动三件套：返回 `{ mask, scrollView, content }` 或错误串 */
function scrollPartsOf(objs, scrollName) {
  const scrollNode = objs.find((o) => o && o.__type__ === "cc.Node" && o._name === scrollName);
  if (!scrollNode) return { error: `找不到滚动区节点 ${scrollName}` };
  const comps = (scrollNode._components ?? []).map((r) => objs[r.__id__]);
  const mask = comps.find((c) => c.__type__ === "cc.Mask");
  const scrollView = comps.find((c) => c.__type__ === "cc.ScrollView");
  if (!mask || !scrollView) return { error: `${scrollName} 缺 ${!mask ? "cc.Mask" : "cc.ScrollView"}` };
  const contentId = scrollView._content?.__id__;
  const content = typeof contentId === "number" ? objs[contentId] : null;
  if (!content) return { error: "ScrollView._content 没指内容容器" };
  const layout = (content._components ?? []).map((r) => objs[r.__id__]).find((c) => c.__type__ === "cc.Layout");
  if (!layout) return { error: "内容容器缺 cc.Layout" };
  if (layout._layoutType !== 2 || layout._resizeMode !== 1) {
    return { error: `内容容器 Layout 形态不对（type=${layout._layoutType} resize=${layout._resizeMode}，应为纵向 2 / CONTAINER 1）` };
  }
  const contentUi = (content._components ?? []).map((r) => objs[r.__id__]).find((c) => c.__type__ === "cc.UITransform");
  if (contentUi?._anchorPoint?.y !== 1) return { error: `内容容器应顶对齐（anchorY=${contentUi?._anchorPoint?.y}）` };
  return { mask, scrollView, content, contentId };
}

/** 结构四件套：根排第一 / PrefabInfo·CompPrefabInfo 恰好一个宿主 / 无 dangling / PrefabInfo.root 指根 */
function structureErrors(objs, label) {
  const errors = [];
  const rootIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  if (rootIdx < 1) return [`${label}: 找不到无父根节点`];
  const firstNode = objs.findIndex((o) => o && o.__type__ === "cc.Node");
  if (firstNode !== rootIdx) errors.push(`${label}: 根节点不是第一个 cc.Node`);
  const data = objs[0];
  if (data?.__type__ !== "cc.Prefab" || data.data?.__id__ !== rootIdx) errors.push(`${label}: cc.Prefab.data 不指根`);
  const hosts = new Map(); // PrefabInfo / CompPrefabInfo 的 __id__ → 宿主
  objs.forEach((o, id) => {
    if (!o || o.__type__ !== "cc.Node") return;
    for (const key of ["_prefab", "__prefab"]) {
      const ref = o[key];
      if (!ref) continue;
      const info = objs[ref.__id__];
      if (!info) { errors.push(`${label}: ${o._name} 的 ${key} 悬空`); continue; }
      if (hosts.has(ref.__id__)) errors.push(`${label}: ${o._name} 的 ${key} 与别的节点共享宿主`);
      hosts.set(ref.__id__, id);
    }
    for (const ref of o._children ?? []) if (!objs[ref.__id__]) errors.push(`${label}: ${o._name} 的子节点悬空`);
  });
  const rootInfo = objs[objs[rootIdx]._prefab.__id__];
  if (rootInfo.root?.__id__ !== rootIdx) errors.push(`${label}: PrefabInfo.root 不指根`);
  return errors;
}

/** 本体上的自定义组件（按脚本 meta 定位） */
function compOf(objs, metaRel) {
  const type = scriptType(metaRel);
  return objs.find((o) => o && o.__type__ === type) ?? null;
}

/** `@property` 引用是否都绑上了（组件对象里值非 null / 非空） */
function unboundPropsOf(comp, keys) {
  return keys.filter((k) => !(comp && comp[k] && typeof comp[k] === "object" && typeof comp[k].__id__ === "number"));
}

try {
  const economyConfig = read("assets/configs/layout/dialogs/economy.ts");
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");
  const gen = read("tools/gen-npc-shop-dialog-prefabs.cjs");
  const dlgObjs = readJson("assets/ui/prefabs/dialogs/NpcShopDialog.prefab");
  const rowObjs = readJson("assets/ui/prefabs/dialogs/NpcShopRow.prefab");
  const rowMeta = readJson("assets/ui/prefabs/dialogs/NpcShopRow.prefab.meta");
  const dlgMeta = readJson("assets/ui/prefabs/dialogs/NpcShopDialog.prefab.meta");

  //#region 契约（configs 是单一真相）
  const dlgContract = contractOf(economyConfig, "npcShopDialogPrefab").nodes;
  const rowContract = contractOf(economyConfig, "npcShopRowPrefab").nodes;
  check("本体契约节点齐 4 个", Object.keys(dlgContract).length === 4, JSON.stringify(dlgContract));
  check("行契约节点齐 4 个", Object.keys(rowContract).length === 4, JSON.stringify(rowContract));

  //#endregion

  //#region A1. NpcShopDialog.prefab 结构
  for (const err of structureErrors(dlgObjs, "NpcShopDialog")) check(`NpcShopDialog 结构：${err}`, false);
  const dlgRoot = dlgObjs.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  check("NpcShopDialog 根名与文件名一致", dlgRoot._name === "NpcShopDialog");
  check("NpcShopDialog 在真壳清单（#1717）", NESTED_SHELL_PREFABS.includes("NpcShopDialog"));
  check("NpcShopDialog 无 editor_preview（#1689）", !dlgObjs.some((o) => o && o.__type__ === "cc.Node" && o._name === "editor_preview"));

  const dlgRootSize = contentSizeOf(dlgObjs, dlgRoot);
  const cfgSize = blockOf(economyConfig, "npcShopDialogLayout");
  check("NpcShopDialog 根尺寸 == configs.size",
    dlgRootSize?.width === num(cfgSize, /size: new Size\((\d+),/, "layout.size.w") && dlgRootSize?.height === num(cfgSize, /size: new Size\(\d+, (\d+)\)/, "layout.size.h"),
    JSON.stringify(dlgRootSize));

  for (const [key, nodeName] of Object.entries(dlgContract)) {
    check(`NpcShopDialog 契约节点 ${key} 在位`, dlgObjs.some((o) => o && o.__type__ === "cc.Node" && o._name === nodeName), nodeName);
  }

  const scroll = scrollPartsOf(dlgObjs, dlgContract.list);
  check("NpcShopDialog 滚动三件套完整", !scroll.error, scroll.error ?? "");

  //#endregion

  //#region A2. NpcShopRow.prefab 结构
  for (const err of structureErrors(rowObjs, "NpcShopRow")) check(`NpcShopRow 结构：${err}`, false);
  const rowRoot = rowObjs.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  check("NpcShopRow 根名与文件名一致", rowRoot._name === "NpcShopRow");
  for (const [key, nodeName] of Object.entries(rowContract)) {
    check(`NpcShopRow 契约节点 ${key} 在位`, rowObjs.some((o) => o && o.__type__ === "cc.Node" && o._name === nodeName), nodeName);
  }
  const rowBlock = blockOf(economyConfig, "npcShopDialogLayout");
  const rowSize = contentSizeOf(rowObjs, rowRoot);
  check("NpcShopRow 行尺寸 == configs.row.size",
    rowSize?.width === num(rowBlock, /row: \{[^}]*size: new Size\((\d+),/, "row.size.w") && rowSize?.height === num(rowBlock, /row: \{[\s\S]*?size: new Size\(\d+, (\d+)\)/, "row.size.h"),
    JSON.stringify(rowSize));

  //#endregion

  //#region B. 样板行
  if (scroll.error) {
    check("滚动三件套完整（样板行断言跳过）", false, scroll.error);
  } else {
  const sample = sampleStubOf(dlgObjs, scroll.contentId);
  check("滚动框里恰好一枚行实例", sample.count === 1, `实际 ${sample.count} 个`);
  check("样板行 _name == npc_shop_row_sample", sample.name === "npc_shop_row_sample", String(sample.name));
  check("样板行是干净占位节点（无 _children/_components，#1667 判据 1）",
    !("_children" in (sample.stub ?? {})) && !("_components" in (sample.stub ?? {})));
  // 文案 override 打进 NpcShopRow 内部（多段 localID：行根 → 行内文字，#1795）
  const instOverrides = overridesOf(dlgObjs, sample.inst);
  const stringOvs = instOverrides.filter((ov) => ov.path === "_string" && Array.isArray(ov.localID) && ov.localID.length === 2);
  const sampleCfg = rowBlock.match(/sample: \{ name: "([^"]*)", price: "([^"]*)" \}/);
  check("样板行文案 override 有两条（名称 + 价格，多段 localID）", stringOvs.length === 2, `实际 ${stringOvs.length}`);
  check("样板行名称 == configs.row.sample.name", stringOvs.some((ov) => ov.value === sampleCfg?.[1]), sampleCfg?.[1] ?? "?");
  check("样板行价格 == configs.row.sample.price", stringOvs.some((ov) => ov.value === sampleCfg?.[2]), sampleCfg?.[2] ?? "?");
  // 图标帧与按钮档位：烘在行 prefab 内部的实例 override 里（样板行继承，无需再打）
  const rowOverrides = rowObjs.filter((o) => o && o.__type__ === "cc.PrefabInstance")
    .flatMap((inst) => overridesOf(rowObjs, inst));
  const frameOv = rowOverrides.find((ov) => ov.path === "_spriteFrame");
  check("行 prefab 图标帧已烘进实例（编辑器可见示意）", typeof frameOv?.value?.__uuid__ === "string");
  check("icon uuid 带 @f9941（cc.SpriteFrame 子资源）", frameOv?.value?.__uuid__?.includes("@f9941") ?? false, frameOv?.value?.__uuid__ ?? "?");
  const toneOv = rowOverrides.find((ov) => ov.path === "tone");
  check("购买按钮 tone=solidGold（实底金语义）", toneOv?.value === "solidGold", String(toneOv?.value));
  }

  //#endregion

  //#region C. 组件
  const bodyComp = compOf(dlgObjs, "ui/components/dialogs/NpcShopBody.ts.meta");
  check("NpcShopBody 组件挂在本体根上", !!bodyComp);
  const bodyKeys = ["bindGoldNode", "listNode", "listContentNode", "emptyTipNode"];
  const bodyMissing = unboundPropsOf(bodyComp, bodyKeys);
  check("NpcShopBody @property 全绑（节点引用）", bodyMissing.length === 0, bodyMissing.join(" / "));
  check("NpcShopBody.rowPrefab 绑的是 NpcShopRow.prefab.meta", bodyComp?.rowPrefab?.__uuid__ === rowMeta.uuid,
    `component=${bodyComp?.rowPrefab?.__uuid__} meta=${rowMeta.uuid}`);
  check("NpcShopBody.rowPrefab 期望类型 cc.Prefab", bodyComp?.rowPrefab?.__expectedType__ === "cc.Prefab");

  const rowComp = compOf(rowObjs, "ui/components/dialogs/NpcShopRow.ts.meta");
  check("NpcShopRow 组件挂在行根上", !!rowComp);
  const rowKeys = ["iconSlotNode", "nameNode", "priceNode", "buyButtonNode"];
  const rowMissing = unboundPropsOf(rowComp, rowKeys);
  check("NpcShopRow @property 全绑（节点引用）", rowMissing.length === 0, rowMissing.join(" / "));

  // 几何镜像：生成器 L 与 configs 逐 key 一致（改 configs 先改生成器，否则编辑器摆位漂）
  // 生成器 L 是嵌套字面量（balance: { x, y, w, h }），按段抽取
  const genBlock = blockOf(gen, "L");
  const genNum = (re, label) => num(genBlock, re, label);
  const pairs = [
    ["W", num(cfgSize, /size: new Size\((\d+),/, "size.w"), genNum(/^  W: (\d+)/m, "L.W")],
    ["H", num(cfgSize, /size: new Size\(\d+, (\d+)\)/, "size.h"), genNum(/^  H: (\d+)/m, "L.H")],
    ["balance.position.x", num(cfgSize, /balance: \{ position: new Vec2\((-?\d+),/, "balance.x"), genNum(/balance: \{ x: (-?\d+),/, "L.balance.x")],
    ["balance.position.y", num(cfgSize, /balance: \{ position: new Vec2\(-?\d+, (-?\d+)\)/, "balance.y"), genNum(/balance: \{ x: -?\d+, y: (-?\d+),/, "L.balance.y")],
    ["balance.size.width", num(cfgSize, /balance: \{[^}]*size: new Size\((\d+),/, "balance.w"), genNum(/balance: \{ x: -?\d+, y: -?\d+, w: (\d+),/, "L.balance.w")],
    ["balance.size.height", num(cfgSize, /balance: \{[^}]*size: new Size\(\d+, (\d+)\)/, "balance.h"), genNum(/balance: \{ x: -?\d+, y: -?\d+, w: \d+, h: (\d+),/, "L.balance.h")],
    ["balance.dotX", num(cfgSize, /dotX: (-?\d+)/, "balance.dotX"), genNum(/dotX: (-?\d+)/, "L.balance.dotX")],
    ["balance.labelX", num(cfgSize, /labelX: (\d+)/, "balance.labelX"), genNum(/labelX: (\d+)/, "L.balance.labelX")],
    ["balance.labelWidth", num(cfgSize, /labelWidth: (\d+)/, "balance.labelWidth"), genNum(/labelWidth: (\d+)/, "L.balance.labelWidth")],
    ["list.position.x", num(cfgSize, /list: \{ name: "[^"]*", position: new Vec2\((-?\d+),/, "list.x"), genNum(/list: \{ x: (-?\d+),/, "L.list.x")],
    ["list.position.y", num(cfgSize, /list: \{ name: "[^"]*", position: new Vec2\(-?\d+, (-?\d+)\)/, "list.y"), genNum(/list: \{ x: -?\d+, y: (-?\d+),/, "L.list.y")],
    ["list.size.width", num(cfgSize, /list: \{[^}]*size: new Size\((\d+),/, "list.w"), genNum(/list: \{ x: -?\d+, y: -?\d+, w: (\d+),/, "L.list.w")],
    ["list.size.height", num(cfgSize, /list: \{[^}]*size: new Size\(\d+, (\d+)\)/, "list.h"), genNum(/list: \{ x: -?\d+, y: -?\d+, w: \d+, h: (\d+),/, "L.list.h")],
    ["list.rowGap", num(cfgSize, /rowGap: (\d+)/, "rowGap"), genNum(/gap: (\d+)/, "L.list.gap")],
    ["row.size.width", num(rowBlock, /row: \{[^}]*size: new Size\((\d+),/, "row.w"), genNum(/row: \{\n    w: (\d+),/, "L.row.w")],
    ["row.size.height", num(rowBlock, /row: \{[\s\S]*?size: new Size\(\d+, (\d+)\)/, "row.h"), genNum(/row: \{\n    w: \d+,\n    h: (\d+),/, "L.row.h")],
    ["row.iconSize.width", num(rowBlock, /iconSize: new Size\((\d+),/, "icon.w"), genNum(/iconW: (\d+),/, "L.row.iconW")],
    ["row.iconSize.height", num(rowBlock, /iconSize: new Size\(\d+, (\d+)\)/, "icon.h"), genNum(/iconW: \d+,\n    iconH: (\d+),/, "L.row.iconH")],
    ["row.iconX", num(rowBlock, /iconX: (-?\d+)/, "iconX"), genNum(/iconX: (-?\d+),/, "L.row.iconX")],
    ["row.name.x", num(rowBlock, /name: \{ x: (-?\d+),/, "name.x"), genNum(/nameX: (-?\d+),/, "L.row.nameX")],
    ["row.name.width", num(rowBlock, /name: \{ x: -?\d+, width: (\d+),/, "name.width"), genNum(/nameW: (\d+),/, "L.row.nameW")],
    ["row.price.x", num(rowBlock, /price: \{ x: (-?\d+),/, "price.x"), genNum(/priceX: (-?\d+),/, "L.row.priceX")],
    ["row.price.width", num(rowBlock, /price: \{ x: -?\d+, width: (\d+),/, "price.width"), genNum(/priceW: (\d+),/, "L.row.priceW")],
    ["row.buyButton.x", num(rowBlock, /buyButton: \{ x: (-?\d+),/, "buy.x"), genNum(/buyX: (\d+),/, "L.row.buyX")],
    ["row.buyButton.size.width", num(rowBlock, /buyButton: \{[^}]*size: new Size\((\d+),/, "buy.w"), genNum(/buyW: (\d+),/, "L.row.buyW")],
    ["row.buyButton.size.height", num(rowBlock, /buyButton: \{[^}]*size: new Size\(\d+, (\d+)\)/, "buy.h"), genNum(/buyW: \d+,\n    buyH: (\d+),/, "L.row.buyH")],
  ];
  for (const [key, expected, actual] of pairs) {
    check(`生成器镜像 L.${key} == configs（${expected}）`, actual === expected, `生成器=${actual} configs=${expected}`);
  }

  //#endregion

  //#region D. 接线
  check("Game：声明 @property npcShopDialogPrefab", /@property\(\{ type: Prefab \}\)\s*\n\s*npcShopDialogPrefab: Prefab \| null/.test(game));
  check("Game：import NpcShopBody", /import NpcShopBody from "\.\/components\/dialogs\/NpcShopBody"/.test(game));
  check("Game：start 注入 NpcShopBody", /NpcShopBody\.setPrefab\(this\.npcShopDialogPrefab\)/.test(game));
  const sceneM = /"npcShopDialogPrefab": \{\s*\n\s*"__uuid__": "([^"]+)",\s*\n\s*"__expectedType__": "cc\.Prefab"\s*\n\s*\}/.exec(gameScene);
  check("Game.scene：npcShopDialogPrefab 绑定的是本体 meta", sceneM?.[1] === dlgMeta.uuid,
    `scene=${sceneM?.[1] ?? "无"} meta=${dlgMeta.uuid}`);

  //#endregion

  //#region E. 反证：契约键写错必须拿不到东西
  check("反证：错误键名查契约节点必须为空", !dlgObjs.some((o) => o && o.__type__ === "cc.Node" && o._name === "npc_shop_bind_gold_typo") &&
    !rowObjs.some((o) => o && o.__type__ === "cc.Node" && o._name === "npc_shop_row_buy_typo"));
  check("反证：compressUuid（prefab-builder 现成）对本体 meta 往返长度稳定", compressUuid(dlgMeta.uuid).length === 23);

  //#endregion
} catch (e) {
  failures += 1;
  console.log(`  [!!] 测试异常：${e.message}\n${e.stack}`);
}

if (failures) {
  console.log(`\n[FAIL] test-npc-shop-dialog：${failures} 处失败`);
  process.exit(1);
} else {
  console.log("[OK] test-npc-shop-dialog：本体 / 行 prefab 结构、样板行、组件绑定、几何镜像、接线全部通过");
}
