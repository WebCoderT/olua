#!/usr/bin/env node
/**
 * NPC 商店窗 prefab 生成器（#1820 设计稿，#1825 卡片化）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `NpcShopCard.prefab`（130×112 商品卡：玻璃底板 + 图标槽 + 名称 / 价格，
 *   竖排三行 —— 图标悬停出物品详情、点整卡购买）
 * - `NpcShopCardRow.prefab`（556×112 卡片行：纯布局横排容器 + 4 个卡槽实例 ——
 *   槽位所见即所得，运行时逐槽填数据、超出货单的槽隐藏）
 * - `NpcShopDialog.prefab`（600×460 本体：真壳 + 余额胶囊 + 商品滚动列表（一枚
 *   样板卡行）+ 空态提示）
 *
 * 三份都是**壳内本体**形态（外壳运行时 `GameUiHelper.createDialog` 建；prefab 里
 * 那枚 `addNestedShell` 真壳只管编辑器所见，#1717）。没有 `editor_preview`（#1689）。
 *
 * ## 什么进了 prefab、什么没进
 *
 * | 进了 | 理由 |
 * | --- | --- |
 * | 余额胶囊（金点 + 文字） | 数量固定，几何全由 configs 定 |
 * | 滚动列表视口 + 内容容器 | 纯布局容器（Mask + ScrollView + Layout），不画像素 |
 * | 空态提示 | 数量固定，默认隐藏 |
 * | 样板卡行一枚（内含 4 卡槽） | #1667：滚动框里恰好一枚行实例当编辑器示意 |
 *
 * | 没进 | 理由 |
 * | --- | --- |
 * | 其余卡片行 | 行数随货单变（`NpcShopDialog.setGoods` 按 `cardRowPrefab` 整批重建） |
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
const CARD_REL = "ui/prefabs/dialogs/NpcShopCard.prefab";
const ROW_REL = "ui/prefabs/dialogs/NpcShopCardRow.prefab";

/** `npcShopDialogLayout` 的镜像（守点逐 key 比对 economy.ts，改 configs 先改这里） */
const L = {
  W: 600,
  H: 460,
  balance: { x: 188, y: 156, w: 200, h: 30, fontSize: 12, dot: 10, dotX: -84, labelX: 10, labelWidth: 166 },
  list: { x: 0, y: -21, w: 558, h: 318, gap: 6 },
  empty: { x: 0, y: -21, w: 300, h: 20, fontSize: 12 },
  columns: 4,
  card: {
    w: 130,
    h: 112,
    iconW: 56,
    iconH: 56,
    iconY: 18,
    nameY: -24,
    nameW: 114,
    nameFontSize: 13,
    priceY: -42,
    priceW: 114,
    priceFontSize: 12,
  },
  cardRow: { w: 556, h: 112, gap: 12 },
};

/** 行内第 i 个卡槽的中心 x（横排 Layout 的静态摆位，编辑器不跑 Layout、按它所见即所得） */
function slotX(i) {
  return -(L.cardRow.w / 2 - L.card.w / 2) + i * (L.card.w + L.cardRow.gap);
}

/**
 * 样板卡的示意货（编辑器示意，运行时按货单重建）
 *
 * 取快照里真实的药品（`drugs` 表 `drug_hp_1`：金创药（小）），价格是设计示意值 ——
 * 真实定价来自货单数据（npc_shops 表，后续 issue）。
 */
const CARD_SAMPLE = {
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

//#region NpcShopCard（configs/layout/dialogs/economy.ts 的 npcShopDialogLayout.card）

function buildNpcShopCard() {
  const b = new PrefabBuilder("NpcShopCard");
  const root = b.node("NpcShopCard", null, {});
  b.ui(root, L.card.w, L.card.h);

  // 底板（lib/GlassPanel 实例，先挂 = 垫底；暗底 + 发丝线，与余额胶囊同一条线）
  addGlassPanel(b, root, {
    name: "npc_shop_card_plate",
    x: 0,
    y: 0,
    w: L.card.w,
    h: L.card.h,
    radius: T.radius.r2,
    border: T.line[2],
    fill: T.surface.scrim,
  });
  // 图标槽（lib/SpriteSlot 实例：空 Sprite + 样板帧示意；运行时按 good.icon 填帧，
  // 同时是悬停详情的锚点 —— #1825 与背包格同一套详情零件）
  const icon = addSpriteSlot(b, root, {
    name: "npc_shop_card_icon",
    x: 0,
    y: L.card.iconY,
    w: L.card.iconW,
    h: L.card.iconH,
    frame: spriteFrameOf(CARD_SAMPLE.icon),
  });
  // 名称与价格（居中）—— 文字是 TextLabel 实例，#1676
  const name = b.text("npc_shop_card_name", root, {
    x: 0,
    y: L.card.nameY,
    w: L.card.nameW,
    h: 16,
    text: CARD_SAMPLE.name,
    fontSize: L.card.nameFontSize,
    color: T.text[1],
    hAlign: 1,
  });
  const price = b.text("npc_shop_card_price", root, {
    x: 0,
    y: L.card.priceY,
    w: L.card.priceW,
    h: 14,
    text: CARD_SAMPLE.price,
    fontSize: L.card.priceFontSize,
    color: T.gold[4],
    hAlign: 1,
  });

  b.custom(scriptType("ui/components/dialogs/NpcShopCard.ts.meta"), root, {
    iconSlotNode: { __id__: icon },
    nameNode: { __id__: name },
    priceNode: { __id__: price },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

//#region NpcShopCardRow（economy.ts 的 npcShopDialogLayout.cardRow）

/** 卡片行容器：纯布局横排（只有 UITransform + Layout，不画像素、无组件），槽位烘死 4 枚 */
function buildNpcShopCardRow() {
  if (!fs.existsSync(path.join(ASSETS, CARD_REL))) throw new Error(`${CARD_REL} 不存在：先生成卡片 prefab`);
  const b = new PrefabBuilder("NpcShopCardRow");
  const root = b.node("NpcShopCardRow", null, {});
  b.ui(root, L.cardRow.w, L.cardRow.h);
  b.layout(root, { type: "horizontal", spacingX: L.cardRow.gap, resizeMode: 0 });
  const cardIds = prefabFileIds(CARD_REL);
  for (let i = 0; i < L.columns; i++) {
    b.instance(root, {
      rel: CARD_REL,
      name: `npc_shop_card_slot_${i}`,
      overrides: [{ node: "NpcShopCard", path: ["_lpos"], value: vec3(slotX(i), 0, 0) }],
    });
  }
  return b.finish("ui/prefabs/dialogs");
}

//#endregion

//#region NpcShopDialog（configs/layout/dialogs/economy.ts 的 npcShopDialogLayout）

function buildNpcShopDialog() {
  // 行 prefab 必须已在盘上（prefabFileIds 读它的 fileId 与 uuid）—— 先生成行
  if (!fs.existsSync(path.join(ASSETS, ROW_REL))) throw new Error(`${ROW_REL} 不存在：先生成卡片行 prefab`);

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
  //    行运行时挂 content；滚动框里放一枚卡片行 prefab 实例当编辑器样板，#1667）
  const scroll = b.group("npc_shop_list", root, { x: L.list.x, y: L.list.y, w: L.list.w, h: L.list.h });
  const content = b.group("npc_shop_list_content", scroll, { x: 0, y: L.list.h / 2, w: L.list.w, h: 0, anchor: [0.5, 1] });
  b.layout(content, { type: "vertical", spacingY: L.list.gap, resizeMode: 1 });
  b.scrollView(scroll, content);
  // 样板卡行：卡槽与文案都烘在 NpcShopCardRow / NpcShopCard 里，这里只摆位（#1825）
  const rowIds = prefabFileIds(ROW_REL);
  b.instance(content, {
    rel: ROW_REL,
    name: "npc_shop_card_row_sample",
    overrides: [{ node: "NpcShopCardRow", path: ["_lpos"], value: vec3(0, -L.cardRow.h / 2, 0) }],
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
    cardRowPrefab: { __uuid__: rowIds.uuid, __expectedType__: "cc.Prefab" },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

const written = [buildNpcShopCard(), buildNpcShopCardRow(), buildNpcShopDialog()];
written.forEach((r) => console.log(`${r.path}  节点 ${r.nodes} / 组件 ${r.components} / objects ${r.objects}`));
