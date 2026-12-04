#!/usr/bin/env node
/**
 * 「队伍 + 公告板」prefab 化单测（#1617 批 4b）
 *
 * A. prefab 结构（两份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 /
 *    每条 Info 恰好一个宿主 / 无 dangling / 契约节点在位 / 第一子节点 = editor_preview /
 *    滚动区三件套（公告板两块）/ 页签摆位 / 底部三键摆位 = layout.footer / 右栏外框与分隔线几何 /
 *    Body 的 @property 全部指向契约里那几个节点
 * B. 接线：Game 两字段 + start 注入 + import、Game.scene 两个 uuid == prefab meta、
 *    两窗都走 prefab 且缺件 console.warn 降级、列表只重建 content、底部三键只切显隐
 * C. 反证：两窗都没有页脚（页脚归属）/ 两窗列表几何互串 / 页签左右顺序 /
 *    底部三键位置不得重合 / 右栏外框不得出现在队伍窗 / 契约键与脚本 uuid 写错拿不到东西
 *
 * 说明：**不锁**配色 / 字号 / 精确像素外观 —— 外观归 prefab（#1359 / #1517 口径）。
 *
 * 用法：node client/tools/test-party-board-prefabs.cjs
 */
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const fs = require("fs");
const path = require("path");
const { previewRemnantErrors , NESTED_SHELL_PREFABS} = require("./lib/prefab-shell-assert.cjs");
/** #1689：按钮是 lib 实例，有效值读 override */
const { buttonPropsOf } = require("./lib/prefab-content.cjs");
const { CONTENT_SAMPLES, contentSampleErrors } = require("./lib/prefab-content.cjs");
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

/** 抠一个对象常量的正文 */
const blockOf = (source, name) => {
  const m = new RegExp(`(?:export )?const ${name}(?:: [\\w.<>\\[\\]| ]+)? = \\{([\\s\\S]*?)\\n\\};`).exec(source);
  if (!m) throw new Error(`configs 里找不到 ${name}`);
  return m[1];
};
const num = (src, re, label) => {
  const m = re.exec(src);
  if (!m) throw new Error(`configs 里读不到 ${label}`);
  return Number(m[1]);
};
/** 从一段源码里抠出 `name: {` 起的字段对象正文（按大括号配对） */
const fieldBody = (source, name) => {
  const m = new RegExp(`\\b${name}: \\{`).exec(source);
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
const contractOf = (source, name) => {
  const m = new RegExp(`export const ${name} = \\{\\n  name: "([^"]+)",\\n  nodes: \\{([\\s\\S]*?)\\n  \\},`).exec(source);
  if (!m) throw new Error(`configs 里找不到 ${name} 契约`);
  return { name: m[1], nodes: Object.fromEntries([...m[2].matchAll(/(\w+): "([^"]+)"/g)].map(([, k, v]) => [k, v])) };
};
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
  const partyDialogSrc = read("assets/ui/components/dialogs/PartyDialog.ts");
  const partyBodySrc = read("assets/ui/components/dialogs/PartyBody.ts");
  const boardDialogSrc = read("assets/ui/components/dialogs/AnnouncementBoardDialog.ts");
  const tokensConfig = read("assets/configs/layout/tokens.ts");
  const sizesConfig = read("assets/configs/layout/sizes.ts");
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");

  //#region A0. 从 configs 读几何

  const partyLayout = blockOf(partyDialogSrc, "layout");
  const boardLayout = blockOf(boardDialogSrc, "layout");
  const partyTabs = fieldBody(partyLayout, "tabs");
  const partySummary = fieldBody(partyLayout, "summary");
  const partyList = fieldBody(partyLayout, "list");
  const partyRow = fieldBody(partyLayout, "row");
  const partyFooter = fieldBody(partyLayout, "footer");
  const boardList = fieldBody(boardLayout, "list");
  const boardDetail = fieldBody(boardLayout, "detail");
  const boardFrame = fieldBody(boardDetail, "frame");
  const boardTitle = fieldBody(boardDetail, "title");
  const boardMeta = fieldBody(boardDetail, "meta");
  const boardDivider = fieldBody(boardDetail, "divider");
  const boardScroll = fieldBody(boardDetail, "scroll");

  const topSize = (block) => {
    const m = /\n  size: new Size\((\d+), (\d+)\),/.exec(block);
    if (!m) throw new Error("configs 里读不到顶层 size");
    return { width: Number(m[1]), height: Number(m[2]) };
  };
  const geo = (block, label) => {
    const pos = /position: new Vec2\((-?\d+), (-?\d+)\)/.exec(block);
    const size = /size: new Size\((\d+), (\d+)\)/.exec(block);
    if (!pos || !size) throw new Error(`configs 里读不到 ${label} 的 position / size`);
    return { x: Number(pos[1]), y: Number(pos[2]), width: Number(size[1]), height: Number(size[2]) };
  };

  const PARTY = topSize(partyLayout);
  const BOARD = topSize(boardLayout);
  const PARTY_LIST = geo(partyList, "partyDialog.list");
  const PARTY_SUMMARY = geo(partySummary, "partyDialog.summary");
  const BOARD_LIST = geo(boardList, "announcementBoardDialog.list");
  const BOARD_FRAME = geo(boardFrame, "announcementBoardDialog.detail.frame");
  const BOARD_TITLE = geo(boardTitle, "announcementBoardDialog.detail.title");
  const BOARD_META = geo(boardMeta, "announcementBoardDialog.detail.meta");
  const BOARD_SCROLL = geo(boardScroll, "announcementBoardDialog.detail.scroll");

  const PARTY_TAB = {
    y: num(partyTabs, /\n    y: (-?\d+),/, "party.tabs.y"),
    width: num(partyTabs, /size: new Size\((\d+), \d+\)/, "party.tabs.width"),
    height: num(partyTabs, /size: new Size\(\d+, (\d+)\)/, "party.tabs.height"),
    fontSize: num(partyTabs, /fontSize: T\.fontSize\.f(\d+)/, "party.tabs.fontSize"),
  };
  const tabColumns = /columns: \[(-?\d+), (-?\d+)\]/.exec(partyTabs);
  if (!tabColumns) throw new Error("configs 里读不到 party.tabs.columns");
  const PARTY_TAB_COLUMNS = [Number(tabColumns[1]), Number(tabColumns[2])];

  const PARTY_ROW = {
    width: num(partyRow, /size: new Size\((\d+), \d+\)/, "party.row.width"),
    height: num(partyRow, /size: new Size\(\d+, (\d+)\)/, "party.row.height"),
  };
  const SCROLL_GAP = 3;
  const BOARD_ITEM_GAP = num(tokensConfig, /sp3: (\d+),/, "spacing.sp3");
  const BOARD_ITEM = {
    width: num(boardList, /itemSize: new Size\((\d+), \d+\)/, "board.item.width"),
    height: num(boardList, /itemSize: new Size\(\d+, (\d+)\)/, "board.item.height"),
  };
  const BOARD_DIVIDER = {
    y: num(boardDivider, /\by: (-?\d+),/, "board.divider.y"),
    /** 稿 10：分隔线几乎顶满外框内侧（`.br` 1px 边 → 内容宽 = 外框 − 2），不再按 padDialog 内缩 */
    width: BOARD_FRAME.width - 2,
  };
  const SMALL_BUTTON = {
    width: num(sizesConfig, /smallButtonSize: new Size\(([\d.]+), \d+\)/, "sizes.smallButtonSize.width"),
    height: num(sizesConfig, /smallButtonSize: new Size\([\d.]+, ([\d.]+)\)/, "sizes.smallButtonSize.height"),
  };
  /** 底部三键的摆位（`layout.footer` 里的三个 Vec2） */
  const footPoint = (key) => {
    const m = new RegExp(`${key}: new Vec2\\((-?\\d+), (-?\\d+)\\)`).exec(partyFooter);
    if (!m) throw new Error(`configs 里读不到 footer.${key}`);
    return { x: Number(m[1]), y: Number(m[2]) };
  };
  const PARTY_FOOT = { invite: footPoint("invite"), leave: footPoint("leave"), disband: footPoint("disband") };

  const TYPES = {
    tabItem: compressUuid(JSON.parse(read("assets/ui/components/dialogs/TabItem.ts.meta")).uuid),
    toneButton: compressUuid(JSON.parse(read("assets/ui/components/common/ToneButton.ts.meta")).uuid),
    glassPanel: compressUuid(JSON.parse(read("assets/ui/components/common/GlassPanel.ts.meta")).uuid),
    fillRect: compressUuid(JSON.parse(read("assets/ui/components/common/FillRect.ts.meta")).uuid),
    vectorPlate: compressUuid(JSON.parse(read("assets/ui/components/common/VectorPlate.ts.meta")).uuid),
  };

  //#endregion

  //#region A. prefab 结构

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

    const rootChildren = childrenOf(root);
    check("没有 editor_preview（#1689 只留真实静态件）", !byName("editor_preview"));
    check("根下有真实静态件（不是空 prefab）", rootChildren.length > 0, `${rootChildren.length}`);
    // 外壳由运行时 createDialog 建；两窗都没有页脚
    const remnantErrs = previewRemnantErrors(objs, { label: contract.name, allowShell: NESTED_SHELL_PREFABS.includes(contract.name) });
    check("无预览块 / 无外壳实例 / 无页脚", remnantErrs.length === 0, remnantErrs.join("；"));
    // 队伍窗滚动框里那枚成员行 = `lib/ListRow.prefab` 嵌套实例（#1689）
    const rowSpec = CONTENT_SAMPLES.find((spec) => spec.prefab === `${contract.name}.prefab`);
    if (rowSpec) {
      const rowErrs = contentSampleErrors(objs, rowSpec);
      check("样板行是 ListRow.prefab 实例且文案 / 几何走属性传递", rowErrs.length === 0, rowErrs.join("；"));
    } else {
      // 公告板还没有条目 prefab（#1689 登记待办）：滚动框必须留空
      const content = byName(contract.nodes.listContent);
      check(`公告板列表 content 留空（条目 prefab 待建）`, (content?._children ?? []).length === 0, `实际 ${(content?._children ?? []).length} 个子节点`);
    }
    // 页脚自 #1673 起整体退役；底部三键（footInvite / footLeave / footDisband）是本体动作键，与页脚无关
    check("没有实体页脚节点（两窗 layout 都不带 footTexts）", !byName(`${contract.name}_foot`));
    check("外壳实例上没有 Foot* override（#1673）", !/Foot/.test(JSON.stringify(objs)), "prefab 里还能搜到 Foot = 页脚回潮");

    for (const [field, nodeName] of Object.entries(contract.nodes)) {
      check(`契约节点 ${field} = ${nodeName} 在位`, !!byName(nodeName), "prefab 改层级 / 改名要同步 configs");
    }

    return { ...p, meta, root };
  };

  const checkScroll = (p, scrollName, contentName, width, height, gap, pad = 0) => {
    const { objs, byName, compsOf, compOf } = p;
    const scroll = byName(scrollName);
    const content = byName(contentName);
    check(`滚动视口 ${scrollName} 几何`, p.sizeOf(scroll)?.width === width && p.sizeOf(scroll)?.height === height, `${p.sizeOf(scroll)?.width}×${p.sizeOf(scroll)?.height}`);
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
    check("内容容器行距 = 期望值", layout?._spacingY === gap, `${layout?._spacingY}`);
  };

  const checkBody = (p, scriptUuid, expected) => {
    const { objs, root } = p;
    const type = compressUuid(scriptUuid);
    const body = (root._components ?? []).map((r) => objs[r.__id__]).find((c) => c && c.__type__ === type);
    check(`根上挂 ${expected.label}（脚本 uuid = .ts.meta）`, !!body);
    if (!body) return;
    const nodeNameOf = (ref) => {
      const target = ref && objs[ref.__id__];
      if (!target) return "";
      if (target.__type__ === "cc.Node") return target._name;
      return target.node ? objs[target.node.__id__]?._name : "";
    };
    // #1676：文字类 @property 改成 `<name>Node: Node`（Label 在 TextLabel.prefab 里），
    // 契约键仍是逻辑名 —— 取字段时先试 `<name>Node`，没有再退回原名
    const fieldOf = (f) => (`${f}Node` in body ? `${f}Node` : f);
    for (const [field, nodeName] of Object.entries(expected.nodes)) {
      const got = nodeNameOf(body[fieldOf(field)]);
      check(`Body.${field} 指向 ${nodeName}`, got === nodeName, `实际是 ${got}`);
    }
  };

  // A1. PartyDialog
  const partyContract = contractOf(partyBodySrc, "partyDialogPrefab");
  const partyPrefab = checkStructure(partyContract);
  check("根尺寸 = layout.size（600×540）", partyPrefab.sizeOf(partyPrefab.root)?.width === PARTY.width && partyPrefab.sizeOf(partyPrefab.root)?.height === PARTY.height);
  check("契约 name = prefab 文件名", partyContract.name === "PartyDialog");
  checkScroll(partyPrefab, partyContract.nodes.list, partyContract.nodes.content, PARTY_LIST.width, PARTY_LIST.height, SCROLL_GAP);
  check(
    "列表视口位置 = layout.list.position",
    partyPrefab.byName(partyContract.nodes.list)?._lpos.x === PARTY_LIST.x && partyPrefab.byName(partyContract.nodes.list)?._lpos.y === PARTY_LIST.y,
  );

  // 页签（#1681）：两颗页签现在是「一枚 `TabBar.prefab` 嵌套实例」里的 Tab0/Tab1
  const partyTabsResult = tabBarErrors(partyPrefab, {
    name: partyContract.nodes.tabBar,
    x: 0,
    y: PARTY_TAB.y,
    itemWidth: PARTY_TAB.width,
    itemHeight: PARTY_TAB.height,
    gap: PARTY_TAB_COLUMNS[1] - PARTY_TAB_COLUMNS[0] - PARTY_TAB.width,
    fontSize: PARTY_TAB.fontSize,
  });
  check("队伍窗页签 = 一枚 TabBar.prefab 实例（摆位 / 条级几何 = layout.tabs）", partyTabsResult.ok, partyTabsResult.errors.join("；"));

  check(
    "顶部小结是实体 Label 且位置 = layout.summary",
    !!partyPrefab.compOf(partyPrefab.byName(partyContract.nodes.summary), "cc.Label") &&
      partyPrefab.byName(partyContract.nodes.summary)?._lpos.x === PARTY_SUMMARY.x &&
      partyPrefab.byName(partyContract.nodes.summary)?._lpos.y === PARTY_SUMMARY.y,
  );

  // 底部三键：ToneButton + 摆位 = layout.footer + 尺寸 = sizes.smallButtonSize
  for (const [field, point] of Object.entries(PARTY_FOOT)) {
    const fieldName = `foot${field[0].toUpperCase()}${field.slice(1)}`;
    const nodeName = partyContract.nodes[fieldName];
    const node = partyPrefab.byName(nodeName);
    const btn = buttonPropsOf(partyPrefab.objs, node);
    check(`底部键 ${nodeName} 在位`, !!node);
    check(`底部键 ${nodeName} 是 lib/ToneButton.prefab 实例（#1689）`, btn.isInstance);
    check(`底部键 ${nodeName} 摆位 = layout.footer.${field}`, btn.pos?.x === point.x && btn.pos?.y === point.y, `(${btn.pos?.x},${btn.pos?.y})`);
    check(`底部键 ${nodeName} 尺寸 = sizes.smallButtonSize`, Math.abs(btn.size?.w - SMALL_BUTTON.width) < 0.01 && Math.abs(btn.size?.h - SMALL_BUTTON.height) < 0.01, `${btn.size?.w}×${btn.size?.h}`);
  }

  checkBody(partyPrefab, JSON.parse(read("assets/ui/components/dialogs/PartyBody.ts.meta")).uuid, {
    label: "PartyBody",
    nodes: {
      tabBar: partyContract.nodes.tabBar,
      summary: partyContract.nodes.summary,
      scroll: partyContract.nodes.list,
      content: partyContract.nodes.content,
      footInviteNode: partyContract.nodes.footInvite,
      footLeaveNode: partyContract.nodes.footLeave,
      footDisbandNode: partyContract.nodes.footDisband,
    },
  });

  // A2. AnnouncementBoardDialog
  const boardContract = contractOf(read("assets/ui/components/dialogs/AnnouncementBoardBody.ts"), "announcementBoardDialogPrefab");
  const boardPrefab = checkStructure(boardContract);
  check("根尺寸 = layout.size（720×500）", boardPrefab.sizeOf(boardPrefab.root)?.width === BOARD.width && boardPrefab.sizeOf(boardPrefab.root)?.height === BOARD.height);
  check("契约 name = prefab 文件名", boardContract.name === "AnnouncementBoardDialog");
  checkScroll(boardPrefab, boardContract.nodes.list, boardContract.nodes.listContent, BOARD_LIST.width, BOARD_LIST.height, BOARD_ITEM_GAP);
  checkScroll(boardPrefab, boardContract.nodes.bodyScroll, boardContract.nodes.bodyContent, BOARD_SCROLL.width, BOARD_SCROLL.height, SCROLL_GAP);
  check(
    "左列表位置 = layout.list.position",
    boardPrefab.byName(boardContract.nodes.list)?._lpos.x === BOARD_LIST.x && boardPrefab.byName(boardContract.nodes.list)?._lpos.y === BOARD_LIST.y,
  );
  check(
    "正文视口位置 = layout.detail.scroll.position",
    boardPrefab.byName(boardContract.nodes.bodyScroll)?._lpos.x === BOARD_SCROLL.x && boardPrefab.byName(boardContract.nodes.bodyScroll)?._lpos.y === BOARD_SCROLL.y,
  );

  // 右栏外框（lib/GlassPanel 实例）+ 标题 / 元信息 / 分隔线（lib/Divider 实例）
  const frame = boardPrefab.byName("announcement_detail_frame");
  check("右栏外框是 lib/GlassPanel.prefab 实例", isInstanceOf(boardPrefab.objs, frame, "GlassPanel"));
  const frameGeo = geometry(boardPrefab.objs, frame);
  check(
    "右栏外框几何 override = layout.detail.frame",
    frameGeo.width === BOARD_FRAME.width &&
      frameGeo.height === BOARD_FRAME.height &&
      frameGeo.x === BOARD_FRAME.x &&
      frameGeo.y === BOARD_FRAME.y,
    `(${frameGeo.x},${frameGeo.y}) ${frameGeo.width}×${frameGeo.height}`,
  );
  for (const [nodeName, expect] of [
    [boardContract.nodes.detailTitle, BOARD_TITLE],
    [boardContract.nodes.detailMeta, BOARD_META],
  ]) {
    const node = boardPrefab.byName(nodeName);
    check(`${nodeName} 是实体 Label`, !!boardPrefab.compOf(node, "cc.Label"));
    check(`${nodeName} 位置 = layout（${expect.x},${expect.y}）`, node?._lpos.x === expect.x && node?._lpos.y === expect.y, `(${node?._lpos.x},${node?._lpos.y})`);
  }
  const divider = boardPrefab.byName("announcement_detail_title_divider");
  check("标题下分隔线是 lib/Divider.prefab 实例", isInstanceOf(boardPrefab.objs, divider, "Divider"));
  const dividerGeo = geometry(boardPrefab.objs, divider);
  check(`分隔线 y override = layout.detail.divider.y（${BOARD_DIVIDER.y}）`, dividerGeo.y === BOARD_DIVIDER.y, `${dividerGeo.y}`);
  check(`分隔线宽 override = 外框宽 - 2×padDialog（${BOARD_DIVIDER.width}）`, dividerGeo.width === BOARD_DIVIDER.width, `${dividerGeo.width}`);

  checkBody(boardPrefab, JSON.parse(read("assets/ui/components/dialogs/AnnouncementBoardBody.ts.meta")).uuid, {
    label: "AnnouncementBoardBody",
    nodes: {
      list: boardContract.nodes.list,
      listContent: boardContract.nodes.listContent,
      detailTitle: boardContract.nodes.detailTitle,
      detailMeta: boardContract.nodes.detailMeta,
      bodyScroll: boardContract.nodes.bodyScroll,
      bodyContent: boardContract.nodes.bodyContent,
    },
  });

  //#endregion

  //#region B. 接线

  console.log("\n— B. 接线 —");
  for (const field of ["partyDialogPrefab", "announcementBoardDialogPrefab"]) {
    check(`Game 有 ${field} @property`, new RegExp(`@property\\(\\{ type: Prefab \\}\\)\\s*\\n\\s*${field}`).test(game));
  }
  check("Game import PartyBody", /import PartyBody from "\.\/components\/dialogs\/PartyBody"/.test(game));
  check("Game import AnnouncementBoardBody", /import AnnouncementBoardBody from "\.\/components\/dialogs\/AnnouncementBoardBody"/.test(game));
  check("Game start 注入队伍窗 prefab", /PartyBody\.setPrefab\(this\.partyDialogPrefab\)/.test(game));
  check("Game start 注入公告板 prefab", /AnnouncementBoardBody\.setPrefab\(this\.announcementBoardDialogPrefab\)/.test(game));

  for (const [name, source] of Object.entries({
    PartyBody: read("assets/ui/components/dialogs/PartyBody.ts"),
    AnnouncementBoardBody: read("assets/ui/components/dialogs/AnnouncementBoardBody.ts"),
  })) {
    check(`${name}: 有 setPrefab / getPrefab`, /static setPrefab\(/.test(source) && /static getPrefab\(/.test(source));
    check(`${name}: 有 isComplete 自检`, /public isComplete\(\): boolean/.test(source));
    check(`${name}: Body 里不再有预览块引用（#1689）`, !/editorPreview/.test(source));
    check(`${name}: onLoad 补全局默认字体`, /applyDefaultFont/.test(source));
  }
  check("PartyBody: onLoad 拦滚动区穿透", /blockClickThrough\(this\.scroll\)/.test(read("assets/ui/components/dialogs/PartyBody.ts")));
  check("PartyBody: 有 tabOf / setSummary / setFooterVisible", /public tabOf\(tab: PartyTab\)/.test(read("assets/ui/components/dialogs/PartyBody.ts")));
  check(
    "PartyBody: setFooterVisible 按在队 / 队长切显隐（位置不动）",
    /public setFooterVisible\(inParty: boolean, leader: boolean\): void/.test(read("assets/ui/components/dialogs/PartyBody.ts")) &&
      /this\.footLeave\.node\.active = inParty/.test(read("assets/ui/components/dialogs/PartyBody.ts")) &&
      /this\.footDisband\.node\.active = inParty && leader/.test(read("assets/ui/components/dialogs/PartyBody.ts")),
  );
  check("AnnouncementBoardBody: onLoad 拦两块滚动区穿透", /blockClickThrough\(this\.list\)/.test(read("assets/ui/components/dialogs/AnnouncementBoardBody.ts")) && /blockClickThrough\(this\.bodyScroll\)/.test(read("assets/ui/components/dialogs/AnnouncementBoardBody.ts")));
  check("AnnouncementBoardBody: 有 setDetail", /public setDetail\(/.test(read("assets/ui/components/dialogs/AnnouncementBoardBody.ts")));

  const partySource = read("assets/ui/components/dialogs/PartyDialog.ts");
  check("队伍窗取 prefab 走 PartyBody.getPrefab()", /PartyBody\.getPrefab\(\)/.test(partySource));
  check("队伍窗实例化 prefab 并降级", /instantiate\(prefab\)/.test(partySource) && /console\.warn\(/.test(partySource) && /if \(!this\.mountPrefab\(\)\)/.test(partySource));
  check("队伍窗页签走 TabBar.setup + Body.tabOf（旧路径仍留 createTabStrip）", /tabBar\.setup\(\{/.test(partySource) && /view\.tabOf\(tab\)/.test(partySource) && /const item = view\.tabOf\(tab\)/.test(partySource));
  check("队伍窗底部三键走 ToneButton.onTap", /view\.footInvite\?\.onTap\(/.test(partySource) && /view\.footLeave\?\.onTap\(/.test(partySource) && /view\.footDisband\?\.onTap\(/.test(partySource));
  check("队伍窗 footer 在 prefab 路径只切显隐", /this\.view\.setFooterVisible\(inParty, inParty && PartyStore\.isLeader\(\)\)/.test(partySource));
  check("队伍窗保留旧 createTabStrip / paintFooter 重建（legacy 路径）", /createTabStrip\(dialog/.test(partySource) && /footer\.addChild\(this\.createAction\("party_footer_invite"/.test(partySource));
  check("队伍窗 render 只重建 content", /clearChildren\(this\.view\.content!\)/.test(partySource));

  const boardSource = read("assets/ui/components/dialogs/AnnouncementBoardDialog.ts");
  check("公告板取 prefab 走 AnnouncementBoardBody.getPrefab()", /AnnouncementBoardBody\.getPrefab\(\)/.test(boardSource));
  check("公告板实例化 prefab、缺件 fail fast（#1857 批 2）", /instantiate\(prefab\)/.test(boardSource) && /throw new Error\([\s\S]*fail fast/.test(boardSource) && !/buildLegacy\(/.test(boardSource));
  check("公告板不再有 buildLegacy（fail fast）", !/private buildLegacy\(/.test(boardSource));
  check("公告板引用全部来自 Body（不再按名字取节点）", /this\.listContent = view\.listContent;/.test(boardSource) && /this\.bodyContent = view\.bodyContent;/.test(boardSource));

  for (const [field, prefabName] of [
    ["partyDialogPrefab", "PartyDialog"],
    ["announcementBoardDialogPrefab", "AnnouncementBoardDialog"],
  ]) {
    const uuid = JSON.parse(read(`assets/ui/prefabs/dialogs/${prefabName}.prefab.meta`)).uuid;
    check(`Game.scene 绑定 ${field} = ${prefabName}.prefab`, new RegExp(`"${field}": \\{\\s*\\n\\s*"__uuid__": "${uuid}"`).test(gameScene), "场景没绑 / uuid 与 meta 不一致");
  }

  //#endregion

  //#region C. 反证

  console.log("\n— C. 反证 —");
  const partyObjs = JSON.parse(read("assets/ui/prefabs/dialogs/PartyDialog.prefab"));

  // 预览内容块是引用：拿掉行上的一条 nameText override 必须被 contentInstanceErrors 检出（#1667）
  const previewRowSpec = CONTENT_SAMPLES.find((spec) => spec.prefab === "PartyDialog.prefab");
  const brokenRow = JSON.parse(JSON.stringify(partyObjs));
  for (const inst of brokenRow.filter((o) => o?.__type__ === "cc.PrefabInstance")) {
    const ref = inst.propertyOverrides.find((r) => brokenRow[r.__id__].propertyPath.join(".") === "nameText");
    if (!ref) continue;
    inst.propertyOverrides.splice(inst.propertyOverrides.indexOf(ref), 1);
    break;
  }
  check("反证：行少了 nameText override 必须被检出", contentSampleErrors(brokenRow, previewRowSpec).length > 0);
  const boardObjs = JSON.parse(read("assets/ui/prefabs/dialogs/AnnouncementBoardDialog.prefab"));
  // 嵌套实例的占位节点没有 `_name`（名字来自目标 prefab），别让它变成 undefined（#1662）
  const namesOf = (objs) => objs.filter((o) => o.__type__ === "cc.Node" && typeof o._name === "string").map((o) => o._name);

  check("反证：不存在的节点名拿不到", !namesOf(partyObjs).includes("不存在的节点名"));
  check("反证：不存在的脚本 uuid 判不出", !partyObjs.some((o) => o.__type__ === compressUuid("00000000-0000-0000-0000-000000000000")));
  check("反证：契约键写错拿不到", !("nonexistent" in partyContract.nodes) && !("nonexistent" in boardContract.nodes));
  check(
    "反证：两窗列表几何互串必须被检出（556×360 vs 280×388）",
    PARTY_LIST.width !== BOARD_LIST.width &&
      PARTY_LIST.height !== BOARD_LIST.height &&
      !namesOf(boardObjs).includes(partyContract.nodes.list) &&
      !namesOf(partyObjs).includes(boardContract.nodes.list),
  );
  // 页签顺序现在归 `TabBar.prefab` 的槽位下标（弹窗只决定前 N 颗显示）：
  // 反证改成「槽位 x 单调递增」+「configs 的 columns 也递增」两侧都成立
  const tabBarObjs = JSON.parse(read("assets/ui/prefabs/lib/TabBar.prefab"));
  const slotXs = [0, 1].map((i) => {
    const stub = tabBarObjs.find((o) => o.__type__ === "cc.Node" && o._name === `Tab${i}`);
    const info = tabBarObjs[stub._prefab.__id__];
    const lpos = tabBarObjs[info.instance.__id__].propertyOverrides
      .map((r) => tabBarObjs[r.__id__])
      .find((o) => JSON.stringify(o.propertyPath) === JSON.stringify(["_lpos"]));
    return lpos.value.x;
  });
  check(
    "反证：页签顺序反了必须失败（槽位 x 递增 + configs.columns 递增，成员在左 / 邀请在右）",
    PARTY_TAB_COLUMNS[0] < PARTY_TAB_COLUMNS[1] && slotXs[0] < slotXs[1],
    `槽位 x = ${slotXs.join(",")}`,
  );
  check(
    "反证：底部三键位置互不重合（-150 / 0 / 150）",
    PARTY_FOOT.invite.x !== PARTY_FOOT.leave.x && PARTY_FOOT.leave.x !== PARTY_FOOT.disband.x && PARTY_FOOT.invite.x < PARTY_FOOT.disband.x,
  );
  check(
    "反证：右栏外框只在公告板里（队伍窗没有）",
    namesOf(boardObjs).includes("announcement_detail_frame") && !namesOf(partyObjs).includes("announcement_detail_frame"),
  );
  /** 旧实现按 roleId 建的行名（`party_member_<roleId>` / `party_candidate_<roleId>` / 行内键） */
  const runtimeRowNames = namesOf(partyObjs).filter(
    (n) =>
      n.startsWith("party_member_") ||
      n.startsWith("party_candidate_") ||
      n.startsWith("party_accept_") ||
      n.startsWith("party_decline_") ||
      n.startsWith("party_kick_") ||
      n.startsWith("party_transfer_"),
  );
  check(
    "反证：公告条目 / 成员行名不进 prefab（数据驱动，运行时按接口数据建）",
    runtimeRowNames.every((n) => n === partyContract.nodes.list || n === partyContract.nodes.content) &&
      !namesOf(boardObjs).some((n) => /^announcement_list_item_\d+$/.test(n)),
    runtimeRowNames.filter((n) => n !== partyContract.nodes.list && n !== partyContract.nodes.content).join(","),
  );
  check("反证：错 uuid 的 meta 与场景对不上", "00000000-0000-0000-0000-000000000000" !== JSON.parse(read("assets/ui/prefabs/dialogs/PartyDialog.prefab.meta")).uuid);

  //#endregion

  if (failures === 0) {
    console.log("\nPASS：队伍 + 公告板的 prefab（结构 / 接线 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
