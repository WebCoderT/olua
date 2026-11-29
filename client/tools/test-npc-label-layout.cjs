#!/usr/bin/env node
/**
 * 小地图弹窗 NPC 名称排版回归单测（#1489；跑的是真实纯函数 `ui/utils/layout/npcLabelLayout.ts`）
 *
 * 背景：小地图弹窗上每个 NPC 要显示**自己的真名**（`npcs` 表的 label），
 * 图 0 这种「传送官 + 任务使者 + 仓库管理员」挤在一片区域的图上，
 * 名字不做避让会叠成一团糊（#1489 的实测差异见纯函数文件头）。
 *
 * 盯的不变量（改排版/改文案模板后必须全绿）：
 * · 模板 `{name}` 换成各自真名（不是统一文案）· 真名里的 `$` 原样保留（split/join 口径）
 * · 单个名字贴白点正上方 · 互不重叠时都不挪位 · 同片区的名字逐行错开、两两不相交
 * · 错开量 = 一整行（框高 + 间距），不是随机像素 · 宽度按字数估算且不超过框宽
 * · 同一份输入结果稳定（开窗两次排版一样）
 *
 * 用法：node client/tools/test-npc-label-layout.cjs
 * 找不到 tsc 时可用环境变量指定：TSC=/path/to/typescript/bin/tsc node client/tools/test-npc-label-layout.cjs
 */
const path = require("path");
const { prepare, check, finish, fail } = require("./lib/configs-sandbox.cjs");

/** 两个名称框是否相交（矩形中心 + 宽高） */
function overlaps(a, b) {
  return Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.y - b.y) < (a.height + b.height) / 2;
}

function main() {
  let outDir;
  try {
    // world.ts 只依赖 cc 的 Size/Vec2/Color（垫片够用）：排版参数直接读真实配置，配置改了测试自动跟随
    outDir = prepare("olua-npc-label", ["ui/utils/layout/npcLabelLayout.ts", "configs/layout/dialogs/world.ts"]);
  } catch (error) {
    fail(String(error.message ?? error));
    return;
  }
  const { layoutNpcLabels } = require(path.join(outDir, "ui/utils/layout/npcLabelLayout.js"));
  const marker = require(path.join(outDir, "configs/layout/dialogs/world.js")).mapPreviewDialogLayout.marker;
  const STYLE = {
    fontSize: marker.npcLabelFontSize,
    boxWidth: marker.labelSize.width,
    boxHeight: marker.labelSize.height,
    dotRadius: marker.npcDotRadius,
    gap: marker.npcLabelGap,
    outlineWidth: marker.npcLabelOutline.width,
  };

  // —— 文案：每个 NPC 显示自己的真名，不是统一文案 ——
  const one = layoutNpcLabels([{ x: 0, y: 0, label: "大陆传送官" }], "{name}", STYLE);
  check(one.length === 1 && one[0].text === "大陆传送官", "模板 {name} 换成 NPC 真名", one[0] && one[0].text);

  const bracket = layoutNpcLabels([{ x: 0, y: 0, label: "任务使者·壹" }], "【{name}】", STYLE);
  check(bracket[0].text === "【任务使者·壹】", "模板前后缀可配（要改样式只动配置模板）", bracket[0].text);

  const dollar = layoutNpcLabels([{ x: 0, y: 0, label: "赏金$&猎人" }], "{name}", STYLE);
  check(dollar[0].text === "赏金$&猎人", "真名里的 $ 不被当成替换模式", dollar[0].text);

  // —— 几何：默认贴白点正上方 ——
  const expectedY = STYLE.dotRadius + STYLE.gap + STYLE.boxHeight / 2;
  check(Math.abs(one[0].y - expectedY) < 1e-6, "单个 NPC 名字贴白点正上方", String(one[0].y));

  const far = layoutNpcLabels([{ x: -200, y: 0, label: "甲" }, { x: 200, y: 0, label: "乙" }], "{name}", STYLE);
  check(far[0].y === expectedY && far[1].y === expectedY, "互不重叠的名字都不挪位");

  // —— 避让：同片区的名字逐行上移，两两不相交 ——
  const denseInput = [
    { x: 0, y: 0, label: "大陆传送官" },
    { x: 18.9, y: 0, label: "仓库管理员" },
    { x: -97.7, y: 0, label: "守灯长老·苍梧" },
  ];
  const dense = layoutNpcLabels(denseInput, "{name}", STYLE);
  let pairs = 0;
  let bad = 0;
  for (let i = 0; i < dense.length; i++) {
    for (let j = i + 1; j < dense.length; j++) {
      pairs++;
      if (overlaps(dense[i], dense[j])) bad++;
    }
  }
  check(bad === 0, "同片区的名字逐行错开、两两不相交", `${pairs} 对检查，重叠 ${bad}`);
  check(dense[0].y === expectedY, "快照里第一个 NPC 占原位（后来者让位，结果可复现）");
  check(dense.every((placement, index) => placement.text === denseInput[index].label), "密集区里每个名字仍是自己的真名");

  const sameSpot = layoutNpcLabels([{ x: 0, y: 0, label: "甲" }, { x: 0, y: 0, label: "乙" }], "{name}", STYLE);
  check(sameSpot[1].y - sameSpot[0].y === STYLE.boxHeight + STYLE.gap, "同点第二个 NPC 上移一整行", `${sameSpot[1].y - sameSpot[0].y}`);

  // —— 宽度：按字数估算（短名窄、长名宽），且不超过文字框上限 ——
  const short = layoutNpcLabels([{ x: 0, y: 0, label: "甲" }], "{name}", STYLE)[0];
  const long = layoutNpcLabels([{ x: 0, y: 0, label: "卧龙城守将·赵擎" }], "{name}", STYLE)[0];
  check(short.width < long.width && long.width <= STYLE.boxWidth, "宽度按字数估算且不超过框宽", `${short.width} < ${long.width} <= ${STYLE.boxWidth}`);

  // —— 稳定性：同一份输入两次排版结果一致（开窗两次看到的一样） ——
  const again = layoutNpcLabels(denseInput, "{name}", STYLE);
  check(JSON.stringify(dense) === JSON.stringify(again), "同一份输入排版结果稳定");

  finish("NPC 名称排版：全部断言通过");
}

main();
