#!/usr/bin/env node
/**
 * 排行榜弹窗滚动区 prefab 化的逻辑守点（#2243）
 *
 * 只校验源码与 prefab 结构接线，不读 meta / 场景的外观数据：
 * 滚动视口（Mask/ScrollView）+ 内容容器 Layout 全烘进 LeaderboardFrame.prefab，
 * Frame 增 listContent 引用并纳入 isComplete，Dialog 直接用 frame.listContent，
 * 运行时不再 createScrollView / 不再手拼兜底；缺 prefab / 缺件 fail-fast。
 */
const fs = require("node:fs");
const path = require("node:path");
const content = require("./lib/prefab-content.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8").replace(/\r\n/g, "\n");
/** 守点基于剥注释后的源码，避免历史说明里的旧写法命中误报 */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

try {
  const dialog = code(read("assets/ui/components/dialogs/LeaderboardDialog.ts"));
  const frame = code(read("assets/ui/components/dialogs/LeaderboardFrame.ts"));
  const catalog = read("tools/lib/prefab-catalog.cjs");
  const baseline = read("tools/lib/prefab-composition-baseline.json");
  const contentLib = read("tools/lib/prefab-content.cjs");
  const generator = read("tools/gen-leaderboard-frame-scroll.cjs");
  const staticPreviews = read("tools/gen-static-previews.cjs");
  const prefab = JSON.parse(read("assets/ui/prefabs/dialogs/LeaderboardFrame.prefab"));

  // 1. 运行时零手拼滚动区 / 零静态几何写入
  check(!/createScrollView|GameUiHelper/.test(dialog), "Dialog 不再 createScrollView / 不依赖 GameUiHelper");
  check(!/addComponent\((Mask|ScrollView|Layout|UITransform)/.test(dialog), "Dialog 无 addComponent 引擎 UI 组件");
  check(!/new Vec2\(|setContentSize\(/.test(dialog), "Dialog 无静态几何写入");
  check(!/this\.body!\.addChild\(list\)|else\s+this\.body/.test(dialog), "工厂降级（else body.addChild）已删除");
  check(!/getComponent\(ScrollView\)/.test(dialog), "Dialog 不再从滚动视口运行时取 content");

  // 2. 直接用 frame.listContent + 缺件 fail-fast
  check(/this\.listContent\s*=\s*frame\.listContent/.test(dialog), "Dialog 直接用 frame.listContent");
  check(/frame\.isComplete\(\)/.test(dialog), "createFrame 走 frame.isComplete() 判缺件");
  check(/throw new Error\("LeaderboardDialog: LeaderboardFrame\.prefab @property 引用不全/.test(dialog), "缺件直接抛错，无手拼兜底");
  check(/LeaderboardFrame\.prefab 未注入/.test(dialog), "prefab 未注入仍直接抛错");
  check(!/console\.warn\([\s\S]{0,160}退回/.test(dialog), "没有退回手拼的 warn 分支");

  // 3. Frame 增 listContent 引用并纳入 isComplete
  check(/@property\(\{ type: Node \}\)\s*public listContent: Node \| null = null/.test(frame), "Frame 声明 listContent @property");
  check(/public isComplete\(\): boolean \{[\s\S]{0,240}this\.listContent/.test(frame), "Frame.isComplete 校验 listContent");
  check(/this\.summaryLabelNode[\s\S]{0,160}this\.listSlot[\s\S]{0,80}this\.listContent/.test(frame), "Frame.isComplete 覆盖小结 / 页签 / 视口 / 内容");
  check(/blockClickThrough\(this\.listSlot\)/.test(frame), "视口在 Frame.onLoad 拦穿透（原 createScrollView 同款）");

  // 4. 保留 LeaderboardRow / TabStrip / Store 口径；空态灰字已随 #2213 收尾烘进 prefab
  check(/(?:instantiate|mountPrefab)\(prefab\)[\s\S]{0,200}getComponent\(LeaderboardRow\)/.test(dialog), "行仍走 LeaderboardRow.prefab instantiate + apply");
  check(/LeaderboardRow\.getPrefab\(\)/.test(dialog) && /\.apply\(`\$\{entry\.rank\}`, entry\.name, this\.metaText\(entry\), isMe\)/.test(dialog), "行仍 instantiate + apply 只写行数据");
  check(!/layout\.row/.test(dialog), "Dialog 不再有 layout.row 外观规格（prefab 唯一真相）");
  check(/tabStrip\.bindStatic</.test(dialog) && /TabStrip/.test(dialog), "页签仍走静态 TabStrip.bindStatic");
  check(/LeaderboardStore\.onChange\(/.test(dialog) && /LeaderboardStore\.reload\(/.test(dialog), "Store 订阅 / reload 口径不变");
  check(!/createListEmpty\(/.test(dialog) && /this\.frame\?\.setEmpty\(/.test(dialog), "空态改走 Frame.setEmpty（prefab 静态件）");

  // 5. 登记：分类 / 组合基线 / 内容样例 / 生成器
  check(/LeaderboardFrame: "shell"/.test(catalog), "prefab 分类登记（LeaderboardFrame shell）");
  check(/"dialogs\/LeaderboardFrame\.prefab": 0/.test(baseline), "prefab 组合基线登记");
  check(/prefab: "LeaderboardFrame\.prefab"[\s\S]{0,200}content: "leaderboard_list_content"[\s\S]{0,200}sample: "leaderboard_row_static_sample"/.test(contentLib), "prefab-content 样例登记");
  check(/b\.scrollView\(slotId, content\)/.test(generator) && /frame\.listContent = \{ __id__: finalContent \}/.test(generator), "生成器烘滚动区并接 listContent");
  check(!/sample:\s*"leaderboard_static_grid"/.test(staticPreviews), "静态预览生成器不再烘排行榜旧内联网格");

  // 6. prefab 结构：视口 / 内容容器 / 样例 / 引用接线 / 0 dangling
  const valid = (r) => r && Number.isInteger(r.__id__) && r.__id__ >= 0 && r.__id__ < prefab.length;
  let dangling = 0;
  prefab.forEach((o) => {
    if (!o) return;
    for (const k of Object.keys(o)) {
      if (o[k] && typeof o[k] === "object" && "__id__" in o[k] && !valid(o[k])) dangling += 1;
    }
    for (const k of ["_children", "_components"]) {
      (o[k] ?? []).forEach((r) => { if (!valid(r)) dangling += 1; });
    }
  });
  check(dangling === 0, "prefab 0 dangling 引用");

  const slot = prefab.find((o) => o && o.__type__ === "cc.Node" && o._name === "list_slot");
  check(!!slot, "prefab 有 list_slot 视口");
  const comps = (slot?._components ?? []).map((r) => prefab[r.__id__]);
  check(comps.some((c) => c && c.__type__ === "cc.Mask"), "list_slot 挂 cc.Mask");
  const scroll = comps.find((c) => c && c.__type__ === "cc.ScrollView");
  check(!!scroll, "list_slot 挂 cc.ScrollView");

  const contentId = scroll?._content?.__id__;
  const contentNode = contentId != null ? prefab[contentId] : null;
  check(contentNode && contentNode._name === "leaderboard_list_content", "ScrollView._content 指向内容容器");
  const contentComps = (contentNode?._components ?? []).map((r) => prefab[r.__id__]);
  check(contentComps.some((c) => c && c.__type__ === "cc.Layout"), "内容容器挂 cc.Layout");
  const ct = contentComps.find((c) => c && c.__type__ === "cc.UITransform");
  check(ct && ct._anchorPoint?.x === 0.5 && ct._anchorPoint?.y === 1, "内容容器顶对齐（anchorY=1）");

  const frameType = require("./lib/prefab-builder.cjs").scriptType("ui/components/dialogs/LeaderboardFrame.ts.meta");
  const frameComp = prefab.find((o) => o && o.__type__ === frameType);
  check(!!frameComp && frameComp.listContent?.__id__ === contentId, "Frame.listContent 指向内容容器（接线一致）");

  const objs = content.readPrefab("ui/prefabs/dialogs/LeaderboardFrame.prefab");
  const spec = content.CONTENT_SAMPLES.find((s) => s.prefab === "LeaderboardFrame.prefab");
  check(!!spec && content.contentSampleErrors(objs, spec).length === 0, "样例行内容登记通过 contentSampleErrors");
  check(content.scrollContentErrors(objs).length === 0, "滚动区内容形态通过 scrollContentErrors");

  if (failures === 0) {
    console.log("PASS：排行榜滚动区 prefab 化逻辑守点（滚动区烘入 / listContent / fail-fast / 保留口径 / 登记）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
