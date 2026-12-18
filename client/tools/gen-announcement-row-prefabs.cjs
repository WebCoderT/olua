#!/usr/bin/env node
/**
 * 生成公告卡片 prefab：AnnouncementItem.prefab（#2223 / #2213）
 *
 * 改前 `AnnouncementBoardDialog.createItem()` 运行时 `UiHelper.createNode/createLabel` +
 * `Graphics.paintRoundedPanel` 现画底板 / 选中高亮 / 未读圆点，并写 `fontSize` / `lineHeight` /
 * 静态颜色；正文由 `createWrappedLabel` 每次重建。编辑器打开本体 prefab 只看到空列表。
 *
 * 现在卡片骨架唯一来源是本生成器：两态底板、已读 / 未读两档标题、未读圆点、级别 · 时间窗
 * 全部烘进 AnnouncementItem.prefab；正文本体 prefab 里烘一枚 Wrap/CLAMP 的 Label。
 * 运行时只 instantiate + apply 填数据、切 active、绑点击；正文只写 `.string`。
 *
 * 顺带幂等 patch `AnnouncementBoardDialog.prefab`：
 * - `announcement_list_content` 下一枚嵌套 AnnouncementItem 静态样例（名字含 `_static_`）；
 * - `announcement_body_scroll_content` 下一枚实体正文 Label 样例；
 * - 旧的内联 `board_static_grid` / `board_static_body` 摘除；
 * - AnnouncementBoardBody 补 `itemPrefab` / `bodyLabelNode` 引用。
 *
 * 用法：node client/tools/gen-announcement-row-prefabs.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, TOKENS, vec3 } = require("./lib/prefab-builder.cjs");
const { addCircle, addGlassPanel } = require("./lib/lib-parts.cjs");
const patch = require("./lib/prefab-patch.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;

/** 固定 uuid：meta 与本体 prefab 的组件字段引用两处同源 */
const ITEM_UUID = "e6b1c0d4-3f7a-4c29-8a51-2d9e6b7f4c13";
const ITEM_REL = "ui/prefabs/dialogs/AnnouncementItem.prefab";
const DIALOG_REL = "ui/prefabs/dialogs/AnnouncementBoardDialog.prefab";
const SAMPLE = "announcement_item_static_sample";
const BODY_LABEL = "announcement_body_label";

/** 几何快照 = 改造前的 layout.list / layout.detail.body（.cjs 读不了 TS，改版面同步这里） */
const ITEM = {
  w: 196,
  h: 60,
  radius: T.radius.r2,
  title: { x: 0, y: 11, w: 174, h: 22, lineHeight: 18, fontSize: T.fontSize.f13 },
  meta: { x: 0, y: -11, w: 174, h: 19, fontSize: T.fontSize.f10 },
  dot: { x: 84, y: 0, w: 7, h: 7 },
};
const BODY = { w: 310, h: 280, fontSize: T.fontSize.f13, lineHeight: 22 };

function ensureMeta(rel, content) {
  const file = path.join(ASSETS, rel);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(content, null, 2) + "\n");
}

function buildItemPrefab() {
  const b = new PrefabBuilder("AnnouncementItem");
  const root = b.group("AnnouncementItem", null, { w: ITEM.w, h: ITEM.h });

  // 两态底板：选中态是 prefab 里的另一套节点，运行时只切 active
  const bg = addGlassPanel(b, root, {
    name: "announcement_item_bg", w: ITEM.w, h: ITEM.h,
    radius: ITEM.radius, fill: T.surface.sunken, border: T.line[1],
  });
  const bgSelected = addGlassPanel(b, root, {
    name: "announcement_item_selected", w: ITEM.w, h: ITEM.h,
    radius: ITEM.radius, fill: T.gold[1], border: T.gold[3], active: false,
  });

  // 已读 / 未读两档标题：字色烘死，运行时只写文本与切 active
  const common = {
    x: ITEM.title.x, y: ITEM.title.y, w: ITEM.title.w, h: ITEM.title.h,
    fontSize: ITEM.title.fontSize, lineHeight: ITEM.title.lineHeight,
    hAlign: 0, overflow: 3, wrap: true, text: "版本更新公告",
  };
  const titleRead = b.text("announcement_item_title_read", root, { ...common, color: T.text[4] });
  const titleUnread = b.text("announcement_item_title_unread", root, { ...common, color: T.gold[4], active: false });
  const meta = b.text("announcement_item_meta", root, {
    x: ITEM.meta.x, y: ITEM.meta.y, w: ITEM.meta.w, h: ITEM.meta.h,
    fontSize: ITEM.meta.fontSize, color: T.text[4], text: "系统 · 立即 → 长期",
    hAlign: 0, overflow: 1,
  });
  const dot = addCircle(b, root, {
    name: "announcement_item_dot", x: ITEM.dot.x, y: ITEM.dot.y, w: ITEM.dot.w, h: ITEM.dot.h,
    fill: T.ember[3],
  });

  const ref = (id) => ({ __id__: id });
  b.custom(scriptType("ui/components/dialogs/AnnouncementItem.ts.meta"), root, {
    bgNode: ref(bg),
    bgSelectedNode: ref(bgSelected),
    titleReadNode: ref(titleRead),
    titleUnreadNode: ref(titleUnread),
    metaNode: ref(meta),
    dotNode: ref(dot),
  });

  const out = b.finish("ui/prefabs/dialogs");
  ensureMeta(`${ITEM_REL}.meta`, {
    ver: "1.1.50", importer: "prefab", imported: true, uuid: ITEM_UUID,
    files: [".json"], subMetas: {}, userData: { syncNodeName: "AnnouncementItem" },
  });
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

/** 按名字找普通节点（含嵌套实例占位节点的 `_name`） */
function findNode(objs, name) {
  return objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === name);
}

/** 摘掉旧内联样例：从父节点 children 移除并置 inactive（不重排既有 __id__） */
function detach(objs, name) {
  const id = findNode(objs, name);
  if (id < 0) return;
  objs[id]._active = false;
  const parent = objs[id]._parent && objs[id]._parent.__id__;
  if (Number.isInteger(parent) && Array.isArray(objs[parent]?._children)) {
    objs[parent]._children = objs[parent]._children.filter((r) => r.__id__ !== id);
  }
}

/**
 * 摘掉旧样例后同步清理根 PrefabInfo 的 nestedPrefabInstanceRoots：
 * 那些实例已经不在根的可达树里，继续登记会让编辑器展开一批孤儿节点。
 */
function pruneNestedRoots(ctx) {
  const { b } = ctx;
  const objs = b.objs;
  const rootIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  if (rootIdx < 0) return;
  const reachable = new Set();
  const walk = (id) => {
    if (!Number.isInteger(id) || reachable.has(id)) return;
    reachable.add(id);
    for (const c of objs[id]?._children ?? []) walk(c.__id__);
  };
  walk(rootIdx);
  const kept = b.nestedRoots.filter((id) => reachable.has(id));
  if (kept.length === b.nestedRoots.length) return;
  b.nestedRoots = kept;
  const rootInfo = objs[objs[rootIdx]._prefab?.__id__];
  if (rootInfo) rootInfo.nestedPrefabInstanceRoots = kept.map((id) => ({ __id__: id }));
}

/** 幂等 patch 本体 prefab：样例 / 正文 Label / Body 的两个新 @property */
function patchDialogPrefab() {
  const ctx = patch.load(DIALOG_REL);
  const { b } = ctx;
  const objs = b.objs;

  const content = patch.findNode(objs, "announcement_list_content");
  const bodyContent = patch.findNode(objs, "announcement_body_scroll_content");
  if (content < 0 || bodyContent < 0) throw new Error(`${DIALOG_REL}: 两个内容容器不存在`);

  // 旧内联样例不再需要（编辑器里只看到与运行时同款的嵌套样例 / 实体正文 Label）
  detach(objs, "board_static_grid");
  detach(objs, "board_static_body");
  pruneNestedRoots(ctx);

  // 列表样例：一枚 AnnouncementItem 嵌套实例，名字含 `_static_` 由 hideStaticPreview 隐藏
  if (!patch.hasChild(objs, content, SAMPLE)) {
    b.instance(content, {
      rel: ITEM_REL,
      name: SAMPLE,
      overrides: [
        { node: "AnnouncementItem", path: ["_name"], value: SAMPLE },
        { node: "AnnouncementItem", path: ["_lpos"], value: vec3(0, 0) },
        { node: "AnnouncementItem", path: ["_active"], value: false },
      ],
    });
  }

  // 正文：本体 prefab 里烘一枚 Wrap/CLAMP 的 Label，运行时只写 .string
  if (!patch.hasChild(objs, bodyContent, BODY_LABEL)) {
    b.text(BODY_LABEL, bodyContent, {
      x: 0, y: 0, w: BODY.w, h: BODY.h,
      fontSize: BODY.fontSize, lineHeight: BODY.lineHeight, color: T.text[2],
      text: "本次更新新增时装衣柜、称号衣柜与跨服区服选择。",
      hAlign: 0, vAlign: 0, overflow: 1, wrap: true,
    });
  }

  const bodyType = scriptType("ui/components/dialogs/AnnouncementBoardBody.ts.meta");
  const body = objs.find((o) => o && o.__type__ === bodyType);
  const labelId = findNode(objs, BODY_LABEL);
  if (!body || labelId < 0) throw new Error(`${DIALOG_REL}: 找不到 AnnouncementBoardBody 或正文 Label`);
  body.itemPrefab = { __uuid__: ITEM_UUID, __expectedType__: "cc.Prefab" };
  body.bodyLabelNode = { __id__: labelId };

  const r = patch.commit(ctx);
  console.log(`patch ${DIALOG_REL} nodes=${r.nodes} comps=${r.comps}（幂等）`);
}

buildItemPrefab();
patchDialogPrefab();
