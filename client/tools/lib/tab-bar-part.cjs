/**
 * 页签条挂载件（#1681）—— 给各弹窗生成器一行挂上 `TabBar.prefab` 实例
 *
 * 为什么抽出来：8 份弹窗的「页签行 → TabBar 实例」只在**四个数**上不同（宽 / 高 / 间距 / 字号）
 * 与一个摆位（x, y）。各生成器自己拼 override 列表，必然出现「七处写了 84、一处写成 86」
 * 这类漂移 —— 而且 override 的 `comp` 键要拼 `TabBar|<TabStrip 压缩 uuid>`，写错就是
 * **孤儿 override**（编辑器静默忽略，只在预览里看出页签尺寸没变）。
 *
 * 只 override 与 TabBar.prefab 缺省不同的项吗？不 —— 这里**四位几何一律显式写**，
 * 因为各窗的几何来源是 configs，而 TabBar.prefab 的缺省是「邮件窗基准」，
 * 依赖缺省 = 改一次基准会静默改掉所有窗。
 *
 * 文案不在这里：嵌套实例第三层的文字改不动（#1676），真实文案由
 * `TabStrip.setup({ texts })` 运行时写，prefab 里只留占位「页签」。
 *
 * @param b builder（`PrefabBuilder` 或任何有 `instance()` 的同类）
 * @param parentId 挂到哪个节点下
 * @param opt.name 条根节点名（各窗的契约名）
 * @param opt.x / opt.y 条根摆位（条内居中排布，所以 x = 整行中心）
 * @param opt.itemWidth / opt.itemHeight / opt.gap / opt.fontSize 条级几何（取自该窗 layout）
 * @returns 占位节点 id（Body 的 `tabBarNode` 引用它）
 */
const { scriptType, vec3 } = require("./prefab-builder.cjs");

const TAB_BAR_REL = "ui/prefabs/lib/TabBar.prefab";

function addTabBar(b, parentId, opt) {
  if (!opt.name) throw new Error("addTabBar: 缺 name");
  for (const key of ["itemWidth", "itemHeight", "gap", "fontSize"]) {
    if (typeof opt[key] !== "number" || !isFinite(opt[key])) {
      throw new Error(`addTabBar(${opt.name}): ${key} 必须是数字，实际 ${opt[key]}`);
    }
  }
  const TAB_STRIP = scriptType("/ui/components/dialogs/TabStrip.ts.meta");
  return b.instance(parentId, {
    rel: TAB_BAR_REL,
    name: opt.name,
    overrides: [
      { node: "TabBar", path: ["_name"], value: opt.name },
      { node: "TabBar", path: ["_lpos"], value: vec3(opt.x ?? 0, opt.y ?? 0, 0) },
      { comp: `TabBar|${TAB_STRIP}`, path: ["itemWidth"], value: opt.itemWidth },
      { comp: `TabBar|${TAB_STRIP}`, path: ["itemHeight"], value: opt.itemHeight },
      { comp: `TabBar|${TAB_STRIP}`, path: ["gap"], value: opt.gap },
      { comp: `TabBar|${TAB_STRIP}`, path: ["fontSize"], value: opt.fontSize },
    ],
  });
}

module.exports = { addTabBar, TAB_BAR_REL };
