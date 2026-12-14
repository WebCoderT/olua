/**
 * 页签条挂载件（用户 2026-12-15 定：全站 ChatBox TabsAnchor 口径）
 *
 * 弹窗 prefab 里不再放固定 6 槽的 `lib/TabBar.prefab` 嵌套实例（编辑器里多出 4 颗「页签」、
 * 而且删不掉），改为一枚普通锚点节点 + N 颗真实静态页签；N = 该窗真实页签数。
 * `TabStrip` 组件挂在锚点上，slots 指这些静态页签 —— TS 只写文案 / 选中态，不建 UI。
 * `lib/TabBar.prefab` 已删除；Lottery / Leaderboard 也改成静态页签。
 */
const { scriptType, vec3, size } = require("./prefab-builder.cjs");

/**
 * @param b builder（PrefabBuilder 或同类）
 * @param parentId 挂到哪个节点下
 * @param opt.name 条根节点名（各窗契约名）
 * @param opt.x / opt.y 条根摆位（条内居中排布，所以 x = 整行中心）
 * @param opt.itemWidth / opt.itemHeight / opt.gap / opt.fontSize 条级几何（取自该窗 layout）
 * @param opt.texts 静态页签文案（数量 = 真实页签数）
 * @param opt.dot 是否给页签挂 Dot.prefab（邮件未读角标）
 * @returns 锚点节点 id（Body 的 `tabBarNode` 引用它）
 */
function addTabsAnchor(b, parentId, opt) {
  if (!opt.name) throw new Error("addTabsAnchor: 缺 name");
  for (const key of ["itemWidth", "itemHeight", "gap", "fontSize"]) {
    if (typeof opt[key] !== "number" || !isFinite(opt[key])) {
      throw new Error(`addTabsAnchor(${opt.name}): ${key} 必须是数字，实际 ${opt[key]}`);
    }
  }
  if (!Array.isArray(opt.texts) || !opt.texts.length) throw new Error(`addTabsAnchor(${opt.name}): texts 必须是非空数组`);
  const TAB_STRIP = scriptType("ui/components/dialogs/TabStrip.ts.meta");
  const n = opt.texts.length;
  const total = n * opt.itemWidth + (n - 1) * opt.gap;
  const anchor = b.group(opt.name, parentId, { x: opt.x ?? 0, y: opt.y ?? 0, w: total, h: opt.itemHeight });
  const slots = [];
  opt.texts.forEach((text, i) => {
    const x = -total / 2 + opt.itemWidth / 2 + i * (opt.itemWidth + opt.gap);
    const { node, item } = b.tabItem(`Tab${i}`, anchor, {
      x, y: 0, w: opt.itemWidth, h: opt.itemHeight, fontSize: opt.fontSize, text,
    });
    if (opt.dot) {
      const dot = b.instance(node, {
        rel: "ui/prefabs/lib/Dot.prefab",
        name: "TabDot",
        overrides: [
          { node: "Dot", path: ["_name"], value: "TabDot" },
          { node: "Dot", path: ["_lpos"], value: vec3(14, 10, 0) },
          { node: "Dot", path: ["_contentSize"], value: size(16, 16) },
          { node: "Dot", path: ["_active"], value: false },
        ],
      });
      b.objs[item].dotNode = { __id__: dot };
    }
    slots.push(node);
  });
  b.custom(TAB_STRIP, anchor, {
    gap: opt.gap,
    itemWidth: opt.itemWidth,
    itemHeight: opt.itemHeight,
    fontSize: opt.fontSize,
    slots: slots.map((id) => ({ __id__: id })),
  });
  return anchor;
}

/** 兼容旧名字：生成器里写 addTabBar 的也走静态锚点 */
const addTabBar = addTabsAnchor;

module.exports = { addTabsAnchor, addTabBar };
