#!/usr/bin/env node
/**
 * `lib/InputField.prefab` 生成器（#1819）—— 输入框公用基础件
 *
 * 登录页整版静态化（#1815）时 EditBox 直接内联在 LoginView.prefab 里，textLabel /
 * placeholderLabel 没序列化，引擎运行时按 `getChildByName('TEXT_LABEL')` 懒建默认
 * Label（字符串就是 "Label"、位置 (0,0)）—— 编辑器里显示 "Label"、占位文案贴不上
 * （#1819 用户实测截图）。修复口径升级：输入框抽成 lib 基础件，"能拆的都拆"（用户口径）。
 *
 * 结构（编辑器官方约定形态：edit-box.ts `_updateTextLabel` 按**名字**找子节点复用）：
 * - 根节点 `InputField`：UITransform + `cc.EditBox`（`_textLabel` / `_placeholderLabel`
 *   指向两枚 label 子节点；`_background` 给 null —— 底板是 GlassPanel 实例不是 Sprite，
 *   引擎的 `_syncSize` 只在有 background 时才碰它）。
 * - `plate`：GlassPanel **组件载体**（内联画，非 lib 实例）—— 输入框底板，缺省 = 登录页
 *   那款 sunken 底 + 描边圆角 4。内联的理由见 build 内注释（实例内部组件的尺寸 override
 *   命中不了）。
 * - `TEXT_LABEL` / `PLACEHOLDER_LABEL`：内联 cc.Label（lib 基础件内部允许内联）——
 *   名字是引擎约定，必须一字不差；字体烘 TextLabel 同款 TTFFont（uuid 现读）。
 *
 * 本体给缺省值（登录页账号框那档 408×44 / 字号 14 / 行高 34 / "请输入"），每处差异走
 * 实例 override（尺寸、占位文案、inputFlag、label 内容尺寸）。两枚 label 的 anchor /
 * 摆位 / maxLength 逐字段对齐引擎官方默认 EditBox 模板（见 build 内注释）。
 *
 * 生成器写 `.prefab` + `.meta`（meta 只在缺失时写，uuid 固定 —— 引用方从 meta 现读）。
 *
 * 用法：node client/tools/gen-input-field-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { PrefabBuilder, TOKENS, scriptType, vec2, color } = require("./lib/prefab-builder.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(PROJECT_ROOT, "assets");
const REL = "ui/prefabs/lib/InputField.prefab";

/** 登录页色板同款（tokens 直取，不抄值） */
const P = {
  ink: TOKENS.text[1],
  faint: TOKENS.text[4],
  fieldFill: TOKENS.surface.input,
  line: TOKENS.line[2],
};

/** 字体引用（与 TextLabel 本体同款 TTFFont，uuid 现读不手抄） */
const textLabelFont = (() => {
  const prefab = JSON.parse(fs.readFileSync(path.join(ASSETS, "ui/prefabs/lib/TextLabel.prefab"), "utf8"));
  const label = prefab.find((o) => o && o.__type__ === "cc.Label");
  if (!label?._font?.__uuid__) throw new Error("TextLabel.prefab 里找不到 cc.Label._font（字体 uuid 现读失败）");
  return label._font;
})();

/** 内联 cc.Label（TEXT_LABEL / PLACEHOLDER_LABEL 用；字段口径 = TextLabel 本体） */
function inlineLabel(b, nodeId, opt) {
  return b.component("cc.Label", nodeId, {
    _sharedMaterial: null,
    _useOriginalSize: true,
    _srcBlendFactor: 2,
    _dstBlendFactor: 4,
    _color: opt.color,
    _string: opt.string,
    _horizontalAlign: 0, // LEFT
    _verticalAlign: 1, // CENTER
    _actualFontSize: opt.fontSize,
    _fontSize: opt.fontSize,
    _fontFamily: "Arial",
    _lineHeight: opt.lineHeight,
    _overflow: 1, // CLAMP
    _enableWrapText: false,
    _font: textLabelFont,
    _isSystemFontUsed: false,
    _spacingX: 0,
    _isItalic: false,
    _isBold: false,
    _isUnderline: false,
    _underlineHeight: 2,
    _cacheMode: 0,
    _enableOutline: false,
    _outlineColor: color(0, 0, 0),
    _outlineWidth: 2,
    _enableShadow: false,
    _shadowColor: color(0, 0, 0),
    _shadowOffset: vec2(2, 2),
    _shadowBlur: 2,
  });
}

function build() {
  const W = 408; // 登录页账号框那档
  const H = 44;
  const LINE_H = 34; // EditBox 行高（登录档 inputHeight）
  const FONT = 14;
  const ICON_SLOT = 40; // prefix/suffix 槽区宽（图标 20×20 居中，两侧各留 10px 空隙）
  const ICON_SIZE = 20;

  // InputField.ts 组件脚本（#1826 Web UI 库式封装）—— meta 必须先在位（uuid 被 prefab 引用）
  const SCRIPT_REL = "ui/components/common/InputField.ts";
  const scriptMetaPath = path.join(ASSETS, `${SCRIPT_REL}.meta`);
  if (!fs.existsSync(scriptMetaPath)) {
    fs.writeFileSync(
      scriptMetaPath,
      JSON.stringify({ ver: "4.0.24", importer: "typescript", imported: true, uuid: crypto.randomUUID(), files: [], subMetas: {}, userData: {} }, null, 2) + "\n",
    );
    console.log(`写入 ${scriptMetaPath}`);
  }
  const SCRIPT_META = scriptType(`${SCRIPT_REL}.meta`);

  const b = new PrefabBuilder("InputField");
  const root = b.node("InputField", null);
  b.ui(root, W, H);

  // 结构（#1826 Web UI 库式：图标是组件内置槽位，文字区自动让位）：
  //   InputField（本组件 + UITransform）
  //   ├─ plate        GlassPanel 组件载体底板（**第一个子节点**：Graphics 按兄弟顺序画，
  //   │               排最后会盖住文字 —— 实机「框里还有一层框、字看不见」就是这么来的）
  //   ├─ prefix_icon  内联 cc.Sprite 槽（缺省隐藏）
  //   ├─ suffix_icon  内联 cc.Sprite 槽（缺省隐藏）
  //   └─ edit         cc.EditBox 挂它（几何避开两侧槽）→ TEXT_LABEL / PLACEHOLDER_LABEL
  // EditBox 必须在 edit 子节点上：引擎 _updateLabelPosition / _resizeChildNodes 以
  // **EditBox 所在节点的尺寸**摆 label（SIZE_CHANGED → 自动重摆），icon 让位 = 缩 edit 区。
  //
  // 底板（GlassPanel **组件载体**，不是 GlassPanel 实例）：本件是 lib 基础件，内部不复用 lib
  // 实例（同 ScrollView 内联口径）。用实例的话，宿主对底板的尺寸 override 会打在
  // 「实例里套实例」的内部组件上 —— 引擎展开 InputField 时 GlassPanel 还没展开、targetMap
  // 里没有它的 UITransform，override 被静默跳过（13 页输入框就成这样：根 460×32、底板
  // 还是本体的 408×44）。内联后尺寸 override 直接命中本 prefab 的组件。
  const plate = b.glassPanel("plate", root, { w: W, h: H, fill: P.fieldFill, border: P.line, radius: 4 });

  const edit = b.node("edit", root);
  b.ui(edit, W, H);

  // 两枚 label 的序列化形态**逐字段对齐编辑器官方默认模板**（引擎 resources/editor/assets/
  // default_prefab/ui/EditBox.prefab，#1819 二次实测踩坑后取证）：
  // - UITransform anchor 必须 **(0, 1) 左上** —— 运行时 `_updateLabelPosition` 把节点摆到
  //   盒子左上角（offX+LEFT_PADDING, offY+height），靠左上锚点铺开；(0.5,0.5) 会让文字
  //   中心落在字段左缘外（错位实测）。
  // - `_lpos` = (-edit宽/2+2, edit高/2) 与运行时摆位一致（编辑器模式不跑 _updateLabelPosition，
  //   所见即运行时所得）。
  // - `TEXT_LABEL` 初始 `_active:false`（官方形态；运行时 `_updateLabels` 按 string 切）。
  const labelTextX = -W / 2 + 2; // 引擎 LEFT_PADDING = 2（本体 edit 全宽；让位由实例 override / applyLayout）
  const textNode = b.node("TEXT_LABEL", edit, { x: labelTextX, y: H / 2, active: false });
  b.ui(textNode, W - 2, H, [0, 1]);
  const textLabelId = inlineLabel(b, textNode, { string: "", fontSize: FONT, lineHeight: LINE_H, color: P.ink });
  const phNode = b.node("PLACEHOLDER_LABEL", edit, { x: labelTextX, y: H / 2 });
  b.ui(phNode, W - 2, H, [0, 1]);
  const phLabelId = inlineLabel(b, phNode, { string: "请输入", fontSize: FONT, lineHeight: LINE_H, color: P.faint });

  // EditBox 挂 edit（一次写全：组件方法不支持 merge，两次调用会出两份组件）。
  // _textLabel/_placeholderLabel 指向 edit 子节点上的 Label —— 引擎按名字复用。
  b.component("cc.EditBox", edit, {
    editingDidBegan: [],
    textChanged: [],
    editingDidEnded: [],
    editingReturn: [],
    _returnType: 0,
    _useOriginalSize: true,
    _string: "",
    _tabIndex: 0,
    _backgroundImage: null,
    _textLabel: { __id__: textLabelId },
    _placeholderLabel: { __id__: phLabelId },
    _inputFlag: 5, // DEFAULT
    _inputMode: 6, // SINGLE_LINE
    _fontSize: FONT,
    _lineHeight: LINE_H,
    _maxLength: -1, // 不限制长度（0 = 最多 0 个字符，任何输入都被 set string 截成空串，#1819 二次实测）
    _fontColor: P.ink,
    _placeholder: "请输入",
    _placeholderFontSize: FONT,
    _placeholderFontColor: P.faint,
    _stayOnTop: false,
  });

  // prefix / suffix 图标槽（内联 cc.Sprite，图标 frame 由消费方 override / setPrefix 传）
  const iconSlot = (name, x) => {
    const slot = b.node(name, root, { x, active: false });
    b.ui(slot, ICON_SIZE, ICON_SIZE);
    b.component("cc.Sprite", slot, {
      _customMaterial: null,
      _srcBlendFactor: 2,
      _dstBlendFactor: 4,
      _color: color(255, 255, 255),
      _spriteFrame: null,
      _type: 0,
      _fillType: 0,
      _sizeMode: 0, // CUSTOM：尺寸只由 UITransform 给，不跟随 frame
      _fillCenter: { __type__: "cc.Vec2", x: 0, y: 0 },
      _fillStart: 0,
      _fillRange: 0,
      _isTrimmedMode: true,
      _useGrayscale: false,
      _atlas: null,
    });
    return slot;
  };
  const prefixIcon = iconSlot("prefix_icon", -W / 2 + ICON_SLOT / 2);
  const suffixIcon = iconSlot("suffix_icon", W / 2 - ICON_SLOT / 2);

  // InputField.ts 组件挂根：editNode / prefixIconNode / suffixIconNode / plateNode 引用 + 让位常量
  // （`plateNode` 走 @property 引用，不写节点名字面量 —— `audit-config-leak` 的 nodeName 规则）
  b.custom(SCRIPT_META, root, {
    editNode: { __id__: edit },
    prefixIconNode: { __id__: prefixIcon },
    suffixIconNode: { __id__: suffixIcon },
    plateNode: { __id__: plate },
    prefixWidth: ICON_SLOT,
    suffixWidth: ICON_SLOT,
  });


  const out = b.finish("ui/prefabs/lib");
  console.log(`InputField.prefab：${out.nodes} 节点 / ${out.components} 组件 → ${out.path}`);

  // meta 只在缺失时写（uuid 固定不漂；生成器重跑只覆盖 .prefab）
  const metaPath = path.join(ASSETS, `${REL}.meta`);
  if (!fs.existsSync(metaPath)) {
    const meta = {
      ver: "1.1.50",
      importer: "prefab",
      imported: true,
      uuid: crypto.randomUUID(),
      files: [".json"],
      subMetas: {},
      userData: { syncNodeName: "InputField" },
    };
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n");
    console.log(`写入 ${metaPath}（uuid ${meta.uuid}）`);
  }
  return { nodes: out.nodes, components: out.components };
}

const info = build();
if (process.env.CI_CHECK) {
  // 幂等自检：重跑一次输出必须一致
  const again = build();
  if (again.nodes !== info.nodes || again.components !== info.components) throw new Error("两次生成不一致");
  console.log("幂等 ✓");
}
