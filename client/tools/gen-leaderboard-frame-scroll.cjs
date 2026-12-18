#!/usr/bin/env node
/**
 * 把排行榜滚动区（Mask + ScrollView + 内容容器 Layout）烘进 LeaderboardFrame.prefab
 *
 * 之前 `list_slot` 只是一个空锚点，运行时由 `GameUiHelper.createScrollView` 现建
 * Mask/ScrollView/Layout 再挂进去 —— 编辑器打开 prefab 看不到真正的滚动列表，
 * 手拼兜底（`else this.body!.addChild(list)`）还会把滚动区挂错层级。
 *
 * 现在滚动区唯一来源是本生成器：
 * - `list_slot` 自身变视口（cc.Mask + cc.ScrollView，字段照引擎实际落盘样本写）；
 * - 新增 `leaderboard_list_content` 内容容器（纵向 Layout / CONTAINER / 顶对齐），
 *   ScrollView._content 指向它，Frame.listContent 引用它，运行时 clearChildren 后铺行；
 * - 摘掉旧的内联 `leaderboard_static_grid`（编辑器所见即所得由嵌套样例行承担）；
 * - 内容容器下一枚 LeaderboardRow 嵌套实例样例（隐藏态），登记进 nestedPrefabInstanceRoots。
 *
 * 幂等：已有 ScrollView + listContent 引用 + 样例就退出；重复执行 fileId 稳定、无 diff。
 *
 * 用法：node client/tools/gen-leaderboard-frame-scroll.cjs
 */
const fs = require("fs");
const path = require("path");
const patch = require("./lib/prefab-patch.cjs");
const { scriptType, vec3 } = require("./lib/prefab-builder.cjs");

const FRAME_REL = "ui/prefabs/dialogs/LeaderboardFrame.prefab";
const ROW_REL = "ui/prefabs/dialogs/LeaderboardRow.prefab";
const SLOT = "list_slot";
const CONTENT = "leaderboard_list_content";
const SAMPLE = "leaderboard_row_static_sample";
const OLD_GRID = "leaderboard_static_grid";

/** 几何快照 = 改造前 LeaderboardDialog.layout.list（558×250）+ UiHelper.createScrollView 的 content 口径 */
const LIST = { w: 558, h: 250, spacing: 3 };

/** 摘掉旧内联样例：置 inactive 并从父节点 children 移除（不重排既有 __id__） */
function detach(objs, name) {
  const id = patch.findNode(objs, name);
  if (id < 0) return false;
  objs[id]._active = false;
  const parent = objs[id]._parent && objs[id]._parent.__id__;
  if (Number.isInteger(parent) && Array.isArray(objs[parent]?._children)) {
    objs[parent]._children = objs[parent]._children.filter((r) => r.__id__ !== id);
  }
  return true;
}

function run() {
  const ctx = patch.load(FRAME_REL);
  const { b, rootIdx } = ctx;
  const objs = b.objs;

  const slotId = patch.findNode(objs, SLOT);
  if (slotId < 0) throw new Error(`${FRAME_REL}: 找不到 ${SLOT}`);

  const frameType = scriptType("ui/components/dialogs/LeaderboardFrame.ts.meta");
  const frame = objs.find((o) => o && o.__type__ === frameType);
  if (!frame) throw new Error(`${FRAME_REL}: 找不到 LeaderboardFrame 组件`);

  const contentId = patch.findNode(objs, CONTENT);
  const hasScroll = (objs[slotId]._components ?? []).some((r) => objs[r.__id__]?.__type__ === "cc.ScrollView");
  const hasSample = contentId >= 0 && patch.hasChild(objs, contentId, SAMPLE);
  if (frame.listContent && contentId >= 0 && hasScroll && hasSample) {
    console.log(`${FRAME_REL}: 滚动区 / listContent / 样例行已就位，跳过（幂等）`);
    return;
  }

  // 旧内联静态网格退出（编辑器只看到与运行时同款的嵌套样例行）
  detach(objs, OLD_GRID);

  // 内容容器：顶对齐 (0.5,1)、CONTAINER 自适应高、行距 3 —— 与 UiHelper.createScrollView 同款
  let content = contentId;
  if (content < 0) {
    content = b.group(CONTENT, slotId, { x: 0, y: LIST.h / 2, w: LIST.w, h: LIST.h, anchor: [0.5, 1] });
    b.layout(content, { resizeMode: 1, spacingY: LIST.spacing, align: true });
  }

  // 视口：Mask + ScrollView 挂到 list_slot 自身，_content 指向内容容器
  if (!hasScroll) b.scrollView(slotId, content);

  // 样例行：一枚 LeaderboardRow 嵌套实例（隐藏态），供编辑器预览与 prefab-content 登记
  if (!patch.hasChild(objs, content, SAMPLE)) {
    b.instance(content, {
      rel: ROW_REL,
      name: SAMPLE,
      overrides: [
        { node: "LeaderboardRow", path: ["_name"], value: SAMPLE },
        { node: "LeaderboardRow", path: ["_lpos"], value: vec3(0, 0) },
        { node: "LeaderboardRow", path: ["_active"], value: false },
      ],
    });
  }

  // Frame @property 接线：listContent 指向内容容器（缺它 createFrame 直接抛错）
  const finalContent = patch.findNode(objs, CONTENT);
  if (finalContent < 0) throw new Error(`${FRAME_REL}: 内容容器未建成`);
  frame.listContent = { __id__: finalContent };

  const r = patch.commit(ctx);
  console.log(`patch ${FRAME_REL} 滚动区已烘入：${CONTENT} / ${SAMPLE}（nodes=${r.nodes} comps=${r.comps}，幂等）`);
}

run();
