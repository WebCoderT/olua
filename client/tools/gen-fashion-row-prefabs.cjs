#!/usr/bin/env node
/**
 * 生成时装卡骨架 prefab：FashionCard.prefab（#2222 / #2213）
 *
 * 改前 FashionDialog.ts 运行时用 Graphics + UiHelper.createLabel + createImage 现场拼卡片，
 * 还按行列现算坐标 —— prefab 里只有空容器，编辑器看到的和运行时是两套外观。
 *
 * 现在卡片三态底板 / 图标槽 / 名称 / 状态字全烘死；运行时只 instantiate + 填动态数据 +
 * 切 active + 绑一次点击。
 *
 * 顺带幂等 patch FashionDialog.prefab：
 * - 删掉旧的 `fashion_static_grid` 内联样例子树；
 * - `fashion_list_content` 改成 Grid Layout（网格位置交引擎，TS 不写坐标）；
 * - 内容容器里放一枚嵌套 FashionCard 样例（名字含 `_static_`，运行时 hideStaticPreview 隐藏）；
 * - FashionBody 补 `cardGridNode` / `cardPrefab` 引用。
 *
 * 用法：node client/tools/gen-fashion-row-prefabs.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, TOKENS, vec3 } = require("./lib/prefab-builder.cjs");
const { addGlassPanel, addSpriteSlot } = require("./lib/lib-parts.cjs");
const patch = require("./lib/prefab-patch.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;

/** 固定 uuid：meta 与本体 prefab 的组件字段引用两处同源 */
const CARD_UUID = "8c3dad49-a642-48bb-880a-3dce24107276";

/** 几何快照 = FashionDialog.ts 改造前的 layout.card（.cjs 读不了 TS，改版面同步这里） */
const CARD = {
  width: 132,
  height: 152,
  radius: 6,
  columns: 4,
  gap: 6,
  icon: { w: 64, h: 64, x: 0, y: 36 },
  name: { w: 120, h: 20, x: 0, y: -20, fontSize: T.fontSize.f13 },
  state: { w: 122, h: 18, x: 0, y: -50, fontSize: T.fontSize.f10 },
};

const DIALOG_REL = "ui/prefabs/dialogs/FashionDialog.prefab";
const OLD_SAMPLE = "fashion_static_grid";
const GRID_NODE = "fashion_list_content";
const SAMPLE_NAME = "fashion_static_card_sample";

function ensureMeta(rel, content) {
  const file = path.join(ASSETS, rel);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(content, null, 2) + "\n");
}

function buildCardPrefab() {
  const b = new PrefabBuilder("FashionCard");
  const root = b.group("FashionCard", null, { w: CARD.width, h: CARD.height });

  // 三态底板：锁定 / 已穿戴不是运行时压暗或改描边色，而是 prefab 里的另外两套节点
  const bg = addGlassPanel(b, root, {
    name: "fashion_card_bg", w: CARD.width, h: CARD.height, radius: CARD.radius,
    fill: T.surface[2], border: T.gold[1],
  });
  const bgEquipped = addGlassPanel(b, root, {
    name: "fashion_card_bg_equipped", w: CARD.width, h: CARD.height, radius: CARD.radius,
    fill: T.surface[2], border: T.gold[3], active: false,
  });
  const bgLocked = addGlassPanel(b, root, {
    name: "fashion_card_bg_locked", w: CARD.width, h: CARD.height, radius: CARD.radius,
    fill: T.surface[1], border: T.surface[3], active: false,
  });

  // 图标槽：常态 / 锁定态各一份（锁定态字色烘进实例，运行时不写 Sprite.color）
  const icon = addSpriteSlot(b, root, {
    name: "fashion_card_icon", x: CARD.icon.x, y: CARD.icon.y, w: CARD.icon.w, h: CARD.icon.h, sizeMode: 3,
  });
  const iconLocked = addSpriteSlot(b, root, {
    name: "fashion_card_icon_locked", x: CARD.icon.x, y: CARD.icon.y, w: CARD.icon.w, h: CARD.icon.h,
    sizeMode: 3, color: T.text[4], active: false,
  });

  // 名称：常态 / 锁定态各烘一份 TextLabel（样例值跟运行时同口径）
  const name = b.text("fashion_card_name", root, {
    x: CARD.name.x, y: CARD.name.y, w: CARD.name.w, h: CARD.name.h,
    fontSize: CARD.name.fontSize, color: T.text[1], text: "粗布衣", overflow: 2,
  });
  const nameLocked = b.text("fashion_card_name_locked", root, {
    x: CARD.name.x, y: CARD.name.y, w: CARD.name.w, h: CARD.name.h,
    fontSize: CARD.name.fontSize, color: T.text[4], text: "粗布衣", overflow: 2, active: false,
  });

  // 状态字：三档字色三份节点，运行时只切 active
  const state = b.text("fashion_card_state", root, {
    x: CARD.state.x, y: CARD.state.y, w: CARD.state.w, h: CARD.state.h,
    fontSize: CARD.state.fontSize, color: T.text[3], text: "穿戴", overflow: 2,
  });
  const stateEquipped = b.text("fashion_card_state_equipped", root, {
    x: CARD.state.x, y: CARD.state.y, w: CARD.state.w, h: CARD.state.h,
    fontSize: CARD.state.fontSize, color: T.gold[3], text: "已穿戴 · 脱下", overflow: 2, active: false,
  });
  const stateBuyable = b.text("fashion_card_state_buyable", root, {
    x: CARD.state.x, y: CARD.state.y, w: CARD.state.w, h: CARD.state.h,
    fontSize: CARD.state.fontSize, color: T.gold[4], text: "100 绑定元宝", overflow: 2, active: false,
  });

  b.custom(scriptType("ui/components/dialogs/FashionCard.ts.meta"), root, {
    bgNode: { __id__: bg },
    bgEquippedNode: { __id__: bgEquipped },
    bgLockedNode: { __id__: bgLocked },
    iconNode: { __id__: icon },
    iconLockedNode: { __id__: iconLocked },
    nameNode: { __id__: name },
    nameLockedNode: { __id__: nameLocked },
    stateNode: { __id__: state },
    stateEquippedNode: { __id__: stateEquipped },
    stateBuyableNode: { __id__: stateBuyable },
  });
  const out = b.finish("ui/prefabs/dialogs");
  ensureMeta("ui/prefabs/dialogs/FashionCard.prefab.meta", {
    ver: "1.1.50", importer: "prefab", imported: true, uuid: CARD_UUID,
    files: [".json"], subMetas: {}, userData: { syncNodeName: "FashionCard" },
  });
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

/** 递归收集一棵子树的所有对象槽位（节点 / 组件 / PrefabInfo / 嵌套实例 / override） */
function collectSubtree(objs, nodeId, set) {
  if (nodeId == null || !objs[nodeId] || set.has(nodeId)) return;
  set.add(nodeId);
  const node = objs[nodeId];
  for (const c of node._components ?? []) {
    const comp = objs[c.__id__];
    if (!comp) continue;
    set.add(c.__id__);
    if (comp.__prefab) set.add(comp.__prefab.__id__);
  }
  for (const ch of node._children ?? []) collectSubtree(objs, ch.__id__, set);
  if (node._prefab) {
    const info = objs[node._prefab.__id__];
    if (info) {
      set.add(node._prefab.__id__);
      if (info.instance) {
        set.add(info.instance.__id__);
        const inst = objs[info.instance.__id__];
        for (const ov of inst?.propertyOverrides ?? []) {
          set.add(ov.__id__);
          const override = objs[ov.__id__];
          if (override?.targetInfo) set.add(override.targetInfo.__id__);
        }
      }
      for (const ov of info.targetOverrides ?? []) set.add(ov.__id__);
    }
  }
}

/** 压紧 null 洞、重映射所有 __id__ */
function compact(objs) {
  const map = new Map();
  const kept = [];
  objs.forEach((o, i) => {
    if (o === null || o === undefined) return;
    map.set(i, kept.length);
    kept.push(o);
  });
  const remap = (v) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) { v.forEach(remap); return; }
    if (typeof v.__id__ === "number" && map.has(v.__id__)) v.__id__ = map.get(v.__id__);
    for (const k of Object.keys(v)) if (k !== "__id__") remap(v[k]);
  };
  kept.forEach(remap);
  return kept;
}

/** 幂等删掉旧内联样例子树；删完 compact 保证 0 悬空 0 洞 */
function removeOldInlineSample() {
  const file = path.join(ASSETS, DIALOG_REL);
  const objs = JSON.parse(fs.readFileSync(file, "utf8"));
  const target = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === OLD_SAMPLE);
  if (target < 0) return 0;

  const doomed = new Set();
  collectSubtree(objs, target, doomed);
  let detached = 0;
  for (const o of objs) {
    if (!o || !Array.isArray(o._children)) continue;
    const before = o._children.length;
    o._children = o._children.filter((r) => r.__id__ !== target);
    detached += before - o._children.length;
  }
  if (detached !== 1) throw new Error(`${DIALOG_REL}: 预期从 1 处父节点摘除 ${OLD_SAMPLE}，实际 ${detached}`);

  const rootInfo = objs.find((o) => o && o.__type__ === "cc.PrefabInfo" && Array.isArray(o.nestedPrefabInstanceRoots));
  if (rootInfo) {
    rootInfo.nestedPrefabInstanceRoots = rootInfo.nestedPrefabInstanceRoots.filter((r) => !doomed.has(r.__id__));
  }
  for (const id of doomed) objs[id] = null;
  const kept = compact(objs);

  const bad = [];
  const check = (v, p) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) { v.forEach((x, i) => check(x, `${p}[${i}]`)); return; }
    if (typeof v.__id__ === "number" && !kept[v.__id__]) bad.push(`${p}.__id__ -> ${v.__id__}`);
    for (const k of Object.keys(v)) if (k !== "__id__") check(v[k], `${p}.${k}`);
  };
  kept.forEach((o, i) => check(o, `#${i}`));
  if (bad.length) throw new Error(`${DIALOG_REL}: 压紧后仍有 ${bad.length} 个悬空引用：${bad.slice(0, 5)}`);

  fs.writeFileSync(file, JSON.stringify(kept, null, 2) + "\n");
  return doomed.size;
}

/** 幂等 patch 本体 prefab：内容容器改 Grid Layout + 嵌套样例 + Body 引用 */
function patchDialogPrefab() {
  const ctx = patch.load(DIALOG_REL);
  const { b } = ctx;
  const objs = b.objs;

  const content = patch.findNode(objs, GRID_NODE);
  if (content < 0) throw new Error(`${DIALOG_REL}: ${GRID_NODE} 不存在`);

  // 内容容器改 GRID：网格位置交 Layout，TS 不写坐标
  const layout = (objs[content]._components ?? [])
    .map((r) => objs[r.__id__])
    .find((c) => c && c.__type__ === "cc.Layout");
  if (!layout) throw new Error(`${DIALOG_REL}: ${GRID_NODE} 没有 cc.Layout`);
  layout._layoutType = 3; // cc.Layout.Type.GRID
  layout._cellSize = { __type__: "cc.Size", width: CARD.width, height: CARD.height };
  layout._startAxis = 0;
  layout._spacingX = CARD.gap;
  layout._spacingY = CARD.gap;
  layout._verticalDirection = 1; // TOP_TO_BOTTOM
  layout._horizontalDirection = 0; // LEFT_TO_RIGHT
  layout._constraint = 0;
  layout._constraintNum = CARD.columns;

  // 静态样例：名字含 `_static_`，运行时 hideStaticPreview 隐藏，编辑器打开可见
  if (!patch.hasChild(objs, content, SAMPLE_NAME)) {
    b.instance(content, {
      rel: "ui/prefabs/dialogs/FashionCard.prefab", name: SAMPLE_NAME,
      overrides: [
        { node: "FashionCard", path: ["_name"], value: SAMPLE_NAME },
        { node: "FashionCard", path: ["_lpos"], value: vec3(0, 0) },
      ],
    });
  }

  const body = objs.find((o) => o && "currentLabelNode" in o && "scroll" in o);
  if (!body) throw new Error(`${DIALOG_REL}: 找不到 FashionBody 组件`);
  body.cardGridNode = { __id__: content };
  body.cardPrefab = { __uuid__: CARD_UUID, __expectedType__: "cc.Prefab" };

  const r = patch.commit(ctx);
  console.log(`patch ${DIALOG_REL} nodes=${r.nodes} comps=${r.comps}（幂等）`);
}

const dropped = removeOldInlineSample();
if (dropped) console.log(`移除 ${DIALOG_REL}: ${OLD_SAMPLE} 子树 ${dropped} 个对象`);
buildCardPrefab();
patchDialogPrefab();
