#!/usr/bin/env node
/**
 * 生成商城的可变长骨架 prefab：MallCard.prefab / MallTab.prefab（#2213 / #2220）
 *
 * 改前 MallDialog.ts 运行时用 Graphics + UiHelper.createLabel + createToneButton 现场拼卡片，
 * 用 createGlassPlate + createLabel 现场拼分类页签，再用 UIOpacity / Label.color 画锁定态 ——
 * prefab 里只有空容器，编辑器看到的和运行时是两套外观。
 *
 * 现在两枚 prefab 是唯一结构源：卡片两态底板 / 图标槽 / 四行文字 / 购买键、页签两态底板 /
 * 两档字色全部烘死；运行时只 instantiate + 填动态数据 + 切 active + 绑事件。
 *
 * 顺带幂等 patch MallDialog.prefab：
 * - MallBody 补 `cardGridNode` / `cardPrefab` / `tabPrefab` 引用；
 * - `mall_tabs` 加横向 Layout、`mall_list` 下加 `mall_card_grid`（Grid Layout，TS 不写坐标）；
 * - 两处各放嵌套静态样例（名字含 `_static_`，运行时 hideStaticPreview 隐藏）；
 * - 旧的内联样例组置 inactive，编辑器里只看到与运行时同款的嵌套样例。
 *
 * 用法：node client/tools/gen-mall-row-prefabs.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, TOKENS, vec3 } = require("./lib/prefab-builder.cjs");
const { addGlassPanel, addSpriteSlot } = require("./lib/lib-parts.cjs");
const patch = require("./lib/prefab-patch.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;

/** 固定 uuid：meta 与本体 prefab 的组件字段引用两处同源 */
const CARD_UUID = "813305d9-6345-42c8-af36-fa167418f1e3";
const TAB_UUID = "6a032e00-bfe2-4b97-a86a-faceacdc748c";

/** 几何快照 = MallDialog.ts 改造前的 layout.card / layout.tabs（.cjs 读不了 TS，改版面同步这里） */
const CARD = {
  width: (558 - 2 * 10) / 3,
  height: 138,
  padding: 12,
  icon: 46,
  textGap: 10,
  name: { h: 18, fontSize: T.fontSize.f13 },
  kind: { h: 13, fontSize: T.fontSize.f10 },
  stats: { x: 60, y: -6, w: 120, h: 13, fontSize: T.fontSize.f10 },
  price: { w: 120, h: 24, fontSize: T.fontSize.f12 },
  buy: { w: 56, h: 24, fontSize: T.fontSize.f12 },
};
const TAB = { w: 96, h: 32, fontSize: T.fontSize.f12, gap: 4 };

function ensureMeta(rel, content) {
  const file = path.join(ASSETS, rel);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(content, null, 2) + "\n");
}

function buildCardPrefab() {
  const b = new PrefabBuilder("MallCard");
  const root = b.group("MallCard", null, { w: CARD.width, h: CARD.height });
  const topEdge = CARD.height / 2 - CARD.padding;
  const iconX = -CARD.width / 2 + CARD.padding + CARD.icon / 2;
  const iconY = topEdge - CARD.icon / 2;
  const textX = -CARD.width / 2 + CARD.padding + CARD.icon + CARD.textGap;
  const textW = CARD.width / 2 - CARD.padding - textX;
  const nameY = topEdge - CARD.name.h / 2;
  const kindY = nameY - CARD.name.h / 2 - CARD.kind.h / 2;
  const buyY = -CARD.height / 2 + CARD.padding + CARD.buy.h / 2;

  // 两态底板：锁定态不是运行时压暗，而是 prefab 里的另一套节点
  const bg = addGlassPanel(b, root, {
    name: "mall_card_bg", w: CARD.width, h: CARD.height, radius: T.radius.r2,
    fill: T.surface[3], border: T.line[2],
  });
  const bgLocked = addGlassPanel(b, root, {
    name: "mall_card_bg_locked", w: CARD.width, h: CARD.height, radius: T.radius.r2,
    fill: T.surface[2], border: T.line[3], active: false,
  });
  const icon = addSpriteSlot(b, root, {
    name: "mall_card_icon", x: iconX, y: iconY, w: CARD.icon, h: CARD.icon, sizeMode: 3,
  });
  const name = b.text("mall_card_name", root, {
    x: textX, y: nameY, w: textW, h: CARD.name.h, anchor: [0, 0.5], hAlign: 0,
    fontSize: CARD.name.fontSize, color: T.text[1], text: "玄铁剑", overflow: 2,
  });
  const kind = b.text("mall_card_kind", root, {
    x: textX, y: kindY, w: textW, h: CARD.kind.h, anchor: [0, 0.5], hAlign: 0,
    fontSize: CARD.kind.fontSize, color: T.text[4], text: "稀有·战士", overflow: 2,
  });
  const stats = b.text("mall_card_stats", root, {
    x: -CARD.width / 2 + CARD.padding + CARD.stats.x, y: CARD.stats.y,
    w: CARD.stats.w, h: CARD.stats.h, anchor: [0, 0.5], hAlign: 0,
    fontSize: CARD.stats.fontSize, color: T.text[3], text: "今日 1/3 · 剩 5", active: false,
  });
  const price = b.text("mall_card_price", root, {
    x: -CARD.width / 2 + CARD.padding + CARD.price.w / 2, y: buyY,
    w: CARD.price.w, h: CARD.price.h, anchor: [0, 0.5], hAlign: 0,
    fontSize: CARD.price.fontSize, color: T.gold[4], text: "100 绑元",
  });
  const buy = b.toneButton("mall_card_buy", root, {
    x: CARD.width / 2 - CARD.padding - CARD.buy.w / 2, y: buyY,
    w: CARD.buy.w, h: CARD.buy.h, fontSize: CARD.buy.fontSize, text: "购买",
  });

  const ref = (id) => ({ __id__: id });
  b.custom(scriptType("ui/components/dialogs/MallCard.ts.meta"), root, {
    bgNode: ref(bg),
    bgLockedNode: ref(bgLocked),
    iconNode: ref(icon),
    nameNode: ref(name),
    kindNode: ref(kind),
    statsNode: ref(stats),
    priceNode: ref(price),
    buyNode: ref(buy.node),
  });
  const out = b.finish("ui/prefabs/dialogs");
  ensureMeta("ui/prefabs/dialogs/MallCard.prefab.meta", {
    ver: "1.1.50", importer: "prefab", imported: true, uuid: CARD_UUID,
    files: [".json"], subMetas: {}, userData: { syncNodeName: "MallCard" },
  });
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

function buildTabPrefab() {
  const b = new PrefabBuilder("MallTab");
  const root = b.group("MallTab", null, { w: TAB.w, h: TAB.h });
  const bg = addGlassPanel(b, root, {
    name: "mall_tab_bg", w: TAB.w, h: TAB.h, radius: T.radius.r2,
    fill: T.surface[2], border: T.line[2],
  });
  const bgActive = addGlassPanel(b, root, {
    name: "mall_tab_bg_active", w: TAB.w, h: TAB.h, radius: T.radius.r2,
    fill: T.surface[2], border: T.gold[2], active: false,
  });
  const label = b.text("mall_tab_label", root, {
    w: TAB.w, h: TAB.h, fontSize: TAB.fontSize, color: T.text[2], text: "分类",
  });
  const labelActive = b.text("mall_tab_label_active", root, {
    w: TAB.w, h: TAB.h, fontSize: TAB.fontSize, color: T.gold[4], text: "分类", active: false,
  });
  const ref = (id) => ({ __id__: id });
  b.custom(scriptType("ui/components/dialogs/MallTab.ts.meta"), root, {
    bgNode: ref(bg), bgActiveNode: ref(bgActive),
    labelNode: ref(label), labelActiveNode: ref(labelActive),
  });
  const out = b.finish("ui/prefabs/dialogs");
  ensureMeta("ui/prefabs/dialogs/MallTab.prefab.meta", {
    ver: "1.1.50", importer: "prefab", imported: true, uuid: TAB_UUID,
    files: [".json"], subMetas: {}, userData: { syncNodeName: "MallTab" },
  });
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

/** 幂等 patch 本体 prefab：加引用 / 容器 / Layout / 嵌套静态样例 */
function patchDialogPrefab() {
  const rel = "ui/prefabs/dialogs/MallDialog.prefab";
  const ctx = patch.load(rel);
  const { b } = ctx;
  const objs = b.objs;

  const tabs = patch.findNode(objs, "mall_tabs");
  const list = patch.findNode(objs, "mall_list");
  if (tabs < 0 || list < 0) throw new Error(`${rel}: mall_tabs / mall_list 不存在`);

  // 旧的内联样例置 inactive：编辑器打开只看到与运行时同款的嵌套样例
  for (const old of ["mall_static_tabs", "mall_static_grid"]) {
    const id = patch.findNode(objs, old);
    if (id >= 0) objs[id]._active = false;
  }

  // 页签：横向 Layout（居中），槽位固定尺寸由 MallTab.prefab 决定，TS 不写坐标
  const tabLayout = (objs[tabs]._components ?? [])
    .map((r) => objs[r.__id__])
    .find((c) => c && c.__type__ === "cc.Layout");
  if (!tabLayout) {
    const id = b.layout(tabs, { type: "horizontal", spacingX: TAB.gap });
    objs[id]._horizontalDirection = 2; // LayoutHorizontalDirection.CENTER
  }

  // 卡片网格：Grid Layout 自动排 3 列 × 2 行，运行时只 addChild
  let grid = patch.findNode(objs, "mall_card_grid");
  if (grid < 0) {
    grid = b.group("mall_card_grid", list, { w: 558, h: 287 });
    b.layout(grid, {
      type: "grid", cellWidth: CARD.width, cellHeight: CARD.height,
      spacingX: 10, spacingY: 10,
    });
  }

  // 静态样例：名字含 `_static_`，运行时 hideStaticPreview 会隐藏，编辑器打开可见
  const sampleNames = ["mall_static_card_1", "mall_static_card_2", "mall_static_card_3",
    "mall_static_card_4", "mall_static_card_5", "mall_static_card_6"];
  sampleNames.forEach((name) => {
    if (patch.hasChild(objs, grid, name)) return;
    b.instance(grid, {
      rel: "ui/prefabs/dialogs/MallCard.prefab", name,
      overrides: [
        { node: "MallCard", path: ["_name"], value: name },
        { node: "MallCard", path: ["_lpos"], value: vec3(0, 0) },
      ],
    });
  });
  const tabNames = ["mall_static_tab_1", "mall_static_tab_2", "mall_static_tab_3",
    "mall_static_tab_4", "mall_static_tab_5"];
  tabNames.forEach((name) => {
    if (patch.hasChild(objs, tabs, name)) return;
    b.instance(tabs, {
      rel: "ui/prefabs/dialogs/MallTab.prefab", name,
      overrides: [
        { node: "MallTab", path: ["_name"], value: name },
        { node: "MallTab", path: ["_lpos"], value: vec3(0, 0) },
      ],
    });
  });

  const body = objs.find((o) => o && "bindGoldNode" in o && "list" in o);
  if (!body) throw new Error(`${rel}: 找不到 MallBody 组件`);
  body.cardGridNode = { __id__: grid };
  body.cardPrefab = { __uuid__: CARD_UUID, __expectedType__: "cc.Prefab" };
  body.tabPrefab = { __uuid__: TAB_UUID, __expectedType__: "cc.Prefab" };

  const r = patch.commit(ctx);
  console.log(`patch ${rel} nodes=${r.nodes} comps=${r.comps}（幂等）`);
}

buildCardPrefab();
buildTabPrefab();
patchDialogPrefab();
