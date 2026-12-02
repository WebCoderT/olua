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
 * - `plate`：GlassPanel 实例（输入框底板，缺省 = 登录页那款 sunken 底 + 描边圆角 4）。
 * - `TEXT_LABEL` / `PLACEHOLDER_LABEL`：内联 cc.Label（lib 基础件内部允许内联）——
 *   名字是引擎约定，必须一字不差；字体烘 TextLabel 同款 TTFFont（uuid 现读）。
 *
 * 本体给缺省值（登录页账号框那档 408×44 / 字号 14 / 行高 34 / "请输入"），每处差异走
 * 实例 override（尺寸、占位文案、inputFlag、label 内容尺寸）。labels 默认左右各留 12px
 * 内边距（contentSize = 根宽 - 24）；图标占位更宽的界面 override `_contentSize`。
 *
 * 生成器写 `.prefab` + `.meta`（meta 只在缺失时写，uuid 固定 —— 引用方从 meta 现读）。
 *
 * 用法：node client/tools/gen-input-field-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { PrefabBuilder, TOKENS, vec2, color } = require("./lib/prefab-builder.cjs");
const { addGlassPanel } = require("./lib/lib-parts.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(PROJECT_ROOT, "assets");
const REL = "ui/prefabs/lib/InputField.prefab";

/** 登录页色板同款（tokens 直取，不抄值） */
const { TOKENS } = require("./lib/prefab-builder.cjs");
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
  const PAD = 12; // 文字左右内边距
  const LINE_H = 34; // EditBox 行高（登录档 inputHeight）
  const FONT = 14;

  const b = new PrefabBuilder("InputField");
  const root = b.node("InputField", null);
  b.ui(root, W, H);

  // EditBox 挂根：消费方 `node.getComponent(EditBox)` 直取；_textLabel/_placeholderLabel
  // 指向子节点上的 Label —— 引擎 _updateTextLabel 按 `getChildByName('TEXT_LABEL')` 复用
  const textNode = b.node("TEXT_LABEL", root);
  b.ui(textNode, W - PAD * 2, H);
  const textLabelId = inlineLabel(b, textNode, { string: "", fontSize: FONT, lineHeight: LINE_H, color: P.ink });
  const phNode = b.node("PLACEHOLDER_LABEL", root);
  b.ui(phNode, W - PAD * 2, H);
  const phLabelId = inlineLabel(b, phNode, { string: "请输入", fontSize: FONT, lineHeight: LINE_H, color: P.faint });

  b.component("cc.EditBox", root, {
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
    _maxLength: 0,
    _fontColor: P.ink,
    _placeholder: "请输入",
    _placeholderFontSize: FONT,
    _placeholderFontColor: P.faint,
    _stayOnTop: false,
  });

  // 底板（GlassPanel 实例，编辑器现画）：压在 EditBox 下面；差异（配色 / 圆角）走 override
  addGlassPanel(b, root, { name: "plate", w: W, h: H, fill: P.fieldFill, border: P.line, radius: 4 });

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
