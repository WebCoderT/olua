#!/usr/bin/env node
/**
 * 小地图弹窗预览图守点（#1807）
 *
 * 现象：弹窗打开后中间的地图完全不显示。根因是 #1795 把预览图从裸 cc.Sprite 改成
 * SpriteSlot 嵌套实例时，生成器漏写了 `viewport._children = [preview]` —— preview 的
 * _parent 虽指向 viewport，却不在其 children 数组里，成为**游离节点**。Cocos 按 _children
 * 遍历渲染，整块预览图（含贴图与三层绘制层）根本进不了渲染树。
 *
 * 本守点查三件事（都不是恒真，缺一项就红）：
 * A. 结构：原始 prefab 里 map_viewport._children 必须含 map_preview（防游离节点回归）。
 * B. 运行时视图：展开 lib 实例后，body.previewSpriteNode 指向的节点带 cc.Sprite，
 *    且尺寸 = 预览最大框（SpriteSlot 的 geometry override 生效）。
 * C. 源码：MapPreviewBody.setPreviewSize 必须 resize previewSpriteNode —— 贴图挂在子节点上，
 *    只 resize 父 preview 会让图被拉伸/裁切（破坏 #1494 按比例显示）。
 *
 * 反证：把生成器 `b.objs[viewport]._children = ...` 那行删掉重生成 → A 立刻红。
 *
 * 用法：node client/tools/test-map-preview-prefab.cjs
 */
const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
const PREFAB = "assets/ui/prefabs/dialogs/MapPreviewDialog.prefab";

const { expandInstances } = require("./lib/prefab-instance-assert.cjs");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

const nodeById = (objs, ref) => (ref && Number.isInteger(ref.__id__) ? objs[ref.__id__] : null);
const named = (objs, name) => objs.find((o) => o && o.__type__ === "cc.Node" && o._name === name);

try {
  const raw = JSON.parse(read(PREFAB));

  // ── A. viewport 必须把 preview 挂在 children 里（不是游离节点）──
  console.log("\n— A. map_preview 挂在 map_viewport._children 下 —");
  const viewport = named(raw, "map_viewport");
  check("找到 map_viewport 节点", !!viewport);
  const preview = named(raw, "map_preview");
  check("找到 map_preview 节点", !!preview);
  const childNames = (viewport?._children ?? []).map((r) => nodeById(raw, r)?._name);
  check(
    "map_viewport._children 含 map_preview（防 #1807 游离节点）",
    childNames.includes("map_preview"),
    `实际 children = ${JSON.stringify(childNames)}`,
  );
  check(
    "map_preview._parent 指向 map_viewport",
    nodeById(raw, preview?._parent)?._name === "map_viewport",
  );

  // ── B. 展开实例后：previewSpriteNode 带 Sprite、尺寸跟随预览框 ──
  console.log("\n— B. 运行时视图：SpriteSlot 实例带 cc.Sprite 且尺寸正确 —");
  const expanded = expandInstances(raw);
  const body = expanded.find((o) => o && Object.prototype.hasOwnProperty.call(o, "previewSpriteNode"));
  check("找到 MapPreviewBody 组件", !!body);
  const spriteNode = nodeById(expanded, body?.previewSpriteNode);
  check("body.previewSpriteNode 指向实体节点", !!spriteNode, `ref = ${JSON.stringify(body?.previewSpriteNode)}`);
  const spriteComp = (spriteNode?._components ?? [])
    .map((r) => nodeById(expanded, r))
    .find((c) => c && c.__type__ === "cc.Sprite");
  check("previewSpriteNode 上取得到 cc.Sprite（贴图装载目标）", !!spriteComp);
  const ut = (spriteNode?._components ?? [])
    .map((r) => nodeById(expanded, r))
    .find((c) => c && c.__type__ === "cc.UITransform");
  check("previewSpriteNode 上有 UITransform", !!ut);
  // 贴图槽尺寸必须等于预览视口（几何跟着视口走，别手抄数字 —— 稿改尺寸时这里不该再改）
  const viewportNode = expanded.find((o) => o && o.__type__ === "cc.Node" && o._name === "map_viewport");
  const viewportUt = (viewportNode?._components ?? [])
    .map((r) => nodeById(expanded, r))
    .find((c) => c && c.__type__ === "cc.UITransform");
  check(
    "SpriteSlot 尺寸 = 预览视口尺寸（geometry override 生效）",
    !!viewportUt &&
      ut?._contentSize?.width === viewportUt._contentSize?.width &&
      ut?._contentSize?.height === viewportUt._contentSize?.height,
    `槽 ${JSON.stringify(ut?._contentSize)} / 视口 ${JSON.stringify(viewportUt?._contentSize)}`,
  );

  // ── C. 源码：setPreviewSize 必须 resize previewSpriteNode ──
  console.log("\n— C. setPreviewSize resize 贴图节点 —");
  const bodySrc = read("assets/ui/components/dialogs/MapPreviewBody.ts");
  const setSizeAt = bodySrc.indexOf("public setPreviewSize(");
  check("找到 setPreviewSize 方法", setSizeAt >= 0);
  const method = setSizeAt >= 0 ? bodySrc.slice(setSizeAt, bodySrc.indexOf("\n  }", setSizeAt)) : "";
  check(
    "setPreviewSize 里 resize 了 previewSpriteNode（#1807）",
    /resize\(this\.previewSpriteNode\b/.test(method) || /resize\(\s*this\.previewSpriteNode\b/.test(method),
  );
} catch (e) {
  failures += 1;
  console.log("  [!!] 抛异常：" + (e && e.stack ? e.stack : e));
}

if (failures) {
  console.log(`\n✗ 小地图弹窗预览图守点：${failures} 项失败`);
  process.exit(1);
}
console.log("\n✓ 小地图弹窗预览图守点：viewport 挂回 preview、SpriteSlot 带 Sprite 且尺寸正确、setPreviewSize resize 贴图节点（#1807）");
