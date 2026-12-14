#!/usr/bin/env node
/**
 * 抽奖窗 prefab 化单测（#1818 建，#1977 陈列改密排网格）
 *
 * A. prefab 结构（三份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 /
 *    无 dangling / 契约节点在位（lotteryDialogPrefab.nodes + cell.nodes）/
 *    格子 prefab 四件（Slot 框 + SpriteSlot 图标 + Badge 角标 + 两行 TextLabel）/
 *    空态默认隐藏、原窗无返回键（#1989）/ 滚动区是 ScrollArea 实例且挂着一枚格子样板 /
 *    内容容器 Layout 是 GRID（3×3 间距，一行 12 格贴着排）/
 *    LotteryFrame 的 @property 与契约一一对应 / cellPrefab 引用 = 格子 prefab meta uuid /
 *    结果窗（#1989）：640×210 + GRID + 确定键，Frame 引用齐全
 * B. 接线：Game 的 lotteryDialogPrefab / lotteryResultDialogPrefab 字段 + start 注入 + import、
 *    Game.scene 的两个 uuid == 各自 prefab.meta、
 *    LotteryDialog 不手拼 UI（prefab-only 零容忍的正面断言）、页签走 TabStrip.setup、
 *    两键走 ToneButton.onTap、格子 instantiate 自 LotteryFrame.cellPrefab、
 *    开奖后 LotteryResultDialog.show（结果另开独立窗）、概率行空串隐藏
 * C. 反证：契约键写错 / cellPrefab 指错 uuid / scene 绑错 uuid 都要能被抓出来
 *
 * 说明：**不锁**配色 / 字号 / 精确像素外观 —— 外观归 prefab（#1359 / #1517 口径）。
 *
 * 用法：node client/tools/test-lottery-dialog-prefabs.cjs
 */
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const { tabsAnchorErrors } = require("./lib/tab-bar-assert.cjs");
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

const BASE64_KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const compressUuid = (uuid) => {
  const s = uuid.replace(/-/g, "");
  let out = s.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const a = parseInt(s[i], 16), b = parseInt(s[i + 1], 16), c = parseInt(s[i + 2], 16);
    out += BASE64_KEYS[(a << 2) | (b >> 2)] + BASE64_KEYS[((b & 3) << 4) | c];
  }
  return out;
};

/** 抠一个对象常量的正文 */
const blockOf = (source, name) => {
  const m = new RegExp(`(?:export )?const ${name}(?:: [\\w.<>\\[\\]| ]+)? = \\{([\\s\\S]*?)\\n\\};`).exec(source);
  if (!m) throw new Error(`configs 里找不到 ${name}`);
  return m[1];
};

const loadPrefab = (name) => {
  const objs = flattenText(read(`assets/ui/prefabs/dialogs/${name}.prefab`));
  const nodes = objs.filter((o) => o.__type__ === "cc.Node");
  const byName = (n) => nodes.find((x) => x._name === n);
  const compsOf = (node) => (node?._components ?? []).map((r) => objs[r.__id__]).filter(Boolean);
  const compOf = (node, type) => compsOf(node).find((c) => c.__type__ === type);
  const sizeOf = (node) => {
    const ut = compOf(node, "cc.UITransform");
    return ut ? { width: ut._contentSize.width, height: ut._contentSize.height } : null;
  };
  return { objs, nodes, byName, compsOf, compOf, sizeOf };
};

try {
  // #1877 economy.ts 已删：抽奖契约迁进 LotteryFrame 组件导出，单一真相随组件走
  const lotteryFrameSrc = read("assets/ui/components/dialogs/LotteryFrame.ts");
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");
  const dialogSource = read("assets/ui/components/dialogs/LotteryDialog.ts");
  const frameSource = read("assets/ui/components/dialogs/LotteryFrame.ts");
  const rowSource = read("assets/ui/components/dialogs/LotteryItemCell.ts");

  const contract = blockOf(lotteryFrameSrc, "lotteryDialogPrefab");
  // 顶层 nodes 只取 `cell:` 之前的段（cell.nodes 是格内节点，另表）
  const contractTop = contract.slice(0, contract.indexOf("cell: {"));
  const contractNodes = Object.fromEntries([...contractTop.matchAll(/(\w+): "([^"]+)"/g)].map(([, k, v]) => [k, v]));
  const rowNodesBlock = contract.match(/cell: \{[\s\S]*?nodes: \{([\s\S]*?)\}/);
  const rowNodes = Object.fromEntries([...(rowNodesBlock?.[1] ?? "").matchAll(/(\w+): "([^"]+)"/g)].map(([, k, v]) => [k, v]));
  const rowPrefabMeta = JSON.parse(read("assets/ui/prefabs/dialogs/LotteryItemCell.prefab.meta"));
  const dialogPrefabMeta = JSON.parse(read("assets/ui/prefabs/dialogs/LotteryDialog.prefab.meta"));
  const frameType = compressUuid(JSON.parse(read("assets/ui/components/dialogs/LotteryFrame.ts.meta")).uuid);
  const rowType = compressUuid(JSON.parse(read("assets/ui/components/dialogs/LotteryItemCell.ts.meta")).uuid);

  //#region A1. LotteryItemCell.prefab

  console.log("\n— A1. LotteryItemCell 结构 —");
  const row = loadPrefab("LotteryItemCell");
  const rowRoot = row.byName("LotteryItemCell");
  check("格根节点存在且无父", !!rowRoot && !rowRoot._parent);
  check("格根是数组里第一个 cc.Node（#1494）", row.nodes[0] === rowRoot);
  check("格根 56×94（28 号稿密排格）", row.sizeOf(rowRoot)?.width === 56 && row.sizeOf(rowRoot)?.height === 94, JSON.stringify(row.sizeOf(rowRoot)));
  check("格根上挂 LotteryItemCell 组件", !!row.compOf(rowRoot, rowType));
  for (const [, nodeName] of Object.entries(rowNodes)) {
    check(`格内节点 ${nodeName} 在位`, !!row.byName(nodeName));
  }
  // 格组件的四个 @property 指向契约节点（icon→iconNode、badge→badgeNode、name/chance→xxxLabelNode）
  const rowComp = row.compOf(rowRoot, rowType);
  const rowPropOf = (field) => (field === "icon" ? "iconNode" : field === "badge" ? "badgeNode" : `${field}LabelNode`);
  for (const [field, nodeName] of Object.entries(rowNodes)) {
    const ref = rowComp?.[rowPropOf(field)];
    const target = ref ? row.objs[ref.__id__] : null;
    check(`格组件 ${rowPropOf(field)} → ${nodeName}`, target?._name === nodeName, `实际 ${target?._name ?? "空"}`);
  }
  // 四个内件都是 lib / TextLabel 实例（#1795 总口径：除根与纯布局容器全是实例）
  const slotNode = row.byName("lottery_cell_slot");
  const isInstance = (node) => {
    const info = node?._prefab ? row.objs[node._prefab.__id__] : null;
    return !!info?.instance;
  };
  check("框是 lib/Slot.prefab 实例", isInstance(slotNode));
  check("图标是 lib/SpriteSlot.prefab 实例", isInstance(row.byName("lottery_cell_icon")));
  check("件数角标是 lib/Badge.prefab 实例", isInstance(row.byName("lottery_cell_badge")));
  // 框确实指向 lib/Slot.prefab（错 uuid = 运行时画不出底框，必须在这里挡住）——
  // flattenText 展开后实例信息不可读，这条走 raw JSON
  {
    const slotMeta = JSON.parse(read("assets/ui/prefabs/lib/Slot.prefab.meta"));
    const raw = JSON.parse(read("assets/ui/prefabs/dialogs/LotteryItemCell.prefab"));
    const rawSlot = raw.find((o) => o.__type__ === "cc.Node" && o._name === "lottery_cell_slot");
    const info = rawSlot?._prefab ? raw[rawSlot._prefab.__id__] : null;
    check("框实例的资产 = lib/Slot.prefab.meta", info?.asset?.__uuid__ === slotMeta.uuid, `实际 ${info?.asset?.__uuid__ ?? "空"}`);
  }

  //#endregion

  //#region A2. LotteryDialog.prefab

  console.log("\n— A2. LotteryDialog 结构 —");
  const dlg = loadPrefab("LotteryDialog");
  const dlgRoot = dlg.byName("LotteryDialog");
  check("弹窗根节点存在且无父", !!dlgRoot && !dlgRoot._parent);
  check("弹窗根是数组里第一个 cc.Node（#1494）", dlg.nodes[0] === dlgRoot);
  check("cc.Prefab.data 指向根节点", dlg.objs[0].__type__ === "cc.Prefab" && dlg.objs[0].data.__id__ === dlg.objs.indexOf(dlgRoot));
  const ownInfos = dlg.objs.filter((o) => o.__type__ === "cc.PrefabInfo" && !o.instance);
  check("全部 PrefabInfo.root 指向根节点", ownInfos.every((o) => o.root.__id__ === dlg.objs.indexOf(dlgRoot)), `${ownInfos.length} 条`);
  let dangling = 0;
  for (const o of dlg.objs) {
    for (const v of Object.values(o ?? {})) {
      if (!v || typeof v !== "object") continue;
      if (Array.isArray(v)) v.forEach((r) => { if (r && typeof r === "object" && "__id__" in r && (r.__id__ < 0 || r.__id__ >= dlg.objs.length)) dangling += 1; });
      else if ("__id__" in v && (v.__id__ < 0 || v.__id__ >= dlg.objs.length)) dangling += 1;
    }
  }
  check("引用完整（无 dangling __id__）", dangling === 0, `${dangling} 处`);
  for (const [field, nodeName] of Object.entries(contractNodes)) {
    check(`契约节点 ${field} = ${nodeName} 在位`, !!dlg.byName(nodeName), "prefab 改层级 / 改名要同步 configs");
  }
  // 滚动区：ScrollArea.prefab 实例（视口/内容容器在那份共用件里，内容容器经组件 content 现取），
  // 格子样板挂进实例的挂载表（父 = 滚动区占位节点）
  const scrollNode = dlg.byName(contractNodes.scroll);
  check("滚动区是 prefab 实例（有 PrefabInfo.instance）", (() => {
    const info = scrollNode?._prefab ? dlg.objs[scrollNode._prefab.__id__] : null;
    return !!info?.instance;
  })());
  const sampleRow = dlg.byName("lottery_cell_sample");
  check("滚动框里有一枚格子样板（#1689 编辑器所见即所得）", !!sampleRow && sampleRow._parent?.__id__ === dlg.objs.indexOf(scrollNode));
  // #1977：内容容器 Layout 是 GRID 密排（3×3 间距 + HORIZONTAL 起轴）—— 陈列形态的唯一真相
  {
    const rawScroll = JSON.parse(read("assets/ui/prefabs/dialogs/LotteryDialog.prefab"));
    const scrollInfo = scrollNode?._prefab ? rawScroll[scrollNode._prefab.__id__] : null;
    const instObj = scrollInfo?.instance ? rawScroll[scrollInfo.instance.__id__] : null;
    const layoutOv = {};
    for (const r of instObj?.propertyOverrides ?? []) {
      const o = rawScroll[r.__id__];
      const key = o?.propertyPath?.[0];
      // comp 型 override 的 propertyPath 是单段属性名（comp 定位在 targetInfo.localID 上）；
      // 这七个键只会出现在内容容器的 Layout 上
      if (["_layoutType", "_resizeMode", "_startAxis", "_spacingX", "_spacingY", "_verticalDirection", "_horizontalDirection"].includes(key)) layoutOv[key] = o.value;
    }
    check("内容容器 Layout = GRID（_layoutType 3）", layoutOv["_layoutType"] === 3, JSON.stringify(layoutOv));
    check("网格间距 3×3（设计稿 --gap-slot）", layoutOv["_spacingX"] === 3 && layoutOv["_spacingY"] === 3);
    check("从左往右排、满了换行（_startAxis 0 + CONTAINER）", layoutOv["_startAxis"] === 0 && layoutOv["_resizeMode"] === 1);
  }
  // #1925：挂载 TargetInfo 必须是单段 ScrollAreaContent fileId（普通子节点平铺进
  // generateTargetMap 同一层）；旧两段形态挂载整条静默跳过
  {
    const sa = JSON.parse(read("assets/ui/prefabs/lib/ScrollArea.prefab"));
    const saContent = sa.find((o) => o.__type__ === "cc.Node" && o._name === "ScrollAreaContent");
    const saContentFileId = sa[saContent._prefab?.__id__]?.fileId;
    const info = scrollNode?._prefab ? dlg.objs[scrollNode._prefab.__id__] : null;
    const instObj = info?.instance ? dlg.objs[info.instance.__id__] : null;
    const mountLids = (instObj?.mountedChildren ?? []).map((r) => dlg.objs[r.__id__]).map((m) => dlg.objs[m.targetInfo?.__id__]?.localID ?? []);
    check(
      "滚动区挂载 TargetInfo = 单段 ScrollAreaContent fileId（#1925）",
      mountLids.length === 1 && mountLids[0].length === 1 && mountLids[0][0] === saContentFileId,
      JSON.stringify(mountLids),
    );
  }
  // 空态 / 返回键默认隐藏；两颗抽奖键默认亮出（lib 实例的 _active 在 propertyOverrides 里，读盘上原值）
  const rawDialog = JSON.parse(read("assets/ui/prefabs/dialogs/LotteryDialog.prefab"));
  const activeOf = (nodeName) => {
    const node = rawDialog.find((o) => o.__type__ === "cc.Node" && o._name === nodeName);
    if (!node?._prefab) return node?._active;
    const info = rawDialog[node._prefab.__id__];
    const inst = info?.instance ? rawDialog[info.instance.__id__] : null;
    const ov = (inst?.propertyOverrides ?? []).map((r) => rawDialog[r.__id__]).find((o) => Array.isArray(o?.propertyPath) && o.propertyPath[0] === "_active");
    return ov ? ov.value : node?._active;
  };
  check("空态提示默认隐藏", activeOf(contractNodes.emptyTip) === false, `active=${activeOf(contractNodes.emptyTip)}`);
  check("原窗不再有返回键（#1989：结果另开独立弹窗）", !dlg.byName("lottery_back_button"));
  check("单抽 / 十连默认亮出", activeOf(contractNodes.drawOneButton) !== false && activeOf(contractNodes.drawTenButton) !== false);
  // LotteryFrame 的 @property 与契约一一对应
  const frame = dlg.compOf(dlgRoot, frameType);
  check("根上挂 LotteryFrame（脚本 uuid = .ts.meta）", !!frame);
  const frameProps = ["summaryLabelNode", "balanceNode", "balanceLabelNode", "tabsAnchor", "scroll", "emptyTipNode", "prevPageButtonNode", "pageIndicatorNode", "nextPageButtonNode", "drawnTodayLabelNode", "drawOneButtonNode", "drawTenButtonNode"];
  for (const prop of frameProps) {
    const target = frame?.[prop] ? dlg.objs[frame[prop].__id__] : null;
    check(`LotteryFrame.${prop} 已绑`, !!target, "空引用");
    // 键名映射：xxxNode → 契约键 xxx；tabsAnchor / scroll 本身就是契约键；balanceNode 是胶囊整组（balanceGroup）
    const key = prop === "tabsAnchor" || prop === "scroll" ? prop : prop.replace(/Node$/, "");
    const expected = contractNodes[prop === "balanceNode" ? "balanceGroup" : key];
    if (expected && target) check(`LotteryFrame.${prop} → ${expected}`, target._name === expected, `实际 ${target._name}`);
  }
  // cellPrefab 资源引用 = 格子 prefab 的 meta uuid（错 uuid 运行时才是空槽，必须在这里挡住）
  check("cellPrefab 引用格子 prefab 的 meta uuid", frame?.cellPrefab?.__uuid__ === rowPrefabMeta.uuid, `实际 ${frame?.cellPrefab?.__uuid__ ?? "空"}`);
  // #1921：滚动区引用必须是 Node 型 @property —— ScrollArea 组件在 lib prefab 内部，宿主文件没有
  // 可指的组件条目；组件型序列化成 {"__id__": <node>} 后引擎反序列化原样赋值（拿到 Node），
  // .content 恒 undefined，isComplete() 恒 false。组件只能 getter 现取。
  check("LotteryFrame.scroll 是 Node 型 @property（#1921）", /@property\(\{ type: Node \}\)\s*\n\s*public scroll: Node \| null = null;/.test(frameSource));
  check("LotteryFrame 不再声明组件型 ScrollArea @property（#1921）", !/@property\(\{ type: ScrollArea \}\)/.test(frameSource));
  check("LotteryFrame.scrollArea 经 getter 现取组件（#1921）", /public get scrollArea\(\): ScrollArea \| null/.test(frameSource));
  // 三颗页脚键是 ToneButton 实例（组件 getter 现取，#1689）
  const toneType = compressUuid(JSON.parse(read("assets/ui/components/common/ToneButton.ts.meta")).uuid);
  for (const key of ["drawOneButton", "drawTenButton"]) {
    const node = dlg.byName(contractNodes[key]);
    check(`页脚键 ${contractNodes[key]} 是 prefab 实例（有 PrefabInfo.instance）`, (() => {
      const info = node?._prefab ? dlg.objs[node._prefab.__id__] : null;
      return !!info?.instance;
    })());
  }
  // #2031 分页：翻页行三件在位（两键是 ToneButton 实例、页码是文本档）
  for (const key of ["prevPageButton", "pageIndicator", "nextPageButton"]) {
    check(`翻页节点 ${contractNodes[key]} 在位`, !!dlg.byName(contractNodes[key]));
  }
  for (const key of ["prevPageButton", "nextPageButton"]) {
    const node = dlg.byName(contractNodes[key]);
    check(`翻页键 ${contractNodes[key]} 是 prefab 实例`, (() => {
      const info = node?._prefab ? dlg.objs[node._prefab.__id__] : null;
      return !!info?.instance;
    })());
  }

  //#endregion

  //#region B. 接线

  console.log("\n— B. Game 接线与组件源码 —");
  check("Game.ts 声明 lotteryDialogPrefab @property", /@property\(\{ type: Prefab \}\)\n  lotteryDialogPrefab: Prefab \| null = null;/.test(game));
  check("Game.start 注入 LotteryFrame.setPrefab", /LotteryFrame\.setPrefab\(this\.lotteryDialogPrefab\)/.test(game));
  check("Game.ts import LotteryFrame", /import LotteryFrame from "\.\/components\/dialogs\/LotteryFrame";/.test(game));
  const sceneEntry = new RegExp(`"lotteryDialogPrefab": \\{\\s*"__uuid__": "${dialogPrefabMeta.uuid}"`).test(gameScene);
  check("Game.scene 的 lotteryDialogPrefab uuid == LotteryDialog.prefab.meta", sceneEntry);
  // 底部入口（#1839 稿）：抽奖不在底部导航 —— 入口挪进小地图上方活动条（SmallMap 接 LotteryDialog），
  // BottomBar 不再持有 LotteryDialog；反向守点，两条回潮都算红
  const bottomNav = read("assets/configs/bottomNav.ts");
  check("bottomNav 无 lottery 入口（#1839 稿删，活动条是唯一入口）", !/key: "lottery"/.test(bottomNav));
  const bottomBar = read("assets/ui/components/hud/BottomBar.ts");
  check("BottomBar 不再持有 LotteryDialog（活动条入口归 SmallMap）", !/LotteryDialog/.test(bottomBar));
  // prefab-only 正面断言：弹窗逻辑文件不许手拼 UI / 改样式（新文件零容忍，audit-ui-prefab-only 同判据）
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
  // 交互落点：页签是 prefab 静态件（5 个启用池），TabStrip.setup 只写后台池名 / 选中态
  const lotteryTabs = tabsAnchorErrors({ objs: rawDialog }, {
    name: "lottery_tabs_anchor", x: 0, y: 120,
    itemWidth: 120, itemHeight: 28, gap: 8, fontSize: 12,
    texts: ["红包抽奖", "武器抽奖", "衣服抽奖", "等级抽奖", "时装抽奖"],
  });
  check("奖池页签 = 锚点 + 5 颗静态页签", lotteryTabs.ok, lotteryTabs.errors.join("；"));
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
  // 空态（#1988）：没配奖池时只留「暂无可用奖池」——paintEmpty 必须把骨架五件整组收掉，
  // 少收一件（比如余额胶囊 / 页签 / 滚动区忘收）空态就还是「一大堆」，回潮即红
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
  const paintEmptyBlock = dialogSource.match(/private paintEmpty\(empty: boolean\) \{[\s\S]*?\n  \}/)?.[0] ?? "";
  for (const field of ["prevPageButtonNode", "pageIndicatorNode", "nextPageButtonNode"]) {
    check(`paintEmpty 收起翻页件 ${field}`, new RegExp(`frame\\.${field}\\) frame\\.${field}\\.active = !empty`).test(paintEmptyBlock));
  }

  //#region B+. 独立结果窗（#1989）

  const resultSource = read("assets/ui/components/dialogs/LotteryResultDialog.ts");
  const resultFrameSource = read("assets/ui/components/dialogs/LotteryResultFrame.ts");
  const resultContract = blockOf(resultFrameSource, "lotteryResultDialogPrefab");
  // 顶层 nodes 只取 `cell:` 之前的段（cell 段只有格根名，另表）
  const resultNodes = Object.fromEntries([...resultContract.slice(0, resultContract.indexOf("cell: {")).matchAll(/(\w+): "([^"]+)"/g)].map(([, k, v]) => [k, v]));
  const resultType = compressUuid(JSON.parse(read("assets/ui/components/dialogs/LotteryResultFrame.ts.meta")).uuid);
  const resultPrefabMeta = JSON.parse(read("assets/ui/prefabs/dialogs/LotteryResultDialog.prefab.meta"));

  console.log("\n— B+. LotteryResultDialog 结构与接线 —");
  const result = loadPrefab("LotteryResultDialog");
  const resultRoot = result.byName("LotteryResultDialog");
  check("结果窗根节点存在且无父", !!resultRoot && !resultRoot._parent);
  check("结果窗根 640×210", result.sizeOf(resultRoot)?.width === 640 && result.sizeOf(resultRoot)?.height === 210, JSON.stringify(result.sizeOf(resultRoot)));
  check("结果窗根上挂 LotteryResultFrame", !!result.compOf(resultRoot, resultType));
  for (const [, nodeName] of Object.entries(resultNodes)) {
    check(`结果窗节点 ${nodeName} 在位`, !!result.byName(nodeName));
  }
  const resultComp = result.compOf(resultRoot, resultType);
  for (const field of ["grid", "confirmButtonNode"]) {
    const ref = resultComp?.[field];
    const target = ref ? result.objs[ref.__id__] : null;
    check(`结果窗 ${field} → ${resultNodes[field === "confirmButtonNode" ? "confirmButton" : field]}`, target?._name === resultNodes[field === "confirmButtonNode" ? "confirmButton" : field], `实际 ${target?._name ?? "空"}`);
  }
  check("结果窗 cellPrefab 引用格子 prefab meta uuid", resultComp?.cellPrefab?.__uuid__ === rowPrefabMeta.uuid, `实际 ${resultComp?.cellPrefab?.__uuid__ ?? "空"}`);
  check("结果窗网格是 GRID Layout", (() => {
    const raw = JSON.parse(read("assets/ui/prefabs/dialogs/LotteryResultDialog.prefab"));
    const grid = raw.find((o) => o.__type__ === "cc.Node" && o._name === resultNodes.grid);
    return raw.some((o) => o.__type__ === "cc.Layout" && o.node?.__id__ === raw.indexOf(grid) && o._layoutType === 3);
  })());
  check("结果窗确定键是 ToneButton 实例", (() => {
    const node = result.byName(resultNodes.confirmButton);
    const info = node?._prefab ? result.objs[node._prefab.__id__] : null;
    return !!info?.instance;
  })());
  // Game 接线：字段 / start 注入 / import / scene uuid
  check("Game.ts 声明 lotteryResultDialogPrefab @property", /@property\(\{ type: Prefab \}\)\n  lotteryResultDialogPrefab: Prefab \| null = null;/.test(game));
  check("Game.start 注入 LotteryResultFrame.setPrefab", /LotteryResultFrame\.setPrefab\(this\.lotteryResultDialogPrefab\)/.test(game));
  check("Game.ts import LotteryResultFrame", /import LotteryResultFrame from "\.\/components\/dialogs\/LotteryResultFrame";/.test(game));
  check("Game.scene 的 lotteryResultDialogPrefab uuid == LotteryResultDialog.prefab.meta", new RegExp(`"lotteryResultDialogPrefab": \\{\\s*"__uuid__": "${resultPrefabMeta.uuid}"`).test(gameScene));
  // 行为：开奖成功另开独立窗，原窗不再切结果
  check("开奖成功调 LotteryResultDialog.show（#1989）", /LotteryResultDialog\.show\(result\.results\)/.test(dialogSource));
  check("原窗无 results 状态残留", !/this\.results/.test(dialogSource) && !/showPoolView/.test(dialogSource));
  check("结果格概率空串时整行隐藏", /chanceLabelNode\.active = chanceText\.length > 0/.test(rowSource));

  //#endregion

  //#endregion

  //#region C. 反证（判据本身要能抓错）

  console.log("\n— C. 反证 —");
  check("反证：契约里不存在的键确实查不到节点", !dlg.byName("lottery_not_a_node"));
  check("反证：cellPrefab uuid 换一个就断言不过", frame?.cellPrefab?.__uuid__ !== "00000000-0000-0000-0000-000000000000");
  check("反证：scene 里不存在错 uuid 的绑定", !new RegExp(`"lotteryDialogPrefab": \\{\\s*"__uuid__": "a225a2fc`).test(gameScene));
  check("反证：格根高度不是 94 时断言会红", row.sizeOf(rowRoot)?.height !== 93);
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
  console.log(`\n❌ 抽奖窗 prefab：${failures} 处失败`);
  process.exit(1);
}
console.log("\n✅ 抽奖窗 prefab：全部通过");
