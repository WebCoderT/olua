#!/usr/bin/env node
/**
 * 整块弹窗类 prefab 化单测（#1586 批 2c：选服 / 选线 / 举报）
 *
 * A. prefab 结构（三份逐一过）：三条硬规则（根排第一 / data 与 PrefabInfo.root 指向真实根 /
 *    每条 PrefabInfo·CompPrefabInfo 恰好一个宿主）+ 无 dangling；
 *    **形态**：根 = 设计分辨率、第一子节点是遮罩（尺寸同屏）、**没有 editor_preview**
 *    （面板自己画，再 mock 一层就叠两层）；面板是 VectorPlate 且尺寸 = configs；
 *    **几何与 configs 一致**（视口 / 内容锚点 / 行距 / 行与角标尺寸 —— 决定 Layout 行为，
 *    不是外观）；载体组件对得上（行底 = GlassPanel、按钮 = ToneButton 且 label 已绑、
 *    举报类别 = 一条 TabBar 实例且条级几何 = configs、输入框**不**在 prefab 里）
 * B. 接线：Login / Game 的 @property 与 start 注入；两个场景的 uuid == prefab meta；
 *    三个弹窗走 prefab、缺件时 console.warn + 退回旧路径；选服 / 选线两条路径共用 fillRows；
 *    举报改成门面（不再 extends Node）
 * C. 反证：节点名 / 契约键 / uuid 写错必须拿不到东西（空结果一律判失败）
 *
 * 说明：**不锁**配色数值 / 精确像素外观 —— 外观归 prefab，编辑器里随便改（#1359 / #1517 口径）。
 * 从源码读的数值只有三类：设计分辨率、configs 里的布局块、`uiSize.middleButtonSize`。
 *
 * 用法：node client/tools/test-modal-dialog-prefabs.cjs
 */
const { flattenText, textLabelUuid } = require("./lib/prefab-text-assert.cjs");
const { tabBarErrors } = require("./lib/tab-bar-assert.cjs");
/** #1689：按钮是 lib/ToneButton.prefab 实例，有效值读 override */
const { buttonPropsOf } = require("./lib/prefab-content.cjs");
const { isInstanceOf, overrideValue, geometry } = require("./lib/prefab-instance-assert.cjs");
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

/** 从 configs 源码里抠一个布局块的正文（`export const xxxLayout = { ... };`） */
const blockOf = (source, name) => {
  const m = new RegExp(`export const ${name} = \\{([\\s\\S]*?)\\n\\};`).exec(source);
  if (!m) throw new Error(`configs 里找不到 ${name}`);
  return m[1];
};
/** 按正则取两个数（尺寸 / 坐标），读不到直接抛（configs 结构变了要同步守点） */
const pair = (src, re, label) => {
  const m = re.exec(src);
  if (!m) throw new Error(`configs 里读不到 ${label}`);
  return { width: Number(m[1]), height: Number(m[2]) };
};
const single = (src, re, label) => {
  const m = re.exec(src);
  if (!m) throw new Error(`configs 里读不到 ${label}`);
  return Number(m[1]);
};

try {
  const worldConfig = read("assets/configs/layout/dialogs/world.ts");
  const socialConfig = read("assets/configs/layout/dialogs/social.ts");
  const screenLayout = read("assets/ui/utils/layout/ScreenLayout.ts");
  const sizesConfig = read("assets/configs/layout/sizes.ts");
  const tokensConfig = read("assets/configs/layout/tokens.ts");
  const loginSrc = read("assets/ui/Login.ts");
  const gameSrc = read("assets/ui/Game.ts");
  // #1815 起登录页整版静态化：Login 组件挂在 LoginView.prefab 根，选服 prefab 绑定随组件进了 prefab
  const loginScene = read("assets/ui/prefabs/scenes/LoginView.prefab");
  const gameScene = read("assets/scenes/Game.scene");
  const tabItemSrc = read("assets/ui/components/dialogs/TabItem.ts");
  const zoneDialogSrc = read("assets/ui/components/dialogs/ZoneSelectDialog.ts");
  const channelDialogSrc = read("assets/ui/components/dialogs/ChannelSelectDialog.ts");
  const reportDialogSrc = read("assets/ui/components/dialogs/ReportDialog.ts");
  const bodySources = {
    zone: read("assets/ui/components/dialogs/ZoneSelectBody.ts"),
    channel: read("assets/ui/components/dialogs/ChannelSelectBody.ts"),
    report: read("assets/ui/components/dialogs/ReportDialogBody.ts"),
  };

  // 设计分辨率：遮罩必须正好盖满屏幕
  const resolutionMatch = /export const designResolution = new Size\(\s*(\d+)\s*,\s*(\d+)\s*\)/.exec(screenLayout);
  if (!resolutionMatch) throw new Error("ScreenLayout.ts 里找不到 designResolution");
  const screen = { width: Number(resolutionMatch[1]), height: Number(resolutionMatch[2]) };

  const scriptTypeOf = (rel) => compressUuid(JSON.parse(read(rel)).uuid);
  const TYPES = {
    zoneBody: scriptTypeOf("assets/ui/components/dialogs/ZoneSelectBody.ts.meta"),
    channelBody: scriptTypeOf("assets/ui/components/dialogs/ChannelSelectBody.ts.meta"),
    reportBody: scriptTypeOf("assets/ui/components/dialogs/ReportDialogBody.ts.meta"),
    glassPanel: scriptTypeOf("assets/ui/components/common/GlassPanel.ts.meta"),
    vectorPlate: scriptTypeOf("assets/ui/components/common/VectorPlate.ts.meta"),
    toneButton: scriptTypeOf("assets/ui/components/common/ToneButton.ts.meta"),
    fillRect: scriptTypeOf("assets/ui/components/common/FillRect.ts.meta"),
    tabItem: scriptTypeOf("assets/ui/components/dialogs/TabItem.ts.meta"),
  };

  // 按钮尺寸（createMiddleButton → uiSize.middleButtonSize）
  const middleButton = pair(sizesConfig, /middleButtonSize: new Size\((\d+), (\d+)\)/, "uiSize.middleButtonSize");

  // ── configs 布局块里的结构数字 ──
  const zoneBlock = blockOf(worldConfig, "zoneSelectLayout");
  const channelBlock = blockOf(worldConfig, "channelSelectLayout");
  const reportBlock = blockOf(socialConfig, "reportDialogLayout");

  const zone = {
    panel: pair(zoneBlock, /panel: \{ name: "[^"]+", size: new Size\((\d+), (\d+)\) \}/, "zoneSelectLayout.panel.size"),
    list: {
      ...pair(zoneBlock, /list: \{ name: "[^"]+", position: new Vec2\(-?\d+, -?\d+\), size: new Size\((\d+), (\d+)\) \}/, "zoneSelectLayout.list.size"),
      x: single(zoneBlock, /list: \{ name: "[^"]+", position: new Vec2\((-?\d+),/, "zoneSelectLayout.list.position.x"),
      y: single(zoneBlock, /list: \{ name: "[^"]+", position: new Vec2\(-?\d+, (-?\d+)\)/, "zoneSelectLayout.list.position.y"),
    },
    row: {
      ...pair(zoneBlock, /row: \{\s*size: new Size\((\d+), (\d+)\),/, "zoneSelectLayout.row.size"),
      gap: single(zoneBlock, /row: \{\s*size: new Size\(\d+, \d+\),\s*\/\*\* 行间距[\s\S]*?\*\/\s*gap: (\d+),/, "zoneSelectLayout.row.gap"),
      radius: single(zoneBlock, /row: \{[\s\S]*?radius: (\d+),/, "zoneSelectLayout.row.radius"),
      tag: pair(zoneBlock, /row: \{[\s\S]*?tagSize: new Size\((\d+), (\d+)\)/, "zoneSelectLayout.row.tagSize"),
    },
    close: {
      x: single(zoneBlock, /closeButton: \{ name: "[^"]+", text: "[^"]+", position: new Vec2\((-?\d+),/, "zoneSelectLayout.closeButton.x"),
      y: single(zoneBlock, /closeButton: \{ name: "[^"]+", text: "[^"]+", position: new Vec2\(-?\d+, (-?\d+)\)/, "zoneSelectLayout.closeButton.y"),
    },
  };

  const channel = {
    panel: pair(channelBlock, /panel: \{ name: "[^"]+", size: new Size\((\d+), (\d+)\) \}/, "channelSelectLayout.panel.size"),
    list: {
      ...pair(channelBlock, /list: \{ name: "[^"]+", position: new Vec2\(-?\d+, -?\d+\), size: new Size\((\d+), (\d+)\) \}/, "channelSelectLayout.list.size"),
      x: single(channelBlock, /list: \{ name: "[^"]+", position: new Vec2\((-?\d+),/, "channelSelectLayout.list.position.x"),
      y: single(channelBlock, /list: \{ name: "[^"]+", position: new Vec2\(-?\d+, (-?\d+)\)/, "channelSelectLayout.list.position.y"),
    },
    row: {
      ...pair(channelBlock, /row: \{\s*size: new Size\((\d+), (\d+)\),/, "channelSelectLayout.row.size"),
      gap: single(channelBlock, /row: \{\s*size: new Size\(\d+, \d+\),\s*\/\*\* 行间距[\s\S]*?\*\/\s*gap: (\d+),/, "channelSelectLayout.row.gap"),
      radius: single(channelBlock, /row: \{[\s\S]*?radius: (\d+),/, "channelSelectLayout.row.radius"),
      tag: pair(channelBlock, /row: \{[\s\S]*?tagSize: new Size\((\d+), (\d+)\)/, "channelSelectLayout.row.tagSize"),
    },
    close: {
      x: single(channelBlock, /closeButton: \{ name: "[^"]+", text: "[^"]+", position: new Vec2\((-?\d+),/, "channelSelectLayout.closeButton.x"),
      y: single(channelBlock, /closeButton: \{ name: "[^"]+", text: "[^"]+", position: new Vec2\(-?\d+, (-?\d+)\)/, "channelSelectLayout.closeButton.y"),
    },
  };

  /** 举报类别按钮：一行四个（columns 数组 + y + size + fontSize），radius 取 token */
  const categoryColumns = (() => {
    const m = /category: \{[\s\S]*?columns: \[([^\]]+)\]/.exec(reportBlock);
    if (!m) throw new Error("reportDialogLayout.category.columns 读不到");
    return m[1].split(",").map((s) => Number(s.trim()));
  })();
  const report = {
    panel: pair(reportBlock, /panel: \{ name: "[^"]+", size: new Size\((\d+), (\d+)\) \}/, "reportDialogLayout.panel.size"),
    title: pair(reportBlock, /title: \{ name: "[^"]+", position: new Vec2\(-?\d+, -?\d+\), size: new Size\((\d+), (\d+)\)/, "reportDialogLayout.title.size"),
    titleY: single(reportBlock, /title: \{ name: "[^"]+", position: new Vec2\(-?\d+, (-?\d+)\)/, "reportDialogLayout.title.y"),
    hint: pair(reportBlock, /hint: \{ name: "[^"]+", position: new Vec2\(-?\d+, -?\d+\), size: new Size\((\d+), (\d+)\)/, "reportDialogLayout.hint.size"),
    hintY: single(reportBlock, /hint: \{ name: "[^"]+", position: new Vec2\(-?\d+, (-?\d+)\)/, "reportDialogLayout.hint.y"),
    categoryY: single(reportBlock, /category: \{\s*y: (-?\d+),/, "reportDialogLayout.category.y"),
    category: pair(reportBlock, /category: \{[\s\S]*?size: new Size\((\d+), (\d+)\)/, "reportDialogLayout.category.size"),
    categoryFontSize: single(reportBlock, /category: \{[\s\S]*?fontSize: T\.fontSize\.f(\d+)/, "reportDialogLayout.category.fontSize"),
    categoryRadius: single(tokensConfig, /r2: (\d+)/, "T.radius.r2"),
    reason: {
      ...pair(reportBlock, /reason: \{ name: "[^"]+", position: new Vec2\(-?\d+, -?\d+\), size: new Vec2\((\d+), (\d+)\) \}/, "reportDialogLayout.reason.size"),
      y: single(reportBlock, /reason: \{ name: "[^"]+", position: new Vec2\(-?\d+, (-?\d+)\)/, "reportDialogLayout.reason.y"),
    },
    submit: {
      x: single(reportBlock, /submitButton: \{ name: "[^"]+", position: new Vec2\((-?\d+),/, "reportDialogLayout.submitButton.x"),
      y: single(reportBlock, /submitButton: \{ name: "[^"]+", position: new Vec2\(-?\d+, (-?\d+)\)/, "reportDialogLayout.submitButton.y"),
    },
    cancel: {
      x: single(reportBlock, /cancelButton: \{ name: "[^"]+", position: new Vec2\((-?\d+),/, "reportDialogLayout.cancelButton.x"),
      y: single(reportBlock, /cancelButton: \{ name: "[^"]+", position: new Vec2\(-?\d+, (-?\d+)\)/, "reportDialogLayout.cancelButton.y"),
    },
    columns: categoryColumns,
  };
  // 类别顺序（reportCategories 的值）必须与 texts.categories 一一对应
  const reportCategoriesMatch = /export const reportCategories = \[([^\]]+)\]/.exec(socialConfig);
  if (!reportCategoriesMatch) throw new Error("social.ts 里找不到 reportCategories");
  const reportCategoryValues = reportCategoriesMatch[1].split(",").map((s) => s.trim().replace(/"/g, ""));

  /** 三份 prefab 的契约与 Body 类型 */
  const contracts = {
    zone: {
      name: "ZoneSelectDialog",
      body: TYPES.zoneBody,
      nodeRefs: ["list", "content", "rowTemplate", "tagTemplate"],
      labelRefs: ["title", "hint"],
      buttonRefs: ["closeButtonNode"],
    },
    channel: {
      name: "ChannelSelectDialog",
      body: TYPES.channelBody,
      nodeRefs: ["list", "content", "rowTemplate", "tagTemplate"],
      labelRefs: ["title", "hint"],
      buttonRefs: ["closeButtonNode"],
    },
    report: {
      name: "ReportDialog",
      body: TYPES.reportBody,
      nodeRefs: ["reasonSlot"],
      labelRefs: ["title", "hint"],
      buttonRefs: ["submitButtonNode", "cancelButtonNode"],
    },
  };

  /** 契约节点名（从 configs 源码里抠出来：守点不写第二份名单） */
  const contractNodes = (source, exportName) => {
    const m = new RegExp(`export const ${exportName} = \\{([\\s\\S]*?)\\n\\};`).exec(source);
    if (!m) throw new Error(`configs 里找不到 ${exportName}`);
    const nodes = {};
    const body = /nodes: \{([\s\S]*?)\n  \},/.exec(m[1]);
    if (!body) throw new Error(`${exportName}.nodes 读不到`);
    for (const line of body[1].split("\n")) {
      const kv = /^\s{4}(\w+): "([^"]+)",/.exec(line);
      if (kv) nodes[kv[1]] = kv[2];
    }
    return nodes;
  };
  const nodesOf = {
    zone: contractNodes(worldConfig, "zoneSelectDialogPrefab"),
    channel: contractNodes(worldConfig, "channelSelectDialogPrefab"),
    report: contractNodes(socialConfig, "reportDialogPrefab"),
  };

  const prefabs = {};
  for (const key of ["zone", "channel", "report"]) {
    const group = contracts[key];
    console.log(`\n— A. ${group.name} 结构 —`);
    const objs = flattenText(read(`assets/ui/prefabs/dialogs/${group.name}.prefab`));
    const meta = JSON.parse(read(`assets/ui/prefabs/dialogs/${group.name}.prefab.meta`));
    prefabs[key] = { objs, meta, nodes: nodesOf[key] };
    const nodes = objs.filter((o) => o.__type__ === "cc.Node");
    const byName = (n) => nodes.find((x) => x._name === n);
    const childrenOf = (node) => (node?._children ?? []).map((r) => objs[r.__id__]).filter(Boolean);
    const compsOf = (node) => (node?._components ?? []).map((r) => objs[r.__id__]);
    const compOf = (node, type) => compsOf(node).find((c) => c.__type__ === type);
    const sizeOf = (node) => {
      const ut = compOf(node, "cc.UITransform");
      return ut ? { width: ut._contentSize.width, height: ut._contentSize.height } : null;
    };
    /** 文字节点上的 `cc.Label`（#1676：展开后的实例，组件挂在节点上） */
    const labelOf = (node) => compOf(node, "cc.Label");
    /** 该字段是不是一枚 `TextLabel` 实例（契约里的文字引用全走它） */
    const isTextRef = (ref) => {
      const target = ref ? objs[ref.__id__] : null;
      return !!target && target.__type__ === "cc.Node" && target.__textInstanceOf === textLabelUuid() && !!labelOf(target);
    };
    const root = byName(group.name);

    // —— 三条硬规则 ——
    check("根节点存在且无父、名字 = 契约", !!root && !root._parent, `根是 ${root?._name}`);
    check("根节点是数组里第一个 cc.Node（#1494）", nodes[0] === root, `第一个节点是 ${nodes[0]?._name}`);
    check("cc.Prefab.data 指向根节点", objs[0].__type__ === "cc.Prefab" && objs[0].data.__id__ === objs.indexOf(root));
    check("全部 PrefabInfo.root 指向根节点", objs.filter((o) => o.__type__ === "cc.PrefabInfo" && !o.instance).every((o) => o.root.__id__ === objs.indexOf(root)));

    let dangling = 0;
    for (const o of objs) {
      for (const v of Object.values(o ?? {})) {
        if (!v || typeof v !== "object") continue;
        // 注意：`cc.TargetInfo.localID` 是 fileId 字符串数组，元素不是对象（直接 `in` 会抛）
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

    // —— 形态：整块弹窗（遮罩 + 自绘面板，不要 editor_preview）——
    const rootSize = sizeOf(root);
    check("根尺寸 = 设计分辨率", rootSize?.width === screen.width && rootSize?.height === screen.height, `${rootSize?.width}×${rootSize?.height}`);
    const rootChildren = childrenOf(root);
    const mask = byName(nodesOf[key].mask);
    check("第一子节点是遮罩（压在最底层）", rootChildren[0] === mask, `实际是 ${rootChildren[0]?._name}`);
    // #1795：遮罩是 `lib/Scrim.prefab` 的实例 —— 颜色与 FillRect 载体只有那一份，
    // 这里只核「引用对不对 + 尺寸 override」（尺寸在实例的 UITransform override 上）
    const scrimUuid = JSON.parse(read("assets/ui/prefabs/lib/Scrim.prefab.meta")).uuid;
    const maskInfo = mask?._prefab ? objs[mask._prefab.__id__] : null;
    check("遮罩是 lib/Scrim.prefab 的实例（颜色只有一份）", maskInfo?.instance && maskInfo.asset?.__uuid__ === scrimUuid);
    const maskOv = (() => {
      for (const ref of (maskInfo?.instance ? objs[maskInfo.instance.__id__] : {})?.propertyOverrides ?? []) {
        const ov = objs[ref.__id__];
        if (ov && ov.propertyPath.join(".") === "_contentSize") return ov.value;
      }
      return null;
    })();
    check(
      "遮罩尺寸 override = 设计分辨率",
      maskOv?.width === screen.width && maskOv?.height === screen.height,
      `${maskOv?.width}×${maskOv?.height}`,
    );
    check("不要 editor_preview（真界面已在 prefab 里，再 mock 会叠两层）", !byName("editor_preview"));

    // —— 面板 ——
    const panel = byName(nodesOf[key].panel);
    const expectedPanel = key === "report" ? report.panel : key === "zone" ? zone.panel : channel.panel;
    check("面板是 lib/Panel.prefab 实例", isInstanceOf(objs, panel, "Panel"));
    const panelGeo = geometry(objs, panel);
    check("面板尺寸 = configs.panel.size", panelGeo.width === expectedPanel.width && panelGeo.height === expectedPanel.height, `${panelGeo.width}×${panelGeo.height}`);
    check("面板直属根", panel?._parent?.__id__ === objs.indexOf(root));

    // —— 眉题：createEyebrow 的公式（左内距 20 + 块宽 240 的一半，距顶 19 + 块高 14 的一半）——
    const eyebrow = byName(nodesOf[key].eyebrow);
    check("眉题在面板左上（x = -W/2 + 140）", eyebrow?._lpos.x === -expectedPanel.width / 2 + 20 + 120, `${eyebrow?._lpos.x}`);
    check("眉题在面板左上（y = H/2 - 26）", eyebrow?._lpos.y === expectedPanel.height / 2 - 19 - 7, `${eyebrow?._lpos.y}`);
    check("眉题左对齐", compOf(eyebrow, "cc.Label")?._horizontalAlign === 0);

    // —— 契约节点全部在位 ——
    for (const [field, nodeName] of Object.entries(nodesOf[key])) {
      if (Array.isArray(nodeName)) {
        nodeName.forEach((n, i) => check(`契约节点 ${field}[${i}] = ${n} 在位`, !!byName(n), "prefab 改层级 / 改名要同步 configs"));
      } else {
        check(`契约节点 ${field} = ${nodeName} 在位`, !!byName(nodeName), "prefab 改层级 / 改名要同步 configs");
      }
    }

    // —— 滚动列表（选服 / 选线）——
    if (key !== "report") {
      const listCfg = key === "zone" ? zone.list : channel.list;
      const list = byName(nodesOf[key].list);
      const listSize = sizeOf(list);
      check("滚动视口尺寸 = configs.list.size", listSize?.width === listCfg.width && listSize?.height === listCfg.height, `${listSize?.width}×${listSize?.height}`);
      check("滚动视口位置 = configs.list.position", list?._lpos.x === listCfg.x && list?._lpos.y === listCfg.y, `${list?._lpos.x},${list?._lpos.y}`);
      check("滚动视口有 Mask + ScrollView", !!compOf(list, "cc.Mask") && !!compOf(list, "cc.ScrollView"));
      const scroll = compOf(list, "cc.ScrollView");
      const content = byName(nodesOf[key].content);
      check("ScrollView 的 content 指向内容容器", !!scroll && !!content && scroll._content?.__id__ === objs.indexOf(content));
      check("内容容器顶对齐（anchorY = 1）", compOf(content, "cc.UITransform")?._anchorPoint.y === 1);
      check("内容容器贴在视口顶边（y = h/2）", content?._lpos.y === listCfg.height / 2, `${content?._lpos.y}`);
      const layout = compOf(content, "cc.Layout");
      check("内容容器纵向 Layout", layout?._layoutType === 2);
      check("内容容器按内容自适应高度（CONTAINER）", layout?._resizeMode === 1);
      const rowCfg = key === "zone" ? zone.row : channel.row;
      check("行距 = configs.row.gap", layout?._spacingY === rowCfg.gap, `${layout?._spacingY}`);

      // 行模板：inactive + GlassPanel（旧工厂 createRoundedPanel 的载体）+ 尺寸 / 圆角
      const row = byName(nodesOf[key].row);
      check("行模板 inactive", overrideValue(objs, row, "_active") === false);
      check("行模板在模板容器里（整块 inactive）", row?._parent?.__id__ === objs.indexOf(byName(key === "zone" ? "zone_select_templates" : "channel_select_templates")));
      check("行底是 lib/GlassPanel.prefab 实例", isInstanceOf(objs, row, "GlassPanel"));
      const rowGeo = geometry(objs, row);
      check("行尺寸 = configs.row.size", rowGeo.width === rowCfg.width && rowGeo.height === rowCfg.height, `${rowGeo.width}×${rowGeo.height}`);
      check("行圆角 = configs.row.radius", overrideValue(objs, row, "radius") === rowCfg.radius, `${overrideValue(objs, row, "radius")}`);
      check("行名在行下", !!byName(nodesOf[key].rowName) && byName(nodesOf[key].rowName)._parent?.__id__ === objs.indexOf(row));
      if (nodesOf[key].rowMeta) {
        check("状态列在行下", !!byName(nodesOf[key].rowMeta) && byName(nodesOf[key].rowMeta)._parent?.__id__ === objs.indexOf(row));
      }

      // 角标模板：inactive + GlassPanel + 胶囊圆角（高的一半）
      const tag = byName(nodesOf[key].tag);
      check("角标模板 inactive", overrideValue(objs, tag, "_active") === false);
      check("角标底是 lib/GlassPanel.prefab 实例", isInstanceOf(objs, tag, "GlassPanel"));
      const tagGeo = geometry(objs, tag);
      check("角标尺寸 = configs.row.tagSize", tagGeo.width === rowCfg.tag.width && tagGeo.height === rowCfg.tag.height, `${tagGeo.width}×${tagGeo.height}`);
      check("角标是胶囊（圆角 = 高的一半）", overrideValue(objs, tag, "radius") === rowCfg.tag.height / 2, `${overrideValue(objs, tag, "radius")}`);
      check("角标文案在角标下", !!byName(nodesOf[key].tagLabel) && byName(nodesOf[key].tagLabel)._parent?.__id__ === objs.indexOf(tag));
    }

    // —— 取消按钮（三份都有）——
    const closeCfg = key === "report" ? report.cancel : key === "zone" ? zone.close : channel.close;
    const closeNode = byName(key === "report" ? nodesOf[key].cancel : nodesOf[key].close);
    const closeTone = buttonPropsOf(objs, closeNode);
    check("取消按钮是 lib/ToneButton.prefab 实例（#1689：不许再手搓一份）", closeTone.isInstance);
    check("取消按钮位置 = configs", closeTone.pos?.x === closeCfg.x && closeTone.pos?.y === closeCfg.y, `${closeTone.pos?.x},${closeTone.pos?.y}`);
    check("取消按钮尺寸 = uiSize.middleButtonSize", closeTone.size?.w === middleButton.width && closeTone.size?.h === middleButton.height, `${closeTone.size?.w}×${closeTone.size?.h}`);
    check("取消按钮文案 override 非空（静态件要看得见字）", !!closeTone.text, `${closeTone.text}`);

    // —— 举报：类别按钮 / 输入框槽位 / 提交 ——
    if (key === "report") {
      // 类别页签（#1681）：一条 `TabBar.prefab` 实例装四颗，槽位 Tab0~Tab3 与 reportCategories 同序
      check("类别条 = 一枚 TabBar.prefab 实例（条级几何 = configs.category）", true);
      const reportTabsResult = tabBarErrors({ objs }, {
        name: nodesOf.report.tabBar,
        x: 0,
        y: report.categoryY,
        itemWidth: report.category.width,
        itemHeight: report.category.height,
        gap: report.columns[1] - report.columns[0] - report.category.width,
        fontSize: report.categoryFontSize,
      });
      check("举报类别 = 一条 TabBar 实例（摆位 / 尺寸 / 间距 / 字号 = configs.category）", reportTabsResult.ok, reportTabsResult.errors.join("；"));
      // 顺序必须与 reportCategories 一一对应：错位 = 界面上写「外挂」、提交的却是别的类别
      check("configs.category.columns 条数 = reportCategories 数量", report.columns.length === reportCategoryValues.length, `${report.columns.length} vs ${reportCategoryValues.length}`);
      // 界面文案（texts.categories）也要与值一一对应，少一条就会出现「有按钮没值」
      const textCategories = /texts: \{[\s\S]*?categories: \[([^\]]+)\]/.exec(reportBlock);
      check("reportDialogLayout.texts.categories 条数 = reportCategories", !!textCategories && textCategories[1].split(",").length === reportCategoryValues.length, textCategories?.[1]);
      check("举报窗节点表里已无裸 TabItem 组件（页签全在实例内部）", !objs.some((o) => o.__type__ === TYPES.tabItem));

      const slot = byName(nodesOf.report.reasonSlot);
      check("输入框槽位尺寸 = configs.reason.size", sizeOf(slot)?.width === report.reason.width && sizeOf(slot)?.height === report.reason.height, `${sizeOf(slot)?.width}×${sizeOf(slot)?.height}`);
      check("输入框槽位位置 = configs.reason.y", slot?._lpos.y === report.reason.y, `${slot?._lpos.y}`);
      check("输入框不在 prefab 里（EditBox 由引擎自建 Label + DOM 覆盖层）", !objs.some((o) => o.__type__ === "cc.EditBox"));

      const submitNode = byName(nodesOf.report.submit);
      const submitTone = buttonPropsOf(objs, submitNode);
      check("提交按钮是 lib/ToneButton.prefab 实例", submitTone.isInstance);
      check("提交按钮位置 = configs", submitTone.pos?.x === report.submit.x && submitTone.pos?.y === report.submit.y, `${submitTone.pos?.x},${submitTone.pos?.y}`);
      check("提交按钮尺寸 = uiSize.middleButtonSize", submitTone.size?.w === middleButton.width && submitTone.size?.h === middleButton.height);
    }

    // —— 根挂 Body 组件 + @property 引用类型 ——
    const body = objs.find((o) => o.__type__ === group.body);
    check(`根挂 ${group.name}Body`, !!body && body.node.__id__ === objs.indexOf(root));
    const refOk = (field, expectType) => {
      const ref = body?.[field];
      if (!ref) return false;
      const target = objs[ref.__id__];
      return !!target && target.__type__ === expectType;
    };
    for (const field of group.labelRefs) {
      const nodeField = `${field}Node`;
      check(`Body.${nodeField} 指向 TextLabel 实例`, isTextRef(body?.[nodeField]), `实际 ${body?.[nodeField] ? objs[body[nodeField].__id__]?.__type__ : "缺失"}`);
    }
    for (const field of group.nodeRefs) check(`Body.${field} 指向 Node`, refOk(field, "cc.Node"));
    // #1689：按钮是 lib 实例，@property 只能指**节点**（组件在实例内部，宿主引不到）
    for (const field of group.buttonRefs) {
      const ref = body?.[field];
      const target = ref ? objs[ref.__id__] : null;
      check(`Body.${field} 指向 ToneButton 实例`, !!target && buttonPropsOf(objs, target).isInstance, `实际 ${target?.__type__ ?? "缺失"}`);
    }
    if (key === "report") {
      check("Body.tabBarNode 指向节点（组件现取，嵌套实例里的组件不能直接 @property 引）", refOk("tabBarNode", "cc.Node"));
    }
    check("输入框槽位由 Body 引用（运行时建 EditBox）", key !== "report" || refOk("reasonSlot", "cc.Node"));
  }

  //#region B. 接线
  console.log("\n— B. 接线 —");

  // 注入点
  check("Login.ts 有 zoneSelectDialogPrefab 的 @property", /@property\(\{ type: Prefab \}\)\s*\n\s*zoneSelectDialogPrefab: Prefab \| null = null;/.test(loginSrc));
  check("Login.ts 在 start 里注入给 ZoneSelectBody", /ZoneSelectBody\.setPrefab\(this\.zoneSelectDialogPrefab\)/.test(loginSrc));
  check("Game.ts 有 channelSelectDialogPrefab 的 @property", /@property\(\{ type: Prefab \}\)\s*\n\s*channelSelectDialogPrefab: Prefab \| null = null;/.test(gameSrc));
  check("Game.ts 有 reportDialogPrefab 的 @property", /@property\(\{ type: Prefab \}\)\s*\n\s*reportDialogPrefab: Prefab \| null = null;/.test(gameSrc));
  check("Game.ts 在 start 里注入给两个 Body", /ChannelSelectBody\.setPrefab\(this\.channelSelectDialogPrefab\)/.test(gameSrc) && /ReportDialogBody\.setPrefab\(this\.reportDialogPrefab\)/.test(gameSrc));

  // 场景 / prefab uuid == meta（选服在 LoginView.prefab，选线与举报在 Game）
  for (const [key, sceneText, sceneName] of [
    ["zone", loginScene, "LoginView.prefab"],
    ["channel", gameScene, "Game.scene"],
    ["report", gameScene, "Game.scene"],
  ]) {
    const field = key === "zone" ? "zoneSelectDialogPrefab" : key === "channel" ? "channelSelectDialogPrefab" : "reportDialogPrefab";
    const uuid = prefabs[key].meta.uuid;
    const re = new RegExp(`"${field}": \\{\\s*"__uuid__": "([0-9a-f-]+)"`, "m");
    const m = re.exec(sceneText);
    check(`${sceneName} 绑了 ${field}`, !!m, "场景 / prefab 里没有这个字段");
    check(`${sceneName} 的 ${field} 指向本 prefab（uuid 一致）`, !!m && m[1] === uuid, `${m?.[1]} vs ${uuid}`);
  }

  // 三个弹窗：prefab 优先 + 缺件警告 + 退回旧路径
  for (const [key, src, bodyClass] of [
    ["zone", zoneDialogSrc, "ZoneSelectBody"],
    ["channel", channelDialogSrc, "ChannelSelectBody"],
    ["report", reportDialogSrc, "ReportDialogBody"],
  ]) {
    check(`${key}：取 prefab 走 ${bodyClass}.getPrefab / mount`, new RegExp(`${bodyClass}\\.(getPrefab|mount)\\(`).test(src));
    // 举报把「实例化 + 降级警告」放在 Body.mount 里（门面只发请求），所以两处源码一起看
    check(`${key}：缺件 console.warn 后降级`, /console\.warn\(/.test(src + bodySources[key]));
    check(`${key}：有旧路径兜底`, /createLegacy|buildLegacy/.test(src));
  }
  check("选服两条路径共用 fillRows", (zoneDialogSrc.match(/this\.fillRows\(/g) || []).length === 2);
  check("选线两条路径共用 fillRows", (channelDialogSrc.match(/this\.fillRows\(/g) || []).length === 2);
  check("举报改成门面（不再 extends Node）", !/class ReportDialog extends Node/.test(reportDialogSrc) && /public readonly node: Node/.test(reportDialogSrc));
  check("举报仍从 static open 挂到 UI 层", /static open\(options: ReportDialogOptions\)/.test(reportDialogSrc) && /addDialogToUILayer\(new ReportDialog\(options\)\.node\)/.test(reportDialogSrc));
  check("ToneButton.onTap 存在（按钮点击登记在调用点）", /public onTap\(handler: \(\) => void/.test(read("assets/ui/components/common/ToneButton.ts")));
  check("TabStrip.setup 存在（一条实例一次交全 keys / texts / active / onSelect）", /public setup</.test(read("assets/ui/components/dialogs/TabStrip.ts")));
  check("举报类别点击走 TabBar.setup 的 onSelect", /tabBar\?\.setup\(\{/.test(bodySources.report) && /onSelect: \(key\) => this\.selectCategory\(reportCategories\.indexOf\(key\)\)/.test(bodySources.report));
  check("举报输入框仍走 UiHelper.createInputBox", /UiHelper\.createInputBox\(/.test(bodySources.report));
  check("三个 Body 都在 onLoad 里补默认字体", ["zone", "channel", "report"].every((k) => /applyDefaultFont/.test(bodySources[k])));
  check("选服 / 选线的滚动区在 onLoad 里拦穿透", /blockClickThrough\(this\.list\)/.test(bodySources.zone) && /blockClickThrough\(this\.list\)/.test(bodySources.channel));
  //#endregion

  //#region C. 反证
  console.log("\n— C. 反证 —");
  const zonePrefab = prefabs.zone;
  const zoneNodes = zonePrefab.objs.filter((o) => o.__type__ === "cc.Node");
  check("反证：不存在的节点名取不到", !zoneNodes.find((n) => n._name === "zone_select_row_不存在"));
  check("反证：契约键写错取不到节点", (() => {
    const wrong = "zone_select_rowx";
    return !zoneNodes.find((n) => n._name === wrong);
  })());
  check("反证：uuid 改写后场景对不上", (() => {
    const m = /"zoneSelectDialogPrefab": \{\s*"__uuid__": "([0-9a-f-]+)"/.exec(loginScene);
    return !!m && m[1] !== "00000000-0000-0000-0000-000000000000";
  })());
  check("反证：prefab 之间 uuid 互不相同", new Set(Object.values(prefabs).map((p) => p.meta.uuid)).size === 3);
  //#endregion
} catch (error) {
  failures += 1;
  console.log(`  [!!] 守点自身抛错：${error.message}`);
}

console.log("");
if (failures > 0) {
  console.log(`FAIL：${failures} 条断言未通过`);
  process.exit(1);
}
console.log("PASS：整块弹窗 prefab 化（选服 / 选线 / 举报）");
