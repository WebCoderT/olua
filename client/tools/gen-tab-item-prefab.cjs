/**
 * 页签项 prefab 生成器（#1681 起接管；此前这份 prefab 无生成器，靠编辑器手摆）
 *
 * 生成 `ui/prefabs/lib/TabItem.prefab` —— 单颗页签：
 * 根（`TabItem` 组件 + UITransform + Graphics）+ `TabLabel`（`TextLabel` 实例）+ `TabDot`（`Dot` 实例）。
 *
 * 为什么改由生成器接管：`TabBar.prefab` 要把 6 颗页签烘成 **TabItem 的嵌套实例**（款式只有
 * 一份来源，改 TabItem 即全条生效），而嵌套实例要按**目标 prefab 内部的 fileId** 定位 override ——
 * 靠编辑器手摆的 prefab 每次改版都会让 fileId 漂。收进生成器后 `prefabFileIds()` 能稳定读到。
 *
 * `TabDot` 是本批新增（#1681）：页签右上角的未读红点从各弹窗手摆的 `FillCircle` + 数字 Label
 * 收敛成 `Dot.prefab` 实例。「有新消息」= 点存在，「没有」= 节点 `active = false`（`active: false`
 * 烘在实例上，运行时 `TabItem.setDot()` 打开）。位置抄 MailDialog.ts 内联 layout.tabs.dotOffset 的 (14,10)（#1879 起配置已删）
 * —— 正好落在两字标题右缘、并探出页签上沿，与邮件窗现观感一致。
 *
 * 几何（105×24 / 字号 11 / 不换行）是衣柜两窗的现值，`TabStrip` 会在 `setup()` 里按各窗
 * 的 `itemWidth` / `itemHeight` 重设尺寸，所以本体这一份只当「编辑器里的缺省样子」。
 *
 * 用法：node client/tools/gen-tab-item-prefab.cjs
 */
const { PrefabBuilder, scriptType } = require("./lib/prefab-builder.cjs");

/** 页签字号（= tokens.fontSize.f11；TOKENS 快照没有 fontSize 段，按令牌现值直写） */
const TAB_FONT_SIZE = 11;
/** 页签字行高（= tokens.fontSize.f11 的配套行高 14） */
const TAB_LINE_HEIGHT = 14;
/** 缺省页签尺寸（衣柜窗现值；各窗真实尺寸由 TabStrip.setup 覆写） */
const TAB_WIDTH = 105;
const TAB_HEIGHT = 24;
/** 未读红点相对页签中心的偏移（= MailDialog.ts 内联 layout.tabs.dotOffset） */
const DOT_OFFSET_X = 14;
const DOT_OFFSET_Y = 10;

function buildTabItem() {
  const b = new PrefabBuilder("TabItem");
  const TAB_ITEM = scriptType("/ui/components/dialogs/TabItem.ts.meta");

  const root = b.node("TabItem", null);
  b.ui(root, TAB_WIDTH, TAB_HEIGHT);
  b.graphics(root);

  const labelNode = b.text("TabLabel", root, {
    w: TAB_WIDTH,
    h: TAB_HEIGHT,
    x: 0,
    y: 0,
    fontSize: TAB_FONT_SIZE,
    lineHeight: TAB_LINE_HEIGHT,
    hAlign: 1,
    vAlign: 1,
    // NONE：页签宽高由条决定，文字不参与布局
    overflow: 0,
    text: "页签",
  });

  // 未读红点：Dot.prefab 实例，缺省隐藏（active:false 走 override）
  const dotNode = b.instance(root, {
    rel: "ui/prefabs/lib/Dot.prefab",
    name: "TabDot",
    overrides: [
      { node: "Dot", path: ["_name"], value: "TabDot" },
      { node: "Dot", path: ["_lpos"], value: { __type__: "cc.Vec3", x: DOT_OFFSET_X, y: DOT_OFFSET_Y, z: 0 } },
      { comp: "Dot|cc.UITransform", path: ["_contentSize"], value: { __type__: "cc.Size", width: 16, height: 16 } },
      { node: "Dot", path: ["_active"], value: false },
    ],
  });

  // 组件最后挂：labelNode / dotNode 要指向已建好的实例占位节点
  b.component(TAB_ITEM, root, {
    labelNode: { __id__: labelNode },
    dotNode: { __id__: dotNode },
  });
  return b.finish("ui/prefabs/lib");
}

const out = buildTabItem();
console.log(`TabItem: ${out.nodes} 节点 / ${out.components} 组件 → ${out.path}`);
