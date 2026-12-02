#!/usr/bin/env node
/**
 * 基础件（`ui/prefabs/lib/`）生成器 —— 第一批（#1795）
 *
 * 这三枚是「拼积木」的地基：弹窗里重复最多、以前每个生成器都现场画一遍的三种元素。
 *
 * | prefab | 替代什么 | 以前重复多少处 |
 * |---|---|---|
 * | `Scrim.prefab` | 全屏半透明遮罩（`FillRect` + `surface.scrim`） | 8 份弹窗各画一遍 |
 * | `Panel.prefab` | 圆角面板底板（`VectorPlate`，含渐变 / 描边 / 铆钉） | 10 份各画一遍 |
 * | `Divider.prefab` | 分隔线 / 标题下短金线（`FillRect` + `gold[3]`） | 14 份各画一遍 |
 *
 * 口径与 `lib/TextLabel.prefab` / `lib/ToneButton.prefab` 一致：本体给**缺省值**（通用弹窗
 * 面板 / 全屏遮罩 / 44×1 金色短线），每处差异走实例 override（尺寸、颜色）。
 *
 * 单独打开每一枚都能看到真效果：`scrim` 是全屏半透明、`panel` 是深色带铆钉的圆角板、
 * `divider` 是一条金线 —— 不是「空容器」。
 *
 * 生成器**不写 `.meta`**（uuid 写死在 meta 里，引用方从 meta 现读）；重跑本脚本只覆盖
 * `.prefab`。
 *
 * 用法：node client/tools/gen-lib-base-prefabs.cjs
 */
const { PrefabBuilder, scriptType, TOKENS } = require("./lib/prefab-builder.cjs");

/** 屏幕尺寸 = configs/utils/layout/ScreenLayout.designResolution（本项目只有一个分辨率） */
const SCREEN = { width: 1920, height: 1080 };
/** 基础件统一落在 `ui/prefabs/lib/` */
const OUT = "ui/prefabs/lib";

/** 全屏遮罩：整屏纯色填充，颜色 = `surface.scrim` */
function buildScrim() {
  const b = new PrefabBuilder("Scrim");
  const root = b.node("Scrim", null, {});
  b.ui(root, SCREEN.width, SCREEN.height);
  b.graphics(root);
  b.component(scriptType("ui/components/common/FillRect.ts.meta"), root, { fillColor: TOKENS.surface.scrim });
  return b.finish(OUT);
}

/** 圆角面板：尺寸给通用弹窗的 420×210，配色取 `VectorPlate` 缺省（= dialogFrame.panel） */
function buildPanel() {
  const b = new PrefabBuilder("Panel");
  const root = b.node("Panel", null, {});
  b.ui(root, 420, 210);
  b.graphics(root);
  b.component(scriptType("ui/components/common/VectorPlate.ts.meta"), root, {});
  return b.finish(OUT);
}

/**
 * 竖向滚动区：视口（Mask + ScrollView）+ 内容容器（顶对齐 + 纵向 Layout）
 *
 * 这对搭档以前在 22 份弹窗里各写一遍，参数一模一样。宿主拿到的是一枚实例：
 * 内容容器在 prefab 内部（`ScrollAreaContent`），宿主通过 `ScrollArea.content` 拿它，
 * 往里摆行走 `mountedChildren` 的两段 localID（见 `lib/lib-parts.cjs` 的 `addScrollArea`）。
 *
 * 尺寸给缺省的 340×322（技能列表那档），每处差异走实例 override（`_contentSize` /
 * `ScrollAreaContent|cc.Layout._spacingY`）。
 */
function buildScrollArea() {
  const b = new PrefabBuilder("ScrollArea");
  const W = 340;
  const H = 322;
  const root = b.node("ScrollArea", null, {});
  b.ui(root, W, H);
  // 内容容器：锚点顶对齐，中心落在视口中线上（与旧 `createScrollView` 同口径）
  const content = b.node("ScrollAreaContent", root, { y: H / 2 });
  b.ui(content, W, H, [0.5, 1]);
  b.layout(content, { type: "vertical", resizeMode: 1, spacingY: 3 });
  b.scrollView(root, content);
  b.component(scriptType("ui/components/common/ScrollArea.ts.meta"), root, { content: { __id__: content } });
  return b.finish(OUT);
}

/** 分隔线：44×1 金色短线（标题下那条），要长的改实例尺寸 */
function buildDivider() {
  const b = new PrefabBuilder("Divider");
  const root = b.node("Divider", null, {});
  b.ui(root, 44, 1);
  b.graphics(root);
  b.component(scriptType("ui/components/common/FillRect.ts.meta"), root, { fillColor: TOKENS.gold[3] });
  return b.finish(OUT);
}

// 顺序无关（三枚互不引用）
const outputs = [buildScrim(), buildPanel(), buildDivider(), buildScrollArea()];
for (const out of outputs) console.log(`${out.name ?? ""} ${out.nodes} 节点 / ${out.components} 组件 → ${out.path}`);
