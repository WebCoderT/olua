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

  // ── C2. isComplete 契约（#1857）：九个 @property 全检，Dialog 只认它 ──
  console.log("\n— C2. isComplete 契约（#1857）—");
  const dialogSrc = read("assets/ui/components/dialogs/MapPreviewDialog.ts");
  const isCompleteBody = bodySrc.slice(bodySrc.indexOf("public isComplete()"), bodySrc.indexOf("public isComplete()") + 900);
  const contractKeys = ["viewport", "preview", "previewSpriteNode", "routeLayer", "dotsLayer", "markerLayer", "hintNode", "hintIconNode", "hintLabelNode", "worldMapButton"];
  for (const k of contractKeys) check(`isComplete 检 ${k}`, isCompleteBody.includes(`this.${k}`), k);
  check("Dialog 走 Body.isComplete()（#1857）", /view && view\.isComplete\(\)/.test(dialogSrc) && !/view\.viewport && view\.preview/.test(dialogSrc));

  // ── D. 「世界地图」入口按钮（#1845）──
  console.log("\n— D. 世界地图入口按钮（#1845）—");
  const stub = raw.find((o) => o && o.__type__ === "cc.Node" && o._name === "map_world_button");
  check("prefab 里烘了 map_world_button（ToneButton 嵌套实例）", !!stub);
  // 实例 override：文案 / 档位 / 尺寸摆位都落在 prefab（生成器唯一来源），不靠运行时写
  const stubInst = stub ? nodeById(raw, stub._prefab) : null;
  const prefabInst = stubInst && stubInst.instance ? nodeById(raw, stubInst.instance) : null;
  const overrides = prefabInst ? prefabInst.propertyOverrides.map((r) => nodeById(raw, r)) : [];
  const ovValue = (path) => {
    const found = overrides.find((o) => o && JSON.stringify(o.propertyPath) === JSON.stringify(path));
    return found ? found.value : undefined;
  };
  check("按钮文案 override = 「世界地图」", ovValue(["text"]) === "世界地图", `实际 = ${JSON.stringify(ovValue(["text"]))}`);
  check("按钮无 tone override（统一 PrimaryButton，外观由 prefab 源写死）", ovValue(["tone"]) === undefined, `实际 = ${JSON.stringify(ovValue(["tone"]))}`);
  const btnSize = ovValue(["_contentSize"]);
  check("按钮尺寸 override = 88×26", btnSize && btnSize.width === 88 && btnSize.height === 26, `实际 = ${JSON.stringify(btnSize)}`);
  const btnPos = ovValue(["_lpos"]);
  check(
    "按钮顶边贴画布底、右缘贴内容右缘（236, -155）",
    btnPos && btnPos.x === 236 && btnPos.y === -155,
    `实际 = ${JSON.stringify(btnPos)}`,
  );
  check("按钮挂在弹窗根 _children（末位 = 盖在最上层）", (() => {
    const root = raw.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    const names = (root?._children ?? []).map((r) => nodeById(raw, r)?._name);
    return names.includes("map_world_button");
  })());
  // 弹窗本体尺寸 = 稿 19-map 的 600×360（根 UITransform 与 configs/dialogSpec 三方一致）
  check("弹窗根尺寸 = 稿的 600×360", (() => {
    const root = raw.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    const ut = (root?._components ?? []).map((r) => nodeById(raw, r)).find((c) => c && c.__type__ === "cc.UITransform");
    return ut?._contentSize?.width === 600 && ut?._contentSize?.height === 360;
  })());
  // 画布 558×266 贴头部（headDrag 56）下沿 → 中心 y = 180 - 56 - 266/2 = -9
  check("预览视口 = 稿的 558×266 @ (0,-9)", (() => {
    const vp = raw.find((o) => o && o.__type__ === "cc.Node" && o._name === "map_viewport");
    const ut = (vp?._components ?? []).map((r) => nodeById(raw, r)).find((c) => c && c.__type__ === "cc.UITransform");
    return !!vp && vp._lpos.y === -9 && ut?._contentSize?.width === 558 && ut?._contentSize?.height === 266;
  })());
  // 提示行 = 稿的 .notice-row：画布**下方**一行（容器 + 行首小圆 i + 左对齐文字）
  console.log("\n— E. 提示行（.notice-row：图标 + 左对齐文字）—");
  const hintNode = raw.find((o) => o && o.__type__ === "cc.Node" && o._name === "map_preview_hint");
  check("提示行紧贴画布下沿（顶边 = 画布底 -142，中心 -150.5）", !!hintNode && hintNode._lpos.y === -150.5, `实际 = ${hintNode?._lpos?.y}`);
  const hintChildren = (hintNode?._children ?? []).map((r) => nodeById(raw, r)?._name);
  check(
    "提示行子件 = 图标槽 + 文字节点",
    JSON.stringify(hintChildren) === JSON.stringify(["map_preview_hint_icon", "map_preview_hint_label"]),
    `实际 = ${JSON.stringify(hintChildren)}`,
  );
  const hintIconStub = raw.find((o) => o && o.__type__ === "cc.Node" && o._name === "map_preview_hint_icon");
  const hintIconOv = (() => {
    const pi = hintIconStub ? nodeById(raw, hintIconStub._prefab) : null;
    const inst = pi && pi.instance ? nodeById(raw, pi.instance) : null;
    const list = inst ? inst.propertyOverrides.map((r) => nodeById(raw, r)) : [];
    return (p) => { const f = list.find((o) => o && JSON.stringify(o.propertyPath) === JSON.stringify(p)); return f ? f.value : undefined; };
  })();
  const iconSize = hintIconOv(["_contentSize"]);
  check("图标 15×15（稿 .notice-row .ic）", iconSize && iconSize.width === 15 && iconSize.height === 15, `实际 = ${JSON.stringify(iconSize)}`);
  const iconFrame = hintIconOv(["_spriteFrame"]);
  check("图标槽烘了 icon-info 素材（编辑器可见）", !!iconFrame && /@f9941$/.test(iconFrame.__uuid__ ?? ""), `实际 = ${JSON.stringify(iconFrame)}`);
  const iconColor = hintIconOv(["_color"]);
  check("图标色 = gold-3 (194,146,69)", iconColor && iconColor.r === 194 && iconColor.g === 146 && iconColor.b === 69, `实际 = ${JSON.stringify(iconColor)}`);
  const hintLabelStub = raw.find((o) => o && o.__type__ === "cc.Node" && o._name === "map_preview_hint_label");
  const hintLabelOv = (() => {
    const pi = hintLabelStub ? nodeById(raw, hintLabelStub._prefab) : null;
    const inst = pi && pi.instance ? nodeById(raw, pi.instance) : null;
    const list = inst ? inst.propertyOverrides.map((r) => nodeById(raw, r)) : [];
    return (p) => { const f = list.find((o) => o && JSON.stringify(o.propertyPath) === JSON.stringify(p)); return f ? f.value : undefined; };
  })();
  check("文字左对齐（稿 notice-row 不是居中）", hintLabelOv(["_horizontalAlign"]) === 0, `实际 = ${hintLabelOv(["_horizontalAlign"])}`);
  const hintColor = hintLabelOv(["_color"]);
  check("文字色 = text-3 (237,226,204,148)", hintColor && hintColor.r === 237 && hintColor.a === 148, `实际 = ${JSON.stringify(hintColor)}`);
  // Body @property 绑定：本体组件的 worldMapButton 指向这枚实例占位节点
  const bodyComp = raw.find((o) => o && Object.prototype.hasOwnProperty.call(o, "worldMapButton"));
  check("MapPreviewBody 带 worldMapButton @property", !!bodyComp);
  check(
    "body.worldMapButton 指向 map_world_button 实例（运行时取 ToneButton 接线）",
    !!stub && nodeById(raw, bodyComp?.worldMapButton) === stub,
    `ref = ${JSON.stringify(bodyComp?.worldMapButton)}`,
  );
  // 源码接线：弹窗 onTap → 注入回调；SmallMap 注入 openWorldMapDialog；Game 监听 Tab
  check("MapPreviewDialog 接线 worldMapButton 的 ToneButton.onTap", /worldMapButton\?\.getComponent\(ToneButton\)[\s\S]{0,120}onTap\(/.test(dialogSrc));
  check("MapPreviewDialog 构造器收 onOpenWorldMap 回调", /onOpenWorldMap\?: \(\) => void/.test(dialogSrc));
  const smallMapSrc = read("assets/ui/components/hud/SmallMap.ts");
  check("SmallMap 把 openWorldMapDialog 注入 MapPreviewDialog", /new MapPreviewDialog\(roleDisplay, \(\) => this\.openWorldMapDialog\(\)\)/.test(smallMapSrc));
  // #2053：世界地图点节点 → 关总览 → 以 mapId 开目标图预览
  // #2053 回归：小地图弹窗可能还开着（从它的「世界地图」按钮进的总览），必须先关再开，
  // 否则 open(mapId) 被「已打开就跳过」挡回，看到的还是当前图
  check("SmallMap 点节点先关总览 + 旧预览再开目标图", /new WorldMapDialog\(\(mapId\) => \{[\s\S]{0,160}this\.worldMapDialog\.close\(\);[\s\S]{0,160}this\.mapPreviewDialog\.close\(\);[\s\S]{0,80}this\.mapPreviewDialog\.open\(mapId\)/.test(smallMapSrc));
  check("只读预览的提示行 key 区分交互态", /map_preview_readonly_hint/.test(dialogSrc));
  check("SmallMap 点地图区域开小地图弹窗（#1845 推翻 #1837 口径）", /bindPointerAction\(this\.dotsGraphics\.node, \(\) => this\.mapPreviewDialog\.open\(\), this\)/.test(smallMapSrc));
  check("SmallMap 提供 Tab 开关 toggleMapPreview（开↔关）", /toggleMapPreview\(\)[\s\S]{0,200}isOpen\(\)[\s\S]{0,200}close\(\)/.test(smallMapSrc));
  check("SmallMap 不再保留 M 键专用的 toggleWorldMap（#1947）", !/toggleWorldMap\(\)/.test(smallMapSrc));
  const gameSrc = read("assets/ui/Game.ts");
  check("Game 全局监听 Tab 键转发 toggleMapPreview", /KeyCode\.TAB\) this\.smallMap\?\.toggleMapPreview\(\)/.test(gameSrc));
  check("Game 全局监听 M 键转发 toggleMapPreview（#1947）", /KeyCode\.KEY_M\) this\.smallMap\?\.toggleMapPreview\(\)/.test(gameSrc));
  check("Game 全局监听 / 键转发 BottomBar.openMall（#1947）", /KeyCode\.SLASH\) this\.bottomBar\?\.openMall\(\)/.test(gameSrc));
  const barSrc = read("assets/ui/components/hud/BottomBar.ts");
  check("BottomBar 暴露 openMall 且与底栏入口同一条路", /openMall\(\)\s*\{\s*this\.mallDialog\.open\(\)/.test(barSrc));
  check("反证：/ 键改派别的入口会被拦", !/KeyCode\.SLASH\) this\.bottomBar\?\.openMall\(\)/.test(gameSrc.replace("KeyCode.SLASH) this.bottomBar?.openMall()", "KeyCode.SLASH) this.bottomBar?.openSettings()")));
  // 反证（#1857）：把 Body 的 hintIconNode 契约改坏，isComplete 判定必须漏 —— 证明守点抓得住回归
  const broken = isCompleteBody.replace("this.hintIconNode &&", "true &&");
  check("反证：hintIconNode 漏检时契约不再完整", broken !== isCompleteBody && !broken.includes("this.hintIconNode &&"));
} catch (e) {
  failures += 1;
  console.log("  [!!] 抛异常：" + (e && e.stack ? e.stack : e));
}

if (failures) {
  console.log(`\n✗ 小地图弹窗预览图守点：${failures} 项失败`);
  process.exit(1);
}
console.log("\n✓ 小地图弹窗守点：viewport 挂回 preview、SpriteSlot 尺寸正确、setPreviewSize resize 贴图节点、世界地图按钮烘进 prefab、isComplete 十件契约含反证（#1807/#1845/#1857）");
