#!/usr/bin/env node
/**
 * 「总览双窗 / 属性加点 / 成就」prefab 化单测（#1607 批 3d）
 *
 * A. prefab 结构（四份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 /
 *    每条 PrefabInfo·CompPrefabInfo 恰好一个宿主 / 无 dangling / 契约节点全部在位 /
 *    第一子节点 = editor_preview / 根与关键件几何 = configs / 滚动区三件套 / 槽位位置 = layout /
 *    页签是实体 TabItem 且摆位 = layout.tabs / 页脚的归属（总览双窗实体、属性与成就只在 preview）
 * B. 接线：Game 四个 @property + start 注入 + import；Game.scene 四个 uuid == prefab meta；
 *    总览双窗按 kind 取 Body 的 prefab 表；属性 / 成就走 prefab、缺件时 console.warn + 退回旧路径；
 *    属性窗点数走 Body 写入口；成就窗页签走 TabItem.onTap、小结走 Body
 * C. 反证：节点名 / 契约键 / 脚本 uuid 写错必须拿不到东西；称号与元神的中栏动画高度不同；
 *    属性窗有两条说明、成就窗没有；三窗的页签名互不串
 *
 * 说明：**不锁**配色 / 字号 / 精确像素外观 —— 外观归 prefab（#1359 / #1517 口径）。
 * 从源码读的数值只有「容器怎么排」的几何（尺寸 / 锚点 / 间距），它们决定 Layout 行为。
 *
 * 用法：node client/tools/test-wardrobe-attr-achievement-prefabs.cjs
 */
const fs = require("fs");
const path = require("path");
const { FOOT_REL, instanceOverride, shellPreviewErrors } = require("./lib/prefab-shell-assert.cjs");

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
  const objs = JSON.parse(read(`assets/ui/prefabs/dialogs/${name}.prefab`));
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

  /** 页脚 textWidth（两窗都是 dialogFootLayout(880×540, 300)） */
  const FOOT_TEXT_WIDTH = 300;

  // 属性窗
  const attrLayout = blockOf(characterConfig, "attrAllocateDialogLayout");
  const attrPoints = fieldBody(attrLayout, "points");
  const attrOverview = fieldBody(attrLayout, "overview");
  const attrOverviewRow = fieldBody(attrOverview, "row");
  const attrList = fieldBody(attrLayout, "list");
  /** 顶层 row 在 list 之后（overview 里也有一个 row，从 list 起点往后找才是顶层那个） */
  const attrRow = fieldBody(attrLayout.slice(attrLayout.indexOf("list: {")), "row");
  const attrFoot = fieldBody(attrLayout, "foot");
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
    footDividerY: num(attrFoot, /dividerY: (-?\d+),/, "foot.dividerY"),
    footY: num(attrFoot, /\n    y: (-?\d+),/, "foot.y"),
    footNoteHeight: num(attrFoot, /noteHeight: (\d+),/, "foot.noteHeight"),
    footLeftX: num(attrFoot, /left: \{ name: "attr_foot_left", x: (-?\d+),/, "foot.left.x"),
    footLeftWidth: num(attrFoot, /left: \{[^}]*width: (\d+),/, "foot.left.width"),
    footRightX: num(attrFoot, /right: \{[^}]*x: (-?\d+),/, "foot.right.x"),
    footRightWidth: num(attrFoot, /right: \{[^}]*width: (\d+),/, "foot.right.width"),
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
    summaryY: num(achievementConfig, /summary: \{\n    position: new Vec2\(\d+, (-?\d+)\)/, "ach.summary.y"),
    summaryWidth: num(achievementConfig, /summary: \{[\s\S]*?size: new Size\((\d+), \d+\)/, "ach.summary.width"),
    summaryHeight: num(achievementConfig, /summary: \{[\s\S]*?size: new Size\(\d+, (\d+)\)/, "ach.summary.height"),
    listY: num(achievementConfig, /list: \{\n    name: "achievement_list",\n    position: new Vec2\(\d+, (-?\d+)\)/, "ach.list.y"),
    listWidth: num(achievementConfig, /list: \{[\s\S]*?size: new Size\((\d+), \d+\)/, "ach.list.width"),
    listHeight: num(achievementConfig, /list: \{[\s\S]*?size: new Size\(\d+, (\d+)\)/, "ach.list.height"),
    /** 成就行行距 = layout.row.gap = T.spacing.sp3（令牌是数值来源，layout 引用它） */
    rowGap: num(tokensConfig, /sp3: (\d+),/, "spacing.sp3"),
    footTextWidth: 240,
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
    dialogFoot: compressUuid(JSON.parse(read("assets/ui/components/dialogs/DialogFoot.ts.meta")).uuid),
  };

  /** 四份 prefab 的公共结构守点 */
  // foot：本窗预览里该不该有 DialogFoot 实例（有 foot 的窗传 true）
  const checkStructure = (name, contract, foot = false) => {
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
        check(`${o.__type__}[${idx}] 唯一宿主`, indegree[idx] === 1, `被 ${indegree[idx] || 0} 个宿主引用`);
      }
    }

    // 形态：壳内本体 —— 第一子节点是 editor_preview（外壳示意压在最底层）
    const rootChildren = childrenOf(root);
    check("第一子节点是 editor_preview（外壳示意压在最底层）", rootChildren[0]?._name === contract.nodes.editorPreview, `实际是 ${rootChildren[0]?._name}`);
    // 外壳 / 页脚 = DialogFrame / DialogFoot 两份公共 prefab 的嵌套实例（#1662）
    const shellErrs = shellPreviewErrors(objs, { label: contract.name, foot });
    check("外壳 / 页脚是公共 prefab 实例且文案走属性传递", shellErrs.length === 0, shellErrs.join("；"));

    // 契约节点全部在位
    for (const [field, nodeName] of Object.entries(contract.nodes)) {
      check(`契约节点 ${field} = ${nodeName} 在位`, !!byName(nodeName), "prefab 改层级 / 改名要同步 configs");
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

  const WARDROBE_KINDS = [
    {
      key: "title",
      body: "GrowthWardrobeBody",
      dialog: "TitleWardrobeDialog",
      field: "titleWardrobeDialogPrefab",
      contract: contractOf(growthConfig, "titleWardrobeDialogPrefab"),
      anim: titleAnim,
      info: titleInfo,
    },
    {
      key: "soul",
      body: "GrowthWardrobeBody",
      dialog: "SoulWardrobeDialog",
      field: "soulWardrobeDialogPrefab",
      contract: contractOf(growthConfig, "soulWardrobeDialogPrefab"),
      anim: soulAnim,
      info: soulInfo,
    },
  ];

  const BODY_REFS = [
    "editorPreview", "center", "tabAll", "tabOwned", "scroll", "content",
    "stageSlot", "infoSlot", "attributeSlot", "showline", "showlineCheck",
    "showlineText", "wearButton", "effectiveButton", "foot",
  ];

  for (const kind of WARDROBE_KINDS) {
    // 三窗页脚都是根下实体 `wardrobe_foot`（Body 的 @property 组件引用），预览里不挂实例
    const p = checkStructure(kind.key, kind.contract, false);
    const { objs, byName, childrenOf, compOf, sizeOf, meta } = p;
    const g = kind.contract.nodes;

    // 根尺寸 = 880×540（两窗同尺寸，取 configs 的 size）
    const rootSize = sizeOf(p.root);
    check("根尺寸 = 880×540", rootSize?.width === 880 && rootSize?.height === 540, `${rootSize?.width}×${rootSize?.height}`);

    // ① 页签：实体 TabItem，摆位 = wardrobeTabs.columns / y
    for (const [field, columnIndex] of [["tabAll", 0], ["tabOwned", 1]]) {
      const tab = byName(g[field]);
      check(`${field} 挂 TabItem 组件`, !!compOf(tab, TYPES.tabItem));
      check(
        `${field} 摆位 = layout.tabs.columns[${columnIndex}] / y`,
        tab?._lpos.x === tabColumns?.[columnIndex] && tab?._lpos.y === tabY,
        `(${tab?._lpos.x},${tab?._lpos.y})`,
      );
      check(`${field} 尺寸 = layout.tabs.size`, sizeOf(tab)?.width === tabWidth && sizeOf(tab)?.height === tabHeight, `${sizeOf(tab)?.width}×${sizeOf(tab)?.height}`);
      const item = compOf(tab, TYPES.tabItem);
      check(`${field} 的 TabItem.label 已绑`, !!item?.label && objs[item.label.__id__].__type__ === "cc.Label");
    }

    // ② 中栏容器 = growthCenter
    const center = byName(g.center);
    check("中栏容器是 GlassPanel（深底 + 1px 内缩边）", !!compOf(center, TYPES.glassPanel));
    check(
      "中栏容器几何 = growthCenter",
      center?._lpos.x === centerX && center?._lpos.y === centerY && sizeOf(center)?.width === centerWidth && sizeOf(center)?.height === centerHeight,
      `(${center?._lpos.x},${center?._lpos.y}) ${sizeOf(center)?.width}×${sizeOf(center)?.height}`,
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
    check("属性槽位 = growthAttribute.position（310,213）", attrSlot?._lpos.x === 310 && attrSlot?._lpos.y === 213, `(${attrSlot?._lpos.x},${attrSlot?._lpos.y})`);

    // ⑤ 动作分隔线与双按钮 = wardrobeActions
    const divider = byName(g.actionDivider);
    check("动作分隔线是 FillRect（1px 描边实机不渲染）", !!compOf(divider, TYPES.fillRect));
    check(
      "动作分隔线几何 = wardrobeActions.divider",
      divider?._lpos.y === actionDividerY && sizeOf(divider)?.width === actionDividerWidth,
      `${divider?._lpos.y} / 宽 ${sizeOf(divider)?.width}`,
    );
    for (const [field, x, y, w, h] of [
      ["wearButton", wearX, wearY, wearWidth, wearHeight],
      ["effectiveButton", effX, effY, wearWidth, wearHeight],
    ]) {
      const button = byName(g[field]);
      const tone = compOf(button, TYPES.toneButton);
      check(`${field} 是 ToneButton`, !!tone);
      check(`${field} 档位 = primary（与旧 createToneButton 实参一致）`, tone?.tone === "primary", `${tone?.tone}`);
      check(`${field} 几何 = wardrobeActions`, button?._lpos.x === x && button?._lpos.y === y && sizeOf(button)?.width === w && sizeOf(button)?.height === h, `(${button?._lpos.x},${button?._lpos.y}) ${sizeOf(button)?.width}×${sizeOf(button)?.height}`);
      check(`${field}.label 已绑 Label`, !!tone?.label && objs[tone.label.__id__].__type__ === "cc.Label");
    }

    // ⑥ 提示行 = growthShowline
    const showline = byName(g.showline);
    check(
      "提示行几何 = growthShowline",
      showline?._lpos.x === showlineX && showline?._lpos.y === showlineY && sizeOf(showline)?.width === showlineWidth && sizeOf(showline)?.height === showlineHeight,
      `(${showline?._lpos.x},${showline?._lpos.y}) ${sizeOf(showline)?.width}×${sizeOf(showline)?.height}`,
    );
    check("提示行底色是 GlassPanel", !!compOf(childrenOf(showline)[0], TYPES.glassPanel));
    const checkNode = byName(g.showlineCheck);
    check("提示行金勾槽位尺寸 = growthShowline.checkSize", sizeOf(checkNode)?.width === checkSize && sizeOf(checkNode)?.height === checkSize, `${sizeOf(checkNode)?.width}×${sizeOf(checkNode)?.height}`);
    check("提示行金勾贴左内边距", checkNode?._lpos.x === -showlineWidth / 2 + showlinePad + checkSize / 2, `${checkNode?._lpos.x}`);
    const showlineText = byName(g.showlineText);
    check("提示行文本换行（长文案不溢出）", compOf(showlineText, "cc.Label")?._enableWrapText === true);
    check(
      "提示行文本宽 = 框宽 - 两侧内边距 - 勾 - 间距",
      sizeOf(showlineText)?.width === showlineWidth - showlinePad * 2 - checkSize - showlineGap,
      `${sizeOf(showlineText)?.width}`,
    );

    // ⑦ 页脚：实体 DialogFoot（总览双窗的页脚一直是手工建的，不走 openFrame）
    const footNode = byName(g.foot);
    const footComp = compOf(footNode, TYPES.dialogFoot);
    check("页脚挂 DialogFoot 组件", !!footComp);
    check("页脚分隔线是 FillRect", !!compOf(byName(g.footRule), TYPES.fillRect));
    check("页脚分隔线 y = -H/2 + 24", byName(g.footRule)?._lpos.y === -540 / 2 + 24, `${byName(g.footRule)?._lpos.y}`);
    check("页脚分隔线宽 = dialogFootLayout 的 textWidth", sizeOf(byName(g.footRule))?.width === FOOT_TEXT_WIDTH, `${sizeOf(byName(g.footRule))?.width}`);
    check("页脚左字 x = -W/2 + 20 + 150", byName(g.footLeft)?._lpos.x === -880 / 2 + 20 + FOOT_TEXT_WIDTH / 2, `${byName(g.footLeft)?._lpos.x}`);
    check("页脚右字 x = W/2 - 20 - 150", byName(g.footRight)?._lpos.x === 880 / 2 - 20 - FOOT_TEXT_WIDTH / 2, `${byName(g.footRight)?._lpos.x}`);
    check("页脚字 y = -H/2 + 8", byName(g.footLeft)?._lpos.y === -540 / 2 + 8, `${byName(g.footLeft)?._lpos.y}`);
    if (footComp) {
      check("DialogFoot.rule 指向分隔线", objs[footComp.rule?.__id__] === byName(g.footRule));
      check("DialogFoot.leftLabel 指向左字", objs[footComp.leftLabel?.__id__] === compOf(byName(g.footLeft), "cc.Label"));
      check("DialogFoot.rightLabel 指向右字", objs[footComp.rightLabel?.__id__] === compOf(byName(g.footRight), "cc.Label"));
    }

    // ⑧ Body 组件：存在、@property 全绑、指向的类型对
    const bodyType = compressUuid(JSON.parse(read(`assets/ui/components/dialogs/${kind.body}.ts.meta`)).uuid);
    const bodyComp = objs.find((o) => o.__type__ === bodyType);
    check(`${kind.contract.name} 有 ${kind.body} 组件`, !!bodyComp);
    const refsComplete = !!bodyComp && BODY_REFS.every((f) => bodyComp[f] && typeof bodyComp[f].__id__ === "number");
    check("Body @property 全绑", refsComplete, BODY_REFS.filter((f) => !bodyComp?.[f]).join(","));
    if (bodyComp && refsComplete) {
      for (const f of ["editorPreview", "center", "scroll", "content", "stageSlot", "infoSlot", "attributeSlot", "showline", "showlineCheck"]) {
        check(`Body.${f} 指向节点`, objs[bodyComp[f].__id__].__type__ === "cc.Node");
      }
      check("Body.tabAll 指向 TabItem", objs[bodyComp.tabAll.__id__].__type__ === TYPES.tabItem, `${objs[bodyComp.tabAll.__id__].__type__}`);
      check("Body.tabOwned 指向 TabItem", objs[bodyComp.tabOwned.__id__].__type__ === TYPES.tabItem, `${objs[bodyComp.tabOwned.__id__].__type__}`);
      for (const f of ["wearButton", "effectiveButton"]) {
        check(`Body.${f} 指向 ToneButton`, objs[bodyComp[f].__id__].__type__ === TYPES.toneButton, `${objs[bodyComp[f].__id__].__type__}`);
      }
      check("Body.showlineText 指向 Label", objs[bodyComp.showlineText.__id__].__type__ === "cc.Label");
      check("Body.foot 指向 DialogFoot", objs[bodyComp.foot.__id__].__type__ === TYPES.dialogFoot);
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
      /** 属性窗走 openFrame 的「无 foot」骨架：页脚不进 prefab */
      footInPrefab: false,
    },
    {
      key: "achievement",
      body: "AchievementBody",
      dialog: "AchievementDialog",
      field: "achievementDialogPrefab",
      contract: contractOf(achievementConfig, "achievementDialogPrefab"),
      width: ACH.width,
      height: ACH.height,
      /** 成就窗走 openFrame 的 foot：页脚由 DialogFoot.prefab 实例化，prefab 里只在 preview mock */
      footInPrefab: false,
    },
  ];

  for (const kind of SIMPLE) {
    const p = checkStructure(kind.key, kind.contract, kind.key === "achievement");
    const { objs, byName, compOf, sizeOf, meta } = p;
    const g = kind.contract.nodes;
    const rootSize = sizeOf(p.root);
    check(`根尺寸 = ${kind.width}×${kind.height}`, rootSize?.width === kind.width && rootSize?.height === kind.height, `${rootSize?.width}×${rootSize?.height}`);
    // 页脚归属：两窗都不在 prefab 里放实体 DialogFoot（只在 editor_preview mock）
    check("prefab 里没有实体 DialogFoot（页脚归 openFrame / 或本窗无 panel-foot）", !objs.some((o) => o.__type__ === TYPES.dialogFoot));
    // 页脚已由 checkStructure 的 shellPreviewErrors(foot) 覆盖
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
        ["footRule", ATTR.footDividerY, "foot.dividerY"],
      ]) {
        const rule = byName(g[field]);
        check(`${field} 是 FillRect`, !!compOf(rule, TYPES.fillRect));
        check(`${field} 的 y = layout.${label}`, rule?._lpos.y === y, `${rule?._lpos.y}`);
        check(`${field} 宽 = contentWidth`, sizeOf(rule)?.width === ATTR.pointsWidth, `${sizeOf(rule)?.width}`);
      }
      check("两个段标题贴内容左缘（sectionTitle.x）", byName(g.overviewTitle)?._lpos.x === ATTR.sectionX && byName(g.allocTitle)?._lpos.x === ATTR.sectionX, `${byName(g.overviewTitle)?._lpos.x} / ${byName(g.allocTitle)?._lpos.x}`);
      check("两个段标题 y = layout", byName(g.overviewTitle)?._lpos.y === ATTR.overviewTitleY && byName(g.allocTitle)?._lpos.y === ATTR.allocTitleY, `${byName(g.overviewTitle)?._lpos.y} / ${byName(g.allocTitle)?._lpos.y}`);
      check("总览容器 = 整幅（420×460 在原点）", sizeOf(byName(g.overview))?.width === ATTR.width && sizeOf(byName(g.overview))?.height === ATTR.height && byName(g.overview)?._lpos.x === 0 && byName(g.overview)?._lpos.y === 0);
      check("四维容器 = layout.list.size（388×190 在原点）", sizeOf(byName(g.rows))?.width === ATTR.allocSizeWidth && sizeOf(byName(g.rows))?.height === ATTR.allocSizeHeight && byName(g.rows)?._lpos.x === 0 && byName(g.rows)?._lpos.y === 0);
      check("底部左说明 x/y/宽 = layout.foot", byName(g.footLeft)?._lpos.x === ATTR.footLeftX && byName(g.footLeft)?._lpos.y === ATTR.footY && sizeOf(byName(g.footLeft))?.width === ATTR.footLeftWidth, `${byName(g.footLeft)?._lpos.x},${byName(g.footLeft)?._lpos.y} ${sizeOf(byName(g.footLeft))?.width}`);
      check("底部右说明 x/y/宽 = layout.foot", byName(g.footRight)?._lpos.x === ATTR.footRightX && byName(g.footRight)?._lpos.y === ATTR.footY && sizeOf(byName(g.footRight))?.width === ATTR.footRightWidth, `${byName(g.footRight)?._lpos.x},${byName(g.footRight)?._lpos.y} ${sizeOf(byName(g.footRight))?.width}`);
      check("底部说明行高 = layout.foot.noteHeight", sizeOf(byName(g.footLeft))?.height === ATTR.footNoteHeight && sizeOf(byName(g.footRight))?.height === ATTR.footNoteHeight);
      // 预览里画了两段示意（总览 10 行 + 四维 4 行）
      check("editor_preview 里有总览行示意", !!byName("preview_overview_0_dot") && !!byName("preview_overview_9_value"));
      check("editor_preview 里有四维行示意", !!byName("preview_attr_row_0") && !!byName("preview_attr_row_3"));
      check("Body 四个写入口都在", !!bodyComp?.pointsValue && !!bodyComp?.overviewTitle && !!bodyComp?.allocTitle && !!bodyComp?.footLeft && !!bodyComp?.footRight);
    }
    // 成就窗的专属几何
    if (kind.key === "achievement") {
      const tabFields = [["tabBattle", 0], ["tabGrowth", 1], ["tabExplore", 2]];
      for (const [field, index] of tabFields) {
        const tab = byName(g[field]);
        check(`${field} 挂 TabItem 组件`, !!compOf(tab, TYPES.tabItem));
        check(`${field} 摆位 = layout.tabs.columns[${index}] / y`, tab?._lpos.x === ACH_TAB_COLUMNS?.[index] && tab?._lpos.y === ACH.tabY, `(${tab?._lpos.x},${tab?._lpos.y})`);
        check(`${field} 尺寸 = layout.tabs.size`, sizeOf(tab)?.width === ACH.tabWidth && sizeOf(tab)?.height === ACH.tabHeight, `${sizeOf(tab)?.width}×${sizeOf(tab)?.height}`);
      }
      check("小结位置/尺寸 = layout.summary", byName(g.summary)?._lpos.x === 0 && byName(g.summary)?._lpos.y === ACH.summaryY && sizeOf(byName(g.summary))?.width === ACH.summaryWidth && sizeOf(byName(g.summary))?.height === ACH.summaryHeight, `${byName(g.summary)?._lpos.x},${byName(g.summary)?._lpos.y}`);
      check("小结是 Label", !!compOf(byName(g.summary), "cc.Label"));
      check("滚动视口位置 = layout.list.position", byName(g.list)?._lpos.x === 0 && byName(g.list)?._lpos.y === ACH.listY, `(${byName(g.list)?._lpos.x},${byName(g.list)?._lpos.y})`);
      checkScroll(p, g.list, g.content, ACH.listWidth, ACH.listHeight, ACH.rowGap);
      check("editor_preview 里有三行成就示意", !!byName("preview_row_0") && !!byName("preview_row_2"));
      // 页脚几何现在在 DialogFoot 实例的 override 里（#1662）—— 从 override 读值，仍然守 dialogFootLayout
      const ruleSize = instanceOverride(objs, FOOT_REL, "Rule|cc.UITransform", "_contentSize");
      const leftPos = instanceOverride(objs, FOOT_REL, "Left", "_lpos");
      check("preview 页脚线宽 = dialogFootLayout 的 textWidth", ruleSize?.width === ACH.footTextWidth, `${ruleSize?.width}`);
      check("preview 页脚左字 x = -W/2 + 20 + textWidth/2", leftPos?.x === -ACH.width / 2 + 20 + ACH.footTextWidth / 2, `${leftPos?.x}`);
      check("Body 三颗页签 + 小结 + 滚动区都在", !!(bodyComp?.tabBattle && bodyComp?.tabGrowth && bodyComp?.tabExplore && bodyComp?.summary && bodyComp?.scroll && bodyComp?.content));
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
  check(
    "Game start 按 kind 注入总览双窗的 prefab",
    /GrowthWardrobeBody\.setPrefab\("title", this\.titleWardrobeDialogPrefab\)/.test(game) && /GrowthWardrobeBody\.setPrefab\("soul", this\.soulWardrobeDialogPrefab\)/.test(game),
  );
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
    check(`${name}: onLoad 隐藏 editor_preview`, /if \(this\.editorPreview\) this\.editorPreview\.active = false;/.test(source));
    check(`${name}: onLoad 补全局默认字体`, /applyDefaultFont/.test(source));
  }
  check("GrowthWardrobeBody: 静态 prefab 按 kind 存表", /prefabs: Partial<Record<GrowthWardrobeKind, Prefab>>/.test(bodySources.GrowthWardrobeBody));
  check("GrowthWardrobeBody: onLoad 拦滚动区穿透", /blockClickThrough\(this\.scroll\)/.test(bodySources.GrowthWardrobeBody));
  check("GrowthWardrobeBody: onLoad 补画金勾（Graphics 现画不进 prefab）", /drawVectorIcon\(this\.showlineCheck, icons\.growthCheck/.test(bodySources.GrowthWardrobeBody));
  check("AttrAllocateBody: 有 setPoints / setSectionTitles / setFootTexts", /public setPoints\(/.test(bodySources.AttrAllocateBody) && /public setSectionTitles\(/.test(bodySources.AttrAllocateBody) && /public setFootTexts\(/.test(bodySources.AttrAllocateBody));
  check("AchievementBody: 有 tabOf / setSummary", /public tabOf\(/.test(bodySources.AchievementBody) && /public setSummary\(/.test(bodySources.AchievementBody));
  check("AchievementBody: onLoad 拦滚动区穿透", /blockClickThrough\(this\.scroll\)/.test(bodySources.AchievementBody));

  // 三个编排类
  const wardrobeSource = read("assets/ui/components/dialogs/GrowthWardrobeDialog.ts");
  check("总览引擎按 kind 取 prefab", /GrowthWardrobeBody\.getPrefab\(this\.config\.kind\)/.test(wardrobeSource));
  check("总览引擎实例化 prefab 并降级", /instantiate\(prefab\)/.test(wardrobeSource) && /console\.warn\(/.test(wardrobeSource) && /private buildLegacy\(dialog: Node, tabTexts: readonly string\[\]\)/.test(wardrobeSource));
  check("总览引擎的静态件引用全部来自 Body（不再按名字取）", /this\.listContent = view\.content;/.test(wardrobeSource) && /this\.wearButton = view\.wearButton\?\.node \?\? null;/.test(wardrobeSource));
  check("总览引擎的页签走实体 TabItem（prefab 路径）", /view\.tabAll\.onTap\(\(\) => this\.selectTab\("all"\), this\)/.test(wardrobeSource) && /this\.tabItems\.get\("all"\)\?\.setActive/.test(wardrobeSource));
  check("总览引擎保留旧的 TabStrip / tab-kit 分叉（legacy 路径）", /TabStrip\.getPrefab\(\)/.test(wardrobeSource) && /createTabStrip\(dialog/.test(wardrobeSource));
  check("总览引擎双按钮走 ToneButton.onTap", /view\.wearButton\?\.onTap\(\(\) => void this\.wear\("worn"\), this\)/.test(wardrobeSource));
  check("总览引擎页脚文案走 Body", /view\.setFootTexts\(/.test(wardrobeSource));

  const attrSource = read("assets/ui/components/dialogs/AttrAllocateDialog.ts");
  check("属性窗取 prefab 走 AttrAllocateBody.getPrefab()", /AttrAllocateBody\.getPrefab\(\)/.test(attrSource));
  check("属性窗实例化 prefab 并降级", /instantiate\(prefab\)/.test(attrSource) && /console\.warn\(/.test(attrSource) && /private buildLegacy\(dialog: Node\)/.test(attrSource));
  check("属性窗点数走 Body 写入口", /if \(this\.view\) this\.view\.setPoints\(pointsText\)/.test(attrSource));
  check("属性窗段标题 / 底部说明走 Body", /view\.setSectionTitles\(/.test(attrSource) && /view\.setFootTexts\(/.test(attrSource));

  const achSource = read("assets/ui/components/dialogs/AchievementDialog.ts");
  check("成就窗取 prefab 走 AchievementBody.getPrefab()", /AchievementBody\.getPrefab\(\)/.test(achSource));
  check("成就窗实例化 prefab 并降级", /instantiate\(prefab\)/.test(achSource) && /console\.warn\(/.test(achSource) && /private buildLegacy\(\)/.test(achSource));
  check("成就窗页签走 TabItem.onTap + tabOf", /view\.tabOf\(category\)/.test(achSource) && /item\.onTap\(\(\) => this\.select\(category\), this\)/.test(achSource));
  check("成就窗小结走 Body 写入口", /if \(this\.view\) this\.view\.setSummary\(text\)/.test(achSource));
  check("成就窗 render 只重建 content（不再 clearChildren(body)）", /clearChildren\(content\)/.test(achSource) && !/clearChildren\(body\)/.test(achSource));
  check("成就窗仍保留旧 createTabStrip（legacy 路径）", /createTabStrip\(dialog/.test(achSource));

  //#endregion

  //#region C. 反证

  console.log("\n— C. 反证 —");
  const titleObjs = JSON.parse(read("assets/ui/prefabs/dialogs/TitleWardrobeDialog.prefab"));
  const soulObjs = JSON.parse(read("assets/ui/prefabs/dialogs/SoulWardrobeDialog.prefab"));
  const attrObjs = JSON.parse(read("assets/ui/prefabs/dialogs/AttrAllocateDialog.prefab"));
  const achObjs = JSON.parse(read("assets/ui/prefabs/dialogs/AchievementDialog.prefab"));
  // 嵌套实例的占位节点没有 `_name`（名字来自目标 prefab），别让它变成 undefined（#1662）
  const namesOf = (objs) => objs.filter((o) => o.__type__ === "cc.Node" && typeof o._name === "string").map((o) => o._name);

  check("反证：不存在的节点名拿不到", !namesOf(titleObjs).includes("不存在的节点名"));
  check("反证：不存在的脚本 uuid 判不出", !titleObjs.some((o) => o.__type__ === compressUuid("00000000-0000-0000-0000-000000000000")));
  check("反证：契约键写错拿不到", !("nonexistent" in WARDROBE_KINDS[0].contract.nodes) && !("nonexistent" in SIMPLE[0].contract.nodes));
  check(
    "反证：称号 / 元神的左列表前缀不同（title_ / soul_）",
    namesOf(titleObjs).includes("title_wardrobe_list") && !namesOf(titleObjs).includes("soul_wardrobe_list") && namesOf(soulObjs).includes("soul_wardrobe_list") && !namesOf(soulObjs).includes("title_wardrobe_list"),
  );
  check(
    "反证：两窗的中栏动画高度不同（称号 110 / 元神 224）",
    titleAnim.height !== soulAnim.height && titleAnim.height === 110 && soulAnim.height === 224,
    `${titleAnim.height} / ${soulAnim.height}`,
  );
  check("反证：属性窗有 attr_rows、成就窗没有", namesOf(attrObjs).includes("attr_rows") && !namesOf(achObjs).includes("attr_rows"));
  check("反证：成就窗有 summary 页脚示意、属性窗没有", namesOf(achObjs).includes("achievement_summary") && !namesOf(attrObjs).includes("achievement_summary"));
  check(
    "反证：三窗的页签名互不串",
    namesOf(titleObjs).includes("title_wardrobe_list_tab_all") &&
      !namesOf(titleObjs).includes("achievement_dialog_tab_battle") &&
      namesOf(achObjs).includes("achievement_dialog_tab_battle") &&
      !namesOf(achObjs).includes("title_wardrobe_list_tab_all"),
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
