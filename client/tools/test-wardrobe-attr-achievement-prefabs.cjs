#!/usr/bin/env node
/**
 * 「总览双窗 / 属性加点 / 成就」prefab 化单测（#1607 批 3d）
 *
 * A. prefab 结构（四份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 /
 *    每条 PrefabInfo·CompPrefabInfo 恰好一个宿主 / 无 dangling / 契约节点全部在位 /
 *    第一子节点 = editor_preview / 根与关键件几何 = configs / 滚动区三件套 / 槽位位置 = layout /
 *    页签 = 一枚 TabBar 实例且摆位 = layout.tabs / 页脚的归属（总览双窗实体、属性与成就只在 preview）
 * B. 接线：Game 四个 @property + start 注入 + import；Game.scene 四个 uuid == prefab meta；
 *    总览双窗按 kind 取 Body 的 prefab 表；属性 / 成就走 prefab、缺件时 console.warn + 退回旧路径；
 *    属性窗点数走 Body 写入口；成就窗页签走 TabBar.setup、小结走 Body
 * C. 反证：节点名 / 契约键 / 脚本 uuid 写错必须拿不到东西；称号与元神的中栏动画高度不同；
 *    属性窗有两条说明、成就窗没有；三窗的页签名互不串
 *
 * 说明：**不锁**配色 / 字号 / 精确像素外观 —— 外观归 prefab（#1359 / #1517 口径）。
 * 从源码读的数值只有「容器怎么排」的几何（尺寸 / 锚点 / 间距），它们决定 Layout 行为。
 *
 * 用法：node client/tools/test-wardrobe-attr-achievement-prefabs.cjs
 */
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const fs = require("fs");
const path = require("path");
const { previewRemnantErrors, instanceOverride , NESTED_SHELL_PREFABS} = require("./lib/prefab-shell-assert.cjs");
const { instanceInfoOf, buttonPropsOf } = require("./lib/prefab-content.cjs");
const { tabBarErrors } = require("./lib/tab-bar-assert.cjs");
/** #1795：可见件全是 lib 实例，断言按「是哪枚库件 + override」读 */
const { isInstanceOf, geometry } = require("./lib/prefab-instance-assert.cjs");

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

/** 抠一个对象常量 / 箭头函数返回对象的正文 */
const blockOf = (source, name, arrow) => {
  const re = arrow
    ? new RegExp(`const ${name} = [\\s\\S]*?=> \\(\\{([\\s\\S]*?)\\n\\}\\);`)
    : new RegExp(`(?:export )?const ${name}(?:: [\\w.<>\\[\\]| ]+)? = \\{([\\s\\S]*?)\\n\\};`);
  const m = re.exec(source);
  if (!m) throw new Error(`configs 里找不到 ${name}`);
  return m[1];
};
const num = (src, re, label) => {
  const m = re.exec(src);
  if (!m) throw new Error(`configs 里读不到 ${label}`);
  return Number(m[1]);
};
/** 从一段源码里抠出 `name: {` 起的字段对象正文（按大括号配对，嵌套字段也能切） */
const fieldBody = (source, name) => {
  const key = new RegExp(`\\b${name}: \\{`);
  const m = key.exec(source);
  if (!m) throw new Error(`configs 里找不到字段 ${name}`);
  const start = m.index + m[0].length - 1;
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start + 1, i);
    }
  }
  throw new Error(`字段 ${name} 的大括号不配对`);
};
/** 契约节点名（唯一真相在 configs） */
const contractOf = (source, name) => {
  const m = new RegExp(`export const ${name} = \\{\\n  name: "([^"]+)",\\n  nodes: \\{([\\s\\S]*?)\\n  \\},`).exec(source);
  if (!m) throw new Error(`configs 里找不到 ${name} 契约`);
  return { name: m[1], nodes: Object.fromEntries([...m[2].matchAll(/(\w+): "([^"]+)"/g)].map(([, k, v]) => [k, v])) };
};
/** prefab 的解析助手 */
const loadPrefab = (name) => {
  const objs = flattenText(read(`assets/ui/prefabs/dialogs/${name}.prefab`));
  const nodes = objs.filter((o) => o.__type__ === "cc.Node");
  const byName = (n) => nodes.find((x) => x._name === n);
  const childrenOf = (node) => (node?._children ?? []).map((r) => objs[r.__id__]).filter(Boolean);
  const compsOf = (node) => (node?._components ?? []).map((r) => objs[r.__id__]);
  const compOf = (node, type) => compsOf(node).find((c) => c.__type__ === type);
  const sizeOf = (node) => {
    const ut = compOf(node, "cc.UITransform");
    return ut ? { width: ut._contentSize.width, height: ut._contentSize.height } : null;
  };
  return { objs, nodes, byName, childrenOf, compsOf, compOf, sizeOf };
};

try {
  const growthConfig = read("assets/configs/layout/dialogs/growth.ts");
  const characterConfig = read("assets/configs/layout/dialogs/character.ts");
  const achievementConfig = read("assets/configs/layout/dialogs/achievement.ts");
  const tokensConfig = read("assets/configs/layout/tokens.ts");
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");

  //#region A0. 从 configs 读几何

  const wardrobeInfo = blockOf(growthConfig, "wardrobeInfo");
  const growthCenter = blockOf(growthConfig, "growthCenter");
  const wardrobeActions = blockOf(growthConfig, "wardrobeActions");
  const wardrobeTabs = blockOf(growthConfig, "wardrobeTabs");
  const cardList = blockOf(growthConfig, "wardrobeCardList", true);
  const showlineBlock = blockOf(growthConfig, "growthShowline");
  const soulLayout = blockOf(growthConfig, "soulWardrobeLayout");

  const listX = num(cardList, /position: new Vec2\((-?\d+),/, "list.x");
  const listY = num(cardList, /position: new Vec2\(-?\d+, (-?\d+)\)/, "list.y");
  const listWidth = num(cardList, /size: new Size\((\d+), \d+\)/, "list.width");
  const listHeight = num(cardList, /size: new Size\(\d+, (\d+)\)/, "list.height");
  const listGap = num(cardList, /\n  gap: (\d+),/, "list.gap");
  const tabY = num(wardrobeTabs, /\n  y: (-?\d+),/, "tabs.y");
  const tabWidth = num(wardrobeTabs, /size: new Size\((\d+), \d+\)/, "tabs.width");
  const tabHeight = num(wardrobeTabs, /size: new Size\(\d+, (\d+)\)/, "tabs.height");
  const tabFontSize = num(wardrobeTabs, /fontSize: T\.fontSize\.f(\d+)/, "tabs.fontSize");
  const tabColumnsMatch = /columns: \[(-?\d+), (-?\d+)\]/.exec(wardrobeTabs);
  const tabColumns = tabColumnsMatch ? [Number(tabColumnsMatch[1]), Number(tabColumnsMatch[2])] : null;

  const centerX = num(growthCenter, /position: new Vec2\((-?\d+),/, "center.x");
  const centerY = num(growthCenter, /position: new Vec2\(-?\d+, (-?\d+)\)/, "center.y");
  const centerWidth = num(growthCenter, /size: new Size\((\d+), \d+\)/, "center.width");
  const centerHeight = num(growthCenter, /size: new Size\(\d+, (\d+)\)/, "center.height");
  const actionDividerY = num(wardrobeActions, /divider: \{ y: (-?\d+),/, "actionDivider.y");
  const actionDividerWidth = num(wardrobeActions, /divider: \{[^}]*width: (\d+),/, "actionDivider.width");
  const wearX = num(wardrobeActions, /wear: \{ position: new Vec2\((-?[\d.]+),/, "wear.x");
  const wearY = num(wardrobeActions, /wear: \{ position: new Vec2\(-?[\d.]+, (-?\d+)\)/, "wear.y");
  const wearWidth = num(wardrobeActions, /wear: \{[^}]*size: new Size\((\d+), \d+\)/, "wear.width");
  const wearHeight = num(wardrobeActions, /wear: \{[^}]*size: new Size\(\d+, (\d+)\)/, "wear.height");
  const effX = num(wardrobeActions, /effective: \{ position: new Vec2\((-?[\d.]+),/, "effective.x");
  const effY = num(wardrobeActions, /effective: \{ position: new Vec2\(-?[\d.]+, (-?\d+)\)/, "effective.y");
  const showlineX = num(showlineBlock, /position: new Vec2\((-?\d+),/, "showline.x");
  const showlineY = num(showlineBlock, /position: new Vec2\(-?\d+, (-?\d+)\)/, "showline.y");
  const showlineWidth = num(showlineBlock, /size: new Size\((\d+), \d+\)/, "showline.width");
  const showlineHeight = num(showlineBlock, /size: new Size\(\d+, (\d+)\)/, "showline.height");
  const showlinePad = num(showlineBlock, /padding: (\d+),/, "showline.padding");
  const showlineGap = num(showlineBlock, /\n  gap: (\d+),/, "showline.gap");
  const checkSize = num(showlineBlock, /checkSize: (\d+),/, "showline.checkSize");

  /** 中栏动画（称号 / 元神两份几何不同） */
  const animOf = (block, label) => {
    const m = /animation: \{ position: new Vec2\((-?\d+), (-?\d+)\), size: new Size\((\d+), (\d+)\) \}/.exec(block);
    if (!m) throw new Error(`configs 里读不到 ${label} animation`);
    return { x: Number(m[1]), y: Number(m[2]), width: Number(m[3]), height: Number(m[4]) };
  };
  const titleAnim = animOf(blockOf(growthConfig, "titleWardrobeLayout"), "titleWardrobe");
  const soulAnim = animOf(soulLayout, "soulWardrobe");
  /** 信息三行（称号走 wardrobeInfo，元神是 soulWardrobeLayout 里的内联覆盖） */
  const infoOf = (block, label) => {
    const grab = (key) => {
      const m = new RegExp(`${key}: \\{ position: new Vec2\\((-?\\d+), (-?\\d+)\\)`).exec(block);
      if (!m) throw new Error(`configs 里读不到 ${label}.${key}`);
      return { x: Number(m[1]), y: Number(m[2]) };
    };
    return { name: grab("name"), description: grab("description"), source: grab("source") };
  };
  const titleInfo = infoOf(wardrobeInfo, "wardrobeInfo");
  const soulInfo = infoOf(soulLayout, "soulWardrobe");
  /** 两窗共用的右栏属性列（growthAttribute）与窗尺寸（titleWardrobeLayout.size） */
  const growthAttr = blockOf(growthConfig, "growthAttribute");
  const attrSlotX = num(growthAttr, /position: new Vec2\((-?\d+),/, "growthAttribute.x");
  const attrSlotY = num(growthAttr, /position: new Vec2\(-?\d+, (-?\d+)\)/, "growthAttribute.y");
  const titleLayoutBlock = blockOf(growthConfig, "titleWardrobeLayout");
  const wardrobeWidth = num(titleLayoutBlock, /\n  size: new Size\((\d+), \d+\),/, "wardrobe.size.width");
  const wardrobeHeight = num(titleLayoutBlock, /\n  size: new Size\(\d+, (\d+)\),/, "wardrobe.size.height");

  // 属性窗
  const attrLayout = blockOf(characterConfig, "attrAllocateDialogLayout");
  const attrPoints = fieldBody(attrLayout, "points");
  const attrOverview = fieldBody(attrLayout, "overview");
  const attrOverviewRow = fieldBody(attrOverview, "row");
  const attrList = fieldBody(attrLayout, "list");
  /** 顶层 row 在 list 之后（overview 里也有一个 row，从 list 起点往后找才是顶层那个） */
  const attrRow = fieldBody(attrLayout.slice(attrLayout.indexOf("list: {")), "row");
  const ATTR = {
    /** 弹窗尺寸是**顶层** size（sectionTitle 里也有一个 Size，别拿错） */
    width: num(attrLayout, /\n  size: new Size\((\d+), \d+\),/, "attr.size.width"),
    height: num(attrLayout, /\n  size: new Size\(\d+, (\d+)\),/, "attr.size.height"),
    pointsY: num(attrPoints, /\n    y: (-?\d+),/, "points.y"),
    pointsWidth: num(attrPoints, /width: (\d+),/, "points.width"),
    pointsLabelX: num(attrPoints, /label: \{ x: (-?\d+),/, "points.label.x"),
    pointsValueX: num(attrPoints, /value: \{[^}]*x: (-?\d+),/, "points.value.x"),
    pointsDividerY: num(attrPoints, /dividerY: (-?\d+),/, "points.dividerY"),
    overviewTitleY: num(attrOverview, /title: \{[^}]*y: (-?\d+),/, "overview.title.y"),
    overviewDividerY: num(attrOverview, /dividerY: (-?\d+),/, "overview.dividerY"),
    overviewFirstY: num(attrOverviewRow, /firstY: (-?\d+),/, "overview.row.firstY"),
    overviewPitch: num(attrOverviewRow, /pitch: (\d+),/, "overview.row.pitch"),
    allocTitleY: num(attrList, /title: \{[^}]*y: (-?\d+),/, "list.title.y"),
    allocDividerY: num(attrList, /dividerY: (-?\d+),/, "list.dividerY"),
    allocSizeWidth: num(attrList, /size: new Size\((\d+), \d+\)/, "list.size.width"),
    allocSizeHeight: num(attrList, /size: new Size\(\d+, (\d+)\)/, "list.size.height"),
    rowWidth: num(attrRow, /width: (\d+),/, "row.width"),
    rowHeight: num(attrRow, /height: (\d+),/, "row.height"),
    rowGap: num(attrList, /\n    gap: (\d+),/, "list.gap"),
    /** 段标题 x（sectionTitle.x） */
    sectionX: num(attrLayout, /sectionTitle: \{ x: (-?\d+),/, "sectionTitle.x"),
  };

  // 成就窗
  const ACH = {
    width: num(achievementConfig, /size: new Size\((\d+), \d+\)/, "ach.size.width"),
    height: num(achievementConfig, /size: new Size\(\d+, (\d+)\)/, "ach.size.height"),
    tabY: num(achievementConfig, /tabs: \{\n    y: (-?\d+),/, "ach.tabs.y"),
    tabWidth: num(achievementConfig, /tabs: \{[\s\S]*?size: new Size\((\d+), \d+\)/, "ach.tabs.width"),
    tabHeight: num(achievementConfig, /tabs: \{[\s\S]*?size: new Size\(\d+, (\d+)\)/, "ach.tabs.height"),
    tabFontSize: num(achievementConfig, /tabs: \{[\s\S]*?fontSize: T\.fontSize\.f(\d+)/, "ach.tabs.fontSize"),
    summaryY: num(achievementConfig, /summary: \{\n    position: new Vec2\(\d+, (-?\d+)\)/, "ach.summary.y"),
    summaryWidth: num(achievementConfig, /summary: \{[\s\S]*?size: new Size\((\d+), \d+\)/, "ach.summary.width"),
    summaryHeight: num(achievementConfig, /summary: \{[\s\S]*?size: new Size\(\d+, (\d+)\)/, "ach.summary.height"),
    listY: num(achievementConfig, /list: \{\n    name: "achievement_list",\n    position: new Vec2\(\d+, (-?\d+)\)/, "ach.list.y"),
    listWidth: num(achievementConfig, /list: \{[\s\S]*?size: new Size\((\d+), \d+\)/, "ach.list.width"),
    listHeight: num(achievementConfig, /list: \{[\s\S]*?size: new Size\(\d+, (\d+)\)/, "ach.list.height"),
    /** 成就行行距 = layout.row.gap = T.spacing.sp3（令牌是数值来源，layout 引用它） */
    rowGap: num(tokensConfig, /sp3: (\d+),/, "spacing.sp3"),
  };
  const achTabColumns = /columns: \[(-?\d+), (\d+), (\d+)\]/.exec(achievementConfig);
  const ACH_TAB_COLUMNS = achTabColumns ? [Number(achTabColumns[1]), Number(achTabColumns[2]), Number(achTabColumns[3])] : null;

  const TYPES = {
    fillRect: compressUuid(JSON.parse(read("assets/ui/components/common/FillRect.ts.meta")).uuid),
    fillCircle: compressUuid(JSON.parse(read("assets/ui/components/common/FillCircle.ts.meta")).uuid),
    glassPanel: compressUuid(JSON.parse(read("assets/ui/components/common/GlassPanel.ts.meta")).uuid),
    vectorPlate: compressUuid(JSON.parse(read("assets/ui/components/common/VectorPlate.ts.meta")).uuid),
    toneButton: compressUuid(JSON.parse(read("assets/ui/components/common/ToneButton.ts.meta")).uuid),
    tabItem: compressUuid(JSON.parse(read("assets/ui/components/dialogs/TabItem.ts.meta")).uuid),
    dialogFrame: compressUuid(JSON.parse(read("assets/ui/components/dialogs/DialogFrame.ts.meta")).uuid),
  };

  /** 四份 prefab 的公共结构守点（页脚自 #1673 起整体退役，所有窗一律不许有） */
  const checkStructure = (name, contract) => {
    console.log(`\n— A. ${contract.name} 结构 —`);
    const p = loadPrefab(contract.name);
    const { objs, nodes, byName, childrenOf, compsOf, compOf, sizeOf } = p;
    const meta = JSON.parse(read(`assets/ui/prefabs/dialogs/${contract.name}.prefab.meta`));
    const root = byName(contract.name);

    check("根节点存在且无父、名字 = 契约", !!root && !root._parent, `根是 ${root?._name}`);
    check("根节点是数组里第一个 cc.Node（#1494）", nodes[0] === root, `第一个节点是 ${nodes[0]?._name}`);
    check("cc.Prefab.data 指向根节点", objs[0].__type__ === "cc.Prefab" && objs[0].data.__id__ === objs.indexOf(root));
    // 嵌套实例的 PrefabInfo.root 指向**占位节点**（不是本 prefab 的根），要排除（#1662）
    const ownInfos = objs.filter((o) => o.__type__ === "cc.PrefabInfo" && !o.instance);
    check("全部 PrefabInfo.root 指向根节点", ownInfos.every((o) => o.root.__id__ === objs.indexOf(root)), `${ownInfos.length} 条`);

    let dangling = 0;
    for (const o of objs) {
      for (const v of Object.values(o ?? {})) {
        if (!v || typeof v !== "object") continue;
        // 数组里可能是字符串（`propertyPath`）—— 直接 `in` 会抛 TypeError
        if (Array.isArray(v)) v.forEach((r) => { if (r && typeof r === "object" && "__id__" in r && (r.__id__ < 0 || r.__id__ >= objs.length)) dangling += 1; });
        else if ("__id__" in v && (v.__id__ < 0 || v.__id__ >= objs.length)) dangling += 1;
      }
    }
    check("引用完整（无 dangling __id__）", dangling === 0, `${dangling} 处`);

    // #1391：节点必有 PrefabInfo、组件必有 CompPrefabInfo，且每条 Info 恰好一个宿主
    const indegree = {};
    for (const [idx, o] of objs.entries()) {
      // flattenText 展开出来的文字节点来自 TextLabel.prefab，PrefabInfo 在那边，这里跳过
      if (o.__textInstanceOf) continue;
      if (o.__type__ === "cc.Node") {
        check(`节点 ${o._name || idx} 无 __prefab`, !("__prefab" in o));
        const info = o._prefab && objs[o._prefab.__id__];
        check(`节点 ${o._name || idx} 有 PrefabInfo`, !!info && info.__type__ === "cc.PrefabInfo" && !!info.fileId && !!info.root && !!info.asset);
        if (o._prefab) indegree[o._prefab.__id__] = (indegree[o._prefab.__id__] || 0) + 1;
      } else if (!["cc.Prefab", "cc.PrefabInfo", "cc.CompPrefabInfo"].includes(o.__type__) && "node" in o) {
        check(`组件 ${o.__type__} 无 _prefab`, !("_prefab" in o));
        const info = o.__prefab && objs[o.__prefab.__id__];
        check(`组件 ${o.__type__} 有 CompPrefabInfo`, !!info && info.__type__ === "cc.CompPrefabInfo" && !!info.fileId);
        if (o.__prefab) indegree[o.__prefab.__id__] = (indegree[o.__prefab.__id__] || 0) + 1;
      }
    }
    for (const [idx, o] of objs.entries()) {
      if (o.__type__ === "cc.PrefabInfo" || o.__type__ === "cc.CompPrefabInfo") {
        // 嵌套实例（含 #1676 展开后的文字实例）的 PrefabInfo 归属由 cc.PrefabInstance 表达，
        // 节点上的 _prefab 在展开后已清掉 —— 这类 Info 不参与「唯一宿主」统计
        if (o.__type__ === "cc.PrefabInfo" && o.instance) continue;
        check(`${o.__type__}[${idx}] 唯一宿主`, indegree[idx] === 1, `被 ${indegree[idx] || 0} 个宿主引用`);
      }
    }

    // 形态（#1689）：prefab 只留真实静态件 —— 没有 editor_preview、没有外壳实例、没有页脚
    const rootChildren = childrenOf(root);
    check("没有 editor_preview（#1689 只留真实静态件）", !byName("editor_preview"));
    check("根下有真实静态件（不是空 prefab）", rootChildren.length > 0, `${rootChildren.length}`);
    const remnantErrs = previewRemnantErrors(objs, { label: contract.name, allowShell: NESTED_SHELL_PREFABS.includes(contract.name) });
    check("无预览块 / 无外壳实例 / 无页脚", remnantErrs.length === 0, remnantErrs.join("；"));
    check("外壳实例上没有 Foot* override（#1673 页脚退役）", !/Foot/.test(JSON.stringify(objs)), "prefab 里还能搜到 Foot = 页脚回潮");
    check("根下没有实体页脚（#1673）", !nodes.some((n) => /_foot$/.test(n._name ?? "")), nodes.filter((n) => /_foot$/.test(n._name ?? "")).map((n) => n._name).join(" / "));

    // 契约节点全部在位（`showline` 是嵌套实例：占位节点没有 _name，只能按 override 认）
    for (const [field, nodeName] of Object.entries(contract.nodes)) {
      const ok = field === "showline"
        ? instanceOverride(objs, "ui/prefabs/lib/ShowLine.prefab", "ShowLine", "_name") === nodeName
        : !!byName(nodeName);
      check(`契约节点 ${field} = ${nodeName} 在位`, ok, "prefab 改层级 / 改名要同步 configs");
    }

    return { ...p, meta, root };
  };

  /** 滚动区三件套的公共断言（pad = createScrollView 的 padding，内容容器贴顶再扣它） */
  const checkScroll = (p, scrollName, contentName, width, height, gap, pad = 0) => {
    const { objs, byName, compsOf, compOf, sizeOf } = p;
    const scroll = byName(scrollName);
    const content = byName(contentName);
    check(
      `滚动视口 ${scrollName} 几何`,
      sizeOf(scroll)?.width === width && sizeOf(scroll)?.height === height,
      `${sizeOf(scroll)?.width}×${sizeOf(scroll)?.height}`,
    );
    check(`滚动视口 ${scrollName} 有 Mask（裁剪溢出内容）`, compsOf(scroll).some((c) => c.__type__ === "cc.Mask"));
    const scrollView = compOf(scroll, "cc.ScrollView");
    check(`滚动视口 ${scrollName} 有 ScrollView`, !!scrollView);
    check("ScrollView 只纵向滚动", scrollView?.horizontal === false && scrollView?.vertical === true);
    check("ScrollView 关掉惯性 / 回弹（与旧工厂一致）", scrollView?.inertia === false && scrollView?.elastic === false);
    check("ScrollView._content 指向内容容器", !!scrollView && scrollView._content.__id__ === objs.indexOf(content));
    check("内容容器是滚动视口的子节点", content?._parent?.__id__ === objs.indexOf(scroll));
    check("内容容器锚点顶对齐", compOf(content, "cc.UITransform")?._anchorPoint.y === 1, `${compOf(content, "cc.UITransform")?._anchorPoint.y}`);
    check("内容容器 y = 视口半高 - padding（贴顶）", content?._lpos.y === height / 2 - pad, `${content?._lpos.y}`);
    const layout = compOf(content, "cc.Layout");
    check("内容容器是纵向 Layout", !!layout && layout._layoutType === 2);
    check("内容容器按内容撑高（CONTAINER）", layout?._resizeMode === 1);
    check("内容容器行距 = layout 的 gap", layout?._spacingY === gap, `${layout?._spacingY}`);
  };

  //#endregion

  //#region A1. 总览双窗

  // #1689：称号 / 元神两窗合成**一份** prefab（静态件几何完全一致，差异只在 GrowthWardrobeConfig）
  const WARDROBE_KINDS = [
    {
      key: "overview",
      body: "GrowthWardrobeBody",
      dialog: "WardrobeOverviewDialog",
      field: "wardrobeOverviewDialogPrefab",
      contract: contractOf(growthConfig, "wardrobeOverviewDialogPrefab"),
      anim: titleAnim,
      info: titleInfo,
    },
  ];

  const BODY_REFS = [
    "center", "tabBarNode", "scroll", "content",
    "stageSlot", "infoSlot", "attributeSlot", "showline",
    "wearButtonNode", "effectiveButtonNode",
  ];

  for (const kind of WARDROBE_KINDS) {
    // 页脚自 #1673 起整体退役（三窗都不再有 `wardrobe_foot`，外壳里也没有 Foot 子树）
    const p = checkStructure(kind.key, kind.contract);
    const { objs, byName, childrenOf, compOf, sizeOf, meta } = p;
    const g = kind.contract.nodes;

    // 根尺寸 = configs 的 titleWardrobeLayout.size（两窗同尺寸）
    const rootSize = sizeOf(p.root);
    check(
      `根尺寸 = titleWardrobeLayout.size（${wardrobeWidth}×${wardrobeHeight}）`,
      rootSize?.width === wardrobeWidth && rootSize?.height === wardrobeHeight,
      `${rootSize?.width}×${rootSize?.height}`,
    );

    // ① 页签（#1681）：两窗各一枚 `TabBar.prefab` 嵌套实例，槽位 Tab0/Tab1 承载
    const wardrobeTabsResult = tabBarErrors(p, {
      name: g.tabBar,
      // 两窗页签是左对齐的一排（columns 不对称），条中心 = 两列的中点
      x: (tabColumns[0] + tabColumns[1]) / 2,
      y: tabY,
      itemWidth: tabWidth,
      itemHeight: tabHeight,
      gap: tabColumns[1] - tabColumns[0] - tabWidth,
      fontSize: tabFontSize,
    });
    check("页签 = 一枚 TabBar.prefab 实例（摆位 / 条级几何 = layout.tabs）", wardrobeTabsResult.ok, wardrobeTabsResult.errors.join("；"));

    // ② 中栏容器 = growthCenter（lib/GlassPanel.prefab 实例，几何与配色走 override）
    const center = byName(g.center);
    check("中栏容器是 lib/GlassPanel.prefab 实例", isInstanceOf(objs, center, "GlassPanel"));
    const centerGeo = geometry(objs, center);
    check(
      "中栏容器几何 override = growthCenter",
      centerGeo.x === centerX && centerGeo.y === centerY && centerGeo.width === centerWidth && centerGeo.height === centerHeight,
      `(${centerGeo.x},${centerGeo.y}) ${centerGeo.width}×${centerGeo.height}`,
    );

    // ③ 滚动区三件套
    check("滚动视口位置 = wardrobeCardList.position", byName(g.list)?._lpos.x === listX && byName(g.list)?._lpos.y === listY, `(${byName(g.list)?._lpos.x},${byName(g.list)?._lpos.y})`);
    checkScroll(p, g.list, g.content, listWidth, listHeight, listGap, 3);

    // ④ 三个槽位：中栏动画槽 = layout.animation.position（两窗高度不同）；属性槽 = growthAttribute.position
    const stage = byName(g.stageSlot);
    check(
      "中栏动画槽位 = layout.animation.position",
      stage?._lpos.x === kind.anim.x && stage?._lpos.y === kind.anim.y,
      `(${stage?._lpos.x},${stage?._lpos.y}) / 期望 (${kind.anim.x},${kind.anim.y})`,
    );
    check("中栏动画槽位是空挂点（无尺寸）", sizeOf(stage)?.width === 0 && sizeOf(stage)?.height === 0);
    const infoSlot = byName(g.infoSlot);
    check("信息槽位在原点", infoSlot?._lpos.x === 0 && infoSlot?._lpos.y === 0, `(${infoSlot?._lpos.x},${infoSlot?._lpos.y})`);
    const attrSlot = byName(g.attributeSlot);
    check(
      `属性槽位 = growthAttribute.position（${attrSlotX},${attrSlotY}）`,
      attrSlot?._lpos.x === attrSlotX && attrSlot?._lpos.y === attrSlotY,
      `(${attrSlot?._lpos.x},${attrSlot?._lpos.y})`,
    );

    // ⑤ 动作分隔线（lib/Divider.prefab 实例）与双按钮 = wardrobeActions
    const divider = byName(g.actionDivider);
    check("动作分隔线是 lib/Divider.prefab 实例", isInstanceOf(objs, divider, "Divider"));
    const dividerGeo = geometry(objs, divider);
    check(
      "动作分隔线几何 override = wardrobeActions.divider",
      dividerGeo.y === actionDividerY && dividerGeo.width === actionDividerWidth,
      `${dividerGeo.y} / 宽 ${dividerGeo.width}`,
    );
    for (const [field, x, y, w, h] of [
      ["wearButton", wearX, wearY, wearWidth, wearHeight],
      ["effectiveButton", effX, effY, wearWidth, wearHeight],
    ]) {
      // #1689：按钮是 lib/ToneButton.prefab 实例，有效值读 override
      const tone = buttonPropsOf(objs, byName(g[field]));
      check(`${field} 是 lib/ToneButton.prefab 实例（不许再手搓一份）`, tone.isInstance);
      check(`${field} 档位 = primary（与旧 createToneButton 实参一致）`, tone.tone === "primary", `${tone.tone}`);
      check(`${field} 几何 = wardrobeActions`, tone.pos?.x === x && tone.pos?.y === y && tone.size?.w === w && tone.size?.h === h, `(${tone.pos?.x},${tone.pos?.y}) ${tone.size?.w}×${tone.size?.h}`);
      check(`${field} 文案 override 非空（静态件要看得见字）`, !!tone.text, `${tone.text}`);
    }

    // ⑥ 提示行 = `lib/ShowLine.prefab` 实例（#1689）：框 / 金勾 / 文字几何全在库件里
    const showLineMeta = JSON.parse(read("assets/ui/prefabs/lib/ShowLine.prefab.meta"));
    const lineId = objs.findIndex((o, idx) => o.__type__ === "cc.Node" && instanceInfoOf(objs, idx)?.uuid === showLineMeta.uuid);
    check("提示行是 ShowLine.prefab 实例", lineId >= 0, "找不到实例占位节点");
    const linePos = instanceOverride(objs, "ui/prefabs/lib/ShowLine.prefab", "ShowLine", "_lpos");
    check(
      "提示行摆位 = growthShowline.position",
      linePos?.x === showlineX && linePos?.y === showlineY,
      `(${linePos?.x},${linePos?.y}) / 期望 (${showlineX},${showlineY})`,
    );
    check("提示行名字走 override", instanceOverride(objs, "ui/prefabs/lib/ShowLine.prefab", "ShowLine", "_name") === g.showline);

    // ⑧ Body 组件：存在、@property 全绑、指向的类型对
    const bodyType = compressUuid(JSON.parse(read(`assets/ui/components/dialogs/${kind.body}.ts.meta`)).uuid);
    const bodyComp = objs.find((o) => o.__type__ === bodyType);
    check(`${kind.contract.name} 有 ${kind.body} 组件`, !!bodyComp);
    const refsComplete = !!bodyComp && BODY_REFS.every((f) => bodyComp[f] && typeof bodyComp[f].__id__ === "number");
    check("Body @property 全绑", refsComplete, BODY_REFS.filter((f) => !bodyComp?.[f]).join(","));
    if (bodyComp && refsComplete) {
      for (const f of ["center", "scroll", "content", "stageSlot", "infoSlot", "attributeSlot", "showline"]) {
        check(`Body.${f} 指向节点`, objs[bodyComp[f].__id__].__type__ === "cc.Node");
      }
      check("Body.tabBarNode 指向节点（组件现取，嵌套实例里的组件不能直接 @property 引）", objs[bodyComp.tabBarNode.__id__]?.__type__ === "cc.Node", `${objs[bodyComp.tabBarNode.__id__]?.__type__}`);
      // #1689：按钮是 lib 实例，@property 只能指节点
      for (const f of ["wearButtonNode", "effectiveButtonNode"]) {
        check(`Body.${f} 指向 ToneButton 实例`, buttonPropsOf(objs, objs[bodyComp[f].__id__]).isInstance);
      }
      check("Body.showline 指向 ShowLine 实例根（文字由组件现取）", objs[bodyComp.showline.__id__]?.__type__ === "cc.Node" && instanceInfoOf(objs, bodyComp.showline.__id__)?.uuid === showLineMeta.uuid);
      check("Body.stageSlot 指向契约里的中栏槽位", objs[bodyComp.stageSlot.__id__] === stage);
      check("Body.content 是 Body.scroll 的子节点", objs[bodyComp.content.__id__]?._parent?.__id__ === objs.indexOf(objs[bodyComp.scroll.__id__]));
    }

    // ⑨ 场景绑定：uuid == meta
    const sceneMatch = new RegExp(`"${kind.field}": \\{\\s*\\n\\s*"__uuid__": "([0-9a-f-]+)"`).exec(gameScene);
    check(`Game.scene 绑定 ${kind.field}`, !!sceneMatch, "场景里没绑");
    if (sceneMatch) check(`场景 uuid == ${kind.contract.name}.prefab.meta`, sceneMatch[1] === meta.uuid, `${sceneMatch[1]} ≠ ${meta.uuid}`);
  }

  //#endregion

  //#region A2. 属性弹窗 / 成就弹窗

  const SIMPLE = [
    {
      key: "attr",
      body: "AttrAllocateBody",
      dialog: "AttrAllocateDialog",
      field: "attrAllocateDialogPrefab",
      contract: contractOf(characterConfig, "attrAllocateDialogPrefab"),
      width: ATTR.width,
      height: ATTR.height,
    },
    {
      key: "achievement",
      body: "AchievementBody",
      dialog: "AchievementDialog",
      field: "achievementDialogPrefab",
      contract: contractOf(achievementConfig, "achievementDialogPrefab"),
      width: ACH.width,
      height: ACH.height,
    },
  ];

  for (const kind of SIMPLE) {
    const p = checkStructure(kind.key, kind.contract);
    const { objs, byName, compOf, sizeOf, meta } = p;
    const g = kind.contract.nodes;
    const rootSize = sizeOf(p.root);
    check(`根尺寸 = ${kind.width}×${kind.height}`, rootSize?.width === kind.width && rootSize?.height === kind.height, `${rootSize?.width}×${rootSize?.height}`);
    // 页脚自 #1673 起整体退役：两窗连 mock 都不许有（外壳 Foot* override / 实体 `*_foot` 都不许）
    check("两窗连页脚 mock 都不许有（#1673）", !/Foot/.test(JSON.stringify(objs)) && !/foot/i.test(JSON.stringify(objs)), "prefab 里还能搜到 foot = 页脚回潮");
    const bodyType = compressUuid(JSON.parse(read(`assets/ui/components/dialogs/${kind.body}.ts.meta`)).uuid);
    const bodyComp = objs.find((o) => o.__type__ === bodyType);
    check(`${kind.contract.name} 有 ${kind.body} 组件`, !!bodyComp);
    const sceneMatch = new RegExp(`"${kind.field}": \\{\\s*\\n\\s*"__uuid__": "([0-9a-f-]+)"`).exec(gameScene);
    check(`Game.scene 绑定 ${kind.field}`, !!sceneMatch, "场景里没绑");
    if (sceneMatch) check(`场景 uuid == ${kind.contract.name}.prefab.meta`, sceneMatch[1] === meta.uuid, `${sceneMatch[1]} ≠ ${meta.uuid}`);
    // 属性窗的专属几何
    if (kind.key === "attr") {
      const points = byName(g.points);
      check("点数行 y = layout.points.y", points?._lpos.y === ATTR.pointsY, `${points?._lpos.y}`);
      check("点数行宽 = layout.points.width", sizeOf(points)?.width === ATTR.pointsWidth, `${sizeOf(points)?.width}`);
      check("点数行左标签 x = layout.points.label.x 且左对齐", byName(g.pointsCaption)?._lpos.x === ATTR.pointsLabelX && compOf(byName(g.pointsCaption), "cc.Label")?._horizontalAlign === 0);
      check("点数行数值 x = layout.points.value.x 且右对齐", byName(g.pointsValue)?._lpos.x === ATTR.pointsValueX && compOf(byName(g.pointsValue), "cc.Label")?._horizontalAlign === 2);
      for (const [field, y, label] of [
        ["pointsRule", ATTR.pointsDividerY, "points.dividerY"],
        ["overviewRule", ATTR.overviewDividerY, "overview.dividerY"],
        ["allocRule", ATTR.allocDividerY, "list.dividerY"],
      ]) {
        const rule = byName(g[field]);
        check(`${field} 是 lib/Divider.prefab 实例`, isInstanceOf(objs, rule, "Divider"));
        const ruleGeo = geometry(objs, rule);
        check(`${field} 的 y override = layout.${label}`, ruleGeo.y === y, `${ruleGeo.y}`);
        check(`${field} 宽 override = contentWidth`, ruleGeo.width === ATTR.pointsWidth, `${ruleGeo.width}`);
      }
      check("两个段标题贴内容左缘（sectionTitle.x）", byName(g.overviewTitle)?._lpos.x === ATTR.sectionX && byName(g.allocTitle)?._lpos.x === ATTR.sectionX, `${byName(g.overviewTitle)?._lpos.x} / ${byName(g.allocTitle)?._lpos.x}`);
      check("两个段标题 y = layout", byName(g.overviewTitle)?._lpos.y === ATTR.overviewTitleY && byName(g.allocTitle)?._lpos.y === ATTR.allocTitleY, `${byName(g.overviewTitle)?._lpos.y} / ${byName(g.allocTitle)?._lpos.y}`);
      check("总览容器 = 整幅（420×460 在原点）", sizeOf(byName(g.overview))?.width === ATTR.width && sizeOf(byName(g.overview))?.height === ATTR.height && byName(g.overview)?._lpos.x === 0 && byName(g.overview)?._lpos.y === 0);
      check("四维容器 = layout.list.size（388×190 在原点）", sizeOf(byName(g.rows))?.width === ATTR.allocSizeWidth && sizeOf(byName(g.rows))?.height === ATTR.allocSizeHeight && byName(g.rows)?._lpos.x === 0 && byName(g.rows)?._lpos.y === 0);
      // 底部说明条（`attr_foot_divider` + 两行小字）自 #1673 起整块删除 —— 这时只钉「不许回来」
      check("属性窗底部说明条已删（#1673）", !["attrFootDivider", "attrFootLeft", "attrFootRight"].some((k) => k in g), Object.keys(g).filter((k) => /foot/i.test(k)).join(","));
      // 属性行是运行时生成的（总览 10 行 + 四维 4 行）：prefab 里只有容器与段标题
      check("prefab 里没有属性行示意（运行时生成）", !p.nodes.some((n) => /^preview_(overview|attr_row)_/.test(n._name ?? "")));
      check("Body 三个写入口都在", !!bodyComp?.pointsValueNode && !!bodyComp?.overviewTitleNode && !!bodyComp?.allocTitleNode);
    }
    // 成就窗的专属几何
    if (kind.key === "achievement") {
      const achTabsResult = tabBarErrors(p, {
        name: g.tabBar,
        x: 0,
        y: ACH.tabY,
        itemWidth: ACH.tabWidth,
        itemHeight: ACH.tabHeight,
        gap: ACH_TAB_COLUMNS[1] - ACH_TAB_COLUMNS[0] - ACH.tabWidth,
        fontSize: ACH.tabFontSize,
      });
      check("成就窗页签 = 一枚 TabBar.prefab 实例（摆位 / 条级几何 = layout.tabs）", achTabsResult.ok, achTabsResult.errors.join("；"));
      check("小结位置/尺寸 = layout.summary", byName(g.summary)?._lpos.x === 0 && byName(g.summary)?._lpos.y === ACH.summaryY && sizeOf(byName(g.summary))?.width === ACH.summaryWidth && sizeOf(byName(g.summary))?.height === ACH.summaryHeight, `${byName(g.summary)?._lpos.x},${byName(g.summary)?._lpos.y}`);
      check("小结是 Label", !!compOf(byName(g.summary), "cc.Label"));
      check("滚动视口位置 = layout.list.position", byName(g.list)?._lpos.x === 0 && byName(g.list)?._lpos.y === ACH.listY, `(${byName(g.list)?._lpos.x},${byName(g.list)?._lpos.y})`);
      checkScroll(p, g.list, g.content, ACH.listWidth, ACH.listHeight, ACH.rowGap);
      // 成就行是运行时生成的：滚动框留空（行 prefab 待建），prefab 里不许有示意行
      const achContent = byName(g.content);
      check("成就列表 content 留空（行 prefab 待建）", (achContent?._children ?? []).length === 0, `实际 ${(achContent?._children ?? []).length} 个子节点`);
      check("Body 页签条 + 小结 + 滚动区都在", !!(bodyComp?.tabBarNode && bodyComp?.summaryNode && bodyComp?.scroll && bodyComp?.content));
    }
  }

  //#endregion

  //#region B. 接线

  console.log("\n— B. 接线 —");
  for (const kind of WARDROBE_KINDS) {
    check(`Game 有 ${kind.field} @property`, new RegExp(`@property\\(\\{ type: Prefab \\}\\)\\s*\\n\\s*${kind.field}`).test(game));
  }
  check("Game 有 attrAllocateDialogPrefab @property", /@property\(\{ type: Prefab \}\)\s*\n\s*attrAllocateDialogPrefab/.test(game));
  check("Game 有 achievementDialogPrefab @property", /@property\(\{ type: Prefab \}\)\s*\n\s*achievementDialogPrefab/.test(game));
  check("Game import GrowthWardrobeBody", /import GrowthWardrobeBody from "\.\/components\/dialogs\/GrowthWardrobeBody"/.test(game));
  check("Game import AttrAllocateBody", /import AttrAllocateBody from "\.\/components\/dialogs\/AttrAllocateBody"/.test(game));
  check("Game import AchievementBody", /import AchievementBody from "\.\/components\/dialogs\/AchievementBody"/.test(game));
  check("Game start 注入总览窗 prefab（两窗共用一份）", /GrowthWardrobeBody\.setPrefab\(this\.wardrobeOverviewDialogPrefab\)/.test(game));
  check("Game 只剩一个总览 prefab 字段（不再按 kind 分两份）", !/titleWardrobeDialogPrefab|soulWardrobeDialogPrefab/.test(game));
  check("Game start 注入属性窗 prefab", /AttrAllocateBody\.setPrefab\(this\.attrAllocateDialogPrefab\)/.test(game));
  check("Game start 注入成就窗 prefab", /AchievementBody\.setPrefab\(this\.achievementDialogPrefab\)/.test(game));

  const bodySources = {
    GrowthWardrobeBody: read("assets/ui/components/dialogs/GrowthWardrobeBody.ts"),
    AttrAllocateBody: read("assets/ui/components/dialogs/AttrAllocateBody.ts"),
    AchievementBody: read("assets/ui/components/dialogs/AchievementBody.ts"),
  };
  for (const [name, source] of Object.entries(bodySources)) {
    check(`${name}: 有 setPrefab / getPrefab`, /static setPrefab\(/.test(source) && /static getPrefab\(/.test(source));
    check(`${name}: 有 isComplete 自检`, /public isComplete\(\): boolean/.test(source));
    check(`${name}: Body 里不再有预览块引用（#1689）`, !/editorPreview/.test(source));
    check(`${name}: onLoad 补全局默认字体`, /applyDefaultFont/.test(source));
  }
  check("GrowthWardrobeBody: 静态 prefab 只有一份（两窗共用）", /private static prefab: Prefab \| null = null;/.test(bodySources.GrowthWardrobeBody));
  check("GrowthWardrobeBody: onLoad 拦滚动区穿透", /blockClickThrough\(this\.scroll\)/.test(bodySources.GrowthWardrobeBody));
  check("GrowthWardrobeBody: 金勾交给 ShowLine 组件（Body 不再自己画）", /showlineView/.test(bodySources.GrowthWardrobeBody) && !/drawVectorIcon/.test(bodySources.GrowthWardrobeBody));
  check("AttrAllocateBody: 有 setPoints / setSectionTitles", /public setPoints\(/.test(bodySources.AttrAllocateBody) && /public setSectionTitles\(/.test(bodySources.AttrAllocateBody));
  check("AttrAllocateBody: 底部说明条写入口已删（#1673）", !/setFootTexts|footLeft|footRight/.test(bodySources.AttrAllocateBody), "Body 还留着页脚写入口");
  check("AchievementBody: 有 tabOf / setSummary", /public tabOf\(/.test(bodySources.AchievementBody) && /public setSummary\(/.test(bodySources.AchievementBody));
  check("AchievementBody: onLoad 拦滚动区穿透", /blockClickThrough\(this\.scroll\)/.test(bodySources.AchievementBody));

  // 三个编排类
  const wardrobeSource = read("assets/ui/components/dialogs/GrowthWardrobeDialog.ts");
  check("总览引擎取那一份共用 prefab（不再按 kind）", /GrowthWardrobeBody\.getPrefab\(\)/.test(wardrobeSource) && !/getPrefab\(this\.config\.kind\)/.test(wardrobeSource));
  check("总览引擎实例化 prefab 并降级", /instantiate\(prefab\)/.test(wardrobeSource) && /console\.warn\(/.test(wardrobeSource) && /private buildLegacy\(dialog: Node, tabTexts: readonly string\[\]\)/.test(wardrobeSource));
  check("总览引擎的静态件引用全部来自 Body（不再按名字取）", /this\.listContent = view\.content;/.test(wardrobeSource) && /this\.wearButton = view\.wearButton\?\.node \?\? null;/.test(wardrobeSource));
  check("总览引擎的页签走 TabBar.setup（prefab 路径，仍留 tabItems 表给重画）", /const tabBar = view\.tabBar;/.test(wardrobeSource) && /tabBar\.setup\(\{/.test(wardrobeSource) && /this\.tabItems\.get\("all"\)\?\.setActive/.test(wardrobeSource));
  check("总览引擎保留旧的 TabStrip / tab-kit 分叉（legacy 路径）", /TabStrip\.getPrefab\(\)/.test(wardrobeSource) && /createTabStrip\(dialog/.test(wardrobeSource));
  check("总览引擎双按钮走 ToneButton.onTap", /view\.wearButton\?\.onTap\(\(\) => void this\.wear\("worn"\), this\)/.test(wardrobeSource));
  check("总览引擎不再传页脚文案（#1673）", !/footTexts|footTextWidth/.test(wardrobeSource), "调用点还在传页脚参数");

  const attrSource = read("assets/ui/components/dialogs/AttrAllocateDialog.ts");
  check("属性窗取 prefab 走 AttrAllocateBody.getPrefab()", /AttrAllocateBody\.getPrefab\(\)/.test(attrSource));
  check("属性窗实例化 prefab 并降级", /instantiate\(prefab\)/.test(attrSource) && /console\.warn\(/.test(attrSource) && /private buildLegacy\(dialog: Node\)/.test(attrSource));
  check("属性窗点数走 Body 写入口", /if \(this\.view\) this\.view\.setPoints\(pointsText\)/.test(attrSource));
  check("属性窗段标题走 Body", /view\.setSectionTitles\(/.test(attrSource));
  check("属性窗不再写底部说明（#1673）", !/setFootTexts|attr_foot_/.test(attrSource), "编排类还在建底部说明条");

  const achSource = read("assets/ui/components/dialogs/AchievementDialog.ts");
  check("成就窗取 prefab 走 AchievementBody.getPrefab()", /AchievementBody\.getPrefab\(\)/.test(achSource));
  check("成就窗实例化 prefab 并降级", /instantiate\(prefab\)/.test(achSource) && /console\.warn\(/.test(achSource) && /private buildLegacy\(\)/.test(achSource));
  check("成就窗页签走 TabBar.setup + Body.tabOf", /const tabBar = view\.tabBar;/.test(achSource) && /tabBar\.setup\(\{/.test(achSource) && /const item = view\.tabOf\(category\)/.test(achSource));
  check("成就窗小结走 Body 写入口", /if \(this\.view\) this\.view\.setSummary\(text\)/.test(achSource));
  check("成就窗 render 只重建 content（不再 clearChildren(body)）", /clearChildren\(content\)/.test(achSource) && !/clearChildren\(body\)/.test(achSource));
  check("成就窗仍保留旧 createTabStrip（legacy 路径）", /createTabStrip\(dialog/.test(achSource));

  //#endregion

  //#region C. 反证

  console.log("\n— C. 反证 —");
  const wardrobeObjs = JSON.parse(read("assets/ui/prefabs/dialogs/WardrobeOverviewDialog.prefab"));
  const attrObjs = JSON.parse(read("assets/ui/prefabs/dialogs/AttrAllocateDialog.prefab"));
  const achObjs = JSON.parse(read("assets/ui/prefabs/dialogs/AchievementDialog.prefab"));
  // 嵌套实例的占位节点没有 `_name`（名字来自目标 prefab），别让它变成 undefined（#1662）
  const namesOf = (objs) => objs.filter((o) => o.__type__ === "cc.Node" && typeof o._name === "string").map((o) => o._name);

  check("反证：不存在的节点名拿不到", !namesOf(wardrobeObjs).includes("不存在的节点名"));
  check("反证：不存在的脚本 uuid 判不出", !wardrobeObjs.some((o) => o.__type__ === compressUuid("00000000-0000-0000-0000-000000000000")));
  check("反证：契约键写错拿不到", !("nonexistent" in WARDROBE_KINDS[0].contract.nodes) && !("nonexistent" in SIMPLE[0].contract.nodes));
  check(
    "反证：总览 prefab 只有一份，节点名不带 kind 前缀（不再有 title_ / soul_ 两套）",
    namesOf(wardrobeObjs).includes("wardrobe_list") &&
      !namesOf(wardrobeObjs).some((n) => n.startsWith("title_") || n.startsWith("soul_")),
  );
  check(
    "反证：两窗的中栏动画高度差异留在 configs（称号 110 / 元神 224），prefab 只给锚点",
    titleAnim.height !== soulAnim.height && titleAnim.height === 110 && soulAnim.height === 224 && titleAnim.x === soulAnim.x && titleAnim.y === soulAnim.y,
    `${titleAnim.height} / ${soulAnim.height}`,
  );
  check("反证：属性窗有 attr_rows、成就窗没有", namesOf(attrObjs).includes("attr_rows") && !namesOf(achObjs).includes("attr_rows"));
  check("反证：成就窗有 summary 页脚示意、属性窗没有", namesOf(achObjs).includes("achievement_summary") && !namesOf(attrObjs).includes("achievement_summary"));
  check(
    "反证：三窗的页签条名互不串",
    namesOf(wardrobeObjs).includes("wardrobe_list_tabs") &&
      !namesOf(wardrobeObjs).includes("achievement_dialog_tabs") &&
      namesOf(achObjs).includes("achievement_dialog_tabs") &&
      !namesOf(achObjs).includes("wardrobe_list_tabs"),
  );
  check(
    "反证：错 uuid 的 meta 与场景对不上",
    "00000000-0000-0000-0000-000000000000" !== JSON.parse(read("assets/ui/prefabs/dialogs/AttrAllocateDialog.prefab.meta")).uuid,
  );

  //#endregion

  if (failures === 0) {
    console.log("\nPASS：总览双窗 / 属性 / 成就的 prefab（结构 / 接线 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
