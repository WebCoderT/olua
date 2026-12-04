#!/usr/bin/env node
/**
 * 「任务两窗」prefab 化单测（#1613 批 4a）
 *
 * A. prefab 结构（两份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 /
 *    每条 PrefabInfo·CompPrefabInfo 恰好一个宿主 / 无 dangling / 契约节点全部在位 /
 *    第一子节点 = editor_preview 且带页脚示意 / 滚动区三件套 / 页签 = 一枚 TabBar 实例且摆位 = layout /
 *    Body 的 @property 全部指向契约里那几个节点
 * B. 接线：Game 两个 @property + start 注入 + import；Game.scene 两个 uuid == prefab meta；
 *    两个编排类都走 prefab、缺件时 console.warn 并退回旧路径；列表只重建 content
 * C. 反证：两窗列表几何互串必须被检出、页签左右顺序反了必须失败、详情窗不得有 TabItem、
 *    契约键 / 脚本 uuid / 场景 uuid 写错必须拿不到东西
 *
 * 说明：**不锁**配色 / 字号 / 精确像素外观 —— 外观归 prefab（#1359 / #1517 口径）。
 * 从源码读的数值只有「容器怎么排」的几何（尺寸 / 锚点 / 间距），它们决定 Layout 行为。
 *
 * 用法：node client/tools/test-quest-dialog-prefabs.cjs
 */
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const fs = require("fs");
const path = require("path");
const { previewRemnantErrors , NESTED_SHELL_PREFABS} = require("./lib/prefab-shell-assert.cjs");
const { CONTENT_SAMPLES, contentSampleErrors } = require("./lib/prefab-content.cjs");
const { tabBarErrors } = require("./lib/tab-bar-assert.cjs");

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
  const questDialogSrc = read("assets/ui/components/dialogs/QuestDialog.ts");
  const questDetailSrc = read("assets/ui/components/dialogs/QuestDetailDialog.ts");
  const questBodySrc = read("assets/ui/components/dialogs/QuestBody.ts");
  const questDetailBodySrc = read("assets/ui/components/dialogs/QuestDetailBody.ts");
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");

  //#region A0. 从 configs 读几何

  const questLayout = blockOf(questDialogSrc, "layout");
  const detailLayout = blockOf(questDetailSrc, "layout");
  const questTabs = fieldBody(questLayout, "tabs");
  const questList = fieldBody(questLayout, "list");
  const questRow = fieldBody(questLayout, "row");
  const detailList = fieldBody(detailLayout, "list");
  const detailCard = fieldBody(detailLayout, "card");

  /** 弹窗尺寸取**顶层** size（tabs / list 里也各有一个 Size，别拿错） */
  const sizeOfLayout = (block) => {
    const m = /\n  size: new Size\((\d+), (\d+)\),/.exec(block);
    if (!m) throw new Error("configs 里读不到顶层 size");
    return { width: Number(m[1]), height: Number(m[2]) };
  };
  const QUEST = sizeOfLayout(questLayout);
  const DETAIL = sizeOfLayout(detailLayout);

  const geometryOf = (block, label) => {
    const pos = /position: new Vec2\((-?\d+), (-?\d+)\)/.exec(block);
    const size = /size: new Size\((\d+), (\d+)\)/.exec(block);
    if (!pos || !size) throw new Error(`configs 里读不到 ${label} 的 position / size`);
    return { x: Number(pos[1]), y: Number(pos[2]), width: Number(size[1]), height: Number(size[2]) };
  };
  const QUEST_LIST = geometryOf(questList, "questDialog.list");
  const DETAIL_LIST = geometryOf(detailList, "questDetailDialog.list");
  /** 行距：两窗都用 `createScrollView` 的缺省 spacing（3），组件里没传第二个参数 */
  const SCROLL_GAP = 3;

  const QUEST_TAB = {
    y: num(questTabs, /\n    y: (-?\d+),/, "quest.tabs.y"),
    width: num(questTabs, /size: new Size\((\d+), \d+\)/, "quest.tabs.width"),
    height: num(questTabs, /size: new Size\(\d+, (\d+)\)/, "quest.tabs.height"),
    fontSize: num(questTabs, /fontSize: T\.fontSize\.f(\d+)/, "quest.tabs.fontSize"),
  };
  const tabColumnsMatch = /columns: \[(-?\d+), (-?\d+)\]/.exec(questTabs);
  if (!tabColumnsMatch) throw new Error("configs 里读不到 quest.tabs.columns");
  const QUEST_TAB_COLUMNS = [Number(tabColumnsMatch[1]), Number(tabColumnsMatch[2])];

  const ROW = {
    width: num(questRow, /size: new Size\((\d+), \d+\)/, "quest.row.width"),
    height: num(questRow, /size: new Size\(\d+, (\d+)\)/, "quest.row.height"),
  };
  const CARD_WIDTH = num(detailCard, /\n    width: (\d+),/, "questDetail.card.width");

  const TYPES = {
    tabItem: compressUuid(JSON.parse(read("assets/ui/components/dialogs/TabItem.ts.meta")).uuid),
    questBody: compressUuid(JSON.parse(read("assets/ui/components/dialogs/QuestBody.ts.meta")).uuid),
    questDetailBody: compressUuid(JSON.parse(read("assets/ui/components/dialogs/QuestDetailBody.ts.meta")).uuid),
    fillRect: compressUuid(JSON.parse(read("assets/ui/components/common/FillRect.ts.meta")).uuid),
    vectorPlate: compressUuid(JSON.parse(read("assets/ui/components/common/VectorPlate.ts.meta")).uuid),
  };

  //#endregion

  //#region A. prefab 结构

  /** 两份 prefab 的公共结构守点 */
  const checkStructure = (contract) => {
    console.log(`\n— A. ${contract.name} 结构 —`);
    const p = loadPrefab(contract.name);
    const { objs, nodes, byName, childrenOf, compsOf, compOf } = p;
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

    // 任务行 = `lib/ListRow.prefab` 嵌套实例（#1689）：底板 / 三列文字 / ready 态
    // 全在目标 prefab 里，生成器只覆盖行数据与 configs 来的列几何（详情窗没有行，跳过）
    const rowSpec = CONTENT_SAMPLES.find((spec) => spec.prefab === `${contract.name}.prefab`);
    if (rowSpec) {
      const rowErrs = contentSampleErrors(objs, rowSpec);
      check("预览行是 ListRow.prefab 实例且文案 / 几何走属性传递", rowErrs.length === 0, rowErrs.join("；"));
    }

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
    check("内容容器行距 = 旧工厂缺省 spacing", layout?._spacingY === gap, `${layout?._spacingY}`);
  };

  /** Body 组件（根上唯一挂着弹窗脚本的那个组件）的引用守点 */
  const checkBody = (p, scriptUuid, expected) => {
    const { objs, root } = p;
    const type = compressUuid(scriptUuid);
    const body = (root._components ?? []).map((r) => objs[r.__id__]).find((c) => c && c.__type__ === type);
    check(`根上挂 ${expected.label}（脚本 uuid = .ts.meta）`, !!body);
    if (!body) return;
    /** 引用可能是节点（Node）也可能是组件（TabItem）：组件取它的宿主节点名 */
    const nodeNameOf = (ref) => {
      const target = ref && objs[ref.__id__];
      if (!target) return "";
      if (target.__type__ === "cc.Node") return target._name;
      return target.node ? objs[target.node.__id__]?._name : "";
    };
    for (const [field, nodeName] of Object.entries(expected.nodes)) {
      check(`Body.${field} 指向 ${nodeName}`, nodeNameOf(body[field]) === nodeName, `实际是 ${nodeNameOf(body[field])}`);
    }
  };

  // A1. QuestDialog
  const questContract = contractOf(questBodySrc, "questDialogPrefab");
  const questPrefab = checkStructure(questContract);
  check("根尺寸 = layout.size（600×540）", questPrefab.sizeOf(questPrefab.root)?.width === QUEST.width && questPrefab.sizeOf(questPrefab.root)?.height === QUEST.height);
  check("契约 name = prefab 文件名", questContract.name === "QuestDialog");
  checkScroll(questPrefab, questContract.nodes.list, questContract.nodes.content, QUEST_LIST.width, QUEST_LIST.height, SCROLL_GAP);
  check(
    "列表视口位置 = layout.list.position",
    questPrefab.byName(questContract.nodes.list)?._lpos.x === QUEST_LIST.x && questPrefab.byName(questContract.nodes.list)?._lpos.y === QUEST_LIST.y,
    `(${questPrefab.byName(questContract.nodes.list)?._lpos.x},${questPrefab.byName(questContract.nodes.list)?._lpos.y})`,
  );

  // 两颗页签（#1681）：收成「一枚 `TabBar.prefab` 嵌套实例」，槽位 Tab0/Tab1 承载
  const questTabsResult = tabBarErrors(questPrefab, {
    name: questContract.nodes.tabBar,
    x: 0,
    y: QUEST_TAB.y,
    itemWidth: QUEST_TAB.width,
    itemHeight: QUEST_TAB.height,
    gap: QUEST_TAB_COLUMNS[1] - QUEST_TAB_COLUMNS[0] - QUEST_TAB.width,
    fontSize: QUEST_TAB.fontSize,
  });
  check("任务窗页签 = 一枚 TabBar.prefab 实例（摆位 / 条级几何 = layout.tabs）", questTabsResult.ok, questTabsResult.errors.join("；"));
  // 文案不进 prefab：`TabStrip.setup()` 运行时按 texts 逐颗写，prefab 里烘死文案就会盖不住
  check("页签文案由 TabStrip.setup 运行时写（prefab 不烘文案）", /item\.setText\(texts\[i\]\)/.test(read("assets/ui/components/dialogs/TabStrip.ts")));

  checkBody(questPrefab, JSON.parse(read("assets/ui/components/dialogs/QuestBody.ts.meta")).uuid, {
    label: "QuestBody",
    nodes: {
      tabBarNode: questContract.nodes.tabBar,
      scroll: questContract.nodes.list,
      content: questContract.nodes.content,
    },
  });

  // A2. QuestDetailDialog
  const detailContract = contractOf(questDetailBodySrc, "questDetailDialogPrefab");
  const detailPrefab = checkStructure(detailContract);
  check("根尺寸 = layout.size（480×560）", detailPrefab.sizeOf(detailPrefab.root)?.width === DETAIL.width && detailPrefab.sizeOf(detailPrefab.root)?.height === DETAIL.height);
  check("契约 name = prefab 文件名", detailContract.name === "QuestDetailDialog");
  checkScroll(detailPrefab, detailContract.nodes.list, detailContract.nodes.content, DETAIL_LIST.width, DETAIL_LIST.height, SCROLL_GAP);
  check(
    "列表视口位置 = layout.list.position",
    detailPrefab.byName(detailContract.nodes.list)?._lpos.x === DETAIL_LIST.x && detailPrefab.byName(detailContract.nodes.list)?._lpos.y === DETAIL_LIST.y,
    `(${detailPrefab.byName(detailContract.nodes.list)?._lpos.x},${detailPrefab.byName(detailContract.nodes.list)?._lpos.y})`,
  );
  check("详情窗没有页签（单列表窗）", !detailPrefab.nodes.some((n) => (n._components ?? []).some((r) => detailPrefab.objs[r.__id__]?.__type__ === TYPES.tabItem)));
  // 任务卡 prefab 还没建（#1689 登记待办）：详情窗滚动框留空
  const detailContent = detailPrefab.byName(detailContract.nodes.content);
  check("详情窗 content 留空（任务卡 prefab 待建）", (detailContent?._children ?? []).length === 0, `实际 ${(detailContent?._children ?? []).length} 个子节点`);
  checkBody(detailPrefab, JSON.parse(read("assets/ui/components/dialogs/QuestDetailBody.ts.meta")).uuid, {
    label: "QuestDetailBody",
    nodes: {
      scroll: detailContract.nodes.list,
      content: detailContract.nodes.content,
    },
  });

  //#endregion

  //#region B. 接线

  console.log("\n— B. 接线 —");
  for (const field of ["questDialogPrefab", "questDetailDialogPrefab"]) {
    check(`Game 有 ${field} @property`, new RegExp(`@property\\(\\{ type: Prefab \\}\\)\\s*\\n\\s*${field}`).test(game));
  }
  check("Game import QuestBody", /import QuestBody from "\.\/components\/dialogs\/QuestBody"/.test(game));
  check("Game import QuestDetailBody", /import QuestDetailBody from "\.\/components\/dialogs\/QuestDetailBody"/.test(game));
  check("Game start 注入任务窗 prefab", /QuestBody\.setPrefab\(this\.questDialogPrefab\)/.test(game));
  check("Game start 注入任务详情窗 prefab", /QuestDetailBody\.setPrefab\(this\.questDetailDialogPrefab\)/.test(game));

  for (const [name, source] of Object.entries({
    QuestBody: read("assets/ui/components/dialogs/QuestBody.ts"),
    QuestDetailBody: read("assets/ui/components/dialogs/QuestDetailBody.ts"),
  })) {
    check(`${name}: 有 setPrefab / getPrefab`, /static setPrefab\(/.test(source) && /static getPrefab\(/.test(source));
    check(`${name}: 有 isComplete 自检`, /public isComplete\(\): boolean/.test(source));
    check(`${name}: Body 里不再有预览块引用（#1689）`, !/editorPreview/.test(source));
    check(`${name}: onLoad 拦滚动区穿透`, /blockClickThrough\(this\.scroll\)/.test(source));
    check(`${name}: onLoad 补全局默认字体`, /applyDefaultFont/.test(source));
  }
  check("QuestBody: 有 tabOf", /public tabOf\(tab: QuestTab\): TabItem \| null/.test(read("assets/ui/components/dialogs/QuestBody.ts")));

  const questSource = read("assets/ui/components/dialogs/QuestDialog.ts");
  check("任务窗取 prefab 走 QuestBody.getPrefab()", /QuestBody\.getPrefab\(\)/.test(questSource));
  check("任务窗实例化 prefab 并降级", /instantiate\(prefab\)/.test(questSource) && /console\.warn\(/.test(questSource) && /if \(!this\.mountPrefab\(\)\) this\.createTabs\(\)/.test(questSource));
  check("任务窗页签走 TabBar.setup + Body.tabOf（旧路径仍留 createTabStrip）", /tabBar\.setup\(\{/.test(questSource) && /const item = view\.tabOf\(tab\)/.test(questSource) && /createTabStrip\(dialog/.test(questSource));
  check("任务窗保留旧 createTabStrip（legacy 路径）", /createTabStrip\(dialog/.test(questSource));
  check("任务窗 render 只重建 content（不再 clearChildren(body) 于 prefab 路径）", /clearChildren\(this\.view\.content!\)/.test(questSource));

  const detailSource = read("assets/ui/components/dialogs/QuestDetailDialog.ts");
  check("详情窗取 prefab 走 QuestDetailBody.getPrefab()", /QuestDetailBody\.getPrefab\(\)/.test(detailSource));
  check("详情窗实例化 prefab 并降级", /instantiate\(prefab\)/.test(detailSource) && /console\.warn\(/.test(detailSource) && /this\.mountPrefab\(\);/.test(detailSource));
  check("详情窗 render 只重建 content", /clearChildren\(this\.view\.content!\)/.test(detailSource));

  // 场景绑定：两个 uuid 必须等于 prefab meta 的 uuid
  for (const [field, prefabName] of [["questDialogPrefab", "QuestDialog"], ["questDetailDialogPrefab", "QuestDetailDialog"]]) {
    const uuid = JSON.parse(read(`assets/ui/prefabs/dialogs/${prefabName}.prefab.meta`)).uuid;
    check(`Game.scene 绑定 ${field} = ${prefabName}.prefab`, new RegExp(`"${field}": \\{\\s*\\n\\s*"__uuid__": "${uuid}"`).test(gameScene), "场景没绑 / uuid 与 meta 不一致");
  }

  //#endregion

  //#region C. 反证

  console.log("\n— C. 反证 —");
  const questObjs = JSON.parse(read("assets/ui/prefabs/dialogs/QuestDialog.prefab"));

  // 样板行是引用：拿掉行上的一条 nameText override 必须被 contentSampleErrors 检出（#1689）
  const previewRowSpec = CONTENT_SAMPLES.find((spec) => spec.prefab === "QuestDialog.prefab");
  const brokenRow = JSON.parse(JSON.stringify(questObjs));
  for (const inst of brokenRow.filter((o) => o?.__type__ === "cc.PrefabInstance")) {
    const ref = inst.propertyOverrides.find((r) => brokenRow[r.__id__].propertyPath.join(".") === "nameText");
    if (!ref) continue;
    inst.propertyOverrides.splice(inst.propertyOverrides.indexOf(ref), 1);
    break;
  }
  check("反证：行少了 nameText override 必须被检出", contentSampleErrors(brokenRow, previewRowSpec).length > 0);
  const detailObjs = JSON.parse(read("assets/ui/prefabs/dialogs/QuestDetailDialog.prefab"));
  // 嵌套实例的占位节点没有 `_name`（名字来自目标 prefab），别让它变成 undefined（#1662）
  const namesOf = (objs) => objs.filter((o) => o.__type__ === "cc.Node" && typeof o._name === "string").map((o) => o._name);

  check("反证：不存在的节点名拿不到", !namesOf(questObjs).includes("不存在的节点名"));
  check("反证：不存在的脚本 uuid 判不出", !questObjs.some((o) => o.__type__ === compressUuid("00000000-0000-0000-0000-000000000000")));
  check("反证：契约键写错拿不到", !("nonexistent" in questContract.nodes) && !("nonexistent" in detailContract.nodes));
  check(
    "反证：两窗列表几何互串必须被检出（556×396 vs 444×420）",
    QUEST_LIST.width !== DETAIL_LIST.width &&
      QUEST_LIST.height !== DETAIL_LIST.height &&
      !namesOf(detailObjs).includes(questContract.nodes.list) &&
      !namesOf(questObjs).includes(detailContract.nodes.list),
  );
  // 页签顺序归 `TabBar.prefab` 的槽位下标：槽位 x 递增 + configs.columns 递增，两侧都得成立
  const tabBarObjs = JSON.parse(read("assets/ui/prefabs/lib/TabBar.prefab"));
  const slotX = (i) => {
    const stub = tabBarObjs.find((o) => o.__type__ === "cc.Node" && o._name === `Tab${i}`);
    const info = tabBarObjs[stub._prefab.__id__];
    return tabBarObjs[info.instance.__id__].propertyOverrides
      .map((r) => tabBarObjs[r.__id__])
      .find((o) => JSON.stringify(o.propertyPath) === JSON.stringify(["_lpos"])).value.x;
  };
  check(
    "反证：页签顺序反了必须失败（槽位 x 递增 + configs.columns 递增，active 在左）",
    QUEST_TAB_COLUMNS[0] < QUEST_TAB_COLUMNS[1] && slotX(0) < slotX(1),
    `槽位 x = ${slotX(0)},${slotX(1)}`,
  );
  check(
    "反证：两窗的页签条名互不串",
    namesOf(questObjs).includes(questContract.nodes.tabBar) && !namesOf(detailObjs).includes(questContract.nodes.tabBar),
  );
  check(
    "反证：任务行 / 详情卡名不进 prefab（数据驱动，运行时按 QuestStore 建）",
    !namesOf(questObjs).some((n) => n.startsWith("quest_row_")) && !namesOf(detailObjs).some((n) => n.startsWith("quest_detail_card_")),
  );
  check(
    "反证：错 uuid 的 meta 与场景对不上",
    "00000000-0000-0000-0000-000000000000" !== JSON.parse(read("assets/ui/prefabs/dialogs/QuestDialog.prefab.meta")).uuid,
  );
  check("反证：仓里不存在第二份同名 QuestDialog.prefab", fs.readdirSync(path.join(PROJECT_ROOT, "assets/ui/prefabs/dialogs")).filter((f) => f === "QuestDialog.prefab").length === 1);

  //#endregion

  if (failures === 0) {
    console.log("\nPASS：任务两窗的 prefab（结构 / 接线 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
