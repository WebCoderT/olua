/**
 * 页签条 prefab 生成器（#1681 组件库批次三）
 *
 * 生成 `ui/prefabs/lib/TabBar.prefab` —— 根（`TabStrip` 组件 + UITransform）+ **6 颗页签**，
 * 每颗是 `TabItem.prefab` 的嵌套实例（自带 `TextLabel` 与 `Dot`）。
 *
 * 为什么是 6：全仓最多的窗是邮件（5 颗）与社交（5 颗），4 颗会不够；再多就浪费 ——
 * `TabStrip.ensureSlots()` 会在不够时按 `tabItemPrefab` 补，所以 6 只是「常用的都装得下」。
 *
 * 几何缺省 = **邮件窗基准 84×26 / 间距 6**（用户口径「以 maildialog 中的 tab 样式为基准」）：
 * 6 颗居中排布，x = -267 + 42 + i·90 = -225 … 225。各窗真实尺寸由实例 override
 * `TabStrip.itemWidth / itemHeight / fontSize` 给（条内排布在 `setup()` 里重算），
 * 所以这份 prefab 的 6 颗只是**编辑器里看到的样子**。
 *
 * 文案是占位「页签」：各窗文案不同而嵌套实例第三层的文字改不动（#1676），
 * 真实文案由 `TabStrip.setup({texts})` 运行时写。
 *
 * 用法：node client/tools/gen-tab-bar-prefab.cjs
 */
const { PrefabBuilder, scriptType, prefabFileIds, metaOf, vec3 } = require("./lib/prefab-builder.cjs");

/** 槽位数（见文件头注释：6 是「常用页签数都装得下」） */
const SLOTS = 6;
/** 缺省页签尺寸与间距 = 邮件窗基准 */
const ITEM_W = 84;
const ITEM_H = 26;
const GAP = 6;
/** 缺省字号 = 邮件窗基准 f12 */
const FONT_SIZE = 12;

function buildTabBar() {
  const b = new PrefabBuilder("TabBar");
  const TAB_STRIP = scriptType("/ui/components/dialogs/TabStrip.ts.meta");
  const TAB_ITEM_TYPE = scriptType("/ui/components/dialogs/TabItem.ts.meta");
  const tabItem = metaOf("ui/prefabs/lib/TabItem.prefab.meta");
  const tabItemFileIds = prefabFileIds("ui/prefabs/lib/TabItem.prefab");

  const total = SLOTS * ITEM_W + (SLOTS - 1) * GAP;
  const root = b.node("TabBar", null);
  b.ui(root, total, ITEM_H);

  const slots = [];
  for (let i = 0; i < SLOTS; i += 1) {
    const x = -total / 2 + ITEM_W / 2 + i * (ITEM_W + GAP);
    slots.push(
      b.instance(root, {
        rel: "ui/prefabs/lib/TabItem.prefab",
        name: `Tab${i}`,
        overrides: [
          { node: "TabItem", path: ["_name"], value: `Tab${i}` },
          { node: "TabItem", path: ["_lpos"], value: vec3(x, 0, 0) },
          { comp: "TabItem|cc.UITransform", path: ["_contentSize"], value: { __type__: "cc.Size", width: ITEM_W, height: ITEM_H } },
        ],
      }),
    );
  }
  if (!tabItemFileIds.comps[`TabItem|${TAB_ITEM_TYPE}`]) {
    throw new Error("TabItem.prefab 里找不到 TabItem 组件（fileId 表读不到，生成器与 prefab 不同步？）");
  }

  b.component(TAB_STRIP, root, {
    gap: GAP,
    itemWidth: ITEM_W,
    itemHeight: ITEM_H,
    fontSize: FONT_SIZE,
    slots: slots.map((id) => ({ __id__: id })),
    tabItemPrefab: { __uuid__: tabItem.uuid, __expectedType__: "cc.Prefab" },
  });
  return b.finish("ui/prefabs/lib");
}

const out = buildTabBar();
console.log(`TabBar: ${out.nodes} 节点 / ${out.components} 组件 → ${out.path}`);
