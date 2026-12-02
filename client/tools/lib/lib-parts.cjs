/**
 * 基础件（`ui/prefabs/lib/`）的**唯一引用入口**（#1795）
 *
 * 「弹窗里每一块可见元素都是别的 prefab 的实例」—— 那么每处引用都必须走这里，
 * 而不是各生成器自己拼路径字符串：路径写错一个字符，prefab 里就是一格空槽，
 * 编辑器看不出来、运行时才变成空白（#1655 同款坑）。
 *
 * 现在这一批（第一批）：
 *
 * | 键 | prefab | 替代什么 | 差异怎么表达 |
 * |---|---|---|---|
 * | `scrim` | `lib/Scrim.prefab` | 全屏半透明遮罩 | 尺寸（多为 1920×1080，脚本给缺省） |
 * | `panel` | `lib/Panel.prefab` | 圆角面板底板（VectorPlate） | 尺寸 + 位置 |
 * | `divider` | `lib/Divider.prefab` | 分隔线 / 短金线 | 尺寸 + 位置 + 颜色 |
 *
 * 颜色改法：`addDivider({color})` 会把 `fillColor` 打在实例的组件上（不是改 prefab 本体）；
 * 需要整批换色时改 `lib/Divider.prefab` 的缺省值 —— 那就是「一份」的意义。
 *
 * 生成器用法：
 * ```js
 * const { addScrim, addPanel, addDivider } = require("./lib/lib-parts.cjs");
 * const mask = addScrim(b, root, { name: "confirm_mask" });
 * const panel = addPanel(b, root, { name: "confirm_panel", w: 420, h: 210 });
 * addDivider(b, panel, { name: "confirm_underline", x: 0, y: 47, w: 44 });
 * ```
 */
const { scriptType, size, vec3, TOKENS } = require("./prefab-builder.cjs");

/** 三枚基础件的路径与根节点名（`root` 是 override 的锚点） */
const LIB_PARTS = {
  scrim: { rel: "ui/prefabs/lib/Scrim.prefab", root: "Scrim" },
  panel: { rel: "ui/prefabs/lib/Panel.prefab", root: "Panel" },
  divider: { rel: "ui/prefabs/lib/Divider.prefab", root: "Divider" },
};

/** 默认屏幕尺寸（`configs/utils/layout/ScreenLayout.designResolution`） */
const SCREEN = { width: 1920, height: 1080 };

/** 全屏遮罩实例（缺省铺满整屏，与旧 `screenRoot()` 的 mask 等价） */
function addScrim(b, parentId, opt = {}) {
  const part = LIB_PARTS.scrim;
  return b.instance(parentId, {
    rel: part.rel,
    name: opt.name ?? part.root,
    overrides: [
      { comp: `${part.root}|cc.UITransform`, path: ["_contentSize"], value: size(opt.w ?? SCREEN.width, opt.h ?? SCREEN.height) },
    ],
  });
}

/** 圆角面板实例（尺寸与位置给调用方；配色继承 `lib/Panel.prefab`） */
function addPanel(b, parentId, opt = {}) {
  const part = LIB_PARTS.panel;
  const overrides = [
    { comp: `${part.root}|cc.UITransform`, path: ["_contentSize"], value: size(opt.w ?? 420, opt.h ?? 210) },
  ];
  if (typeof opt.x === "number" || typeof opt.y === "number") {
    overrides.push({ node: part.root, path: ["_lpos"], value: vec3(opt.x ?? 0, opt.y ?? 0) });
  }
  return b.instance(parentId, { rel: part.rel, name: opt.name ?? part.root, overrides });
}

/** 分隔线实例（缺省 44×1 金色短线；给 w / h / color 覆盖） */
function addDivider(b, parentId, opt = {}) {
  const part = LIB_PARTS.divider;
  const overrides = [
    { comp: `${part.root}|cc.UITransform`, path: ["_contentSize"], value: size(opt.w ?? 44, opt.h ?? 1) },
  ];
  if (typeof opt.x === "number" || typeof opt.y === "number") {
    overrides.push({ node: part.root, path: ["_lpos"], value: vec3(opt.x ?? 0, opt.y ?? 0) });
  }
  if (opt.color) {
    overrides.push({ comp: `${part.root}|${scriptType("ui/components/common/FillRect.ts.meta")}`, path: ["fillColor"], value: opt.color });
  }
  return b.instance(parentId, { rel: part.rel, name: opt.name ?? part.root, overrides });
}

module.exports = {
  LIB_PARTS,
  SCREEN,
  addScrim,
  addPanel,
  addDivider,
  /** `FillRect` 的缺省金色，供调用方比较「是否等于 prefab 缺省」 */
  DIVIDER_DEFAULT_COLOR: TOKENS.gold[3],
};
