#!/usr/bin/env node
/**
 * 「邮件窗 + 商城窗」prefab 化单测（#1627 批 4d）
 *
 * A. prefab 结构（两份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 /
 *    每条 Info 恰好一个宿主 / 无 dangling / 契约节点在位 / **两窗都有页脚件**（与 4c 相反）/
 *    邮件五枚页签摆位与载体（TabItem）+ 角标是 FillCircle（不是裸 Graphics）/
 *    邮件列表三件套（行距 = layout.row.gap）/ 余额胶囊 GlassPanel + 金点 /
 *    页签容器与卡片区是纯容器 / 分页五件挂在卡片区下且 y = layout /
 *    空态提示默认隐藏 / 零 cc.EditBox / Body 的 @property 与契约一一对应
 * B. 接线：Game 两字段 + start 注入 + import、Game.scene 两个 uuid == prefab meta、
 *    两处都走 prefab 且缺件 console.warn 降级、邮件页签走 TabItem.onTap + 角标走 setDot、
 *    邮件行仍 createRow 到 listContent、商城卡片仍 createCard 到卡片区、
 *    商城页签仍 buildTabs 到 tabsRoot、分页四键走 ToneButton.onTap → renderPage
 * C. 反证：页签顺序 / 角标载体 / 行与卡片不进 prefab / 分页五件的父节点 / 契约键写错
 *
 * 说明：**不锁**配色 / 字号 / 精确像素外观 —— 外观归 prefab（#1359 / #1517 口径）。
 *
 * 用法：node client/tools/test-mail-mall-prefabs.cjs
 */
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const fs = require("fs");
const path = require("path");
const { previewRemnantErrors , NESTED_SHELL_PREFABS} = require("./lib/prefab-shell-assert.cjs");
/** #1689：按钮是 lib 实例，有效值读 override */
const { buttonPropsOf } = require("./lib/prefab-content.cjs");
/** #1795：可见件全是 lib 实例，断言按「是哪枚库件 + override」读 */
const { isInstanceOf, geometry, overrideValue } = require("./lib/prefab-instance-assert.cjs");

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
/** 抠一个生成器快照常量的正文（`const X = { ... };`，单行 / 多行均可，按大括号配对） */
const constBody = (source, name) => {
  const m = new RegExp(`const ${name} = \\{`).exec(source);
  if (!m) throw new Error(`生成器里找不到 ${name}`);
  const start = m.index + m[0].length - 1;
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start + 1, i);
    }
  }
  throw new Error(`常量 ${name} 的大括号不配对`);
};
/** 从生成器源码里抠一个 region 的正文（`//#region X ... //#endregion`） */
const sliceOf = (source, region) => {
  const start = source.indexOf(`//#region ${region}`);
  if (start < 0) throw new Error(`生成器里找不到 region ${region}`);
  const end = source.indexOf("//#endregion", start);
  return source.slice(start, end);
};
/** 从一段源码里抠出 `name: {` 起的字段对象正文（按大括号配对） */
const fieldBody = (source, name) => {  const m = new RegExp(`\\b${name}: \\{`).exec(source);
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
  const compsOf = (node) => (node?._components ?? []).map((r) => objs[r.__id__]).filter(Boolean);
  const compOf = (node, type) => compsOf(node).find((c) => c.__type__ === type);
  const sizeOf = (node) => {
    const ut = compOf(node, "cc.UITransform");
    return ut ? { width: ut._contentSize.width, height: ut._contentSize.height } : null;
  };
  return { objs, nodes, byName, childrenOf, compsOf, compOf, sizeOf };
};

try {
  // #1877 economy.ts 已删：商城契约迁进 MallBody 组件导出，单一真相随组件走
  const mallBodySrc = read("assets/ui/components/dialogs/MallBody.ts");
  const tokensConfig = read("assets/configs/layout/tokens.ts");
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");
  const mailSource = read("assets/ui/components/dialogs/MailDialog.ts");
  const mallSource = read("assets/ui/components/dialogs/MallDialog.ts");
  const mailBodySource = read("assets/ui/components/dialogs/MailBody.ts");
  const mallBodySource = read("assets/ui/components/dialogs/MallBody.ts");

  //#region A0. 从 configs 读几何

  // #1879 mail.ts 配置已删：几何改读 MailDialog.ts 的整块内联 MAIL_LAYOUT（与 configs 同形，正则原样可用）
  const mailLayout = blockOf(mailSource, "layout");
  // #1873：mallDialogLayout 配置已删，商城几何改读 gen-mail-mall-prefabs 的 MallDialog region 快照
  const mallGen = sliceOf(read("tools/gen-mail-mall-prefabs.cjs"), "MallDialog");

  const topSize = (block) => {
    const m = /\n  size: new Size\((\d+), (\d+)\),/.exec(block);
    if (!m) throw new Error("configs 里读不到顶层 size");
    return { width: Number(m[1]), height: Number(m[2]) };
  };
  const geo = (block, label) => {
    const pos = /position: new Vec2\((-?\d+), (-?\d+)\)/.exec(block);
    if (!pos) throw new Error(`configs 里读不到 ${label} 的 position`);
    const size = /size: new Size\(([\d.]+), ([\d.]+)\)/.exec(block);
    return { x: Number(pos[1]), y: Number(pos[2]), width: size ? Number(size[1]) : null, height: size ? Number(size[2]) : null };
  };

  const MAIL = topSize(mailLayout);
  const mailTabs = fieldBody(mailLayout, "tabs");
  const MAIL_TAB = {
    y: num(mailTabs, /\n    y: (-?\d+),/, "mail.tabs.y"),
    width: num(mailTabs, /\n    width: (\d+),/, "mail.tabs.width"),
    height: num(mailTabs, /\n    height: (\d+),/, "mail.tabs.height"),
    fontSize: num(mailTabs, /\n    fontSize: T\.fontSize\.f(\d+),/, "mail.tabs.fontSize"),
    dotRadius: num(mailTabs, /\n    dotRadius: (\d+),/, "mail.tabs.dotRadius"),
    dotCap: num(mailTabs, /\n    dotCap: (\d+),/, "mail.tabs.dotCap"),
  };
  const mailDotOffset = (() => {
    const m = /dotOffset: new Vec2\((-?\d+), (-?\d+)\)/.exec(mailTabs);
    if (!m) throw new Error("configs 里读不到 mail.tabs.dotOffset");
    return { x: Number(m[1]), y: Number(m[2]) };
  })();
  const MAIL_SUMMARY = geo(fieldBody(mailLayout, "summary"), "mail.summary");
  const MAIL_CLAIM = geo(fieldBody(mailLayout, "claimAll"), "mail.claimAll");
  const MAIL_ANNOUNCE = geo(fieldBody(mailLayout, "announcement"), "mail.announcement");
  const MAIL_LIST = geo(fieldBody(mailLayout, "list"), "mail.list");
  /** 邮件行距 = `T.spacing.sp3`（tokens.ts 里现读，别抄数字） */
  const SP = {
    sp2: num(tokensConfig, /\n    sp2: (\d+),/, "tokens.sp2"),
    sp3: num(tokensConfig, /\n    sp3: (\d+),/, "tokens.sp3"),
  };

  const MALL = {
    width: num(mallGen, /const W = (\d+);/, "W"),
    height: num(mallGen, /const H = (\d+);/, "H"),
  };
  // 生成器快照 BALANCE / LIST / EMPTY / PAGER（#1873 起 mallDialogLayout 配置已删，生成器是落盘真相）
  const mallBalance = constBody(mallGen, "BALANCE");
  const MALL_BALANCE = {
    x: num(mallBalance, /x: (-?\d+),/, "BALANCE.x"),
    y: num(mallBalance, /x: -?\d+, y: (-?\d+),/, "BALANCE.y"),
    width: num(mallBalance, /width: (\d+),/, "BALANCE.width"),
    height: num(mallBalance, /width: \d+, height: (\d+),/, "BALANCE.height"),
    dot: num(mallBalance, /dot: (\d+),/, "BALANCE.dot"),
    dotX: num(mallBalance, /dotX: (-?\d+),/, "BALANCE.dotX"),
    labelX: num(mallBalance, /labelX: (-?\d+),/, "BALANCE.labelX"),
    labelWidth: num(mallBalance, /labelWidth: (\d+)/, "BALANCE.labelWidth"),
  };
  const MALL_LIST = (() => {
    const body = constBody(mallGen, "LIST");
    return {
      x: num(body, /x: (-?\d+),/, "LIST.x"),
      y: num(body, /x: -?\d+, y: (-?\d+),/, "LIST.y"),
      width: num(body, /width: (\d+),/, "LIST.width"),
      height: num(body, /width: \d+, height: (\d+)/, "LIST.height"),
    };
  })();
  const MALL_EMPTY = (() => {
    const body = constBody(mallGen, "EMPTY");
    return { x: num(body, /x: (-?\d+),/, "EMPTY.x"), y: num(body, /x: -?\d+, y: (-?\d+),/, "EMPTY.y") };
  })();
  const mallPager = constBody(mallGen, "PAGER");
  const pagerY = num(mallPager, /y: (-?\d+),/, "PAGER.y");
  const MALL_PAGER = {
    buttonWidth: num(mallPager, /width: (\d+),/, "PAGER.width"),
    buttonHeight: num(mallPager, /width: \d+,\s*height: (\d+),/, "PAGER.height"),
    indicator: {
      x: 0,
      y: pagerY,
      width: num(fieldBody(mallPager, "indicator"), /width: (\d+),/, "PAGER.indicator.width"),
      height: num(fieldBody(mallPager, "indicator"), /height: (\d+)/, "PAGER.indicator.height"),
    },
    first: { x: num(mallPager, /first: (-?\d+),/, "PAGER.columns.first"), y: pagerY },
    prev: { x: num(mallPager, /prev: (-?\d+),/, "PAGER.columns.prev"), y: pagerY },
    next: { x: num(mallPager, /next: (-?\d+),/, "PAGER.columns.next"), y: pagerY },
    last: { x: num(mallPager, /last: (-?\d+)/, "PAGER.columns.last"), y: pagerY },
  };

  const TYPES = {
    tabItem: compressUuid(JSON.parse(read("assets/ui/components/dialogs/TabItem.ts.meta")).uuid),
    toneButton: compressUuid(JSON.parse(read("assets/ui/components/common/ToneButton.ts.meta")).uuid),
    fillCircle: compressUuid(JSON.parse(read("assets/ui/components/common/FillCircle.ts.meta")).uuid),
    glassPanel: compressUuid(JSON.parse(read("assets/ui/components/common/GlassPanel.ts.meta")).uuid),
    vectorPlate: compressUuid(JSON.parse(read("assets/ui/components/common/VectorPlate.ts.meta")).uuid),
    fillRect: compressUuid(JSON.parse(read("assets/ui/components/common/FillRect.ts.meta")).uuid),
  };

  //#endregion

  //#region A. prefab 结构

  /** 三规则 + 外壳 + 契约节点（页脚自 #1673 起整体退役，两窗一律不许有） */
  const checkStructure = (contract) => {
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

    const rootChildren = childrenOf(root);
    check("没有 editor_preview（#1689 只留真实静态件）", !byName("editor_preview"));
    check("根下有真实静态件（不是空 prefab）", rootChildren.length > 0, `${rootChildren.length}`);
    // 外壳由运行时 createDialog 建；页脚自 #1673 起整体退役
    const remnantErrs = previewRemnantErrors(objs, { label: contract.name, allowShell: NESTED_SHELL_PREFABS.includes(contract.name) });
    check("无预览块 / 无外壳实例 / 无页脚", remnantErrs.length === 0, remnantErrs.join("；"));
    check("prefab 里没有已删除的 DialogFoot 组件（#1669）", !JSON.stringify(objs).includes("68e5fUsxkFP4ZZJMD6CoUCh"));
    check("外壳实例上没有 Foot* override（#1673 页脚退役）", !/Foot/.test(JSON.stringify(objs)), "prefab 里还能搜到 Foot = 页脚回潮");
    check("根下没有实体页脚（#1673）", !nodes.some((n) => /_foot$/.test(n._name ?? "")));
    check("没有烘进 prefab 的 EditBox（输入框只给槽位）", !objs.some((o) => o.__type__ === "cc.EditBox"));

    for (const [field, nodeName] of Object.entries(contract.nodes)) {
      check(`契约节点 ${field} = ${nodeName} 在位`, !!byName(nodeName), "prefab 改层级 / 改名要同步 configs");
    }

    return p;
  };

  /** Body 的 @property 与契约键一一对应（少登记 / 多登记都算错） */
  const checkBody = (p, scriptUuid, contract, label) => {
    const { objs, byName } = p;
    const type = compressUuid(scriptUuid);
    const root = byName(p.nodes[0]._name);
    const body = (root._components ?? []).map((r) => objs[r.__id__]).find((c) => c && c.__type__ === type);
    check(`根上挂 ${label}（脚本 uuid = .ts.meta）`, !!body);
    if (!body) return;
    const nodeNameOf = (ref) => {
      const target = ref && objs[ref.__id__];
      if (!target) return "";
      if (target.__type__ === "cc.Node") return target._name;
      return target.node ? objs[target.node.__id__]?._name : "";
    };
    // #1676：文字类 @property 改成 `<name>Node: Node`（Label 在 TextLabel.prefab 里），
    // 契约键仍是逻辑名 —— 取字段时先试 `<name>Node`，没有再退回原名
    const fieldOf = (f) => (body && `${f}Node` in body ? `${f}Node` : f);
    for (const [field, nodeName] of Object.entries(contract.nodes)) {
      const got = nodeNameOf(body[fieldOf(field)]);
      check(`${label}.${field} 指向 ${nodeName}`, got === nodeName, `实际是 ${got}`);
    }
    // #1676：文字字段改名成 `<name>Node`（Label 走 getter），契约里仍是节点名 —— 比对时去后缀
    const declared = [...read(`assets/ui/components/dialogs/${label}.ts`).matchAll(/public (\w+): (?:Node|Label|TabItem|ToneButton) \| null = null;/g)]
      .map((m) => m[1].replace(/Node$/, ""))
      .filter((f, i, arr) => arr.indexOf(f) === i);
    check(
      `${label} 的 @property 数量 = 契约键数（别漏登记）`,
      declared.length === Object.keys(contract.nodes).length,
      `@property ${declared.length} 个 / 契约 ${Object.keys(contract.nodes).length} 个`,
    );
    check(`${label} 的 @property 全部在契约里`, declared.every((f) => f in contract.nodes), declared.filter((f) => !(f in contract.nodes)).join(","));
  };

  /** 一份纯容器：只有 UITransform，没有自绘件（内容运行时建） */
  const checkPureContainer = (p, nodeName, label) => {
    const node = p.byName(nodeName);
    check(`${label} ${nodeName} 是纯容器（只挂 UITransform）`, (node?._components ?? []).length === 1, `挂了 ${(node?._components ?? []).length} 个组件`);
  };

  // A1. MailDialog
  const mailContract = contractOf(mailBodySource, "mailDialogPrefab");
  const mailPrefab = checkStructure(mailContract);
  check("契约 name = prefab 文件名", mailContract.name === "MailDialog");
  check(
    "根尺寸 = layout.size（600×450）",
    mailPrefab.sizeOf(mailPrefab.byName("MailDialog"))?.width === MAIL.width && mailPrefab.sizeOf(mailPrefab.byName("MailDialog"))?.height === MAIL.height,
  );

  // 顶部三件：小结（TextLabel 实例）+ 两枚抬头键
  // #1681：两枚抬头键从「借 TabItem 的 active 态拼实底」换成 ToneButton 的四色实底档 ——
  // 金 = 一键领取（主行动），灰 = 公告入口（次要）
  const mailSummary = mailPrefab.byName(mailContract.nodes.summary);
  check("小结是实体 Label", !!mailPrefab.compOf(mailSummary, "cc.Label"));
  check(`小结摆位 = layout.summary（${MAIL_SUMMARY.x},${MAIL_SUMMARY.y}）`, mailSummary?._lpos.x === MAIL_SUMMARY.x && mailSummary?._lpos.y === MAIL_SUMMARY.y);
  check("小结居中（与 createLabel 缺省一致，靠左是靠 240 宽块摆出来的）", mailPrefab.compOf(mailSummary, "cc.Label")?._horizontalAlign === 1);
  for (const [field, expect, tone] of [["claimAll", MAIL_CLAIM, "solidGold"], ["announcement", MAIL_ANNOUNCE, "solidStone"]]) {
    // #1689：按钮是 lib/ToneButton.prefab 实例，有效值读 override
    const button = buttonPropsOf(mailPrefab.objs, mailPrefab.byName(mailContract.nodes[field]));
    check(`${field} 是 lib/ToneButton.prefab 实例（实底档，不再借 TabItem 的 active 态）`, button.isInstance);
    check(`${field} 档位 = ${tone}（绿/红/黄/灰四实底色之一）`, button.tone === tone, `${button.tone}`);
    check(`${field} 摆位 = layout（${expect.x},${expect.y}）`, button.pos?.x === expect.x && button.pos?.y === expect.y, `(${button.pos?.x},${button.pos?.y})`);
    check(`${field} 尺寸 = layout（${expect.width}×${expect.height}）`, button.size?.w === expect.width && button.size?.h === expect.height, `${button.size?.w}×${button.size?.h}`);
  }

  // 频道页签条（#1681）：一枚 `TabBar.prefab` 实例装下五枚页签 + 未读红点
  const tabBarMeta = JSON.parse(read("assets/ui/prefabs/lib/TabBar.prefab.meta"));
  const tabBarInfo = mailPrefab.objs.find((o) => o.__type__ === "cc.PrefabInfo" && o.asset?.__uuid__ === tabBarMeta.uuid);
  check("页签条是 TabBar.prefab 的嵌套实例", !!tabBarInfo);
  const tabBarStubId = tabBarInfo?.root.__id__;
  check(`页签条节点名 = ${mailContract.nodes.tabBar}`, mailPrefab.objs[tabBarStubId]?._name === mailContract.nodes.tabBar, `${mailPrefab.objs[tabBarStubId]?._name}`);
  check("页签条挂在弹窗根节点下", mailPrefab.objs[tabBarStubId]?._parent?.__id__ === mailPrefab.objs.indexOf(mailPrefab.byName("MailDialog")));
  const tabBarOverrides = tabBarInfo ? mailPrefab.objs[tabBarInfo.instance.__id__].propertyOverrides.map((r) => mailPrefab.objs[r.__id__]) : [];
  const tabOverride = (path) => tabBarOverrides.find((o) => JSON.stringify(o.propertyPath) === JSON.stringify([path]))?.value;
  check(`页签条摆位 y = layout.tabs.y（${MAIL_TAB.y}）`, tabOverride("_lpos")?.y === MAIL_TAB.y, `${tabOverride("_lpos")?.y}`);
  check(
    `页签条条级几何 = layout.tabs（${MAIL_TAB.width}×${MAIL_TAB.height} / 间距 ${SP.sp2} / 字号 ${MAIL_TAB.fontSize}）`,
    tabOverride("itemWidth") === MAIL_TAB.width && tabOverride("itemHeight") === MAIL_TAB.height && tabOverride("gap") === SP.sp2 && tabOverride("fontSize") === MAIL_TAB.fontSize,
    `${tabOverride("itemWidth")}×${tabOverride("itemHeight")} / ${tabOverride("gap")} / ${tabOverride("fontSize")}`,
  );
  check("页签条不自己画页签（弹窗里已无 TabItem 组件）", !mailPrefab.objs.some((o) => o?.__type__ === TYPES.tabItem));
  check("角标「9+」上限 = layout.tabs.dotCap", MAIL_TAB.dotCap === 9 && /unread > layout\.tabs\.dotCap \? texts\.dotOverflow/.test(mailSource));

  // 邮件列表：视口 + 顶对齐 content（行距 = layout.row.gap）
  const mailList = mailPrefab.byName(mailContract.nodes.list);
  check("列表视口几何 = layout.list", mailPrefab.sizeOf(mailList)?.width === MAIL_LIST.width && mailPrefab.sizeOf(mailList)?.height === MAIL_LIST.height);
  check("列表视口摆位 = layout.list", mailList?._lpos.x === MAIL_LIST.x && mailList?._lpos.y === MAIL_LIST.y, `(${mailList?._lpos.x},${mailList?._lpos.y})`);
  check("列表视口有 Mask", mailPrefab.compsOf(mailList).some((c) => c.__type__ === "cc.Mask"));
  const mailScroll = mailPrefab.compOf(mailList, "cc.ScrollView");
  const mailContent = mailPrefab.byName(mailContract.nodes.listContent);
  check("列表视口有 ScrollView 且只纵向", !!mailScroll && mailScroll.horizontal === false && mailScroll.vertical === true);
  check("ScrollView._content 指向内容容器", !!mailScroll && mailScroll._content.__id__ === mailPrefab.objs.indexOf(mailContent));
  check("内容容器是视口子节点", mailContent?._parent?.__id__ === mailPrefab.objs.indexOf(mailList));
  check("内容容器锚点顶对齐", mailPrefab.compOf(mailContent, "cc.UITransform")?._anchorPoint.y === 1);
  check("内容容器 y = 视口半高（贴顶）", mailContent?._lpos.y === MAIL_LIST.height / 2, `${mailContent?._lpos.y}`);
  const mailLayoutComp = mailPrefab.compOf(mailContent, "cc.Layout");
  check("内容容器是纵向 Layout + CONTAINER", mailLayoutComp?._layoutType === 2 && mailLayoutComp?._resizeMode === 1);
  check("内容容器行距 = layout.row.gap（sp3）", mailLayoutComp?._spacingY === SP.sp3, `${mailLayoutComp?._spacingY} vs ${SP.sp3}`);

  // 邮件行 prefab（MailRow）还没建（#1689 登记待办）：滚动框留空，prefab 里不许有手画行
  check("邮件列表 content 留空（行 prefab 待建）", (mailContent?._children ?? []).length === 0, `实际 ${(mailContent?._children ?? []).length} 个子节点`);

  checkBody(mailPrefab, JSON.parse(read("assets/ui/components/dialogs/MailBody.ts.meta")).uuid, mailContract, "MailBody");

  // A2. MallDialog
  const mallContract = contractOf(mallBodySrc, "mallDialogPrefab");
  const mallPrefab = checkStructure(mallContract);
  check("契约 name = prefab 文件名", mallContract.name === "MallDialog");
  check(
    "根尺寸 = layout.size（850×540）",
    mallPrefab.sizeOf(mallPrefab.byName("MallDialog"))?.width === MALL.width && mallPrefab.sizeOf(mallPrefab.byName("MallDialog"))?.height === MALL.height,
  );

  // 余额胶囊：lib/GlassPanel 实例 + 金点 lib/Circle 实例 + 数字 TextLabel 实例
  // 金点与文字挂在胶囊实例的 mountedChildren 上，仍是胶囊的子节点
  const balance = mallPrefab.byName("mall_balance");
  check("余额胶囊是 lib/GlassPanel.prefab 实例", isInstanceOf(mallPrefab.objs, balance, "GlassPanel"));
  const balanceGeo = geometry(mallPrefab.objs, balance);
  check("余额胶囊几何 override = layout.balance（胶囊形）", balanceGeo.width === MALL_BALANCE.width && balanceGeo.height === MALL_BALANCE.height);
  check("余额胶囊摆位 override = layout.balance", balanceGeo.x === MALL_BALANCE.x && balanceGeo.y === MALL_BALANCE.y, `(${balanceGeo.x},${balanceGeo.y})`);
  check("余额胶囊圆角 override = 高一半（胶囊形）", overrideValue(mallPrefab.objs, balance, "radius") === MALL_BALANCE.height / 2);
  const balanceDot = mallPrefab.byName("mall_balance_dot");
  check("余额金点是 lib/Circle.prefab 实例", isInstanceOf(mallPrefab.objs, balanceDot, "Circle"));
  const dotGeo = geometry(mallPrefab.objs, balanceDot);
  check("余额金点尺寸 / 偏移 override = layout.balance.dot / dotX", dotGeo.width === MALL_BALANCE.dot && dotGeo.x === MALL_BALANCE.dotX);
  const bindGold = mallPrefab.byName(mallContract.nodes.bindGold);
  check("余额数字是 Label", !!mallPrefab.compOf(bindGold, "cc.Label"));
  check("余额数字左对齐且宽 = labelWidth", mallPrefab.compOf(bindGold, "cc.Label")?._horizontalAlign === 0 && mallPrefab.sizeOf(bindGold)?.width === MALL_BALANCE.labelWidth);

  // 两个纯容器：页签行 / 卡片区（内容都是运行时建）
  checkPureContainer(mallPrefab, mallContract.nodes.tabsRoot, "分类页签容器");
  checkPureContainer(mallPrefab, mallContract.nodes.list, "卡片区");
  const mallList = mallPrefab.byName(mallContract.nodes.list);
  check("卡片区几何 = layout.list（卡片区）", mallPrefab.sizeOf(mallList)?.width === MALL_LIST.width && mallPrefab.sizeOf(mallList)?.height === MALL_LIST.height);
  check("卡片区摆位 = layout.list", mallList?._lpos.x === MALL_LIST.x && mallList?._lpos.y === MALL_LIST.y, `(${mallList?._lpos.x},${mallList?._lpos.y})`);

  // 分页五件：挂在卡片区下、y 取 layout.pagination（卡片区相对坐标）
  check("页码是 Label", !!mallPrefab.compOf(mallPrefab.byName(mallContract.nodes.pageIndicator), "cc.Label"));
  for (const [field, expect] of [
    ["firstPageButton", MALL_PAGER.first],
    ["prevPageButton", MALL_PAGER.prev],
    ["nextPageButton", MALL_PAGER.next],
    ["lastPageButton", MALL_PAGER.last],
  ]) {
    const node = mallPrefab.byName(mallContract.nodes[field]);
    const btn = buttonPropsOf(mallPrefab.objs, node);
    check(`${field} 是 lib/ToneButton.prefab 实例（#1689）`, btn.isInstance);
    check(
      `${field} 摆位 = layout.pagination（${expect.x},${expect.y}）`,
      btn.pos?.x === expect.x && btn.pos?.y === expect.y,
      `(${btn.pos?.x},${btn.pos?.y})`,
    );
    check(`${field} 尺寸 = pagination.buttonSize`, btn.size?.w === MALL_PAGER.buttonWidth && btn.size?.h === MALL_PAGER.buttonHeight);
    check(`${field} 挂在卡片区下（坐标是卡片区相对的）`, node?._parent?.__id__ === mallPrefab.objs.indexOf(mallList));
  }
  const indicator = mallPrefab.byName(mallContract.nodes.pageIndicator);
  check(
    "页码摆位 / 尺寸 = layout.pagination.pageIndicator",
    indicator?._lpos.x === MALL_PAGER.indicator.x && indicator?._lpos.y === MALL_PAGER.indicator.y && mallPrefab.sizeOf(indicator)?.width === MALL_PAGER.indicator.width,
  );
  check("页码挂在卡片区下", indicator?._parent?.__id__ === mallPrefab.objs.indexOf(mallList));

  // 空态提示：默认隐藏（renderPage 按当前页是否有货切）
  const emptyTip = mallPrefab.byName(mallContract.nodes.emptyTip);
  check("空态提示是 Label", !!mallPrefab.compOf(emptyTip, "cc.Label"));
  check("空态提示默认隐藏（渲染时按有没有货切）", emptyTip?._active === false);
  check("空态提示摆位 = layout.emptyTip", emptyTip?._lpos.x === MALL_EMPTY.x && emptyTip?._lpos.y === MALL_EMPTY.y);

  // 商品卡 prefab 还没建（#1689 登记待办）：滚动框留空，prefab 里不许有手画卡
  check("商城 prefab 里没有示意页签 / 示意卡", !["preview_tab_0", "preview_tab_2", "preview_card_0", "preview_card_2"].some((n) => !!mallPrefab.byName(n)));

  checkBody(mallPrefab, JSON.parse(read("assets/ui/components/dialogs/MallBody.ts.meta")).uuid, mallContract, "MallBody");

  //#endregion

  //#region B. 接线

  console.log("\n— B. 接线 —");
  for (const field of ["mailDialogPrefab", "mallDialogPrefab"]) {
    check(`Game 有 ${field} @property`, new RegExp(`@property\\(\\{ type: Prefab \\}\\)\\s*\\n\\s*${field}`).test(game));
  }
  check("Game import MailBody", /import MailBody from "\.\/components\/dialogs\/MailBody"/.test(game));
  check("Game import MallBody", /import MallBody from "\.\/components\/dialogs\/MallBody"/.test(game));
  check("Game start 注入邮件窗 prefab", /MailBody\.setPrefab\(this\.mailDialogPrefab\)/.test(game));
  check("Game start 注入商城窗 prefab", /MallBody\.setPrefab\(this\.mallDialogPrefab\)/.test(game));

  for (const [name, source] of Object.entries({ MailBody: mailBodySource, MallBody: mallBodySource })) {
    check(`${name}: 有 setPrefab / getPrefab`, /static setPrefab\(/.test(source) && /static getPrefab\(/.test(source));
    check(`${name}: 有 isComplete 自检`, /public isComplete\(\): boolean/.test(source));
    check(`${name}: onLoad 补全局默认字体`, /applyDefaultFont/.test(source));
    check(`${name}: Body 里不再有预览块引用（#1689）`, !/editorPreview/.test(source));
  }
  check("MailBody: onLoad 拦列表视口穿透", /blockClickThrough\(this\.list\)/.test(mailBodySource));
  // #1681：角标不再逐个持字段 —— 十枚 `dotXxx` / `dotLabelXxx` 收成页签条一条
  check(
    "MailBody: 页签条走 TabStrip（节点 + getter，嵌套实例里的组件引用不到）",
    /property\(\{ type: Node \}\)\s*\n\s*public tabBarNode: Node \| null = null;/.test(mailBodySource) &&
      /get tabBar\(\): TabStrip \| null/.test(mailBodySource),
  );
  check(
    "MailBody: 角标走 tabBar.setDot（数字与显隐、颜色归 Dot.prefab）",
    /public setDot\(key: MailChannelKey, text: string \| null\): void/.test(mailBodySource) && /this\.tabBar\?\.setDot\(key, text\)/.test(mailBodySource),
  );
  check(
    "MailBody: 抬头两键是 ToneButton（不再借 TabItem 两态）",
    /get claimAll\(\): ToneButton \| null/.test(mailBodySource) && /get announcement\(\): ToneButton \| null/.test(mailBodySource),
  );
  check("MallBody: 空态提示单独补字体（默认 inactive 进不了遍历）", /if \(this\.emptyTip\) UiHelper\.applyDefaultFont\(this\.emptyTip\)/.test(mallBodySource));

  check("邮件窗取 prefab 走 MailBody.getPrefab()", /MailBody\.getPrefab\(\)/.test(mailSource));
  check(
    "邮件窗缺件降级（warn + 退回手拼）",
    /private mountPrefab\(\): boolean/.test(mailSource) && /instantiate\(prefab\)/.test(mailSource) && /console\.warn\(/.test(mailSource) && /if \(!this\.mountPrefab\(\)\)/.test(mailSource),
  );
  check(
    "邮件窗页签条走 TabStrip.setup（文案 / 选中 / 回调一次给全）",
    /bar\.setup\(\{/.test(mailSource) && /keys: mailChannels\.map\(\(channel\) => channel\.key\)/.test(mailSource) && /onSelect: \(key\) => MailStore\.setChannel\(key\)/.test(mailSource),
  );
  check("邮件窗两态只切 active（TabItem 自己画）", /private paintTabs\(\)/.test(mailSource) && /this\.tabBar\?\.paint\(MailStore\.get\(\)\.channel\)/.test(mailSource));
  check("邮件窗角标走 view.setDot", /view\.setDot\(channel\.key,/.test(mailSource));
  check(
    "邮件窗抬头键走 ToneButton.onTap + setInteractable（禁用的键点了不触发）",
    /view\.claimAll\?\.onTap\(/.test(mailSource) && /view\.claimAll\?\.setInteractable\(/.test(mailSource),
  );
  check("邮件窗公告入口恒可用（不碰可用态）", /view\.announcement\?\.onTap\(\(\) => this\.options\.onOpenAnnouncement/.test(mailSource) && !/announcement\?\.setInteractable/.test(mailSource));
  check("邮件行仍由 createRow 建到 listContent", /private fillList\(content: Node/.test(mailSource) && /content\.addChild\(this\.createRow\(/.test(mailSource));
  check("邮件窗保留旧 renderTabs / createTab（legacy 路径）", /private renderTabs\(body: Node\)/.test(mailSource) && /private createTab\(key: MailChannelKey/.test(mailSource));

  check("商城窗取 prefab 走 MallBody.getPrefab()", /MallBody\.getPrefab\(\)/.test(mallSource));
  check(
    "商城窗缺件降级（warn + 退回逐件手拼）",
    /private mountPrefab\(dialog: Node\): boolean/.test(mallSource) && /instantiate\(prefab\)/.test(mallSource) && /console\.warn\(/.test(mallSource) && /if \(!this\.mountPrefab\(dialog\)\) this\.buildParts\(dialog\)/.test(mallSource),
  );
  check("商城窗卡片区与分页五件都来自 Body", /this\.cardArea = view\.list;/.test(mallSource) && /this\.pageIndicator = view\.pageIndicator/.test(mallSource));
  check("商城窗分页四键走 ToneButton.onTap → renderPage", /view\.firstPageButton\?\.onTap\(\(\) => this\.renderPage\(0\)/.test(mallSource) && /view\.lastPageButton\?\.onTap\(\(\) => this\.renderPage\(this\.pageCount - 1\)/.test(mallSource));
  check("商城窗页签仍建到 tabsRoot（分类数由运营配）", /this\.buildTabs\(this\.view\?\.tabsRoot \?\? dialog\)/.test(mallSource));
  check("商城窗卡片仍由 createCard 建到卡片区", /private createCard\(good: Goods, width: number, roleLevel: number\)/.test(mallSource) && /area\.addChild\(card\)/.test(mallSource));
  check("商城窗保留旧 buildParts / buildPagination（legacy 路径）", /private buildParts\(dialog: Node\)/.test(mallSource) && /private buildPagination\(area: Node\)/.test(mallSource));
  check("商城窗关窗清 view（不留悬挂引用）", /this\.limits = new Map\(\);\s*\n\s*this\.view = null;/.test(mallSource));

  for (const [field, prefabName] of [
    ["mailDialogPrefab", "MailDialog"],
    ["mallDialogPrefab", "MallDialog"],
  ]) {
    const uuid = JSON.parse(read(`assets/ui/prefabs/dialogs/${prefabName}.prefab.meta`)).uuid;
    check(`Game.scene 绑定 ${field} = ${prefabName}.prefab`, new RegExp(`"${field}": \\{\\s*\\n\\s*"__uuid__": "${uuid}"`).test(gameScene), "场景没绑 / uuid 与 meta 不一致");
  }

  //#endregion

  //#region C. 反证

  console.log("\n— C. 反证 —");
  const mailObjs = JSON.parse(read("assets/ui/prefabs/dialogs/MailDialog.prefab"));
  const mallObjs = JSON.parse(read("assets/ui/prefabs/dialogs/MallDialog.prefab"));
  // 嵌套实例的占位节点没有 `_name`（名字来自目标 prefab），别让它变成 undefined（#1662）
  const namesOf = (objs) => objs.filter((o) => o.__type__ === "cc.Node" && typeof o._name === "string").map((o) => o._name);

  check("反证：不存在的节点名拿不到", !namesOf(mailObjs).includes("不存在的节点名") && !namesOf(mallObjs).includes("不存在的节点名"));
  check("反证：不存在的脚本 uuid 判不出", !mailObjs.some((o) => o.__type__ === compressUuid("00000000-0000-0000-0000-000000000000")));
  check("反证：契约键写错拿不到", !("nonexistent" in mailContract.nodes) && !("nonexistent" in mallContract.nodes));

  // 页脚自 #1673 起整体退役：configs 侧也不该再有 footTextWidth / footTexts（反证守住回潮）
  check(
    "反证：两窗 layout 都已无页脚字段（#1673）",
    !/footTextWidth|footTexts/.test(mailLayout) && !/footTextWidth|footTexts/.test(mallGen),
    "configs 里还能搜到页脚键 = 页脚没退役干净",
  );

  // 页签条（#1681）：槽位从左到右单调递增，且不压到抬头那一行
  const tabBarPrefabObjs = JSON.parse(read("assets/ui/prefabs/lib/TabBar.prefab"));
  const slotXs = [0, 1, 2, 3, 4, 5].map((i) => {
    const stub = tabBarPrefabObjs.find((o) => o.__type__ === "cc.Node" && o._name === `Tab${i}`);
    const info = tabBarPrefabObjs[stub._prefab.__id__];
    const lpos = tabBarPrefabObjs[info.instance.__id__].propertyOverrides
      .map((r) => tabBarPrefabObjs[r.__id__])
      .find((o) => JSON.stringify(o.propertyPath) === JSON.stringify(["_lpos"]));
    return lpos.value.x;
  });
  check("反证：TabBar 六个槽位从左到右单调递增", slotXs.every((x, i) => i === 0 || slotXs[i - 1] < x), slotXs.join(","));
  check("反证：六个槽位关于 0 对称居中", slotXs[0] === -slotXs[5] && slotXs[1] === -slotXs[4] && slotXs[2] === -slotXs[3], slotXs.join(","));
  check("反证：页签条不与小结 / 抬头键同高（不叠字）", MAIL_TAB.y < MAIL_SUMMARY.y && MAIL_TAB.y < MAIL_CLAIM.y);

  // 角标载体：Dot.prefab 实例（TabItem.prefab 的 TabDot 子件），不是裸 Graphics
  const tabItemPrefabObjs = JSON.parse(read("assets/ui/prefabs/lib/TabItem.prefab"));
  const tabDotStub = tabItemPrefabObjs.find((o) => o.__type__ === "cc.Node" && o._name === "TabDot");
  const tabDotInfo = tabItemPrefabObjs[tabDotStub._prefab.__id__];
  const dotPrefabMeta = JSON.parse(read("assets/ui/prefabs/lib/Dot.prefab.meta"));
  check("反证：TabItem 的红点子件是 Dot.prefab 实例（不是 FillCircle）", tabDotInfo.asset.__uuid__ === dotPrefabMeta.uuid);
  const tabDotOverrides = tabItemPrefabObjs[tabDotInfo.instance.__id__].propertyOverrides.map((r) => tabItemPrefabObjs[r.__id__]);
  const tabDotPos = tabDotOverrides.find((o) => JSON.stringify(o.propertyPath) === JSON.stringify(["_lpos"]))?.value;
  check(`反证：红点偏移 = layout.tabs.dotOffset（${mailDotOffset.x},${mailDotOffset.y}）`, tabDotPos?.x === mailDotOffset.x && tabDotPos?.y === mailDotOffset.y, `${tabDotPos?.x},${tabDotPos?.y}`);
  check(
    "反证：红点缺省隐藏（否则每颗页签都挂一个点）",
    tabDotOverrides.some((o) => JSON.stringify(o.propertyPath) === JSON.stringify(["_active"]) && o.value === false),
  );

  // 行 / 页签 / 卡片名不进 prefab
  const mailRuntimeRows = namesOf(mailObjs).filter((n) => /^mail_(title|desc|flag|meta|action|remove)_/.test(n));
  check("反证：邮件行名不进 prefab（数据驱动，运行时按 MailStore 建）", mailRuntimeRows.length === 0, mailRuntimeRows.join(","));
  const mallRuntimeTabs = namesOf(mallObjs).filter((n) => /^mall_tab_/.test(n));
  check("反证：分类页签名不进 prefab（数量随运营配）", mallRuntimeTabs.length === 0, mallRuntimeTabs.join(","));
  const mallRuntimeCards = namesOf(mallObjs).filter((n) => /^mall_(card|good|buy)_/.test(n));
  check("反证：商品卡片名不进 prefab（每页整批重建）", mallRuntimeCards.length === 0, mallRuntimeCards.join(","));

  // 分页五件必须是卡片区的子节点（否则坐标会偏）
  const pagerFields = ["firstPageButton", "prevPageButton", "nextPageButton", "lastPageButton", "pageIndicator"];
  /** #1689：四枚分页键是 lib 实例（摆位在 override 里），页码是实体 Label（摆位在节点上） */
  const pagerPosOf = (f) => {
    const node = mallPrefab.byName(mallContract.nodes[f]);
    const btn = buttonPropsOf(mallPrefab.objs, node);
    return btn.isInstance ? btn.pos : node?._lpos;
  };
  check(
    "反证：分页五件全部挂在卡片区下（不是弹窗根）",
    pagerFields.every((f) => mallPrefab.byName(mallContract.nodes[f])?._parent?.__id__ === mallPrefab.objs.indexOf(mallList)),
  );
  check(
    "反证：分页五件不在卡片区可视范围内（y 低于 -119 —— 与卡片不重叠）",
    pagerFields.every((f) => (pagerPosOf(f)?.y ?? 0) < -MALL_LIST.height / 2),
    pagerFields.map((f) => `${f}:${pagerPosOf(f)?.y}`).join(" "),
  );

  // 两个容器确实空（内容运行时建）
  check("反证：页签容器里没有子节点（页签运行时建）", (mallPrefab.byName(mallContract.nodes.tabsRoot)?._children ?? []).length === 0);
  check(
    "反证：卡片区里只有分页五件（没有卡片）",
    mallPrefab.childrenOf(mallList).length === pagerFields.length,
    `${mallPrefab.childrenOf(mallList).length} 个子节点`,
  );

  check("反证：空态提示不是默认可见（否则商店一打开就压在卡片上）", mallPrefab.byName(mallContract.nodes.emptyTip)?._active === false);
  check("反证：错 uuid 的 meta 与场景对不上", "00000000-0000-0000-0000-000000000000" !== JSON.parse(read("assets/ui/prefabs/dialogs/MailDialog.prefab.meta")).uuid);
  check("反证：两窗 prefab 的 uuid 互不相同", JSON.parse(read("assets/ui/prefabs/dialogs/MailDialog.prefab.meta")).uuid !== JSON.parse(read("assets/ui/prefabs/dialogs/MallDialog.prefab.meta")).uuid);

  //#endregion

  if (failures === 0) {
    console.log("\nPASS：邮件窗 + 商城窗 prefab（结构 / 接线 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
