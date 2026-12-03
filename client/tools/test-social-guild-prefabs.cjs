#!/usr/bin/env node
/**
 * 「社交窗 + 帮会页」prefab 化单测（#1620 批 4c）
 *
 * A. prefab 结构（两份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 /
 *    每条 Info 恰好一个宿主 / 无 dangling / 契约节点在位 / 页签条摆位 = layout / 五块页容器只亮一块 /
 *    九块滚动区三件套（社交六 + 帮会三）/ 输入槽只给槽位（不带 EditBox）/
 *    帮会两形态互斥 / 底部退出·解散同点 / Body 的 @property 全部指向契约节点
 * B. 接线：Game 两字段 + start 注入 + import、Game.scene 两个 uuid == prefab meta、
 *    两处都走 prefab 且缺件 console.warn 降级、页签走 TabBar.setup、切页只切 active、
 *    列表只重建 content、canManage / canDisband 走显隐
 * C. 反证：两窗都没有页脚（页脚归属）/ 页签顺序 / 两页同时 active /
 *    把 EditBox 烘进 prefab / 契约键与脚本 uuid 写错拿不到东西
 *
 * 说明：**不锁**配色 / 字号 / 精确像素外观 —— 外观归 prefab（#1359 / #1517 口径）。
 *
 * 用法：node client/tools/test-social-guild-prefabs.cjs
 */
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const fs = require("fs");
const path = require("path");
const { previewRemnantErrors , NESTED_SHELL_PREFABS} = require("./lib/prefab-shell-assert.cjs");
const { tabBarErrors } = require("./lib/tab-bar-assert.cjs");
/** #1689：按钮是 lib 实例，有效值读 override */
const { buttonPropsOf } = require("./lib/prefab-content.cjs");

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
  const socialConfig = read("assets/configs/layout/dialogs/social.ts");
  const tokensConfig = read("assets/configs/layout/tokens.ts");
  const sizesConfig = read("assets/configs/layout/sizes.ts");
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");

  //#region A0. 从 configs 读几何

  const socialLayout = blockOf(socialConfig, "socialDialogLayout");
  const guildLayout = blockOf(socialConfig, "guildDialogLayout");
  const socialTabs = fieldBody(socialLayout, "tabs");
  const socialFriends = fieldBody(socialLayout, "friends");
  const socialEnemies = fieldBody(socialLayout, "enemies");
  const socialNearby = fieldBody(socialLayout, "nearby");
  const socialBlocks = fieldBody(socialLayout, "blocks");
  const socialAddRow = fieldBody(socialLayout, "addRow");
  const guildGuest = fieldBody(guildLayout, "guest");
  const guildMember = fieldBody(guildLayout, "member");

  const topSize = (block) => {
    const m = /\n  size: new Size\((\d+), (\d+)\),/.exec(block);
    if (!m) throw new Error("configs 里读不到顶层 size");
    return { width: Number(m[1]), height: Number(m[2]) };
  };
  const geo = (block, label) => {
    const pos = /position: new Vec2\((-?\d+), (-?\d+)\)/.exec(block);
    if (!pos) throw new Error(`configs 里读不到 ${label} 的 position`);
    // 尺寸可缺（按钮只给 position，尺寸走 sizes 档）；输入行的尺寸写的是 `new Vec2`，两种都认
    const size = /size: new (?:Size|Vec2)\(([\d.]+), ([\d.]+)\)/.exec(block);
    return { x: Number(pos[1]), y: Number(pos[2]), width: size ? Number(size[1]) : null, height: size ? Number(size[2]) : null };
  };

  const SOCIAL = topSize(socialLayout);
  const GUILD_ROOT = SOCIAL; // GuildPanel 的根尺寸取社交窗尺寸（弹窗坐标原样可用）
  const TAB = {
    y: num(socialTabs, /\n    y: (-?\d+),/, "social.tabs.y"),
    width: num(socialTabs, /size: new Size\((\d+), \d+\)/, "social.tabs.width"),
    height: num(socialTabs, /size: new Size\(\d+, (\d+)\)/, "social.tabs.height"),
    fontSize: num(socialTabs, /fontSize: T\.fontSize\.f(\d+)/, "social.tabs.fontSize"),
  };
  const tabColumnsMatch = /columns: \[(-?\d+), (-?\d+), (-?\d+), (-?\d+), (-?\d+)\]/.exec(socialTabs);
  if (!tabColumnsMatch) throw new Error("configs 里读不到 social.tabs.columns");
  const TAB_COLUMNS = tabColumnsMatch.slice(1, 6).map(Number);

  const FRIENDS = {
    incomingTitle: geo(fieldBody(socialFriends, "incomingTitle"), "social.friends.incomingTitle"),
    incoming: geo(fieldBody(socialFriends, "incomingList"), "social.friends.incomingList"),
    friendTitle: geo(fieldBody(socialFriends, "listTitle"), "social.friends.listTitle"),
    friend: geo(fieldBody(socialFriends, "list"), "social.friends.list"),
    outgoingTitle: geo(fieldBody(socialFriends, "outgoingTitle"), "social.friends.outgoingTitle"),
    outgoing: geo(fieldBody(socialFriends, "outgoingList"), "social.friends.outgoingList"),
  };
  const ENEMY = { title: geo(fieldBody(socialEnemies, "title"), "social.enemies.title"), list: geo(fieldBody(socialEnemies, "list"), "social.enemies.list") };
  const NEARBY = { title: geo(fieldBody(socialNearby, "hint"), "social.nearby.hint"), list: geo(fieldBody(socialNearby, "list"), "social.nearby.list") };
  const BLOCK = { title: geo(fieldBody(socialBlocks, "title"), "social.blocks.title"), list: geo(fieldBody(socialBlocks, "list"), "social.blocks.list") };
  const ADD = {
    input: geo(fieldBody(socialAddRow, "input"), "social.addRow.input"),
    buttonX: num(fieldBody(socialAddRow, "button"), /position: new Vec2\((-?\d+), -?\d+\)/, "social.addRow.button.x"),
  };

  const GUEST = {
    hint: geo(fieldBody(guildGuest, "hint"), "guild.guest.hint"),
    nameInput: geo(fieldBody(guildGuest, "nameInput"), "guild.guest.nameInput"),
    create: geo(fieldBody(guildGuest, "createButton"), "guild.guest.createButton"),
    listTitle: geo(fieldBody(guildGuest, "listTitle"), "guild.guest.listTitle"),
    list: geo(fieldBody(guildGuest, "list"), "guild.guest.list"),
  };
  const MEMBER = {
    name: geo(fieldBody(guildMember, "header"), "guild.member.header"),
    summary: geo(fieldBody(guildMember, "summary"), "guild.member.summary"),
    notice: geo(fieldBody(guildMember, "notice"), "guild.member.notice"),
    noticeInput: geo(fieldBody(guildMember, "noticeInput"), "guild.member.noticeInput"),
    save: geo(fieldBody(guildMember, "saveButton"), "guild.member.saveButton"),
    memberTitle: geo(fieldBody(guildMember, "memberTitle"), "guild.member.memberTitle"),
    memberList: geo(fieldBody(guildMember, "memberList"), "guild.member.memberList"),
    applicantTitle: geo(fieldBody(guildMember, "applicantTitle"), "guild.member.applicantTitle"),
    applicantList: geo(fieldBody(guildMember, "applicantList"), "guild.member.applicantList"),
  };
  const SINGLE_BUTTON = (() => {
    const m = /singleButtonPosition: new Vec2\((-?\d+), (-?\d+)\)/.exec(guildMember);
    if (!m) throw new Error("configs 里读不到 guild.member.singleButtonPosition");
    return { x: Number(m[1]), y: Number(m[2]) };
  })();

  const SMALL_BUTTON = {
    width: num(sizesConfig, /smallButtonSize: new Size\(([\d.]+), \d+\)/, "sizes.smallButtonSize.width"),
    height: num(sizesConfig, /smallButtonSize: new Size\([\d.]+, ([\d.]+)\)/, "sizes.smallButtonSize.height"),
  };
  const MIDDLE_BUTTON = {
    width: num(sizesConfig, /middleButtonSize: new Size\(([\d.]+), \d+\)/, "sizes.middleButtonSize.width"),
    height: num(sizesConfig, /middleButtonSize: new Size\([\d.]+, ([\d.]+)\)/, "sizes.middleButtonSize.height"),
  };
  /** 帮会页脚键（稿 13 `.panel-foot .btn` 100×36）——与中档键不是同尺寸，单独读 */
  const FOOT_BUTTON = {
    width: num(guildMember, /singleButtonSize: new Size\(([\d.]+), \d+\)/, "guild.member.singleButtonSize.width"),
    height: num(guildMember, /singleButtonSize: new Size\([\d.]+, ([\d.]+)\)/, "guild.member.singleButtonSize.height"),
  };
  /** 滚动区行距 = createScrollView 缺省（`ui-parts.ts` 的 spacing 形参缺省值） */
  const SCROLL_GAP = 3;

  const TYPES = {
    tabItem: compressUuid(JSON.parse(read("assets/ui/components/dialogs/TabItem.ts.meta")).uuid),
    toneButton: compressUuid(JSON.parse(read("assets/ui/components/common/ToneButton.ts.meta")).uuid),
    fillRect: compressUuid(JSON.parse(read("assets/ui/components/common/FillRect.ts.meta")).uuid),
    vectorPlate: compressUuid(JSON.parse(read("assets/ui/components/common/VectorPlate.ts.meta")).uuid),
    roundRect: compressUuid(JSON.parse(read("assets/ui/components/common/RoundRect.ts.meta")).uuid),
  };

  //#endregion

  //#region A. prefab 结构

  const checkStructure = (contract, expectPreview) => {
    console.log(`\n— A. ${contract.name} 结构 —`);
    const p = loadPrefab(contract.name);
    const { objs, nodes, byName, childrenOf } = p;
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

    // 形态（#1689）：两窗都只留真实静态件 —— 内嵌页本来就没有外壳，主窗的外壳由运行时 createDialog 建
    const rootChildren = childrenOf(root);
    check("没有 editor_preview（#1689 只留真实静态件）", !byName("editor_preview"));
    check("根下有真实静态件（不是空 prefab）", rootChildren.length > 0, `${rootChildren.length}`);
    const remnantErrs = previewRemnantErrors(objs, { label: contract.name, allowShell: NESTED_SHELL_PREFABS.includes(contract.name) });
    check("无预览块 / 无外壳实例 / 无页脚", remnantErrs.length === 0, remnantErrs.join("；"));

    // 两窗都没有页脚（layout 都不带 foot / footTexts；#1673 起这个概念整体退役了）
    check("没有实体页脚节点（两窗 layout 都不带 footTexts）", !byName(`${contract.name}_foot`));
    check("外壳实例上没有 Foot* override（#1673）", !/Foot/.test(JSON.stringify(objs)), "prefab 里还能搜到 Foot = 页脚回潮");
    check("没有烘进 prefab 的 EditBox（输入框只给槽位）", !objs.some((o) => o.__type__ === "cc.EditBox"));

    for (const [field, nodeName] of Object.entries(contract.nodes)) {
      check(`契约节点 ${field} = ${nodeName} 在位`, !!byName(nodeName), "prefab 改层级 / 改名要同步 configs");
    }

    return p;
  };

  const checkScroll = (p, scrollName, contentName, geo, gap = SCROLL_GAP) => {
    const { objs, byName, compsOf, compOf } = p;
    const scroll = byName(scrollName);
    const content = byName(contentName);
    check(`滚动视口 ${scrollName} 几何`, p.sizeOf(scroll)?.width === geo.width && p.sizeOf(scroll)?.height === geo.height, `${p.sizeOf(scroll)?.width}×${p.sizeOf(scroll)?.height}`);
    check(`滚动视口 ${scrollName} 摆位 = layout（${geo.x},${geo.y}）`, scroll?._lpos.x === geo.x && scroll?._lpos.y === geo.y, `(${scroll?._lpos.x},${scroll?._lpos.y})`);
    check(`滚动视口 ${scrollName} 有 Mask（裁剪溢出内容）`, compsOf(scroll).some((c) => c.__type__ === "cc.Mask"));
    const scrollView = compOf(scroll, "cc.ScrollView");
    check(`滚动视口 ${scrollName} 有 ScrollView`, !!scrollView);
    check("ScrollView 只纵向滚动", scrollView?.horizontal === false && scrollView?.vertical === true);
    check("ScrollView 关掉惯性 / 回弹（与旧工厂一致）", scrollView?.inertia === false && scrollView?.elastic === false);
    check("ScrollView._content 指向内容容器", !!scrollView && scrollView._content.__id__ === objs.indexOf(content));
    check("内容容器是滚动视口的子节点", content?._parent?.__id__ === objs.indexOf(scroll));
    check("内容容器锚点顶对齐", compOf(content, "cc.UITransform")?._anchorPoint.y === 1, `${compOf(content, "cc.UITransform")?._anchorPoint.y}`);
    check("内容容器 y = 视口半高（贴顶）", content?._lpos.y === geo.height / 2, `${content?._lpos.y}`);
    const layout = compOf(content, "cc.Layout");
    check("内容容器是纵向 Layout", !!layout && layout._layoutType === 2);
    check("内容容器按内容撑高（CONTAINER）", layout?._resizeMode === 1);
    check("内容容器行距 = 期望值", layout?._spacingY === gap, `${layout?._spacingY}`);
  };

  const checkBody = (p, scriptUuid, expected) => {
    const { objs, byName } = p;
    const type = compressUuid(scriptUuid);
    const body = (byName(p.nodes[0]._name)._components ?? []).map((r) => objs[r.__id__]).find((c) => c && c.__type__ === type);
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

  // A1. SocialDialog
  const socialContract = contractOf(socialConfig, "socialDialogPrefab");
  const socialPrefab = checkStructure(socialContract, true);
  check("契约 name = prefab 文件名", socialContract.name === "SocialDialog");
  check("根尺寸 = layout.size（600×560）", socialPrefab.sizeOf(socialPrefab.byName("SocialDialog"))?.width === SOCIAL.width && socialPrefab.sizeOf(socialPrefab.byName("SocialDialog"))?.height === SOCIAL.height);

  // 五颗页签（#1681）：收成「一枚 `TabBar.prefab` 嵌套实例」，槽位 Tab0~Tab4 承载
  const socialTabsResult = tabBarErrors(socialPrefab, {
    name: socialContract.nodes.tabBar,
    x: 0,
    y: TAB.y,
    itemWidth: TAB.width,
    itemHeight: TAB.height,
    gap: TAB_COLUMNS[1] - TAB_COLUMNS[0] - TAB.width,
    fontSize: TAB.fontSize,
  });
  check("社交窗页签 = 一枚 TabBar.prefab 实例（摆位 / 条级几何 = layout.tabs）", socialTabsResult.ok, socialTabsResult.errors.join("；"));

  // 五块页容器：只有「帮会」亮着
  const PAGES = ["pageGuild", "pageFriends", "pageEnemies", "pageNearby", "pageBlocks"];
  PAGES.forEach((field) => {
    const page = socialPrefab.byName(socialContract.nodes[field]);
    check(`页容器 ${socialContract.nodes[field]} 在位且尺寸 = 弹窗`, !!page && socialPrefab.sizeOf(page)?.width === SOCIAL.width && socialPrefab.sizeOf(page)?.height === SOCIAL.height);
  });
  check(
    "五块页容器只亮一块（默认「帮会」）",
    PAGES.filter((field) => socialPrefab.byName(socialContract.nodes[field])?._active === true).length === 1 &&
      socialPrefab.byName(socialContract.nodes.pageGuild)?._active === true,
    PAGES.map((f) => `${f}:${socialPrefab.byName(socialContract.nodes[f])?._active}`).join(" "),
  );

  // 六块列表：好友三段 + 敌人 / 附近 / 黑名单
  checkScroll(socialPrefab, socialContract.nodes.incomingList, socialContract.nodes.incomingContent, FRIENDS.incoming);
  checkScroll(socialPrefab, socialContract.nodes.friendList, socialContract.nodes.friendContent, FRIENDS.friend);
  checkScroll(socialPrefab, socialContract.nodes.outgoingList, socialContract.nodes.outgoingContent, FRIENDS.outgoing);
  checkScroll(socialPrefab, socialContract.nodes.enemyList, socialContract.nodes.enemyContent, ENEMY.list);
  checkScroll(socialPrefab, socialContract.nodes.nearbyList, socialContract.nodes.nearbyContent, NEARBY.list);
  checkScroll(socialPrefab, socialContract.nodes.blockList, socialContract.nodes.blockContent, BLOCK.list);

  // 六处段落标题：实体 Label + 摆位 = layout
  for (const [field, expect] of [
    ["incomingTitle", FRIENDS.incomingTitle],
    ["friendTitle", FRIENDS.friendTitle],
    ["outgoingTitle", FRIENDS.outgoingTitle],
    ["enemyTitle", ENEMY.title],
    ["nearbyHint", NEARBY.title],
    ["blockTitle", BLOCK.title],
  ]) {
    const node = socialPrefab.byName(socialContract.nodes[field]);
    check(`${field} 是实体 Label`, !!socialPrefab.compOf(node, "cc.Label"));
    check(`${field} 摆位 = layout（${expect.x},${expect.y}）`, node?._lpos.x === expect.x && node?._lpos.y === expect.y, `(${node?._lpos.x},${node?._lpos.y})`);
  }

  // 底部「按名加人」三处：输入槽（只有 UITransform）+ 实体小键
  for (const [slotField, buttonField] of [
    ["friendInputSlot", "friendAddButton"],
    ["enemyInputSlot", "enemyAddButton"],
    ["blockInputSlot", "blockAddButton"],
  ]) {
    const slot = socialPrefab.byName(socialContract.nodes[slotField]);
    check(`输入槽 ${socialContract.nodes[slotField]} 几何 = layout.addRow.input`, socialPrefab.sizeOf(slot)?.width === ADD.input.width && socialPrefab.sizeOf(slot)?.height === ADD.input.height);
    check(`输入槽 ${socialContract.nodes[slotField]} 摆位 = layout.addRow.input`, slot?._lpos.x === ADD.input.x && slot?._lpos.y === ADD.input.y);
    check(`输入槽 ${socialContract.nodes[slotField]} 是空槽位（不带 UITransform 以外的自绘件）`, (slot?._components ?? []).length === 1);
    // #1689：按钮是 lib/ToneButton.prefab 实例，有效值读 override
    const button = socialPrefab.byName(socialContract.nodes[buttonField]);
    const btn = buttonPropsOf(socialPrefab.objs, button);
    check(`小键 ${socialContract.nodes[buttonField]} 是 lib/ToneButton.prefab 实例（不许再手搓一份）`, btn.isInstance);
    check(`小键 ${socialContract.nodes[buttonField]} 摆位 = layout.addRow.button`, btn.pos?.x === ADD.buttonX && btn.pos?.y === ADD.input.y, `(${btn.pos?.x},${btn.pos?.y})`);
    check(`小键 ${socialContract.nodes[buttonField]} 尺寸 = sizes.smallButtonSize`, Math.abs(btn.size?.w - SMALL_BUTTON.width) < 0.01 && Math.abs(btn.size?.h - SMALL_BUTTON.height) < 0.01, `${btn.size?.w}×${btn.size?.h}`);
  }

  // 帮会行 prefab 还没建（#1689 登记待办）：六块滚动框全部留空，prefab 里不许有手画行
  for (const nodeName of Object.values(socialContract.nodes)) {
    if (!/_(list)$/.test(nodeName)) continue;
    const list = socialPrefab.byName(nodeName);
    const view = socialPrefab.compOf(list, "cc.ScrollView");
    const content = view?._content && socialPrefab.objs[view._content.__id__];
    check(`${nodeName} 的 content 留空（行 prefab 待建）`, (content?._children ?? []).length === 0, `实际 ${(content?._children ?? []).length} 个子节点`);
  }

  checkBody(socialPrefab, JSON.parse(read("assets/ui/components/dialogs/SocialBody.ts.meta")).uuid, {
    label: "SocialBody",
    nodes: Object.fromEntries(Object.entries(socialContract.nodes)),
  });

  // A2. GuildPanel
  const guildContract = contractOf(socialConfig, "guildPanelPrefab");
  const guildPrefab = checkStructure(guildContract, false);
  check("契约 name = prefab 文件名", guildContract.name === "GuildPanel");
  check(
    "根尺寸 = 社交窗尺寸（弹窗坐标原样可用）",
    guildPrefab.sizeOf(guildPrefab.byName("GuildPanel"))?.width === GUILD_ROOT.width &&
      guildPrefab.sizeOf(guildPrefab.byName("GuildPanel"))?.height === GUILD_ROOT.height,
  );

  // 两形态互斥：默认只亮未加入
  check("未加入形态默认亮着", guildPrefab.byName(guildContract.nodes.guestForm)?._active === true);
  check("已加入形态是 inactive 模板", guildPrefab.byName(guildContract.nodes.memberForm)?._active === false);

  // 未加入页静态件
  for (const [field, expect] of [
    ["guestHint", GUEST.hint],
    ["listTitle", GUEST.listTitle],
  ]) {
    const node = guildPrefab.byName(guildContract.nodes[field]);
    check(`${field} 是实体 Label`, !!guildPrefab.compOf(node, "cc.Label"));
    check(`${field} 摆位 = layout（${expect.x},${expect.y}）`, node?._lpos.x === expect.x && node?._lpos.y === expect.y, `(${node?._lpos.x},${node?._lpos.y})`);
  }
  const nameSlot = guildPrefab.byName(guildContract.nodes.nameSlot);
  check("建帮名输入槽几何 = layout.guest.nameInput", guildPrefab.sizeOf(nameSlot)?.width === GUEST.nameInput.width && guildPrefab.sizeOf(nameSlot)?.height === GUEST.nameInput.height);
  // #1689：按钮是 lib/ToneButton.prefab 实例，有效值读 override
  const createButton = buttonPropsOf(guildPrefab.objs, guildPrefab.byName(guildContract.nodes.createButton));
  check("「创建帮会」是 lib/ToneButton.prefab 实例（不许再手搓一份）", createButton.isInstance);
  check("「创建帮会」摆位 = layout.guest.createButton", createButton.pos?.x === GUEST.create.x && createButton.pos?.y === GUEST.create.y, `(${createButton.pos?.x},${createButton.pos?.y})`);
  check(
    "「创建帮会」尺寸 = sizes.middleButtonSize（中键档）",
    createButton.size?.w === MIDDLE_BUTTON.width && createButton.size?.h === MIDDLE_BUTTON.height,
    `${createButton.size?.w}×${createButton.size?.h}`,
  );
  checkScroll(guildPrefab, guildContract.nodes.list, guildContract.nodes.listContent, GUEST.list);

  // 已加入页静态件
  for (const [field, expect] of [
    ["memberName", MEMBER.name],
    ["memberSummary", MEMBER.summary],
    ["notice", MEMBER.notice],
    ["memberTitle", MEMBER.memberTitle],
    ["applicantTitle", MEMBER.applicantTitle],
  ]) {
    const node = guildPrefab.byName(guildContract.nodes[field]);
    check(`${field} 是实体 Label`, !!guildPrefab.compOf(node, "cc.Label"));
    check(`${field} 摆位 = layout（${expect.x},${expect.y}）`, node?._lpos.x === expect.x && node?._lpos.y === expect.y, `(${node?._lpos.x},${node?._lpos.y})`);
  }
  const noticeSlot = guildPrefab.byName(guildContract.nodes.noticeSlot);
  check("改公告输入槽几何 = layout.member.noticeInput", guildPrefab.sizeOf(noticeSlot)?.width === MEMBER.noticeInput.width && guildPrefab.sizeOf(noticeSlot)?.height === MEMBER.noticeInput.height);
  checkScroll(guildPrefab, guildContract.nodes.memberList, guildContract.nodes.memberContent, MEMBER.memberList);
  checkScroll(guildPrefab, guildContract.nodes.applicantList, guildContract.nodes.applicantContent, MEMBER.applicantList);

  // 保存公告：行内小键档
  {
    const btn = buttonPropsOf(guildPrefab.objs, guildPrefab.byName(guildContract.nodes.saveButton));
    check("saveButton 是 lib/ToneButton.prefab 实例", btn.isInstance);
    check("saveButton 摆位 = layout（" + MEMBER.save.x + "," + MEMBER.save.y + "）", btn.pos?.x === MEMBER.save.x && btn.pos?.y === MEMBER.save.y, `(${btn.pos?.x},${btn.pos?.y})`);
    check(
      "saveButton 尺寸 = sizes.smallButtonSize（公告保存是行内键）",
      Math.abs(btn.size?.w - SMALL_BUTTON.width) < 0.01 && Math.abs(btn.size?.h - SMALL_BUTTON.height) < 0.01,
      `${btn.size?.w}×${btn.size?.h}`,
    );
  }
  // 退出 / 解散：稿 13 页脚是一枚 danger 主档键（100×36），且在面板内（旧值 56.5×24 @ y −254 掉到面板外）
  for (const field of ["leaveButton", "disbandButton"]) {
    const btn = buttonPropsOf(guildPrefab.objs, guildPrefab.byName(guildContract.nodes[field]));
    check(`${field} 是 lib/ToneButton.prefab 实例`, btn.isInstance);
    check(`${field} 摆位 = layout（${SINGLE_BUTTON.x},${SINGLE_BUTTON.y}）`, btn.pos?.x === SINGLE_BUTTON.x && btn.pos?.y === SINGLE_BUTTON.y, `(${btn.pos?.x},${btn.pos?.y})`);
    check(
      `${field} 尺寸 = guild.member.singleButtonSize（稿 13 页脚键 100×36）`,
      Math.abs(btn.size?.w - FOOT_BUTTON.width) < 0.01 && Math.abs(btn.size?.h - FOOT_BUTTON.height) < 0.01,
      `${btn.size?.w}×${btn.size?.h}`,
    );
    check(`${field} 档位 = danger（退出 / 解散都是不可逆动作）`, btn.tone === "danger", `${btn.tone}`);
    check(
      `${field} 在面板内（|y| + 半高 ≤ 面板半高）`,
      Math.abs(SINGLE_BUTTON.y) + FOOT_BUTTON.height / 2 <= GUILD_ROOT.height / 2,
      `${SINGLE_BUTTON.y} + ${FOOT_BUTTON.height / 2} > ${GUILD_ROOT.height / 2}`,
    );
  }
  const leaveBtn = buttonPropsOf(guildPrefab.objs, guildPrefab.byName(guildContract.nodes.leaveButton));
  const disbandBtn = buttonPropsOf(guildPrefab.objs, guildPrefab.byName(guildContract.nodes.disbandButton));
  check(
    "退出 / 解散同点摆位（服务端 canDisband 只亮一枚）",
    leaveBtn.pos?.x === disbandBtn.pos?.x && leaveBtn.pos?.y === disbandBtn.pos?.y,
    `(${leaveBtn.pos?.x},${leaveBtn.pos?.y}) vs (${disbandBtn.pos?.x},${disbandBtn.pos?.y})`,
  );

  checkBody(guildPrefab, JSON.parse(read("assets/ui/components/dialogs/GuildBody.ts.meta")).uuid, {
    label: "GuildBody",
    nodes: Object.fromEntries(Object.entries(guildContract.nodes)),
  });

  //#endregion

  //#region B. 接线

  console.log("\n— B. 接线 —");
  for (const field of ["socialDialogPrefab", "guildPanelPrefab"]) {
    check(`Game 有 ${field} @property`, new RegExp(`@property\\(\\{ type: Prefab \\}\\)\\s*\\n\\s*${field}`).test(game));
  }
  check("Game import SocialBody", /import SocialBody from "\.\/components\/dialogs\/SocialBody"/.test(game));
  check("Game import GuildBody", /import GuildBody from "\.\/components\/dialogs\/GuildBody"/.test(game));
  check("Game start 注入社交窗 prefab", /SocialBody\.setPrefab\(this\.socialDialogPrefab\)/.test(game));
  check("Game start 注入帮会页 prefab", /GuildBody\.setPrefab\(this\.guildPanelPrefab\)/.test(game));

  for (const [name, source] of Object.entries({
    SocialBody: read("assets/ui/components/dialogs/SocialBody.ts"),
    GuildBody: read("assets/ui/components/dialogs/GuildBody.ts"),
  })) {
    check(`${name}: 有 setPrefab / getPrefab`, /static setPrefab\(/.test(source) && /static getPrefab\(/.test(source));
    check(`${name}: 有 isComplete 自检`, /public isComplete\(\): boolean/.test(source));
    check(`${name}: onLoad 补全局默认字体`, /applyDefaultFont/.test(source));
  }
  check("SocialBody: onLoad 不再有预览块引用（#1689）", !/editorPreview/.test(read("assets/ui/components/dialogs/SocialBody.ts")));
  check(
    "SocialBody: onLoad 拦六块滚动区穿透",
    /blockClickThrough\(scroll\)/.test(read("assets/ui/components/dialogs/SocialBody.ts")) &&
      /\[[\s\S]*this\.incomingList,[\s\S]*this\.blockList,[\s\S]*\]\.forEach/.test(read("assets/ui/components/dialogs/SocialBody.ts")),
  );
  check(
    "SocialBody: showPage 只切五块容器的 active",
    /public showPage\(tab: SocialTab\): void/.test(read("assets/ui/components/dialogs/SocialBody.ts")) &&
      /page\.active = key === tab/.test(read("assets/ui/components/dialogs/SocialBody.ts")),
  );
  check("SocialBody: 有 tabOf / pageOf / contentOf / addRowOf", ["tabOf", "pageOf", "contentOf", "addRowOf"].every((m) => new RegExp(`public ${m}\\(`).test(read("assets/ui/components/dialogs/SocialBody.ts"))));
  check(
    "GuildBody: onLoad 拦三块滚动区穿透",
    /\[this\.list, this\.memberList, this\.applicantList\]\.forEach/.test(read("assets/ui/components/dialogs/GuildBody.ts")),
  );
  check(
    "GuildBody: 有 showForm / setGuestTexts / setMemberTexts / setMemberTitles / setNoticeEditorVisible / setFoot",
    ["showForm", "setGuestTexts", "setMemberTexts", "setMemberTitles", "setNoticeEditorVisible", "setFoot"].every((m) => new RegExp(`public ${m}\\(`).test(read("assets/ui/components/dialogs/GuildBody.ts"))),
  );
  check(
    "GuildBody: 改公告入口槽位与键一起切（不留点了没反应的按钮）",
    /this\.noticeSlot\.active = visible/.test(read("assets/ui/components/dialogs/GuildBody.ts")) &&
      /this\.saveButton\.node\.active = visible/.test(read("assets/ui/components/dialogs/GuildBody.ts")),
  );
  check(
    "GuildBody: 退出 / 解散二选一（位置不动）",
    /this\.leaveButton\.node\.active = !canDisband/.test(read("assets/ui/components/dialogs/GuildBody.ts")) &&
      /this\.disbandButton\.node\.active = canDisband/.test(read("assets/ui/components/dialogs/GuildBody.ts")),
  );

  const socialSource = read("assets/ui/components/dialogs/SocialDialog.ts");
  check("社交窗取 prefab 走 SocialBody.getPrefab()", /SocialBody\.getPrefab\(\)/.test(socialSource));
  check("社交窗实例化 prefab 并降级", /instantiate\(prefab\)/.test(socialSource) && /console\.warn\(/.test(socialSource) && /if \(!this\.mountPrefab\(\)\) this\.createTabs\(\)/.test(socialSource));
  check("社交窗页签走 TabBar.setup + Body.tabOf（旧路径仍留 createTabStrip）", /tabBar\.setup\(\{/.test(socialSource) && /const item = view\.tabOf\(tab\)/.test(socialSource) && /createTabStrip\(dialog/.test(socialSource));
  check("社交窗切页走实体页容器（showPage）", /this\.view\.showPage\(tab\)/.test(socialSource) && /private guildPage\(\): Node \| null/.test(socialSource));
  check("社交窗保留旧 createTabStrip / paintTabStrip（legacy 路径）", /createTabStrip\(dialog/.test(socialSource) && /paintTabStrip\(this\.tabNodes/.test(socialSource));
  check("社交窗列表只重建 content（不重建标题与视口）", /private section\(key: SocialListKey/.test(socialSource) && /clearChildren\(incoming\)/.test(socialSource));
  check("社交窗输入框建进槽位（不烘 EditBox）", /private mountInput\(slot: Node/.test(socialSource) && /UiHelper\.createInputBox\(name, placeholder, new Vec2\(\)/.test(socialSource));

  const guildSource = read("assets/ui/components/dialogs/GuildPanel.ts");
  check("帮会页取 prefab 走 GuildBody.getPrefab()", /GuildBody\.getPrefab\(\)/.test(guildSource));
  check("帮会页 mount 时实例化 prefab 并降级", /private mountPrefab\(parent: Node\): boolean/.test(guildSource) && /instantiate\(prefab\)/.test(guildSource) && /console\.warn\(/.test(guildSource));
  check("帮会页引用全部来自 Body（不再按名字取节点）", /this\.view\.listContent/.test(guildSource) && /this\.view\.memberContent/.test(guildSource) && /this\.view\.applicantContent/.test(guildSource));
  check(
    "帮会页文案走 Body setter（legacy 才现建 Label）",
    /this\.view\.setGuestTexts\(hint, listTitleText\)/.test(guildSource) &&
      /this\.view\.setMemberTexts\(/.test(guildSource) &&
      /this\.view\.setMemberTitles\(/.test(guildSource),
  );
  check("帮会页权限只看服务端下发（canManage → 显隐 / canDisband → 二选一）", /setNoticeEditorVisible\(guild\.canManage\)/.test(guildSource) && /setFoot\(guild\.canDisband\)/.test(guildSource));
  check("帮会页 prefab 路径的键在点击时读字段", /private submitCreate\(\): void/.test(guildSource) && /private submitNotice\(\): void/.test(guildSource));

  for (const [field, prefabName] of [
    ["socialDialogPrefab", "SocialDialog"],
    ["guildPanelPrefab", "GuildPanel"],
  ]) {
    const uuid = JSON.parse(read(`assets/ui/prefabs/dialogs/${prefabName}.prefab.meta`)).uuid;
    check(`Game.scene 绑定 ${field} = ${prefabName}.prefab`, new RegExp(`"${field}": \\{\\s*\\n\\s*"__uuid__": "${uuid}"`).test(gameScene), "场景没绑 / uuid 与 meta 不一致");
  }

  //#endregion

  //#region C. 反证

  console.log("\n— C. 反证 —");
  const socialObjs = JSON.parse(read("assets/ui/prefabs/dialogs/SocialDialog.prefab"));
  const guildObjs = JSON.parse(read("assets/ui/prefabs/dialogs/GuildPanel.prefab"));
  // 嵌套实例的占位节点没有 `_name`（名字来自目标 prefab），别让它变成 undefined（#1662）
  const namesOf = (objs) => objs.filter((o) => o.__type__ === "cc.Node" && typeof o._name === "string").map((o) => o._name);

  check("反证：不存在的节点名拿不到", !namesOf(socialObjs).includes("不存在的节点名"));
  check("反证：不存在的脚本 uuid 判不出", !socialObjs.some((o) => o.__type__ === compressUuid("00000000-0000-0000-0000-000000000000")));
  check("反证：契约键写错拿不到", !("nonexistent" in socialContract.nodes) && !("nonexistent" in guildContract.nodes));
  // 页签顺序归 `TabBar.prefab` 的槽位下标：五颗槽位 x 递增 + configs.columns 也递增
  const tabBarObjs = JSON.parse(read("assets/ui/prefabs/lib/TabBar.prefab"));
  const slotX = (i) => {
    const stub = tabBarObjs.find((o) => o.__type__ === "cc.Node" && o._name === `Tab${i}`);
    const info = tabBarObjs[stub._prefab.__id__];
    return tabBarObjs[info.instance.__id__].propertyOverrides
      .map((r) => tabBarObjs[r.__id__])
      .find((o) => JSON.stringify(o.propertyPath) === JSON.stringify(["_lpos"])).value.x;
  };
  const slotXs = [0, 1, 2, 3, 4].map(slotX);
  check(
    "反证：页签从左到右单调递增（帮会最左、黑名单最右）",
    TAB_COLUMNS.every((x, i) => i === 0 || TAB_COLUMNS[i - 1] < x) && slotXs.every((x, i) => i === 0 || slotXs[i - 1] < x),
    `槽位 x = ${slotXs.join(",")}`,
  );
  check(
    "反证：五块页容器不可能同时亮（active 计数恰为 1）",
    PAGES.filter((field) => socialPrefab.byName(socialContract.nodes[field])?._active === true).length === 1,
  );
  check(
    "反证：输入槽里确实没有 EditBox（否则等于把输入框烘进 prefab）",
    !socialObjs.some((o) => o.__type__ === "cc.EditBox") && !guildObjs.some((o) => o.__type__ === "cc.EditBox"),
  );
  check(
    "反证：帮会两形态不同时亮（互斥模板）",
    guildPrefab.byName(guildContract.nodes.guestForm)?._active !== guildPrefab.byName(guildContract.nodes.memberForm)?._active,
  );
  check(
    "反证：社交窗的六块列表几何互不相同（3 段好友 vs 312 高单列表）",
    FRIENDS.incoming.height !== FRIENDS.friend.height &&
      FRIENDS.friend.height !== ENEMY.list.height &&
      ENEMY.list.height === NEARBY.list.height &&
      !namesOf(guildObjs).includes(socialContract.nodes.friendList) &&
      !namesOf(socialObjs).includes(guildContract.nodes.list),
  );
  /** 旧实现按 roleId 建的行名（`social_friend_row_<roleId>` 等）与帮会行名 */
  const runtimeRowNames = namesOf(socialObjs).filter((n) => /_row_\d+$/.test(n) && !n.startsWith("preview_"));
  check("反证：行名不进 prefab（数据驱动，运行时按好友 / 帮会数据建）", runtimeRowNames.length === 0, runtimeRowNames.join(","));
  const guildRuntimeRows = namesOf(guildObjs).filter((n) => /^guild_(row|member_row|applicant_row)_/.test(n));
  check("反证：帮会行名不进 prefab", guildRuntimeRows.length === 0, guildRuntimeRows.join(","));
  check("反证：错 uuid 的 meta 与场景对不上", "00000000-0000-0000-0000-000000000000" !== JSON.parse(read("assets/ui/prefabs/dialogs/SocialDialog.prefab.meta")).uuid);

  //#endregion

  if (failures === 0) {
    console.log("\nPASS：社交窗 + 帮会页 prefab（结构 / 接线 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
