#!/usr/bin/env node
/**
 * NPC 商店弹窗 prefab 单测（#1820 设计稿，#1825 卡片化）
 *
 * A. 结构（三份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 / 每条
 *    PrefabInfo·CompPrefabInfo 恰好一个宿主 / 无 dangling 引用；本体在真壳清单
 *    （#1717）且无 editor_preview；契约节点全部在位（configs 是单一真相）；
 *    滚动三件套（Mask + ScrollView + 顶对齐纵向 Layout）+ _content 指内容容器；
 *    卡是玻璃底板 + 图标槽 + 名称 / 价格，卡行是纯布局横排 + 4 个卡槽实例
 * B. 样板卡行：滚动框里恰好一枚 NpcShopCardRow 实例（#1667），名字是
 *    npc_shop_card_row_sample；卡与文案 / 图标帧烘在卡 / 卡行 prefab 里
 * C. 组件：NpcShopBody / NpcShopCard 的 @property 全绑且 cardRowPrefab uuid == 卡行
 *    prefab meta；生成器几何镜像（L）与 economy.ts 逐 key 一致（改 configs 先改生成器）；
 *    悬停详情封装（#1825）：bindGoodHoverDetail 是唯一编排入口，背包 / 商城 / 商店三处共用
 * D. 接线：Game @property + import + start 注入；Game.scene uuid == 本体 prefab meta
 * E. 反证：契约键写错必须拿不到东西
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
  const cardSource = read("assets/ui/components/dialogs/NpcShopCard.ts");
  const dialogSource = read("assets/ui/components/dialogs/NpcShopDialog.ts");
  const dlgObjs = readJson("assets/ui/prefabs/dialogs/NpcShopDialog.prefab");
  const cardObjs = readJson("assets/ui/prefabs/dialogs/NpcShopCard.prefab");
  const rowObjs = readJson("assets/ui/prefabs/dialogs/NpcShopCardRow.prefab");
  const cardMeta = readJson("assets/ui/prefabs/dialogs/NpcShopCard.prefab.meta");
  const rowMeta = readJson("assets/ui/prefabs/dialogs/NpcShopCardRow.prefab.meta");
  const dlgMeta = readJson("assets/ui/prefabs/dialogs/NpcShopDialog.prefab.meta");

  //#region 契约（configs 是单一真相）
  const dlgContract = contractOf(economyConfig, "npcShopDialogPrefab").nodes;
  const cardContract = contractOf(economyConfig, "npcShopCardPrefab").nodes;
  check("本体契约节点齐 4 个", Object.keys(dlgContract).length === 4, JSON.stringify(dlgContract));
  check("卡片契约节点齐 3 个（图标 / 名称 / 价格，无购买按钮 —— 点整卡买）", Object.keys(cardContract).length === 3, JSON.stringify(cardContract));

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

  //#region A2. NpcShopCard.prefab 结构
  for (const err of structureErrors(cardObjs, "NpcShopCard")) check(`NpcShopCard 结构：${err}`, false);
  const cardRoot = cardObjs.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  check("NpcShopCard 根名与文件名一致", cardRoot._name === "NpcShopCard");
  for (const [key, nodeName] of Object.entries(cardContract)) {
    check(`NpcShopCard 契约节点 ${key} 在位`, cardObjs.some((o) => o && o.__type__ === "cc.Node" && o._name === nodeName), nodeName);
  }
  const cardSize = contentSizeOf(cardObjs, cardRoot);
  check("NpcShopCard 卡尺寸 == configs.card.size",
    cardSize?.width === num(cfgSize, /card: \{[^]*?size: new Size\((\d+),/, "card.w") && cardSize?.height === num(cfgSize, /card: \{[^]*?size: new Size\(\d+, (\d+)\)/, "card.h"),
    JSON.stringify(cardSize));
  check("NpcShopCard 没有购买按钮（#1825：点整卡买）", !cardObjs.some((o) => o && typeof o.__type__ === "string" && o.__type__.includes("ToneButton")));
  // 样板文案 / 图标帧烘在卡 prefab 里（所见即所得，#1810）
  const cardOverrides = cardObjs.filter((o) => o && o.__type__ === "cc.PrefabInstance")
    .flatMap((inst) => overridesOf(cardObjs, inst));
  const sampleCfg = cfgSize.match(/sample: \{ name: "([^"]*)", price: "([^"]*)" \}/);
  check("卡 prefab 样板名称已烘（TextLabel 实例 override）", cardOverrides.some((ov) => ov.path === "_string" && ov.value === sampleCfg?.[1]), sampleCfg?.[1] ?? "?");
  check("卡 prefab 样板价格已烘", cardOverrides.some((ov) => ov.path === "_string" && ov.value === sampleCfg?.[2]), sampleCfg?.[2] ?? "?");
  const frameOv = cardOverrides.find((ov) => ov.path === "_spriteFrame");
  check("卡 prefab 图标帧已烘进实例（编辑器可见示意）", typeof frameOv?.value?.__uuid__ === "string");
  check("icon uuid 带 @f9941（cc.SpriteFrame 子资源）", frameOv?.value?.__uuid__?.includes("@f9941") ?? false, frameOv?.value?.__uuid__ ?? "?");

  //#endregion

  //#region A3. NpcShopCardRow.prefab 结构（纯布局容器 + 4 个卡槽实例）
  for (const err of structureErrors(rowObjs, "NpcShopCardRow")) check(`NpcShopCardRow 结构：${err}`, false);
  const rowRoot = rowObjs.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  check("NpcShopCardRow 根名与文件名一致", rowRoot._name === "NpcShopCardRow");
  const rowSize = contentSizeOf(rowObjs, rowRoot);
  check("NpcShopCardRow 行尺寸 == configs.cardRow.size",
    rowSize?.width === num(cfgSize, /cardRow: \{ name: "[^"]*", size: new Size\((\d+),/, "cardRow.w") && rowSize?.height === num(cfgSize, /cardRow: \{ name: "[^"]*", size: new Size\(\d+, (\d+)\)/, "cardRow.h"),
    JSON.stringify(rowSize));
  const rowLayout = (rowRoot._components ?? []).map((r) => rowObjs[r.__id__]).find((c) => c.__type__ === "cc.Layout");
  check("卡行 Layout 是横排（type=1）", rowLayout?._layoutType === 1, String(rowLayout?._layoutType));
  check("卡行 Layout 间距 == configs.cardRow.gap", rowLayout?._spacingX === num(cfgSize, /cardRow: \{ name: "[^"]*", size: new Size\(\d+, \d+\), gap: (\d+)/, "cardRow.gap"), String(rowLayout?._spacingX));
  check("卡行 Layout 不撑尺寸（槽位摆位静态烘死）", rowLayout?._resizeMode === 0, String(rowLayout?._resizeMode));
  // 卡槽实例：stub 节点的 PrefabInfo.asset 指卡 prefab，PrefabInstance 上有静态摆位
  const slotStubs = rowObjs.filter((o) => {
    if (!o || o.__type__ !== "cc.Node" || !o._prefab) return false;
    const info = rowObjs[o._prefab.__id__];
    return !!info.instance;
  });
  check(`卡行烘了 configs.card.columns 个卡槽`, slotStubs.length === num(cfgSize, /columns: (\d+)/, "card.columns"), `实际 ${slotStubs.length}`);
  check("卡槽实例引用的是 NpcShopCard.prefab",
    slotStubs.every((stub) => rowObjs[stub._prefab.__id__].asset.__uuid__ === cardMeta.uuid),
    slotStubs.map((s) => rowObjs[s._prefab.__id__].asset.__uuid__).join(","));
  slotStubs.forEach((stub, i) => {
    const info = rowObjs[stub._prefab.__id__];
    const inst = rowObjs[info.instance.__id__];
    const lpos = overridesOf(rowObjs, inst).find((ov) => ov.path === "_lpos");
    check(`卡槽 ${i}（${stub._name}）有静态摆位 override（编辑器不跑 Layout）`, !!lpos && lpos.value?.x === (-(556 / 2 - 65) + i * 142), JSON.stringify(lpos?.value));
  });
  const rowCompCount = rowObjs.filter((o) => o && typeof o.__type__ === "string" && o.__type__.startsWith("ui/components")).length;
  check("卡行是纯布局件（无脚本组件）", rowCompCount === 0, `发现 ${rowCompCount} 个脚本组件`);

  //#endregion

  //#region B. 样板卡行
  if (scroll.error) {
    check("滚动三件套完整（样板行断言跳过）", false, scroll.error);
  } else {
    const sample = sampleStubOf(dlgObjs, scroll.contentId);
    check("滚动框里恰好一枚卡行实例", sample.count === 1, `实际 ${sample.count} 个`);
    check("样板卡行 _name == npc_shop_card_row_sample", sample.name === "npc_shop_card_row_sample", String(sample.name));
    check("样板卡行是干净占位节点（无 _children/_components，#1667 判据 1）",
      !("_children" in (sample.stub ?? {})) && !("_components" in (sample.stub ?? {})));
    const instOverrides = overridesOf(dlgObjs, sample.inst);
    // `_name` 不算内容 override：它是**运行时真名**（实例展开后不带它就会退回目标 prefab 的根名），
    // 与「卡与文案烘在行 / 卡 prefab 里」不冲突 —— 这里只盯摆位之外的字段。
    const contentOverrides = instOverrides.filter((ov) => ov.path !== "_name");
    check("样板卡行只有摆位 override（卡与文案烘在行 / 卡 prefab 里，#1825）",
      contentOverrides.length === 1 && contentOverrides[0].path === "_lpos", JSON.stringify(instOverrides.map((ov) => ov.path)));
  }

  //#endregion

  //#region C. 组件
  const bodyComp = compOf(dlgObjs, "ui/components/dialogs/NpcShopBody.ts.meta");
  check("NpcShopBody 组件挂在本体根上", !!bodyComp);
  const bodyKeys = ["bindGoldNode", "listNode", "listContentNode", "emptyTipNode"];
  const bodyMissing = unboundPropsOf(bodyComp, bodyKeys);
  check("NpcShopBody @property 全绑（节点引用）", bodyMissing.length === 0, bodyMissing.join(" / "));
  check("NpcShopBody.cardRowPrefab 绑的是 NpcShopCardRow.prefab.meta", bodyComp?.cardRowPrefab?.__uuid__ === rowMeta.uuid,
    `component=${bodyComp?.cardRowPrefab?.__uuid__} meta=${rowMeta.uuid}`);
  check("NpcShopBody.cardRowPrefab 期望类型 cc.Prefab", bodyComp?.cardRowPrefab?.__expectedType__ === "cc.Prefab");

  const cardComp = compOf(cardObjs, "ui/components/dialogs/NpcShopCard.ts.meta");
  check("NpcShopCard 组件挂在卡根上", !!cardComp);
  const cardKeys = ["iconSlotNode", "nameNode", "priceNode"];
  const cardMissing = unboundPropsOf(cardComp, cardKeys);
  check("NpcShopCard @property 全绑（节点引用）", cardMissing.length === 0, cardMissing.join(" / "));

  // 悬停详情封装（#1825）：编排唯一入口，背包 / 商城 / 商店三处共用
  const builderSource = read("assets/ui/helpers/parts/dialog-builder.ts");
  check("dialog-builder：导出 bindGoodHoverDetail（悬停编排封装，#1825）", /export function bindGoodHoverDetail\(/.test(builderSource));
  check("bindGoodHoverDetail：MOUSE_ENTER / MOUSE_LEAVE / NODE_DESTROYED 三件套齐",
    /MOUSE_ENTER/.test(builderSource) && /MOUSE_LEAVE/.test(builderSource) && /NODE_DESTROYED/.test(builderSource));
  check("bindGoodHoverDetail：登记按压起点（trackUiPress）", /trackUiPress\(anchor\)/.test(builderSource));
  const itemParts = read("assets/ui/helpers/parts/item-parts.ts");
  check("背包格：悬停走封装（不再内联编排）", /bindGoodHoverDetail\(sprite, good/.test(itemParts) && !/createGoodDetailDialog\(good, cell/.test(itemParts));
  const mallSource = read("assets/ui/components/dialogs/MallDialog.ts");
  check("商城卡：悬停走封装（不再内联编排）", /bindGoodHoverDetail\(anchor, good\)/.test(mallSource));
  check("商店卡：悬停走封装", /bindGoodHoverDetail\(this\.iconSlotNode!, data\.good\)/.test(cardSource));
  check("商店卡：点整卡购买（TOUCH_END + 声音 + 命中拦截）",
    /Node\.EventType\.TOUCH_END, data\.onBuy/.test(cardSource) && /SoundManager\.bindClick\(this\.node\)/.test(cardSource) && /blockClickThrough\(this\.node\)/.test(cardSource));
  // 货单按 columns 分组建行、逐槽填 / 藏（#1825）
  check("NpcShopDialog：按 card.columns 分组建卡行", /index \+= layout\.card\.columns/.test(dialogSource));
  check("NpcShopDialog：卡槽逐槽 setData，超出货单的槽隐藏", /slot\.active = false/.test(dialogSource) && /card\.setData\(data\)/.test(dialogSource));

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
    ["card.columns", num(cfgSize, /columns: (\d+)/, "card.columns"), genNum(/^  columns: (\d+),/m, "L.columns")],
    ["card.size.width", num(cfgSize, /card: \{[^]*?size: new Size\((\d+),/, "card.w"), genNum(/card: \{\n    w: (\d+),/, "L.card.w")],
    ["card.size.height", num(cfgSize, /card: \{[\s\S]*?size: new Size\(\d+, (\d+)\)/, "card.h"), genNum(/card: \{\n    w: \d+,\n    h: (\d+),/, "L.card.h")],
    ["card.icon.y", num(cfgSize, /icon: \{ size: new Size\(\d+, \d+\), y: (-?\d+) \}/, "card.icon.y"), genNum(/iconY: (-?\d+),/, "L.card.iconY")],
    ["card.icon.width", num(cfgSize, /icon: \{ size: new Size\((\d+),/, "card.icon.w"), genNum(/iconW: (\d+),/, "L.card.iconW")],
    ["card.icon.height", num(cfgSize, /icon: \{ size: new Size\(\d+, (\d+)\), y:/, "card.icon.h"), genNum(/iconW: \d+,\n    iconH: (\d+),/, "L.card.iconH")],
    ["card.name.y", num(cfgSize, /name: \{ y: (-?\d+),/, "card.name.y"), genNum(/nameY: (-?\d+),/, "L.card.nameY")],
    ["card.name.width", num(cfgSize, /name: \{ y: -?\d+, width: (\d+),/, "card.name.width"), genNum(/nameW: (\d+),/, "L.card.nameW")],
    ["card.price.y", num(cfgSize, /price: \{ y: (-?\d+),/, "card.price.y"), genNum(/priceY: (-?\d+),/, "L.card.priceY")],
    ["card.price.width", num(cfgSize, /price: \{ y: -?\d+, width: (\d+),/, "card.price.width"), genNum(/priceW: (\d+),/, "L.card.priceW")],
    ["cardRow.size.width", num(cfgSize, /cardRow: \{ name: "[^"]*", size: new Size\((\d+),/, "cardRow.w"), genNum(/cardRow: \{ w: (\d+),/, "L.cardRow.w")],
    ["cardRow.size.height", num(cfgSize, /cardRow: \{ name: "[^"]*", size: new Size\(\d+, (\d+)\)/, "cardRow.h"), genNum(/cardRow: \{ w: \d+, h: (\d+),/, "L.cardRow.h")],
    ["cardRow.gap", num(cfgSize, /cardRow: \{ name: "[^"]*", size: new Size\(\d+, \d+\), gap: (\d+)/, "cardRow.gap"), genNum(/cardRow: \{ w: \d+, h: \d+, gap: (\d+)/, "L.cardRow.gap")],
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
    !cardObjs.some((o) => o && o.__type__ === "cc.Node" && o._name === "npc_shop_card_price_typo"));
  check("反证：compressUuid（prefab-builder 现成）对本体 meta 往返长度稳定", compressUuid(dlgMeta.uuid).length === 23);
  check("反证：旧行 prefab 已退役（NpcShopRow 不复存在）",
    !fs.existsSync(path.join(PROJECT_ROOT, "assets/ui/prefabs/dialogs/NpcShopRow.prefab")) &&
    !fs.existsSync(path.join(PROJECT_ROOT, "assets/ui/components/dialogs/NpcShopRow.ts")));

  //#endregion
} catch (e) {
  failures += 1;
  console.log(`  [!!] 测试异常：${e.message}\n${e.stack}`);
}

if (failures) {
  console.log(`\n[FAIL] test-npc-shop-dialog：${failures} 处失败`);
  process.exit(1);
} else {
  console.log("[OK] test-npc-shop-dialog：本体 / 卡与卡行 prefab 结构、样板行、组件绑定、几何镜像、悬停封装、接线全部通过");
}
