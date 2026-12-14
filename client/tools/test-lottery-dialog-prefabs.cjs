#!/usr/bin/env node
/**
 * 抽奖窗逻辑单测
 *
 * 只验逻辑，UI 由编辑器保证。
 * B. 接线：Game 的 lotteryDialogPrefab / lotteryResultDialogPrefab 字段 + start 注入 + import、
 *    LotteryDialog 不手拼 UI、页签走 TabStrip.setup、两键走 ToneButton.onTap、
 *    格子 instantiate 自 cellPrefab、关窗复用、服务端回执为准、空态收起、分页行为。
 * B+. 独立结果窗（#1989）：Game 接线 + 开奖后另开 LotteryResultDialog.show、
 *    原窗无 results 残留、概率空串隐藏。
 * C. 反证：判据本身要能抓错（不依赖 prefab）。
 *
 * 用法：node client/tools/test-lottery-dialog-prefabs.cjs
 */
const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

try {
  const game = read("assets/ui/Game.ts");
  const dialogSource = read("assets/ui/components/dialogs/LotteryDialog.ts");
  const frameSource = read("assets/ui/components/dialogs/LotteryFrame.ts");
  const rowSource = read("assets/ui/components/dialogs/LotteryItemCell.ts");

  //#region B. 接线

  console.log("\n— B. Game 接线与组件源码 —");
  check("Game.ts 声明 lotteryDialogPrefab @property", /@property\(\{ type: Prefab \}\)\n  lotteryDialogPrefab: Prefab \| null = null;/.test(game));
  check("Game.start 注入 LotteryFrame.setPrefab", /LotteryFrame\.setPrefab\(this\.lotteryDialogPrefab\)/.test(game));
  check("Game.ts import LotteryFrame", /import LotteryFrame from "\.\/components\/dialogs\/LotteryFrame";/.test(game));
  // 底部入口（#1839 稿）：抽奖不在底部导航 —— 入口挪进小地图上方活动条（SmallMap 接 LotteryDialog），
  // BottomBar 不再持有 LotteryDialog；反向守点，两条回潮都算红
  const bottomNav = read("assets/configs/bottomNav.ts");
  check("bottomNav 无 lottery 入口（#1839 稿删，活动条是唯一入口）", !/key: "lottery"/.test(bottomNav));
  const bottomBar = read("assets/ui/components/hud/BottomBar.ts");
  check("BottomBar 不再持有 LotteryDialog（活动条入口归 SmallMap）", !/LotteryDialog/.test(bottomBar));
  // 不手拼 UI 的正面断言：弹窗逻辑文件不许手拼 UI / 改样式
  const violationPatterns = [
    [/UiHelper\.create[A-Za-z]*\s*\(/, "手拼 UI 节点"],
    [/\bnew\s+Node\s*\(/, "new Node"],
    [/\.setContentSize\s*\(/, "改尺寸"],
    [/\.setPosition\s*\(/, "改位置"],
    [/\.color\s*=/, "改颜色"],
    [/\.fontSize\s*=/, "改字号"],
  ];
  for (const [rel, source] of [["LotteryDialog.ts", dialogSource], ["LotteryFrame.ts", frameSource], ["LotteryItemCell.ts", rowSource]]) {
    const code = source.split("\n").filter((line) => {
      const t = line.trim();
      return !t.startsWith("//") && !t.startsWith("*") && !t.startsWith("/*");
    }).join("\n");
    for (const [re, label] of violationPatterns) {
      check(`${rel} 无「${label}」`, !re.test(code));
    }
  }
  // #1921：scroll 必须是 Node 型 @property，组件只能经 getter 现取
  check("LotteryFrame.scroll 是 Node 型 @property（#1921）", /@property\(\{ type: Node \}\)\s*\n\s*public scroll: Node \| null = null;/.test(frameSource));
  check("LotteryFrame 不再声明组件型 ScrollArea @property（#1921）", !/@property\(\{ type: ScrollArea \}\)/.test(frameSource));
  check("LotteryFrame.scrollArea 经 getter 现取组件（#1921）", /public get scrollArea\(\): ScrollArea \| null/.test(frameSource));
  // 交互落点：页签走 TabStrip.setup 只写后台池名 / 选中态
  check("奖池页签走 TabStrip.setup（只写文案/选中态）", /tabStrip\?\.setup\(/.test(dialogSource));
  check("奖池页签不再运行时 instantiate TabBar", !/TabStrip\.getPrefab|instantiate\(stripPrefab\)/.test(dialogSource));
  check("两键走 ToneButton.onTap（#1989 起无返回键）", /drawOneButton\?\.onTap/.test(dialogSource) && /drawTenButton\?\.onTap/.test(dialogSource) && !/backButton\?\.onTap/.test(dialogSource));
  check("格按数据 instantiate 自 LotteryFrame.cellPrefab", /instantiate\(prefab\)/.test(dialogSource) && /getComponent\(LotteryItemCell\)/.test(dialogSource) && /frame\?\.cellPrefab/.test(dialogSource));
  check(
    "奖品格子池化复用，切池/翻页不再 clearChildren 整批重建",
    /this\.cells\.forEach\(/.test(dialogSource) && /this\.applyCell\(node/.test(dialogSource) && !/clearChildren\(content\)/.test(dialogSource),
  );
  check("抽奖窗关闭只隐藏、重开复用整窗", /retainDialogOnClose = true/.test(dialogSource) && /=> this\.reopen\(\)/.test(dialogSource));
  check("结果以服务端回执为准（余额/背包整体替换，不本地扣减）", /role\.bindGold = result\.bindGold/.test(dialogSource) && /Array\.isArray\(result\.bag\)/.test(dialogSource));
  // 空态（#1988）：paintEmpty 必须把骨架五件整组收掉，少收一件回潮即红
  const paintEmpty = dialogSource.match(/private paintEmpty\(empty: boolean\) \{[\s\S]*?\n  \}/)?.[0] ?? "";
  check("paintEmpty 亮出 emptyTipNode（空态只留提示行）", /frame\.emptyTipNode\) frame\.emptyTipNode\.active = empty/.test(paintEmpty));
  for (const field of ["tabsAnchor", "scroll", "balanceNode", "drawnTodayLabelNode"]) {
    check(`paintEmpty 收起 ${field}`, new RegExp(`frame\\.${field}\\) frame\\.${field}\\.active = !empty`).test(paintEmpty));
  }
  check("空态时页脚两键全关（renderFooter 吃 isEmpty）", /frame\.drawOneButtonNode\.active = !isEmpty/.test(dialogSource) && /frame\.drawTenButtonNode\.active = !isEmpty/.test(dialogSource) && !/inResultView/.test(dialogSource));
  check("打开先按空态收（数据未到不闪默认骨架）", /this\.render\(\);\s*\n\s*\/\/ 奖池异步拉/.test(dialogSource));
  // #2031 分页行为：每页 20、slice 切展示范围、切池回第一页、页码「N/M页 · 共X件」、到头置灰
  check("每页 20 条（pageSize 常量）", /pageSize: 20/.test(dialogSource));
  check("分页走 slice 切展示范围（不改概率口径）", /items\.slice\(start, start \+ LOTTERY_FRAME\.pageSize\)/.test(dialogSource));
  check("切池回第一页", /this\.activePoolId = poolId;\s*\n\s*this\.page = 0;/.test(dialogSource));
  check("两翻页键走 onTap", /prevPageButton\?\.onTap/.test(dialogSource) && /nextPageButton\?\.onTap/.test(dialogSource));
  check("页码文案 = N/M页 · 共X件", /renderPager\(items\.length, pageCount\)/.test(dialogSource) && /lottery_page_indicator/.test(dialogSource));
  check("到头置灰（首页 prev 灰 / 末页 next 灰）", /setInteractable\(this\.page > 0\)/.test(dialogSource) && /setInteractable\(this\.page < pageCount - 1\)/.test(dialogSource));
  for (const field of ["prevPageButtonNode", "pageIndicatorNode", "nextPageButtonNode"]) {
    check(`paintEmpty 收起翻页件 ${field}`, new RegExp(`frame\\.${field}\\) frame\\.${field}\\.active = !empty`).test(paintEmpty));
  }

  //#endregion

  //#region B+. 独立结果窗（#1989）

  console.log("\n— B+. LotteryResultDialog 接线 —");
  // Game 接线：字段 / start 注入 / import
  check("Game.ts 声明 lotteryResultDialogPrefab @property", /@property\(\{ type: Prefab \}\)\n  lotteryResultDialogPrefab: Prefab \| null = null;/.test(game));
  check("Game.start 注入 LotteryResultFrame.setPrefab", /LotteryResultFrame\.setPrefab\(this\.lotteryResultDialogPrefab\)/.test(game));
  check("Game.ts import LotteryResultFrame", /import LotteryResultFrame from "\.\/components\/dialogs\/LotteryResultFrame";/.test(game));
  // 行为：开奖成功另开独立窗，原窗不再切结果
  check("开奖成功调 LotteryResultDialog.show（#1989）", /LotteryResultDialog\.show\(result\.results\)/.test(dialogSource));
  check("原窗无 results 状态残留", !/this\.results/.test(dialogSource) && !/showPoolView/.test(dialogSource));
  check("结果格概率空串时整行隐藏", /chanceLabelNode\.active = chanceText\.length > 0/.test(rowSource));

  //#endregion

  //#region C. 反证（判据本身要能抓错，不依赖 prefab）

  console.log("\n— C. 反证 —");
  // #1921 反证：组件型 @property 的写法确实会被判据抓出来
  check("反证：ScrollArea 组件型 @property 判据能抓错", /@property\(\{ type: ScrollArea \}\)/.test("mock: @property({ type: ScrollArea })\n  public scroll: ScrollArea | null = null;"));
  check("反证：Node 型 scroll 声明能命中判据", /@property\(\{ type: Node \}\)\s*\n\s*public scroll: Node \| null = null;/.test("mock: @property({ type: Node })\n  public scroll: Node | null = null;"));
  // #2031 反证：每页数写错（比如 100 = 不分页）确实会红；漏 slice（全量铺）确实会红
  check("反证：pageSize 非 20 会红", !/pageSize: 100/.test(dialogSource));
  check("反证：直接全量 forEach 铺（无 slice）的旧写法判据可区分", !/items\)\.forEach\(\(item\) => \{\s*\n\s*content\.addChild/.test(dialogSource));

  //#endregion
} catch (e) {
  failures += 1;
  console.log(`  [!!] 测试本身抛错：${e.message}`);
}

if (failures > 0) {
  console.log(`\n❌ 抽奖窗逻辑：${failures} 处失败`);
  process.exit(1);
}
console.log("\n✅ 抽奖窗逻辑：全部通过");
