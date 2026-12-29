#!/usr/bin/env node
/**
 * 给 GuideOverlay.prefab 挂 GuideOverlayView 绘制/定位载体（#2303）
 *
 * #2303 起遮罩 / 描边 / 气泡摆位的样式 API 全部收进 prefab 组件载体：
 * 颜色 / 线宽 / 边距烘进组件 @property，宿主 GuideOverlay.ts 只写动态文本 / 切 active /
 * 绑事件 / 算洞位坐标。这里只做最小补丁——在既有 guide_bubble 节点上追加一枚组件并接线，
 * 不重烘整份 prefab；重复执行幂等。--check 只校验不落盘。
 */
const fs = require("fs");
const path = require("path");
const { load, commit, findNode } = require("./lib/prefab-patch.cjs");
const { scriptType } = require("./lib/prefab-builder.cjs");

const ROOT = path.resolve(__dirname, "..");
const REL = "ui/features/guide/GuideOverlay.prefab";
const COMP = scriptType("ui/features/guide/GuideOverlayView.ts.meta");

function main() {
  const checkOnly = process.argv.includes("--check");
  const ctx = load(REL);
  const { b, rootIdx } = ctx;
  const objs = b.objs;

  const bubble = findNode(objs, "guide_bubble");
  const mask = findNode(objs, "guide_mask");
  const frame = findNode(objs, "guide_frame");
  if (bubble < 0 || mask < 0 || frame < 0) throw new Error("GuideOverlay.prefab: 缺 guide_bubble / guide_mask / guide_frame");

  const existing = objs[bubble]._components
    .map((r) => objs[r.__id__])
    .find((c) => c && c.__type__ === COMP);
  if (existing) {
    console.log(`${checkOnly ? "OK  " : "KEEP"} GuideOverlay.prefab: GuideOverlayView 已在位`);
    return;
  }
  if (checkOnly) {
    console.error("FAIL GuideOverlay.prefab: guide_bubble 缺 GuideOverlayView 组件");
    process.exitCode = 1;
    return;
  }

  b.component(COMP, bubble, {
    maskNode: { __id__: mask },
    frameNode: { __id__: frame },
    bubbleNode: { __id__: bubble },
    maskColor: { __type__: "cc.Color", r: 0, g: 0, b: 0, a: 150 },
    frameColor: { __type__: "cc.Color", r: 255, g: 214, b: 102, a: 255 },
    frameWidth: 3,
    screenMargin: 24,
    bubbleGap: 18,
  });
  const added = commit(ctx);
  console.log(`BAKE GuideOverlay.prefab: GuideOverlayView 挂 guide_bubble（+${added.comps} 组件，0 dangling）`);
}

main();
