#!/usr/bin/env node
/**
 * 幂等 patch `AnnouncementNoticeDialog.prefab`：把滚动区烘进列表槽位（#2213）
 *
 * 改前 `AnnouncementNoticeDialog.buildList()` 运行时 `GameUiHelper.createScrollView` +
 * 写 `Layout.spacingY`，条目模板挂在面板上、列表槽位里只有 `gen-static-previews` 烘的
 * 三行内联样例；prefab 缺件还退回 `createLegacy` 手拼整窗。
 *
 * 现在滚动视口（`Mask` + `ScrollView`）、内容容器（纵向 `Layout`，间距烘死）与一枚
 * `_static_` 样例条目全在本体 prefab；Body 增 `list` / `listContent` 两个 @property，
 * 运行时只 `hideStaticPreview` + 克隆模板写三段动态文本。
 *
 * 用法：node client/tools/gen-announcement-notice-prefab.cjs
 */
const path = require("node:path");
const { PrefabBuilder, scriptType, TOKENS, vec3, color } = require("./lib/prefab-builder.cjs");
const patch = require("./lib/prefab-patch.cjs");

const REL = "ui/prefabs/dialogs/AnnouncementNoticeDialog.prefab";
const SLOT = "announcement_notice_list";
const CONTENT = "announcement_notice_list_content";
const SAMPLE = "announcement_notice_item_static_sample";
const OLD_SAMPLE = "notice_static_grid";
const TEMPLATE = "announcement_notice_item";
const ITEM_GAP = 22;
const T = TOKENS;

/** 摘掉旧内联样例：从父节点 children 移除并置 inactive（不重排既有 __id__） */
function detach(objs, name) {
  const id = patch.findNode(objs, name);
  if (id < 0) return;
  objs[id]._active = false;
  const parent = objs[id]._parent && objs[id]._parent.__id__;
  if (Number.isInteger(parent) && Array.isArray(objs[parent]?._children)) {
    objs[parent]._children = objs[parent]._children.filter((r) => r.__id__ !== id);
  }
}

/** 摘掉旧样例后同步清理根 PrefabInfo 的 nestedPrefabInstanceRoots（避免孤儿实例） */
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

function componentId(objs, nodeId, type) {
  const node = objs[nodeId];
  const ref = (node?._components ?? []).find((r) => objs[r.__id__]?.__type__ === type);
  return ref ? ref.__id__ : -1;
}

function addMask(b, slot) {
  if (componentId(b.objs, slot, "cc.Mask") >= 0) return;
  b.component("cc.Mask", slot, {
    _materials: [],
    _visFlags: 0,
    _srcBlendFactor: 2,
    _dstBlendFactor: 4,
    _color: color(255, 255, 255),
    _type: 0,
    _inverted: false,
    _segments: 64,
  });
}

function addScrollView(b, slot, content) {
  const id = componentId(b.objs, slot, "cc.ScrollView");
  const extra = {
    bounceDuration: 0.23,
    brake: 0.75,
    elastic: false,
    inertia: false,
    horizontal: false,
    vertical: true,
    cancelInnerEvents: true,
    scrollEvents: [],
    _content: { __id__: content },
    _horizontalScrollBar: null,
    _verticalScrollBar: null,
  };
  if (id < 0) {
    b.component("cc.ScrollView", slot, extra);
    return;
  }
  // 二次执行只校准 _content 指向，不新建组件（fileId 稳定）
  b.objs[id]._content = { __id__: content };
}

function addStaticSample(b, content) {
  if (patch.hasChild(b.objs, content, SAMPLE)) return;
  const sample = b.group(SAMPLE, content, { w: 552, h: 0, anchor: [0.5, 1] });
  b.layout(sample, { spacingY: 6 });
  const common = { hAlign: 0, vAlign: 0, overflow: 3, wrap: true, w: 552 };
  b.text(`${SAMPLE}_title`, sample, {
    ...common, h: 21, fontSize: 14, lineHeight: 21, color: T.gold[4], text: "版本更新公告",
  });
  b.text(`${SAMPLE}_meta`, sample, {
    ...common, h: 16, fontSize: 11, lineHeight: 16, color: T.text[4], text: "公告 · 12月15日 10:00",
  });
  b.text(`${SAMPLE}_body`, sample, {
    ...common, h: 20, fontSize: 13, lineHeight: 20, color: T.text[1], text: "亲爱的玩家，全新版本已上线。",
  });
}

function main() {
  const ctx = patch.load(REL);
  const { b } = ctx;
  const objs = b.objs;

  const slot = patch.findNode(objs, SLOT);
  if (slot < 0) throw new Error(`${REL}: 找不到列表槽位 ${SLOT}`);

  // 旧的三行内联样例由 gen-static-previews 烘入，如今改由本生成器烘一枚条目样例
  detach(objs, OLD_SAMPLE);
  pruneNestedRoots(ctx);

  let content = patch.findNode(objs, CONTENT);
  if (content < 0) {
    content = b.group(CONTENT, slot, { w: 552, h: 0, anchor: [0.5, 1], y: 127.5 });
    b.layout(content, { spacingY: ITEM_GAP });
  }
  const layoutId = componentId(objs, content, "cc.Layout");
  if (layoutId >= 0 && objs[layoutId]._spacingY !== ITEM_GAP) objs[layoutId]._spacingY = ITEM_GAP;

  addMask(b, slot);
  addScrollView(b, slot, content);
  addStaticSample(b, content);

  // 模板在 prefab 里归零：克隆体不再由 TS setPosition 归位，交给内容 Layout 排
  const template = patch.findNode(objs, TEMPLATE);
  if (template < 0) throw new Error(`${REL}: 找不到条目模板 ${TEMPLATE}`);
  objs[template]._lpos = vec3(0, 0, 0);

  const bodyType = scriptType("ui/components/dialogs/AnnouncementNoticeBody.ts.meta");
  const body = objs.find((o) => o && o.__type__ === bodyType);
  if (!body) throw new Error(`${REL}: 找不到 AnnouncementNoticeBody`);
  body.list = { __id__: slot };
  body.listContent = { __id__: content };
  delete body.listSlot;

  const stat = patch.commit(ctx);
  console.log(`patch ${REL} nodes=${stat.nodes} comps=${stat.comps}（幂等）`);
}

if (require.main === module) main();
module.exports = { main };
