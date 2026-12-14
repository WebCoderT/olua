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
  scrollArea: { rel: "ui/prefabs/lib/ScrollArea.prefab", root: "ScrollArea", content: "ScrollAreaContent" },
  glassPanel: { rel: "ui/prefabs/lib/GlassPanel.prefab", root: "GlassPanel" },
  /** 第二批（#1795 收尾）：Graphics / Sprite 三种载体 */
  roundPlate: { rel: "ui/prefabs/lib/RoundPlate.prefab", root: "RoundPlate" },
  circle: { rel: "ui/prefabs/lib/Circle.prefab", root: "Circle" },
  spriteSlot: { rel: "ui/prefabs/lib/SpriteSlot.prefab", root: "SpriteSlot" },
  spriteButton: { rel: "ui/prefabs/lib/SpriteButton.prefab", root: "SpriteButton" },
  /** #1819：输入框（EditBox + 引擎约定 TEXT_LABEL / PLACEHOLDER_LABEL 子节点） */
  inputField: { rel: "ui/prefabs/lib/InputField.prefab", root: "InputField" },
  /** #2061：菜单行（透明行 + 悬停染色 + 单字图标 + 右对齐小字，设计稿 38 号 `.ctx-item`） */
  menuRow: { rel: "ui/prefabs/lib/MenuRow.prefab", root: "MenuRow" },
};

/** 给实例打「几何 + 组件字段」override 的公共尾巴（第二批三种件共用） */
function geometryOverrides(root, opt) {
  const overrides = [
    { comp: `${root}|cc.UITransform`, path: ["_contentSize"], value: size(opt.w ?? 0, opt.h ?? 0) },
  ];
  if (typeof opt.x === "number" || typeof opt.y === "number") {
    overrides.push({ node: root, path: ["_lpos"], value: vec3(opt.x ?? 0, opt.y ?? 0) });
  }
  if (typeof opt.active === "boolean") {
    overrides.push({ node: root, path: ["_active"], value: opt.active });
  }
  return overrides;
}

/** 默认屏幕尺寸（`configs/utils/layout/ScreenLayout.designResolution`） */
const SCREEN = { width: 1920, height: 1080 };

/** 全屏遮罩实例（缺省铺满整屏，与旧 `screenRoot()` 的 mask 等价；`opt.color` 覆盖 FillRect 颜色） */
function addScrim(b, parentId, opt = {}) {
  const part = LIB_PARTS.scrim;
  const overrides = [
    { comp: `${part.root}|cc.UITransform`, path: ["_contentSize"], value: size(opt.w ?? SCREEN.width, opt.h ?? SCREEN.height) },
  ];
  if (opt.color) {
    overrides.push({ comp: `${part.root}|${scriptType("ui/components/common/FillRect.ts.meta")}`, path: ["fillColor"], value: opt.color });
  }
  return b.instance(parentId, {
    rel: part.rel,
    name: opt.name ?? part.root,
    overrides,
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
  // 小地图那块底板带整套渐变 / 铆钉参数（与通用弹窗底板不同）：逐字段打 override，
  // 而不是在宿主里再画一份 VectorPlate。键名就是组件字段名，值原样传。
  if (opt.plate) {
    const comp = `${part.root}|${scriptType("ui/components/common/VectorPlate.ts.meta")}`;
    for (const [key, value] of Object.entries(opt.plate)) {
      overrides.push({ comp, path: [key], value });
    }
  }
  return b.instance(parentId, { rel: part.rel, name: opt.name ?? part.root, overrides });
}

/** 分隔线实例（缺省 44×1 金色短线；给 w / h / color 覆盖） */
function addDivider(b, parentId, opt = {}) {
  const part = LIB_PARTS.divider;
  // 缺省 44×1 金线：geometryOverrides 缺省是 0×0，这里补上缺省尺寸
  const overrides = geometryOverrides(part.root, { w: 44, h: 1, ...opt });
  if (opt.color) {
    overrides.push({ comp: `${part.root}|${scriptType("ui/components/common/FillRect.ts.meta")}`, path: ["fillColor"], value: opt.color });
  }
  return b.instance(parentId, { rel: part.rel, name: opt.name ?? part.root, overrides, index: opt.index });
}

/**
 * 玻璃底板实例（`lib/GlassPanel.prefab`）：圆角 + 1px 描边 + 主体色
 *
 * 与 `b.glassPanel()` 的区别：那个是**现场画**一份（每个弹窗各存一套 Graphics + 组件参数），
 * 这个是引用共用件 —— 改圆角 / 描边只改 prefab。颜色与圆角走 override。
 */
function addGlassPanel(b, parentId, opt = {}) {
  const part = LIB_PARTS.glassPanel;
  // 与 addRoundPlate / addCircle / addSpriteSlot 同口径：几何 + active 走公共尾巴，
  // `index` 交给 b.instance（模板行 / 角标的 inactive 态与渲染顺序都要能表达）。
  const overrides = geometryOverrides(part.root, opt);
  const comp = `${part.root}|${scriptType("ui/components/common/GlassPanel.ts.meta")}`;
  if (opt.fill) overrides.push({ comp, path: ["fill"], value: opt.fill });
  if (opt.border) overrides.push({ comp, path: ["border"], value: opt.border });
  if (typeof opt.radius === "number") overrides.push({ comp, path: ["radius"], value: opt.radius });
  return b.instance(parentId, { rel: part.rel, name: opt.name ?? part.root, overrides, index: opt.index });
}

/**
 * 竖向滚动区实例（`lib/ScrollArea.prefab`）
 *
 * 视口尺寸走 `_contentSize`；行间距走实例 override 打到 prefab 内部的
 * `ScrollAreaContent|cc.Layout._spacingY`（组件的 fileId 直接当一段 localID 用，
 * 跨 prefab 改组件属性不需要多段）。
 */
function addScrollArea(b, parentId, opt = {}) {
  const part = LIB_PARTS.scrollArea;
  const overrides = [
    { comp: `${part.root}|cc.UITransform`, path: ["_contentSize"], value: size(opt.w ?? 340, opt.h ?? 322) },
  ];
  if (typeof opt.x === "number" || typeof opt.y === "number") {
    overrides.push({ node: part.root, path: ["_lpos"], value: vec3(opt.x ?? 0, opt.y ?? 0) });
  }
  // 内容容器贴顶：`ScrollArea.prefab` 本体的 `_lpos.y` 是「缺省视口高 / 2」（322/2 = 161），
  // 换了视口高就必须一起改，否则内容整体偏上（视口 308 高时偏 7px，第一段被 Mask 切掉半行）。
  overrides.push({ node: part.content, path: ["_lpos"], value: vec3(0, (opt.h ?? 322) / 2, 0) });
  if (typeof opt.spacingY === "number") {
    overrides.push({ comp: `${part.content}|cc.Layout`, path: ["_spacingY"], value: opt.spacingY });
  }
  // 内容容器 Layout 的任意字段 override（键 = cc.Layout 序列化字段名，如 _layoutType /
  // _spacingX / _paddingLeft）：网格列表（GRID + 两列 + padding）这类排布口径由调用方给，
  // 底板只管「竖向滚动 + 行距」的缺省形态。
  if (opt.layout) {
    for (const [key, value] of Object.entries(opt.layout)) {
      overrides.push({ comp: `${part.content}|cc.Layout`, path: [key], value });
    }
  }
  return b.instance(parentId, { rel: part.rel, name: opt.name ?? part.root, overrides });
}

/**
 * 往滚动区的内容容器里挂节点（两段 localID：实例根 → `ScrollAreaContent`）
 *
 * 挂到实例根不行 —— `cc.Layout` 在内容容器上，挂根上既不参与排布也不随内容滚动。
 */
function mountInScrollArea(b, scrollId, build) {
  const part = LIB_PARTS.scrollArea;
  return b.mountChildren(scrollId, build, { rel: part.rel, into: part.content });
}

/**
 * 圆角板实例（`lib/RoundPlate.prefab`）：`RoundRect` 组件载体
 *
 * 替代 `b.roundRect(name, parent, {fill, stroke, lineWidth, radius})` —— 外观只在那一份
 * prefab 里定义，这里只把差异打成 override。`lineWidth: 0` 只填充、透明 fill + 正数
 * lineWidth 只描边，语义与组件一致。
 */
function addRoundPlate(b, parentId, opt = {}) {
  const part = LIB_PARTS.roundPlate;
  const overrides = geometryOverrides(part.root, opt);
  const comp = `${part.root}|${scriptType("ui/components/common/RoundRect.ts.meta")}`;
  if (opt.fill) overrides.push({ comp, path: ["fillColor"], value: opt.fill });
  if (opt.stroke) overrides.push({ comp, path: ["strokeColor"], value: opt.stroke });
  if (typeof opt.lineWidth === "number") overrides.push({ comp, path: ["lineWidth"], value: opt.lineWidth });
  if (typeof opt.radius === "number") overrides.push({ comp, path: ["radius"], value: opt.radius });
  return b.instance(parentId, { rel: part.rel, name: opt.name ?? part.root, overrides, index: opt.index });
}

/**
 * 实心圆实例（`lib/Circle.prefab`）：`FillCircle` 组件载体
 *
 * 替代 `b.fillCircle()`；直径取 `min(width,height)`，所以 `w/h` 一起给。
 */
function addCircle(b, parentId, opt = {}) {
  const part = LIB_PARTS.circle;
  const overrides = geometryOverrides(part.root, opt);
  const comp = `${part.root}|${scriptType("ui/components/common/FillCircle.ts.meta")}`;
  if (opt.fill) overrides.push({ comp, path: ["fillColor"], value: opt.fill });
  return b.instance(parentId, { rel: part.rel, name: opt.name ?? part.root, overrides, index: opt.index });
}

/**
 * 贴图槽实例（`lib/SpriteSlot.prefab`）：空 `cc.Sprite`
 *
 * 替代「裸 `cc.Sprite` 节点」：运行时填帧的地方直接挂一枚实例（槽位就是那枚实例）；
 * 有静态图的地方把 `frame` 传进来（prefab 里 `_spriteFrame` 的原值，含 `__uuid__` +
 * `__expectedType__`），编辑器打开就能看到那张图。`color` 是可选的 `cc.Color` 覆盖。
 */
function addSpriteSlot(b, parentId, opt = {}) {
  const part = LIB_PARTS.spriteSlot;
  const name = opt.name ?? part.root;
  const overrides = geometryOverrides(part.root, opt);
  // 改了名的实例必须带 `["_name"]` override：引擎实例化嵌套 prefab 时占位节点的
  // `_name` 会被 prefab 本体根名覆盖（`createNodeWithPrefab` 用 `_iN$t` 重定向后
  // 逐字段拷贝），不带 override 的运行时名字永远是 "SpriteSlot" —— 按名字找节点的
  // 代码（角色信息弹窗的 bindSlots）全部落空（#1851）。
  if (name !== part.root) overrides.push({ node: part.root, path: ["_name"], value: name });
  const comp = `${part.root}|cc.Sprite`;
  if (opt.frame) overrides.push({ comp, path: ["_spriteFrame"], value: opt.frame });
  if (opt.color) overrides.push({ comp, path: ["_color"], value: opt.color });
  // #2178 复检：帧图适配必须在 prefab 里烘死（SizeMode.SCALE_TO_FIT=3），
  // 不许运行时 setScale —— TS 只允许填数据，不允许改几何。
  if (typeof opt.sizeMode === "number") overrides.push({ comp, path: ["_sizeMode"], value: opt.sizeMode });
  if (typeof opt.opacity === "number") {
    overrides.push({ comp: `${part.root}|cc.UIOpacity`, path: ["_opacity"], value: opt.opacity });
  }
  return b.instance(parentId, { rel: part.rel, name, overrides, index: opt.index });
}

/**
 * 贴图按钮实例（`lib/SpriteButton.prefab`）：`cc.Sprite` + `cc.Button`
 *
 * 老弹窗的「贴图 + 按钮」键（NpcDialog 翻页 / 提交 / 接取、外壳关闭键）用它；
 * `Button` 在本体里，运行时按名 `getComponent(Button)` 仍拿得到。
 */
function addSpriteButton(b, parentId, opt = {}) {  const part = LIB_PARTS.spriteButton;
  const overrides = geometryOverrides(part.root, opt);
  const comp = `${part.root}|cc.Sprite`;
  if (opt.frame) overrides.push({ comp, path: ["_spriteFrame"], value: opt.frame });
  if (opt.color) overrides.push({ comp, path: ["_color"], value: opt.color });
  if (typeof opt.opacity === "number") {
    overrides.push({ comp: `${part.root}|cc.UIOpacity`, path: ["_opacity"], value: opt.opacity });
  }
  return b.instance(parentId, { rel: part.rel, name: opt.name ?? part.root, overrides, index: opt.index });
}

/**
 * 菜单行实例（`lib/MenuRow.prefab`，#2061，设计稿 38 号 `.ctx-item`）
 *
 * 一行 = 单字图标 + 主文案 + 右侧小字；**默认完全透明**，只有悬停才染一层金 / 朱红。
 * 初始文案走本组件的 props（嵌套实例改不到内部 `TextLabel`），运行时仍由
 * `MenuRow.setRow` 按配置表覆盖（数据驱动，prefab 只做示例）。
 */
function addMenuRow(b, parentId, opt = {}) {
  const part = LIB_PARTS.menuRow;
  const overrides = geometryOverrides(part.root, { w: 160, h: 32, ...opt });
  const comp = `${part.root}|${scriptType("ui/components/common/MenuRow.ts.meta")}`;
  if (opt.icon !== undefined) overrides.push({ comp, path: ["iconText"], value: opt.icon });
  if (opt.label !== undefined) overrides.push({ comp, path: ["labelText"], value: opt.label });
  if (opt.hint !== undefined) overrides.push({ comp, path: ["hintText"], value: opt.hint });
  return b.instance(parentId, { rel: part.rel, name: opt.name ?? part.root, overrides, index: opt.index });
}

/**
 * 输入框实例（`lib/InputField.prefab`，#1819）：GlassPanel 底 + EditBox 挂根 +
 * 引擎约定名字的 `TEXT_LABEL` / `PLACEHOLDER_LABEL` 子节点
 *
 * 本体缺省 = 登录页账号框那档（408×44 / 字号 14 / 行高 34 / 占位 "请输入" / 不掩码）。
 * `opt.placeholder` 同时打 `_placeholder`（运行时占位）与 `PLACEHOLDER_LABEL._string`
 * （编辑器显示）—— 两者不同源就会出现「编辑器一套、运行时一套」的分叉。`opt.password`
 * 掩码。消费方拿到占位节点后 `getComponent(EditBox)` 直取（EditBox 挂实例根）。
 *
 * **几何必须写全**：根 / 底板 / 编辑区 / 两枚 label 四层一起改。只改根（`_contentSize`）
 * 会造出「框里有框 + 文字跑到框外」—— 底板是 GlassPanel 实例（自己 408×44 的 override），
 * 两枚 label 的 406×44 与 `(-202, 22)` 也是按 408×44 烘死的；输入框一旦不是缺省尺寸，
 * 这三层就与根错位（13 页页脚的 460×32 就踩了这个坑）。
 */
function addInputField(b, parentId, opt = {}) {
  const part = LIB_PARTS.inputField;
  const w = opt.w ?? 408;
  const h = opt.h ?? 44;
  const overrides = geometryOverrides(part.root, { w, h, x: opt.x, y: opt.y, active: opt.active });
  // 图标槽（#1826）：frame 走 override 给（编辑器可见），active=true 才占位；
  // 编辑区几何按两侧槽宽让位（与 InputField.applyLayout 同一套算法）
  const slotWidth = 40;
  let left = 0;
  let right = 0;
  if (opt.prefixFrame) {
    left = slotWidth;
    overrides.push({ node: "prefix_icon", path: ["_active"], value: true });
    overrides.push({ comp: "prefix_icon|cc.Sprite", path: ["_spriteFrame"], value: opt.prefixFrame });
  }
  if (opt.suffixFrame) {
    right = slotWidth;
    overrides.push({ node: "suffix_icon", path: ["_active"], value: true });
    overrides.push({ comp: "suffix_icon|cc.Sprite", path: ["_spriteFrame"], value: opt.suffixFrame });
  }
  const editWidth = opt.editWidth ?? Math.max(w - left - right, 0);
  overrides.push({ node: "edit", path: ["_lpos"], value: vec3(-w / 2 + left + editWidth / 2, 0, 0) });
  // `_contentSize` 在 **UITransform 组件**上，不在节点上 —— override 目标写成 `node` 只会
  // 往 Node 实例写一个不存在的字段，引擎静默忽略（`_lpos` 反过来只在节点上，目标写组件也无效）。
  overrides.push({ comp: "edit|cc.UITransform", path: ["_contentSize"], value: size(editWidth, h) });
  // 两枚 label 是 `edit` 的子节点、anchor (0,1)（左上）：宽 = 编辑区 − 2（左右各留 1px），
  // 位置 = 编辑区左上角内缩 2 / 顶部对齐（label 高 = 编辑区高，`_verticalAlign` CENTER 让字居中）
  const labelWidth = Math.max(editWidth - 2, 0);
  for (const labelName of ["TEXT_LABEL", "PLACEHOLDER_LABEL"]) {
    overrides.push({ comp: `${labelName}|cc.UITransform`, path: ["_contentSize"], value: size(labelWidth, h) });
    overrides.push({ node: labelName, path: ["_lpos"], value: vec3(-editWidth / 2 + 2, h / 2, 0) });
  }
  // 底板是本 prefab 内的 GlassPanel 组件载体：尺寸必须跟着根走，否则「框里还有一层框」。
  // （底板当初若做成 GlassPanel 实例，这条 override 会落在「实例里套实例」的内部组件上，
  //  引擎展开本件时目标还没展开、targetMap 里查不到，静默跳过 —— 所以本体改成内联。）
  overrides.push({ comp: "plate|cc.UITransform", path: ["_contentSize"], value: size(w, h) });
  if (opt.placeholder != null) {
    overrides.push({ comp: "edit|cc.EditBox", path: ["_placeholder"], value: opt.placeholder });
    // 两枚 cc.Label 分属 TEXT_LABEL / PLACEHOLDER_LABEL 宿主，键必须带宿主名区分
    overrides.push({ comp: "PLACEHOLDER_LABEL|cc.Label", path: ["_string"], value: opt.placeholder });
  }
  if (opt.password != null) {
    overrides.push({ comp: "edit|cc.EditBox", path: ["_inputFlag"], value: opt.password ? 0 : 5 });
  }
  return b.instance(parentId, { rel: part.rel, name: opt.name ?? part.root, overrides, index: opt.index });
}

module.exports = {
  LIB_PARTS,
  SCREEN,
  addScrim,
  addPanel,
  addDivider,
  addGlassPanel,
  addScrollArea,
  mountInScrollArea,
  addRoundPlate,
  addCircle,
  addSpriteSlot,
  addSpriteButton,
  addInputField,
  addMenuRow,
  /** `FillRect` 的缺省金色，供调用方比较「是否等于 prefab 缺省」 */
  DIVIDER_DEFAULT_COLOR: TOKENS.gold[3],
};
