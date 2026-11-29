#!/usr/bin/env node
/**
 * 小地图弹窗 NPC 名称排版回归单测（#1489 / #1494；跑的是真实纯函数 `ui/utils/layout/npcLabelLayout.ts`）
 *
 * 背景：小地图弹窗上每个 NPC 要显示**自己的真名**（`npcs` 表的 label）。
 * 图 0 这种「传送官 + 任务使者 + 仓库管理员…」十几个 NPC 挤在同一块广场的图上，
 * 世界坐标只差 ~170×73 px、映射到预览区不过 ~32×13 px ——
 * #1494 之前「相交就整行往上顶」没有上限，十几个名字叠成一列顶出弹窗（用户截图实测）。
 *
 * 盯的不变量（改排版/改文案模板后必须全绿）：
 * · 模板 `{name}` 换成各自真名（不是统一文案）· 真名里的 `$` 原样保留（split/join 口径）
 * · 单个 / 相距远的 NPC：名字贴白点正上方、不画引线（独立标记不该多一根线）
 * · 同片区的名字：排成左右两列 + 全部带引线、两两不相交、**全部落在预览图范围内**
 * · 列在簇的左右两侧（不会压在白点上）· 簇贴图边时并成一列但仍不出图
 * · 宽度按字数估算且不超过框宽 · 同一份输入结果稳定（开窗两次排版一样）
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

/** 名称框是否完整落在可用区内 */
function inside(box, bounds) {
  return box.x - box.width / 2 >= -bounds.width / 2 - 1e-6
    && box.x + box.width / 2 <= bounds.width / 2 + 1e-6
    && box.y - box.height / 2 >= -bounds.height / 2 - 1e-6
    && box.y + box.height / 2 <= bounds.height / 2 + 1e-6;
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
  const layout = require(path.join(outDir, "configs/layout/dialogs/world.js")).mapPreviewDialogLayout;
  const marker = layout.marker;
  const STYLE = {
    fontSize: marker.npcLabelFontSize,
    boxWidth: marker.labelSize.width,
    boxHeight: marker.labelSize.height,
    dotRadius: marker.npcDotRadius,
    gap: marker.npcLabelGap,
    outlineWidth: marker.npcLabelOutline.width,
    columnGap: marker.callout.columnGap,
    rowGap: marker.callout.rowGap,
  };
  /** 预览图实际尺寸（512×392 的图铺满 680×420 的框 → 548×420） */
  const BOUNDS = { width: 548, height: 420, margin: marker.edgeMargin };

  // —— 文案：每个 NPC 显示自己的真名，不是统一文案 ——
  const one = layoutNpcLabels([{ x: 0, y: 0, label: "大陆传送官" }], "{name}", STYLE);
  check(one.length === 1 && one[0].text === "大陆传送官", "模板 {name} 换成 NPC 真名", one[0] && one[0].text);

  const bracket = layoutNpcLabels([{ x: 0, y: 0, label: "任务使者·壹" }], "【{name}】", STYLE);
  check(bracket[0].text === "【任务使者·壹】", "模板前后缀可配（要改样式只动配置模板）", bracket[0].text);

  const dollar = layoutNpcLabels([{ x: 0, y: 0, label: "赏金$&猎人" }], "{name}", STYLE);
  check(dollar[0].text === "赏金$&猎人", "真名里的 $ 不被当成替换模式", dollar[0].text);

  // —— 独立 NPC：贴白点正上方、不画引线 ——
  const expectedY = STYLE.dotRadius + STYLE.gap + STYLE.boxHeight / 2;
  check(Math.abs(one[0].y - expectedY) < 1e-6, "单个 NPC 名字贴白点正上方", String(one[0].y));
  check(one[0].leader === false, "单个 NPC 不画引线", String(one[0].leader));

  const far = layoutNpcLabels([{ x: -200, y: 0, label: "甲" }, { x: 200, y: 0, label: "乙" }], "{name}", STYLE, BOUNDS);
  check(far[0].y === expectedY && far[1].y === expectedY, "互不重叠的名字都不挪位");
  check(far[0].leader === false && far[1].leader === false, "互不重叠时也不画引线");

  // —— 同片区：左右两列 + 引线，互不相交且全在图内 ——
  // 出生城实测：十几个 NPC 世界坐标只差 ~170×73 px，映射到 548 宽的预览区约 32×13 px
  const labels = ["战魂进阶", "军衔进阶", "称号进阶", "新手传送官", "新手导师", "BOSS地图1号", "BOSS地图2号", "BOSS地图3号", "BOSS地图4号", "排行榜"];
  const cluster = labels.map((label, index) => ({ x: -20 + (index % 4) * 9, y: 12 - Math.floor(index / 4) * 7, label }));
  const dense = layoutNpcLabels(cluster, "{name}", STYLE, BOUNDS);
  let pairs = 0;
  let bad = 0;
  for (let i = 0; i < dense.length; i++) {
    for (let j = i + 1; j < dense.length; j++) {
      pairs++;
      if (overlaps(dense[i], dense[j])) bad++;
    }
  }
  check(bad === 0, "同片区的名字两两不相交", `${pairs} 对检查，重叠 ${bad}`);
  check(dense.every((placement, index) => placement.text === cluster[index].label), "密集区里每个名字仍是自己的真名");
  check(dense.every((placement) => placement.leader), "同片区的名字全部走引线列");
  const outside = dense.filter((placement) => !inside(placement, BOUNDS));
  check(outside.length === 0, "所有名字框都在预览图范围内（#1494：不再顶出图外）", outside.map((p) => `${p.text}@${p.y}`).join(","));
  const clusterMinX = Math.min(...cluster.map((item) => item.x));
  const clusterMaxX = Math.max(...cluster.map((item) => item.x));
  const left = dense.filter((placement) => placement.x + placement.width / 2 <= clusterMinX - STYLE.columnGap + 1e-6);
  const right = dense.filter((placement) => placement.x - placement.width / 2 >= clusterMaxX + STYLE.columnGap - 1e-6);
  check(left.length >= 2 && right.length >= 2, "名字分列在 NPC 簇左右两侧（不压白点）", `左 ${left.length} / 右 ${right.length}`);
  check(new Set(left.map((placement) => placement.x + placement.width / 2)).size === 1
    && new Set(right.map((placement) => placement.x - placement.width / 2)).size === 1,
    "同簇两列各自「内边对齐」（名字像一份贴边清单）",
    `左内边 ${[...new Set(left.map((placement) => placement.x + placement.width / 2))]} / 右内边 ${[...new Set(right.map((placement) => placement.x - placement.width / 2))]}`);

  const sameSpot = layoutNpcLabels([{ x: 0, y: 0, label: "甲" }, { x: 0, y: 0, label: "乙" }], "{name}", STYLE, BOUNDS);
  check(!overlaps(sameSpot[0], sameSpot[1]) && sameSpot.every((placement) => placement.leader), "同点两个 NPC 分左右两列、都带引线");

  // —— 簇贴着图边 / 图很窄：单侧放不下时并成一列，但仍不出图 ——
  const edgeCluster = [
    { x: 250, y: 0, label: "大陆传送官" },
    { x: 258, y: 0, label: "仓库管理员" },
    { x: 254, y: -8, label: "守灯长老·苍梧" },
  ];
  const edged = layoutNpcLabels(edgeCluster, "{name}", STYLE, BOUNDS);
  check(edged.every((placement) => inside(placement, BOUNDS)), "簇贴右图边时名字仍不出图", edged.map((p) => `${p.text}@${p.x}`).join(","));
  const edges = [new Set(edged.map((p) => p.x + p.width / 2)), new Set(edged.map((p) => p.x - p.width / 2))];
  check(edges.some((set) => set.size === 1), "一侧放不下时并成一列（内边仍对齐）", JSON.stringify(edges.map((set) => [...set])));

  // —— 宽度：按字数估算（短名窄、长名宽），且不超过文字框上限 ——
  const short = layoutNpcLabels([{ x: 0, y: 0, label: "甲" }], "{name}", STYLE)[0];
  const long = layoutNpcLabels([{ x: 0, y: 0, label: "卧龙城守将·赵擎" }], "{name}", STYLE)[0];
  check(short.width < long.width && long.width <= STYLE.boxWidth, "宽度按字数估算且不超过框宽", `${short.width} < ${long.width} <= ${STYLE.boxWidth}`);

  // —— 稳定性：同一份输入两次排版结果一致（开窗两次看到的一样） ——
  const again = layoutNpcLabels(cluster, "{name}", STYLE, BOUNDS);
  check(JSON.stringify(dense) === JSON.stringify(again), "同一份输入排版结果稳定");

  finish("NPC 名称排版：全部断言通过");
}

main();
