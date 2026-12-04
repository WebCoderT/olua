/**
 * 提示红点 prefab 生成器（#1681 组件库批次三）
 *
 * 生成 `ui/prefabs/lib/Dot.prefab` —— 根（`Dot` 组件 + UITransform + Graphics）+ `DotLabel`
 * （`TextLabel.prefab` 实例，数字用）。几何抄 MailDialog.ts 内联 layout 的 `tabs` 角标（#1879 起配置已删）：
 * 16×16（= `dotRadius 8` 的直径）、字号 f10、字色 `T.text.onEmber`。
 *
 * **文字一律是 TextLabel 实例**（#1676）：这里不建裸 `cc.Label`，`audit-text-label` 盯着。
 * `labelNode` 指向实例根节点（`@property({type: Node})`），Label 由 `Dot.label` 现取 ——
 * 嵌套实例里的组件引用不到，能存的只有节点。
 *
 * 用法：node client/tools/gen-dot-prefab.cjs
 */
const { PrefabBuilder, scriptType, TOKENS } = require("./lib/prefab-builder.cjs");

/** 角标数字字号（= tokens.fontSize.f10；TOKENS 快照没有 fontSize 段，按令牌现值直写） */
const DOT_FONT_SIZE = 10;

function buildDot() {
  const b = new PrefabBuilder("Dot");
  const DOT = scriptType("/ui/components/common/Dot.ts.meta");
  // 根：缺省 16×16（直径 = 短边，见 Dot.repaint）
  const root = b.node("Dot", null);
  b.ui(root, 16, 16);
  b.graphics(root);
  const labelNode = b.text("DotLabel", root, {
    w: 16,
    h: 16,
    x: 0,
    y: 0,
    fontSize: DOT_FONT_SIZE,
    lineHeight: DOT_FONT_SIZE,
    color: TOKENS.text.onEmber,
    hAlign: 1,
    vAlign: 1,
    // SHRINK：两位数（9+ / 12）不能把 16px 的圆撑开
    overflow: 2,
    text: "",
  });
  // 组件最后挂：labelNode 要指向已经建好的实例占位节点
  b.component(DOT, root, { tone: "ember", borderWidth: 0, fontSize: DOT_FONT_SIZE, labelNode: { __id__: labelNode } });
  return b.finish("ui/prefabs/lib");
}

const out = buildDot();
console.log(`Dot: ${out.nodes} 节点 / ${out.components} 组件 → ${out.path}`);
