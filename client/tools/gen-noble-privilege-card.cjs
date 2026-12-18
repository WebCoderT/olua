#!/usr/bin/env node
/**
 * 生成贵族特权卡 prefab：NoblePrivilegeCard.prefab（#2213 子项）
 *
 * 改前 `NobleDialog.makeAnimationPreview` / `makePrivilegeIcon` / `inactiveLabel`
 * 在运行时 new Node / createGlassPlate / createLabel / addComponent(Sprite) / setScale，
 * 三张特权卡只有打开弹窗才存在，编辑器里只看到三枚内联样例文本。
 *
 * 现在卡片骨架唯一来源是本生成器：底板、图标 / 动画槽（sizeMode=3 烘在 prefab）、
 * glyph、未激活态、标题 / 描述两态与悬停命中全烘进 NoblePrivilegeCard.prefab；
 * 运行时组件只写动态文本、切 active、绑一次悬停（异步帧只回填 SpriteFrame）。
 *
 * 顺带幂等 patch `NobleDialog.prefab`：三格各挂一枚真卡片实例（不再是手拼样例），
 * Body 补三枚卡片节点引用；gen-static-previews 的三条旧内联样例已摘除。
 *
 * 用法：node client/tools/gen-noble-privilege-card.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, TOKENS, vec3 } = require("./lib/prefab-builder.cjs");
const { addGlassPanel, addSpriteSlot } = require("./lib/lib-parts.cjs");
const patch = require("./lib/prefab-patch.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;

/** 固定 uuid：meta 与本体 prefab 的组件字段引用两处同源 */
const CARD_UUID = "d4c8b6f1-2a93-4e75-8c60-3f1d9a7b2e44";
const CARD_REL = "ui/prefabs/dialogs/NoblePrivilegeCard.prefab";
const DIALOG_REL = "ui/prefabs/dialogs/NobleDialog.prefab";

/** 几何快照 = noblePrivilegeLayout.card 的槽位尺寸（.cjs 读不了 TS，改版面同步这里） */
const CARD = {
  w: 84,
  h: 26,
  radius: T.radius.r1,
  art: { x: -28, y: 0, w: 26, h: 26 },
  glyph: { x: -28, y: 0, w: 26, h: 22, fontSize: T.fontSize.f18 },
  title: { x: 14, y: 7, w: 54, h: 12, fontSize: T.fontSize.f10 },
  desc: { x: 14, y: -8, w: 54, h: 12, fontSize: T.fontSize.f10 },
};
/** 三格共用一枚卡片 prefab；实例名就是 Body 的 @property 契约 */
const SLOTS = [
  { slot: "noble_status_slot", card: "noble_status_card", sample: "noble_static_privilege", title: "专属状态" },
  { slot: "noble_title_slot", card: "noble_title_card", sample: "noble_static_title", title: "专属称号" },
  { slot: "noble_effect_slot", card: "noble_effect_card", sample: "noble_static_effect", title: "专属特效" },
];

function ensureMeta(rel, content) {
  const file = path.join(ASSETS, rel);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(content, null, 2) + "\n");
}

function buildCardPrefab() {
  const b = new PrefabBuilder("NoblePrivilegeCard");
  const root = b.group("NoblePrivilegeCard", null, { w: CARD.w, h: CARD.h });
  // 两态是兄弟节点：根节点恒 active（悬停命中），apply 只切这两枚的 active
  const activeRoot = b.group("noble_priv_active", root, { w: CARD.w, h: CARD.h });

  // 底板与悬停命中区就是根节点本体（84×26），没有运行时画的边框
  addGlassPanel(b, activeRoot, {
    name: "noble_priv_plate", w: CARD.w, h: CARD.h,
    radius: CARD.radius, fill: T.surface[3], border: T.line[3],
  });

  // 图标 / 动画槽：帧图适配烘成 sizeMode=SCALE_TO_FIT(3)，运行时不 setScale
  const art = addSpriteSlot(b, activeRoot, {
    name: "noble_priv_art", x: CARD.art.x, y: CARD.art.y,
    w: CARD.art.w, h: CARD.art.h, sizeMode: 3, active: false,
  });
  const glyph = b.text("noble_priv_glyph", activeRoot, {
    x: CARD.glyph.x, y: CARD.glyph.y, w: CARD.glyph.w, h: CARD.glyph.h,
    fontSize: CARD.glyph.fontSize, color: T.gold[4], text: "贵",
  });
  const title = b.text("noble_priv_title", activeRoot, {
    x: CARD.title.x, y: CARD.title.y, w: CARD.title.w, h: CARD.title.h,
    fontSize: CARD.title.fontSize, color: T.gold[4], text: "专属特权", hAlign: 0,
  });
  const desc = b.text("noble_priv_desc", activeRoot, {
    x: CARD.desc.x, y: CARD.desc.y, w: CARD.desc.w, h: CARD.desc.h,
    fontSize: CARD.desc.fontSize, color: T.text[3], text: "点击查看特权详情", hAlign: 0,
  });
  const inactive = b.text("noble_priv_inactive", root, {
    x: 0, y: 0, w: CARD.w - 4, h: CARD.h - 4,
    fontSize: T.fontSize.f11, color: T.text[4], text: "未激活", active: false,
  });

  const ref = (id) => ({ __id__: id });
  b.custom(scriptType("ui/components/dialogs/NoblePrivilegeCard.ts.meta"), root, {
    activeRootNode: ref(activeRoot),
    inactiveRootNode: ref(inactive),
    iconSlotNode: ref(art),
    glyphNode: ref(glyph),
    titleNode: ref(title),
    descNode: ref(desc),
  });

  const out = b.finish("ui/prefabs/dialogs");
  ensureMeta(`${CARD_REL}.meta`, {
    ver: "1.1.50", importer: "prefab", imported: true, uuid: CARD_UUID,
    files: [".json"], subMetas: {}, userData: { syncNodeName: "NoblePrivilegeCard" },
  });
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

/** 摘掉旧内联样例：从父节点 children 移除并置 inactive（不重排既有 __id__） */
function detach(objs, name) {
  const id = patch.findNode(objs, name);
  if (id < 0) return;
  objs[id]._active = false;
  const parentId = objs[id]._parent && objs[id]._parent.__id__;
  if (Number.isInteger(parentId) && Array.isArray(objs[parentId]?._children)) {
    objs[parentId]._children = objs[parentId]._children.filter((r) => r.__id__ !== id);
  }
}

/** 旧样例的子节点是嵌套 TextLabel 实例，摘掉后同步根 nestedPrefabInstanceRoots */
function pruneNestedRoots(ctx) {
  const objs = ctx.b.objs;
  const rootIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  if (rootIdx < 0) return;
  const reachable = new Set();
  const walk = (id) => {
    if (!Number.isInteger(id) || reachable.has(id)) return;
    reachable.add(id);
    for (const c of objs[id]?._children ?? []) walk(c.__id__);
  };
  walk(rootIdx);
  const kept = ctx.b.nestedRoots.filter((id) => reachable.has(id));
  if (kept.length === ctx.b.nestedRoots.length) return;
  ctx.b.nestedRoots = kept;
  const rootInfo = objs[objs[rootIdx]._prefab?.__id__];
  if (rootInfo) rootInfo.nestedPrefabInstanceRoots = kept.map((id) => ({ __id__: id }));
}

/** 幂等 patch 本体 prefab：三格各挂一枚卡片实例 + Body 三枚引用 */
function patchDialogPrefab() {
  const ctx = patch.load(DIALOG_REL);
  const { b } = ctx;
  const objs = b.objs;

  const bodyType = scriptType("ui/components/dialogs/NobleBody.ts.meta");
  const body = objs.find((o) => o && o.__type__ === bodyType);
  if (!body) throw new Error(`${DIALOG_REL}: 找不到 NobleBody 组件`);

  for (const spec of SLOTS) {
    const slotId = patch.findNode(objs, spec.slot);
    if (slotId < 0) throw new Error(`${DIALOG_REL}: 找不到槽位 ${spec.slot}`);
    detach(objs, spec.sample);
  }
  pruneNestedRoots(ctx);

  const cardRefs = {};
  for (const spec of SLOTS) {
    const slotId = patch.findNode(objs, spec.slot);
    if (!patch.hasChild(objs, slotId, spec.card)) {
      cardRefs[spec.card] = b.instance(slotId, {
        rel: CARD_REL,
        name: spec.card,
        overrides: [
          { node: "NoblePrivilegeCard", path: ["_name"], value: spec.card },
          { node: "NoblePrivilegeCard", path: ["_lpos"], value: vec3(0, 0) },
        ],
      });
    } else {
      cardRefs[spec.card] = objs[slotId]._children
        .map((r) => r.__id__)
        .find((id) => {
          const c = objs[id];
          if (!c || c.__type__ !== "cc.Node") return false;
          if (c._name === spec.card) return true;
          const info = c._prefab && objs[c._prefab.__id__];
          const inst = info?.instance && objs[info.instance.__id__];
          return (inst?.propertyOverrides ?? []).some((r) => {
            const ov = objs[r.__id__];
            return ov && ov.propertyPath?.[0] === "_name" && ov.value === spec.card;
          });
        });
    }
    if (!Number.isInteger(cardRefs[spec.card])) throw new Error(`${spec.slot}: 卡片实例定位失败`);
  }

  body.statusCardNode = { __id__: cardRefs.noble_status_card };
  body.titleCardNode = { __id__: cardRefs.noble_title_card };
  body.effectCardNode = { __id__: cardRefs.noble_effect_card };

  const r = patch.commit(ctx);
  console.log(`patch ${DIALOG_REL} nodes=${r.nodes} comps=${r.comps}（幂等）`);
}

buildCardPrefab();
patchDialogPrefab();
