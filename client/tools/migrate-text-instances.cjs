#!/usr/bin/env node
/**
 * 把指定 prefab 里的裸 `cc.Label` 节点迁成 `TextLabel.prefab` 实例（#1676）
 *
 * 只用于**没有生成器**的 prefab 与「生成器已经跑不起来」的存量文件：
 * - 手建：NpcDialog / ChatBox / RoleInfoBar / MessageLog / ChatMessageRow / SmallMap /
 *   LeaderboardFrame / LeaderboardRow / WardrobeFrame / GrowthEntryButton / MapEntryButton
 * - 老生成器把输出路径写死在别的 worktree（跑不动）：Badge / Card / ListRow
 *
 * 有生成器的走生成器（`PrefabBuilder.text()` 或老 builder 里的 `convertTextNodes`）。
 *
 * 落盘前**逐节点比对**：名称 / 坐标 / 尺寸 / 锚点 / 文案 / 字号 / 行高 / 颜色 / 对齐 /
 * 溢出 / 换行 / 加粗 / 字距 / 描边 / 显隐 —— 任一不一致就退出，不写文件。
 * 迁移这类操作最怕「结构对了、值悄悄变了」，所以断言必须比结构更严。
 *
 * 用法：
 *   node client/tools/migrate-text-instances.cjs <prefab 相对 assets 的路径> [...]
 *   node client/tools/migrate-text-instances.cjs --dry <路径>     # 只报告，不落盘
 */
const fs = require("fs");
const path = require("path");
const { convertTextNodes } = require("./lib/text-instance-convert.cjs");
const { flattenText } = require("./lib/prefab-text-assert.cjs");

const ASSETS = path.resolve(__dirname, "../assets");

/**
 * 特例：节点上还挂着别的组件时，整颗换实例会把它一起删掉 → 文案改成这个节点的**子实例**
 * （位置归 0、尺寸照抄父节点，渲染位置一模一样）。写在这里而不是命令行参数，是为了留住「为什么」。
 */
const SPECIAL = {
  "ui/prefabs/dialogs/WardrobeFrame.prefab": {
    // CloseButton 本体是 cc.Button（点击区与过渡都在它身上），「×」只能做成它的子节点
    nestAsChild: ["CloseButton"],
  },
  "ui/prefabs/dialogs/DialogFrame.prefab": {
    // 同上：关闭键的「×」做成子实例
    nestAsChild: ["CloseButton"],
    // Title / Eyebrow 保留裸 Label：25 份弹窗在 `editor_preview` 里实例化本 prefab 时，
    // 靠 `Title|cc.Label` 的 `_string` override 把标题写进编辑器预览。文字换成嵌套实例后，
    // 这条 override 就变成「宿主 → DialogFrame 实例 → TextLabel 实例」两层，
    // `cc.TargetInfo.localID` 能不能穿透第二层在 3.8.7 里没验证过（重开条件：编辑器实拖验证通过）
    skip: ["Title", "Eyebrow"],
  },
};

const args = process.argv.slice(2);
const dry = args.includes("--dry");
const rels = args.filter((a) => a !== "--dry");
if (!rels.length) {
  console.log("用法：node client/tools/migrate-text-instances.cjs [--dry] <prefab 路径> ...");
  process.exit(1);
}

/** 一个文字节点在「人眼里」的全部可感值（迁移前后必须逐字段相等） */
const snapshotOf = (node, label, ui) => ({
  name: node._name,
  lpos: { x: node._lpos.x, y: node._lpos.y, z: node._lpos.z ?? 0 },
  size: { w: ui._contentSize.width, h: ui._contentSize.height },
  anchor: { x: ui._anchorPoint.x, y: ui._anchorPoint.y },
  string: label._string,
  fontSize: label._fontSize,
  lineHeight: label._lineHeight,
  color: { r: label._color.r, g: label._color.g, b: label._color.b, a: label._color.a },
  hAlign: label._horizontalAlign,
  vAlign: label._verticalAlign,
  overflow: label._overflow,
  wrap: label._enableWrapText,
  bold: !!label._isBold,
  spacingX: label._spacingX ?? 0,
  outline: !!label._enableOutline,
  active: node._active !== false,
});

const flattenView = (node, label, ui) =>
  snapshotOf(
    { _name: node._name, _lpos: node._lpos, _active: node._active },
    label,
    ui,
  );

/** 从扁平化后的数组里按**下标**取「文字视图」（ChatBox 有 8 个同名 `Label`，名字不唯一） */
const viewAt = (objs, index) => {
  const node = objs[index];
  if (!node || node.__type__ !== "cc.Node") return { error: `#${index} 不是节点` };
  const comps = (node._components ?? []).map((r) => objs[r.__id__]).filter(Boolean);
  const label = comps.find((c) => c.__type__ === "cc.Label");
  const ui = comps.find((c) => c.__type__ === "cc.UITransform");
  if (!label || !ui) return { error: `#${index}（${node._name}）缺 Label 或 UITransform` };
  return { view: flattenView(node, label, ui) };
};

let failed = 0;
for (const rel of rels) {
  const file = path.join(ASSETS, rel);
  const before = JSON.parse(fs.readFileSync(file, "utf8"));

  // ① 迁移前的期望值
  const expected = [];
  before.forEach((node, srcIndex) => {
    if (!node || node.__type__ !== "cc.Node") return;
    const comps = (node._components ?? []).map((r) => before[r.__id__]).filter(Boolean);
    const label = comps.find((c) => c.__type__ === "cc.Label");
    const ui = comps.find((c) => c.__type__ === "cc.UITransform");
    if (!label || !ui) return;
    expected.push({ srcIndex, ...snapshotOf(node, label, ui) });
  });

  // ② 转换
  let result;
  try {
    result = convertTextNodes(before, { label: rel, ...(SPECIAL[rel] ?? {}) });
  } catch (error) {
    console.log(`  [!!] ${rel}：${error.message}`);
    failed += 1;
    continue;
  }

  // ③ 用单测那套扁平化把新结构读回来，逐字段比对
  const flat = flattenText(result.objs);
  const diffs = [];
  // 按**原数组下标**配对：跳过的节点（skip）不进 converted，名字又不保证唯一（ChatBox 有 8 个 `Label`）
  const byIndex = new Map(expected.map((e) => [e.srcIndex, e]));
  for (const item of result.converted) {
    const want = byIndex.get(item.srcIndex);
    if (!want) {
      diffs.push(`转换出的 ${item.name}(#${item.srcIndex}) 在原文件里找不到对应文字节点`);
      continue;
    }
    const got = viewAt(flat, item.index);
    if (got.error) {
      diffs.push(`${want.name}: ${got.error}`);
      return;
    }
    for (const key of Object.keys(want)) {
      if (key === "srcIndex") continue;
      // `nestAsChild` 的节点：文案改挂在原节点下的子实例上，位置归 0（原来共享父节点变换）
      const expect = key === "lpos" && item.mode === "child" ? { x: 0, y: 0, z: 0 } : want[key];
      if (JSON.stringify(expect) !== JSON.stringify(got.view[key])) {
        diffs.push(`${want.name}.${key}: ${JSON.stringify(expect)} → ${JSON.stringify(got.view[key])}`);
      }
    }
  }
  if (diffs.length) {
    console.log(`  [!!] ${rel}：迁移前后值不一致（未落盘）`);
    diffs.slice(0, 12).forEach((d) => console.log(`       ${d}`));
    failed += 1;
    continue;
  }

  // ④ dangling 自检：转换要压缩数组，索引写错就是编辑器打不开
  let dangling = 0;
  result.objs.forEach((o) => {
    if (!o) return;
    const walk = (v) => {
      if (!v || typeof v !== "object") return;
      if (Array.isArray(v)) return v.forEach(walk);
      if ("__id__" in v) {
        if (!(v.__id__ >= 0 && v.__id__ < result.objs.length)) dangling += 1;
        return;
      }
      Object.values(v).forEach(walk);
    };
    walk(o);
  });
  if (dangling) {
    console.log(`  [!!] ${rel}：出现 ${dangling} 处越界 __id__（未落盘）`);
    failed += 1;
    continue;
  }

  if (dry) {
    console.log(`  [dry] ${rel}：${result.converted.length} 个文字节点可迁移`);
    continue;
  }
  fs.writeFileSync(file, JSON.stringify(result.objs, null, 2) + "\n");
  console.log(`  [ok ] ${rel}：${result.converted.length} 个文字节点 → TextLabel 实例`);
}

if (failed) {
  console.log(`\nFAIL：${failed} 个文件未通过`);
  process.exit(1);
}
console.log("\nPASS：全部迁移完成，值逐字段一致");
