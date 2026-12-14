#!/usr/bin/env node
/**
 * 军衔 / 称号 / 战魂升级弹窗逻辑守点（#2164）
 *
 * 只验逻辑，UI 由编辑器保证。
 * B. 运行时整窗复用 + 静态节点填数据：BaseDialog / retainDialogOnClose / openFrame，
 *    刷新写静态节点文本而非重建，卡片从 cardSample 克隆，只填选中目标属性。
 * C. 生成器 / 补丁脚本可重复：--only、幂等、烘信息行但不烘 diff。
 * D. 反证：把关键逻辑断言改坏必须红。
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

function checkRuntime() {
  console.log("— B. 运行时整窗复用 + 静态节点填数据 —");
  for (const [dialog, body] of [["RankUpgradeDialog", "RankUpgradeBody"], ["TitleUpgradeDialog", "TitleUpgradeBody"], ["WarSoulDialog", "WarSoulBody"]]) {
    const src = read(`assets/ui/components/dialogs/${dialog}.ts`);
    check(`${dialog}: 继承 BaseDialog`, /extends BaseDialog/.test(src));
    check(`${dialog}: 关闭只隐藏（retainDialogOnClose）`, /protected retainDialogOnClose = true/.test(src));
    check(`${dialog}: 走 openFrame 整窗复用`, /this\.openFrame\(/.test(src) && /\(\) => this\.reopen\(\)/.test(src));
    check(`${dialog}: 卡片从 cardSample 克隆`, /cardSampleNode/.test(src) && /instantiate\(sample\)/.test(src));
    // 升级成功回显：upgrade() 内必须全量重刷卡片状态，否则当前档要重新点一次才显示「已获得」。
    const upgradeBody = src.match(/private async upgrade\(\)\s*\{[\s\S]*?\n  \}/)?.[0] ?? "";
    check(`${dialog}: 升级成功后重刷卡片状态（回显已获得）`, /if \(await StorageManager\.upgrade/.test(upgradeBody) && /this\.updateCardStates\(\)/.test(upgradeBody));
    check(`${dialog}: 有 updateCardStates 全量重刷实现`, /private updateCardStates\(\)/.test(src) && /this\.listCards\.forEach/.test(src));
    check(
      `${dialog}: 卡片样式不回写 UI（尺寸 / 位置 / 颜色 / 字号）`,
      !/\.setContentSize\s*\(/.test(src) && !/\.setPosition\s*\(/.test(src) && !/\.color\s*=/.test(src) && !/\.fontSize\s*=/.test(src),
    );
    // A 类整改：卡片 Button 烘进模板，TS 不得 addComponent(Button) / 设 transition。
    if (dialog === "RankUpgradeDialog" || dialog === "TitleUpgradeDialog") {
      check(
        `${dialog}: 卡片 Button 烘进模板，TS 不再 addComponent(Button)`,
        !/addComponent\(Button\)/.test(src) && !/\.transition\s*=/.test(src) && !/import\s*\{[^}]*\bButton\b/.test(src),
      );
    }
    check(
      `${dialog}: 只给卡片填数据（applyData / setState）`,
      /\.applyData\(/.test(src) && /\.setState\(/.test(src) && !/getComponent\(Card\)\?\.apply\(/.test(src),
    );
    check(
      `${dialog}: 不再走按配置手拼卡片/属性/动画的旧工厂`,
      !/createTitleCard\(/.test(src) && !/createRankCard\(/.test(src) && !/createSoulCard\(/.test(src) &&
      !/createChainEmptyLabel\(/.test(src) && !/createSoulAttributeList\(/.test(src) && !/createSoulAnimation\(/.test(src),
    );
    check(`${dialog}: 刷新写静态节点文本而非重建`, /view\.infoNameNode|view\.infoDescNode/.test(src) && /view\.attributeRows\.forEach/.test(src));
    check(`${dialog}: 不再 clearChildren(信息槽/属性槽)`, !/clearChildren\(this\.infoSlot\)/.test(src) && !/clearChildren\(this\.attributeSlot\)/.test(src));
    check(`${dialog}: 静态件从 Body 读（不 getChildByName 槽位）`, /view\.content/.test(src) && new RegExp(`view\\.setShowline\\(`).test(src));
    check(`${dialog}: 只填选中目标属性，不再写 diff / 算增量`, !/getChildByName\(["']diff["']\)/.test(src) && !/formatSoulAttributeDiff/.test(src));
    check(`${dialog}: 属性标题走 texts 的「属性」`, /setText\(view\.attributeTitleNode, getText\(["']label_growth_attributes["']\)\)/.test(src));
  }
  const rankSrc = read("assets/ui/components/dialogs/RankUpgradeDialog.ts");
  check("军衔：徽记只写文本（setBadge）", /view\.setBadge\(/.test(rankSrc) && !/createRankBadge\(/.test(rankSrc));
  const titleSrc = read("assets/ui/components/dialogs/TitleUpgradeDialog.ts");
  check("称号：名牌播在固定节点（同档不重复）", /animationKey/.test(titleSrc) && /playLoopWithFrames\(["']title_loop["'], node/.test(titleSrc) && !/createTitleAnimation\(/.test(titleSrc));
  check(
    "称号：先克隆卡片模板再 clearChildren（避免销毁样例模板）",
    /const template = instantiate\(sample\);[\s\S]{0,200}clearChildren\(this\.listContent\)/.test(titleSrc) && /template\.destroy\(\)/.test(titleSrc),
  );
  const soulSrc = read("assets/ui/components/dialogs/WarSoulDialog.ts");
  check("战魂：动画播在固定节点（同档不重复）", /animationKey/.test(soulSrc) && /playLoopWithFrames\(["']soul_stand["'], node/.test(soulSrc) && !/createSoulAnimation\(/.test(soulSrc));
  check("战魂：方图按槽位等比缩放（动画适配，非改 UI 定义）", /setScale\(scale, scale, 1\)/.test(soulSrc) && !/\.setContentSize\s*\(/.test(soulSrc));

  const cardSrc = read("assets/ui/components/common/Card.ts");
  const applyBody = cardSrc.slice(cardSrc.indexOf("public apply("), cardSrc.indexOf("public applyData("));
  check(
    "Card.apply 兼容旧签名但不再回写 spec 样式",
    /this\.applyData\(/.test(applyBody) && !/setContentSize\s*\(/.test(applyBody) && !/this\.(radius|stepSize|stepFontSize|cardFontSize|stateFontSize|fill|fillSelected|borderColor|borderSelected|selectedColor|activeColor|lockedColor|stepRing|stepFill|stepText|stepFillSelected|stepTextSelected|borderWidth)\s*=/.test(applyBody),
  );
  const applyDataBody = cardSrc.slice(cardSrc.indexOf("public applyData("), cardSrc.indexOf("public setState("));
  check(
    "Card.applyData 只写业务数据，不碰 UITransform / 颜色 / 字号",
    /this\.repaint\(\)/.test(applyDataBody) && !/UITransform|setContentSize|\.color\s*=|\.fontSize\s*=/.test(applyDataBody),
  );
}

function checkGenerator() {
  console.log("— C. 生成器可重复 —");
  const gen = read("tools/gen-growth-upgrade-prefabs.cjs");
  check("生成器存在且产出三个档位（rank/title/soul）", /buildDialog\("rank"\)/.test(gen) && /buildDialog\("title"\)/.test(gen) && /buildDialog\("soul"\)/.test(gen));
  // 卡片 Button 烘进模板的最小补丁脚本可重复（幂等）
  const patch = read("tools/patch-upgrade-card-button.cjs");
  check("补丁脚本挂载 SCALE 反馈 Button", /cc\.Button/.test(patch) && /_transition:\s*3/.test(patch) && /mountedRoot/.test(patch));
  check("补丁脚本幂等（已有 Button 跳过）", /hasButton/.test(patch) && /跳过/.test(patch));
  check("生成器支持 --only 避免覆盖手调模板", /--only/.test(gen) && /process\.argv\.indexOf\(["']--only["']\)/.test(gen));
  check("生成器烘信息三行 / 属性八行 / 卡片样例", /buildInfoRows/.test(gen) && /buildAttributes/.test(gen) && /cardSample/.test(gen));
  check("生成器不再烘 diff 列 / 加成标题", !/b\.text\(["']diff["']/.test(gen) && !/属性加成/.test(gen));
  check("生成器先建根再挂 shell（#1494/#1717）", /b\.group\(name, null/.test(gen) && /addNestedShell/.test(gen));
  // 预览补丁脚本可重复（幂等跳过已有预览）
  const previewPatch = read("tools/patch-growth-upgrade-previews.cjs");
  check("预览补丁脚本可重复（幂等跳过已有预览）", /card_preview_1/.test(previewPatch) && /hasPreview/.test(previewPatch));
}

function checkCounterexamples() {
  console.log("— D. 反证 —");
  const good = read("assets/ui/components/dialogs/RankUpgradeDialog.ts");
  check("反证：把 retainDialogOnClose 改 false 必须红", /protected retainDialogOnClose = true/.test(good) && !/protected retainDialogOnClose = false/.test(good));
  const withDiff = good.replace(
    'const value = row.getChildByName("value")?.getComponent(Label);',
    'const value = row.getChildByName("value")?.getComponent(Label);\n      const diff = row.getChildByName("diff")?.getComponent(Label);',
  );
  check("反证：运行时恢复 diff 读取必须红", /getChildByName\(["']diff["']\)/.test(withDiff) && !/getChildByName\(["']diff["']\)/.test(good));
  const gen = read("tools/gen-growth-upgrade-prefabs.cjs");
  check("反证：生成器去掉卡片样例必须红", /cardSample/.test(gen) && !gen.includes("cardSample_REMOVED"));
  const withGenDiff = gen.replace("return { row };", 'const diff = b.text("diff", row, {});\n  return { row, diff };');
  check("反证：生成器恢复 diff 列必须红", /b\.text\(["']diff["']/.test(withGenDiff) && !/b\.text\(["']diff["']/.test(gen));
  const withResize = good.replace(
    "const cardView = card.getComponent(Card);",
    'const cardView = card.getComponent(Card);\n    card.getComponent(UITransform)?.setContentSize(150, 46);',
  );
  check(
    "反证：卡片里回写 150 宽必须红",
    /\.setContentSize\s*\(/.test(withResize) && !/\.setContentSize\s*\(/.test(good),
  );
}

checkRuntime();
checkGenerator();
checkCounterexamples();

if (failures === 0) {
  console.log("\nPASS：军衔/称号/战魂升级弹窗逻辑守点全部通过。");
} else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
