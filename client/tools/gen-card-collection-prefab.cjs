#!/usr/bin/env node
/**
 * 生成卡片收集窗的两份 prefab（唯一结构源）
 *
 * - `CardCollectionCard.prefab`：单张卡片（卡面 / 名称 / 星级 / 三种状态），独立可复用
 * - `CardCollectionDialog.prefab`：内嵌标准壳 + 页签 + 10 枚卡片实例 + 翻页条
 *
 * 版式与固定文案全在 prefab。TS 只做分类 / 翻页 / 填动态数据，不建任何 UI。
 *
 * 用法：node client/tools/gen-card-collection-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, TOKENS, color, size, vec3 } = require("./lib/prefab-builder.cjs");
const { addTabsAnchor } = require("./lib/tab-bar-part.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;
const DIALOG_UUID = "2d7cfe3c-d2c8-4d76-ad8b-961949609418";
const CARD_UUID = "d6d7f894-0c62-4152-b441-8ef6ab15e36e";
const CARD_REL = "ui/prefabs/dialogs/CardCollectionCard.prefab";
const CATEGORY_KEYS = ["all", "common", "rare", "legend", "collectible", "special"];
const CATEGORY_TEXTS = ["全部", "普通", "稀有", "传说", "珍藏", "特殊"];
/** 卡片槽 = 素材真实比例 150:186（130 × 161.2），卡面直接铺满整格 */
const SLOT = { w: 130, h: 161, gapX: 138, gapY: 174, topY: 110 };

function ensureMeta(file, uuid) {
  if (fs.existsSync(file)) return;
  fs.writeFileSync(file, JSON.stringify({
    ver: "1.1.50",
    importer: "prefab",
    imported: true,
    uuid,
    files: [".json"],
    subMetas: {},
    userData: { syncNodeName: true },
  }, null, 2) + "\n");
}

function buildCardPrefab() {
  const b = new PrefabBuilder("CardCollectionCard");
  const root = b.group("CardCollectionCard", null, { w: SLOT.w, h: SLOT.h });
  b.glassPanel("card_slot_bg", root, {
    w: SLOT.w, h: SLOT.h, fill: T.surface[2], border: T.line[2], radius: T.radius.r2,
  });
  // 卡面本体就是整张卡的背景，铺满卡片区域；文字全叠在卡面底部
  const image = b.instance(root, {
    rel: "ui/prefabs/lib/SpriteSlot.prefab",
    name: "card_image",
    overrides: [
      { node: "SpriteSlot", path: ["_lpos"], value: vec3(0, 0, 0) },
      { node: "SpriteSlot", path: ["_contentSize"], value: size(SLOT.w, SLOT.h) },
    ],
  });
  b.fillRect("card_bottom_scrim", root, {
    x: 0, y: -58, w: SLOT.w, h: 48, fill: color(0, 0, 0, 160),
  });
  const name = b.text("card_name", root, {
    x: 0, y: -38, w: 118, h: 16, text: "", fontSize: T.fontSize.f12, color: T.text[1], hAlign: 1,
  });
  const level = b.text("card_level", root, {
    x: 0, y: -55, w: 118, h: 14, text: "", fontSize: T.fontSize.f11, color: T.gold[3], hAlign: 1,
  });
  // 进度「0/1」是一个完整节点，文案由 TS 写；prefabs 里不放「升级」前缀或静态分母
  const upgradeCurrent = b.text("card_upgrade_current", root, {
    x: 0, y: -71, w: 118, h: 12, text: "0/1", fontSize: T.fontSize.f11, color: T.text[2], hAlign: 1,
  });

  b.custom(scriptType("ui/components/dialogs/CardCollectionCard.ts.meta"), root, {
    imageNode: { __id__: image },
    nameNode: { __id__: name },
    levelNode: { __id__: level },
    upgradeCurrentNode: { __id__: upgradeCurrent },
  });
  b.finish("ui/prefabs/dialogs");
  ensureMeta(path.join(ASSETS, "ui/prefabs/dialogs/CardCollectionCard.prefab.meta"), CARD_UUID);
  console.log("CardCollectionCard.prefab generated");
}

function buildDialogPrefab() {
  const b = new PrefabBuilder("CardCollectionDialog");
  const root = b.group("CardCollectionDialog", null, { w: 760, h: 560 });

  // 公共部分：唯一壳，标题 / 尺寸烘在壳实例 override
  b.instance(root, {
    rel: "ui/prefabs/dialogs/DialogFrame.prefab",
    name: "dialog_frame",
    index: 0,
    overrides: [
      { node: "DialogFrame", path: ["_contentSize"], value: size(760, 560) },
      { node: "Title", path: ["_string"], value: "卡片收集" },
    ],
  });

  const summary = [
    ["card_summary_owned_prefix", "已收集", -74, 46],
    ["card_summary_collected", "0", -30, 28],
    ["card_summary_divider", "/", -12, 12],
    ["card_summary_total", "0", 14, 34],
  ];
  summary.forEach(([name, text, x, w]) => b.text(name, root, {
    x, y: 178, w, h: 20, text, fontSize: T.fontSize.f12, color: T.text[3], hAlign: 1,
  }));

  const anchor = addTabsAnchor(b, root, {
    name: "card_collection_tabs", x: 0, y: 218,
    itemWidth: 96, itemHeight: 32, gap: 8, fontSize: T.fontSize.f12,
    texts: CATEGORY_TEXTS,
  });
  const stripId = b.objs[anchor]._components.map((r) => r.__id__)
    .find((id) => b.objs[id]?.__type__ === scriptType("ui/components/dialogs/TabStrip.ts.meta"));
  if (stripId == null) throw new Error("TabStrip component missing on card_collection_tabs");
  b.objs[stripId].keys = CATEGORY_KEYS.slice();

  // 固定 10 枚卡片：全部是 CardCollectionCard.prefab 的静态嵌套实例
  const slots = [];
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 5; col++) {
      const i = row * 5 + col;
      slots.push(b.instance(root, {
        rel: CARD_REL,
        name: `card_slot_${i + 1}`,
        overrides: [
          { node: "CardCollectionCard", path: ["_name"], value: `card_slot_${i + 1}` },
          {
            node: "CardCollectionCard",
            path: ["_lpos"],
            value: vec3(-2.5 * SLOT.gapX + col * SLOT.gapX, SLOT.topY - row * SLOT.gapY, 0),
          },
        ],
      }));
    }
  }

  b.toneButton("card_prev_page", root, { x: -120, y: -242, w: 90, h: 32, text: "上一页", fontSize: T.fontSize.f12 });
  b.text("card_page_current", root, { x: -4, y: -242, w: 24, h: 20, text: "1", fontSize: T.fontSize.f12, color: T.text[2], hAlign: 1 });
  b.text("card_page_divider", root, { x: 14, y: -242, w: 12, h: 20, text: "/", fontSize: T.fontSize.f12, color: T.text[4], hAlign: 1 });
  b.text("card_page_total", root, { x: 36, y: -242, w: 28, h: 20, text: "1", fontSize: T.fontSize.f12, color: T.text[3], hAlign: 1 });
  b.toneButton("card_next_page", root, { x: 120, y: -242, w: 90, h: 32, text: "下一页", fontSize: T.fontSize.f12 });

  const childNode = (name) => b.objs[root]._children.map((r) => r.__id__).find((id) => b.objs[id]?._name === name);
  b.custom(scriptType("ui/components/dialogs/CardCollectionBody.ts.meta"), root, {
    tabBarNode: { __id__: anchor },
    summaryCollectedNode: { __id__: childNode("card_summary_collected") },
    summaryTotalNode: { __id__: childNode("card_summary_total") },
    slots: slots.map((id) => ({ __id__: id })),
    prevButtonNode: { __id__: childNode("card_prev_page") },
    nextButtonNode: { __id__: childNode("card_next_page") },
    pageCurrentNode: { __id__: childNode("card_page_current") },
    pageTotalNode: { __id__: childNode("card_page_total") },
  });

  b.finish("ui/prefabs/dialogs");
  ensureMeta(path.join(ASSETS, "ui/prefabs/dialogs/CardCollectionDialog.prefab.meta"), DIALOG_UUID);
  console.log("CardCollectionDialog.prefab generated");
}

buildCardPrefab();
buildDialogPrefab();
