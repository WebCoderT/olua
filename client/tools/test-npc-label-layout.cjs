#!/usr/bin/env node
/**
 * 小地图弹窗 NPC 名称定位回归单测（#1489 / #1494 / #1506；跑的是真实纯函数 `ui/utils/layout/npcLabelLayout.ts`）
 *
 * 背景：小地图弹窗上每个 NPC 要显示**自己的真名**（`npcs` 表的 label）。
 * #1494 曾用「分簇 + 两列 + 引线」给挤在一起的名字让位；#1506 用户改口：
 * **名字缩小、一个点一个名字贴点正上方**，挤的问题交给**地图缩放**解决
 * （标签逆缩放、屏幕上字号恒定；放大后点距拉开，名字自然分开）。
 *
 * 盯的不变量（改定位/改文案模板后必须全绿）：
 * · 模板 `{name}` 换成各自真名（不是统一文案）· 真名里的 `$` 原样保留（split/join 口径）
 * · 名字框**水平居中于白点**、底边在白点上方 `gap` 处（一个点一个名字）
 * · **不做避让**：同片区的名字不挪位、不加引线（重叠是预期行为，靠放大分开）
 * · 缩放折算：偏移 ÷ zoom、宽高不折（标签自己缩 1/zoom，世界缩放正好是 1）
 * · 宽度按字数估算且不超过框宽 · 顺序与输入一致 · 同一份输入结果稳定
 *
 * 用法：node client/tools/test-npc-label-layout.cjs
 * 找不到 tsc 时可用环境变量指定：TSC=/path/to/typescript/bin/tsc node client/tools/test-npc-label-layout.cjs
 */
const path = require("path");
const { prepare, check, finish, fail } = require("./lib/configs-sandbox.cjs");

function main() {
  let outDir;
  try {
    // world.ts 只依赖 cc 的 Size/Vec2/Color（垫片够用）：定位参数直接读真实配置，配置改了测试自动跟随
    outDir = prepare("olua-npc-label", ["ui/utils/layout/npcLabelLayout.ts", "configs/layout/dialogs/world.ts"]);
  } catch (error) {
    fail(String(error.message ?? error));
    return;
  }
  const { layoutNpcLabels, npcLabelWidthOf } = require(path.join(outDir, "ui/utils/layout/npcLabelLayout.js"));
  const layout = require(path.join(outDir, "configs/layout/dialogs/world.js")).mapPreviewDialogLayout;
  const marker = layout.marker;
  const STYLE = {
    fontSize: marker.npcLabelFontSize,
    boxWidth: marker.labelSize.width,
    boxHeight: marker.labelSize.height,
    dotRadius: marker.npcDotRadius,
    gap: marker.npcLabelGap,
    outlineWidth: marker.npcLabelOutline.width,
    zoom: 1,
  };
  /** 屏幕口径的「白点边缘 → 名字框中心」距离 */
  const SCREEN_OFFSET = STYLE.dotRadius + STYLE.gap + STYLE.boxHeight / 2;

  // —— 文案：每个 NPC 显示自己的真名，不是统一文案 ——
  const one = layoutNpcLabels([{ x: 12, y: -5, label: "大陆传送官" }], "{name}", STYLE);
  check(one.length === 1 && one[0].text === "大陆传送官", "模板 {name} 换成 NPC 真名", one[0] && one[0].text);

  const bracket = layoutNpcLabels([{ x: 0, y: 0, label: "任务使者·壹" }], "【{name}】", STYLE);
  check(bracket[0].text === "【任务使者·壹】", "模板前后缀可配（要改样式只动配置模板）", bracket[0].text);

  const dollar = layoutNpcLabels([{ x: 0, y: 0, label: "赏金$&猎人" }], "{name}", STYLE);
  check(dollar[0].text === "赏金$&猎人", "真名里的 $ 不被当成替换模式", dollar[0].text);

  // —— 位置：一个点一个名字，居中贴白点正上方（不做避让）——
  check(one[0].x === 12, "名字框水平居中于白点（x 直接取点的 x）", String(one[0].x));
  check(Math.abs(one[0].y - (-5 + SCREEN_OFFSET)) < 1e-6, "名字框在白点正上方（底边离点边缘 gap）", String(one[0].y));
  check(one[0].dotX === 12 && one[0].dotY === -5, "结果带回自己的白点坐标（画点用）", `${one[0].dotX},${one[0].dotY}`);
  check(one[0].y - one[0].height / 2 >= one[0].dotY + STYLE.dotRadius, "名字框底边不压白点（留出点半径 + gap）");

  // —— 同片区：不挪位、不加线（#1506：重叠交给缩放解决）——
  // 出生城实测：十几个 NPC 世界坐标只差 ~170×73 px，映射到 548 宽的预览区约 32×13 px
  const labels = ["战魂进阶", "军衔进阶", "称号进阶", "新手传送官", "新手导师", "BOSS地图1号", "BOSS地图2号", "BOSS地图3号", "BOSS地图4号", "排行榜"];
  const cluster = labels.map((label, index) => ({ x: -20 + (index % 4) * 9, y: 12 - Math.floor(index / 4) * 7, label }));
  const dense = layoutNpcLabels(cluster, "{name}", STYLE);
  check(dense.every((placement, index) => placement.x === cluster[index].x), "同片区的名字也不挪位（重叠是预期行为）",
    dense.map((p) => p.x).join(","));
  const shifted = dense.filter((placement, index) => Math.abs(placement.y - (cluster[index].y + SCREEN_OFFSET)) > 1e-6);
  check(shifted.length === 0, "名字高度只由自己的点决定（不再往上顶/分列）", shifted.map((p) => p.text).join(","));
  check(dense.every((placement, index) => placement.text === cluster[index].label), "密集区里每个名字仍是自己的真名");
  check(!("leader" in dense[0]) && !("columnGap" in STYLE), "两列引线那套字段已退役（配置里没有 callout/edgeMargin）",
    JSON.stringify(Object.keys(dense[0])));

  // —— 缩放折算：偏移 ÷ zoom，宽高不折（标签自己缩 1/zoom）——
  const zoomed = layoutNpcLabels([{ x: 0, y: 0, label: "大陆传送官" }], "{name}", { ...STYLE, zoom: 2 });
  check(Math.abs(zoomed[0].y - SCREEN_OFFSET / 2) < 1e-6, "放大 2 倍时名字偏移减半（屏幕上与点的距离不变）", String(zoomed[0].y));
  check(zoomed[0].width === one[0].width && zoomed[0].height === one[0].height,
    "放大不改变框尺寸（节点自身缩 1/zoom，世界缩放正好 1）", `${zoomed[0].width}x${zoomed[0].height}`);
  const zoomedFour = layoutNpcLabels([{ x: 0, y: 0, label: "甲" }], "{name}", { ...STYLE, zoom: layout.zoom.max });
  check(Math.abs(zoomedFour[0].y - SCREEN_OFFSET / layout.zoom.max) < 1e-6,
    `放大到上限（${layout.zoom.max} 倍）时偏移按比例缩到 1/${layout.zoom.max}`, String(zoomedFour[0].y));
  const badZoom = layoutNpcLabels([{ x: 0, y: 0, label: "甲" }], "{name}", { ...STYLE, zoom: 0 });
  check(Math.abs(badZoom[0].y - SCREEN_OFFSET) < 1e-6, "zoom 非法（0）时按 1 处理，不产生 NaN", String(badZoom[0].y));

  // —— 宽度：按字数估算（短名窄、长名宽），且不超过文字框上限 ——
  const short = npcLabelWidthOf("甲", STYLE);
  const long = npcLabelWidthOf("卧龙城守将·赵擎", STYLE);
  check(short < long && long <= STYLE.boxWidth, "宽度按字数估算且不超过框宽", `${short} < ${long} <= ${STYLE.boxWidth}`);
  check(npcLabelWidthOf("很".repeat(40), STYLE) === STYLE.boxWidth, "超长名字夹到框宽上限（不撑破弹窗）");
  check(layoutNpcLabels([{ x: 0, y: 0, label: "甲" }], "{name}", STYLE)[0].width === short, "定位结果里的宽 = 估算宽");

  // —— 顺序与稳定性 ——
  check(dense.map((placement) => placement.text).join("|") === labels.join("|"), "结果与输入同序（顺序取快照）");
  check(JSON.stringify(dense) === JSON.stringify(layoutNpcLabels(cluster, "{name}", STYLE)), "同一份输入结果稳定");

  finish("NPC 名称定位：全部断言通过（贴点正上方 + 缩放折算 + 不再避让）");
}

main();
