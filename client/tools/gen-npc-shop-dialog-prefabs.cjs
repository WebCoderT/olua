#!/usr/bin/env node
/**
 * NPC 商店窗 prefab 生成器（#1820 设计稿）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `NpcShopRow.prefab`（556×48 商品行：玻璃底板 + 图标槽 + 名称 / 价格 + 购买按钮）
 * - `NpcShopDialog.prefab`（600×480 本体：真壳 + 余额胶囊 + 商品滚动列表（一枚样板行）
 *   + 空态提示）
 *
 * 两份都是**壳内本体**（外壳运行时 `GameUiHelper.createDialog` 建；prefab 里那枚
 * `addNestedShell` 真壳只管编辑器所见，#1717）。没有 `editor_preview`（#1689）。
 *
 * ## 什么进了 prefab、什么没进
 *
 * | 进了 | 理由 |
 * | --- | --- |
 * | 余额胶囊（金点 + 文字） | 数量固定，几何全由 configs 定 |
 * | 滚动列表视口 + 内容容器 | 纯布局容器（Mask + ScrollView + Layout），不画像素 |
 * | 空态提示 | 数量固定，默认隐藏 |
 * | 商品行样板一枚 | #1667：滚动框里恰好一枚行实例当编辑器示意 |
 *
 * | 没进 | 理由 |
 * | --- | --- |
 * | 其余商品行 | 行数随货单变（`NpcShopDialog.setGoods` 按 `rowPrefab` 整批重建） |
 *
 * 几何与配色的唯一来源是 configs（`configs/layout/dialogs/economy.ts` 的
 * `npcShopDialogLayout` + `tokens.ts`），下面的 L 是它的**镜像** ——
 * 守点 `test-npc-shop-dialog.cjs` 逐 key 比对，改 configs 先改这里。
 *
 * 用法：node client/tools/gen-npc-shop-dialog-prefabs.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, TOKENS, vec3, prefabFileIds, metaOf, addNestedShell } = require("./lib/prefab-builder.cjs");
const { addGlassPanel, addCircle, addSpriteSlot } = require("./lib/lib-parts.cjs");

const T = TOKENS;
const ASSETS = path.resolve(__dirname, "../assets");
const ROW_REL = "ui/prefabs/dialogs/NpcShopRow.prefab";

/** `npcShopDialogLayout` 的镜像（守点逐 key 比对 economy.ts，改 configs 先改这里） */
const L = {
  W: 600,
  H: 480,
  balance: { x: 188, y: 186, w: 200, h: 30, fontSize: 12, dot: 10, dotX: -84, labelX: 10, labelWidth: 166 },
  list: { x: 0, y: 6, w: 556, h: 290, gap: 6 },
  empty: { x: 0, y: 6, w: 300, h: 20, fontSize: 12 },
  row: {
    w: 556,
    h: 48,
    iconW: 40,
    iconH: 40,
    iconX: -242,
    nameX: -80,
    nameW: 260,
    nameFontSize: 13,
    priceX: 134,
    priceW: 120,
    priceFontSize: 12,
    buyX: 234,
    buyW: 56,
    buyH: 24,
    buyFontSize: 12,
  },
};

/**
 * 样板行的示意货（编辑器示意，运行时按货单重建）
 *
 * 取快照里真实的药品（`drugs` 表 `drug_hp_1`：金创药（小）），价格是设计示意值 ——
 * 真实定价来自货单数据（npc_shops 表，后续 issue）。
 */
const ROW_SAMPLE = {
  /** 图标 resources 相对路径（`drugs.icon`） */
  icon: "item/consumable/drugs/drug-hp-1",
  /** `drugs.label` */
  name: "金创药（小）",
  /** 设计示意值 */
  price: "50",
};

/** 图片 spriteFrame 引用（`<png uuid>@f9941`，uuid 现读 .meta —— 手抄迟早漂） */
function spriteFrameOf(imageRel) {
  const uuid = metaOf(`resources/${imageRel}.png.meta`).uuid;
  if (!uuid) throw new Error(`resources/${imageRel}.png.meta 里没有 uuid`);
  return { __uuid__: `${uuid}@f9941`, __expectedType__: "cc.SpriteFrame" };
}

//#region NpcShopRow（configs/layout/dialogs/economy.ts 的 npcShopDialogLayout.row）

function buildNpcShopRow() {
  const b = new PrefabBuilder("NpcShopRow");
  const root = b.node("NpcShopRow", null, {});
  b.ui(root, L.row.w, L.row.h);

  // 底板（lib/GlassPanel 实例，先挂 = 垫底；暗底 + 发丝线，与余额胶囊同一条线）
  addGlassPanel(b, root, {
    name: "npc_shop_row_plate",
    x: 0,
    y: 0,
    w: L.row.w,
    h: L.row.h,
    radius: T.radius.r2,
    border: T.line[2],
    fill: T.surface.scrim,
  });
  // 图标槽（lib/SpriteSlot 实例：空 Sprite + 样板帧示意；运行时 setsetData 按货单填帧）
  const icon = addSpriteSlot(b, root, {
    name: "npc_shop_row_icon",
    x: L.row.iconX,
    y: 0,
    w: L.row.iconW,
    h: L.row.iconH,
    frame: spriteFrameOf(ROW_SAMPLE.icon),
  });
  // 名称（左对齐）与价格（金色右对齐）—— 文字是 TextLabel 实例，#1676
  const name = b.text("npc_shop_row_name", root, {
    x: L.row.nameX,
    y: 0,
    w: L.row.nameW,
    h: 18,
    text: ROW_SAMPLE.name,
    fontSize: L.row.nameFontSize,
    color: T.text[1],
    hAlign: 0,
  });
  const price = b.text("npc_shop_row_price", root, {
    x: L.row.priceX,
    y: 0,
    w: L.row.priceW,
    h: 16,
    text: ROW_SAMPLE.price,
    fontSize: L.row.priceFontSize,
    color: T.gold[4],
    hAlign: 2,
  });
  // 购买按钮（#1681：实底金 —— 「要花元宝」的语义色）
  const buy = b.toneButton("npc_shop_row_buy", root, {
    x: L.row.buyX,
    y: 0,
    w: L.row.buyW,
    h: L.row.buyH,
    text: "购 买",
    fontSize: L.row.buyFontSize,
    tone: "solidGold",
  });

  b.custom(scriptType("ui/components/dialogs/NpcShopRow.ts.meta"), root, {
    iconSlotNode: { __id__: icon },
    nameNode: { __id__: name },
    priceNode: { __id__: price },
    buyButtonNode: { __id__: buy.node },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

//#region NpcShopDialog（configs/layout/dialogs/economy.ts 的 npcShopDialogLayout）

function buildNpcShopDialog() {
  // 行 prefab 必须已在盘上（prefabFileIds 读它的 fileId 与 uuid）—— 先生成行
  if (!fs.existsSync(path.join(ASSETS, ROW_REL))) throw new Error(`${ROW_REL} 不存在：先生成行 prefab`);

  const b = new PrefabBuilder("NpcShopDialog");
  const root = b.node("NpcShopDialog", null, {});
  b.ui(root, L.W, L.H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: L.W, height: L.H, title: "商店", eyebrow: "NPC SHOP" });

  // ① 绑定元宝余额胶囊（与商城同款：GlassPanel + mountedChildren 挂金点与文字）
  const balance = addGlassPanel(b, root, {
    name: "npc_shop_balance",
    x: L.balance.x,
    y: L.balance.y,
    w: L.balance.w,
    h: L.balance.h,
    radius: L.balance.h / 2,
    border: T.line[2],
    fill: T.surface.scrim,
  });
  let bindGold;
  b.mountChildren(balance, () => {
    addCircle(b, balance, { name: "npc_shop_balance_dot", x: L.balance.dotX, y: 0, w: L.balance.dot, h: L.balance.dot, fill: T.gold[3] });
    bindGold = b.text("npc_shop_bind_gold", balance, {
      x: L.balance.labelX,
      y: 0,
      w: L.balance.labelWidth,
      h: L.balance.h,
      text: "绑定元宝 0",
      fontSize: L.balance.fontSize,
      color: T.gold[4],
      hAlign: 0,
    });
  });

  // ② 商品滚动列表（MailDialog 同款：视口 + 顶对齐内容容器 —— 纯布局容器豁免，
  //    行运行时挂 content；滚动框里放一枚行 prefab 实例当编辑器样板，#1667）
  const scroll = b.group("npc_shop_list", root, { x: L.list.x, y: L.list.y, w: L.list.w, h: L.list.h });
  const content = b.group("npc_shop_list_content", scroll, { x: 0, y: L.list.h / 2, w: L.list.w, h: 0, anchor: [0.5, 1] });
  b.layout(content, { type: "vertical", spacingY: L.list.gap, resizeMode: 1 });
  b.scrollView(scroll, content);
  // 样板行：文案打进 NpcShopRow 内部（多段 localID：行根 → 行内文字，#1795 跨层 override）
  const rowIds = prefabFileIds(ROW_REL);
  b.instance(content, {
    rel: ROW_REL,
    name: "npc_shop_row_sample",
    overrides: [
      { node: "NpcShopRow", path: ["_lpos"], value: vec3(0, -L.row.h / 2, 0) },
      { localID: [rowIds.nodes.NpcShopRow, rowIds.nodes.npc_shop_row_name], path: ["_string"], value: ROW_SAMPLE.name },
      { localID: [rowIds.nodes.NpcShopRow, rowIds.nodes.npc_shop_row_price], path: ["_string"], value: ROW_SAMPLE.price },
    ],
  });

  // ③ 空态提示（默认隐藏：setGoods 按货单是否有货切）
  const emptyTip = b.text("npc_shop_empty_tip", root, {
    x: L.empty.x,
    y: L.empty.y,
    w: L.empty.w,
    h: L.empty.h,
    text: "暂无商品，请稍后再来",
    fontSize: L.empty.fontSize,
    color: T.text[3],
    active: false,
  });

  b.custom(scriptType("ui/components/dialogs/NpcShopBody.ts.meta"), root, {
    bindGoldNode: { __id__: bindGold },
    listNode: { __id__: scroll },
    listContentNode: { __id__: content },
    emptyTipNode: { __id__: emptyTip },
    rowPrefab: { __uuid__: rowIds.uuid, __expectedType__: "cc.Prefab" },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

const written = [buildNpcShopRow(), buildNpcShopDialog()];
written.forEach((r) => console.log(`${r.path}  节点 ${r.nodes} / 组件 ${r.components} / objects ${r.objects}`));
