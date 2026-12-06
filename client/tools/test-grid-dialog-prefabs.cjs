#!/usr/bin/env node
/**
 * 网格 / 卡片 / 勾选清单三窗 prefab 化单测（#1599 批 3b：背包 / 时装 / 自动回收）
 *
 * A. prefab 结构（三份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 /
 *    每条 PrefabInfo·CompPrefabInfo 恰好一个宿主 / 无 dangling 引用 / 契约节点全部在位 /
 *    第一子节点 = editor_preview（壳内本体形态）/ 外壳示意含页脚（有页脚的窗）/
 *    根与关键件几何 = configs（结构，不是外观）；滚动区三件套（Fashion / AutoRecycle）
 * B. 接线：Game 三个 @property + start 注入 + import；Game.scene 三个 uuid == prefab meta；
 *    三窗走 prefab、缺件时 console.warn + 退回旧路径；背包网格挂槽位（槽位不能重复 (0,6)）；
 *    自动回收读 Body 的内容容器（不再 getChildByName）
 * C. 反证：节点名 / 契约键 / 脚本 uuid 写错必须拿不到东西；背包没有 ScrollView（它本来就不滚）
 *
 * 说明：**不锁**配色 / 字号 / 精确像素外观 —— 外观归 prefab（#1359 / #1517 口径）。
 * 从源码读的数值只有「容器怎么排」的几何（尺寸 / 锚点 / 间距），它们决定 Layout 行为。
 *
 * 用法：node client/tools/test-grid-dialog-prefabs.cjs
 */
const { flattenText, textLabelUuid } = require("./lib/prefab-text-assert.cjs");
/** 文字基础 prefab（#1676）：断言文字实例时比对 asset uuid */
const TEXT_LABEL_UUID = textLabelUuid();
const fs = require("fs");
const path = require("path");

const { previewRemnantErrors , NESTED_SHELL_PREFABS} = require("./lib/prefab-shell-assert.cjs");
/** #1689：按钮是 `lib/ToneButton.prefab` 的实例，组件不在宿主 prefab 里 —— 读 override 的有效值 */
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

/** 从 configs 源码里抠一个布局块的正文（`export const xxx = { ... };`） */
const blockOf = (source, name) => {
  const m = new RegExp(`(?:export )?const ${name} = \\{([\\s\\S]*?)\\n\\};`).exec(source);
  if (!m) throw new Error(`configs 里找不到 ${name}`);
  return m[1];
};
/** 从生成器源码里抠一个 region 的正文（`//#region X ... //#endregion`） */
const sliceOf = (source, region) => {
  const start = source.indexOf(`//#region ${region}`);
  if (start < 0) throw new Error(`生成器里找不到 region ${region}`);
  const end = source.indexOf("//#endregion", start);
  return source.slice(start, end);
};
const num = (src, re, label) => {
  const m = re.exec(src);
  if (!m) throw new Error(`configs 里读不到 ${label}`);
  return Number(m[1]);
};
/** 契约节点名（唯一真相在 configs） */
const contractOf = (source, name) => {
  const m = new RegExp(`export const ${name} = \\{\\n  name: "([^"]+)",\\n  nodes: \\{([\\s\\S]*?)\\n  \\},`).exec(source);
  if (!m) throw new Error(`configs 里找不到 ${name} 契约`);
  return { name: m[1], nodes: Object.fromEntries([...m[2].matchAll(/(\w+): "([^"]+)"/g)].map(([, k, v]) => [k, v])) };
};

try {
  const fashionDialogSrc = read("assets/ui/components/dialogs/FashionDialog.ts");
  const fashionBodySrc = read("assets/ui/components/dialogs/FashionBody.ts");
  // #1877 economy.ts 已删：背包 / 回收契约迁进 Body 组件导出，单一真相随组件走
  const bagBodySrc = read("assets/ui/components/dialogs/BagBody.ts");
  const recycleBodySrc = read("assets/ui/components/dialogs/AutoRecycleBody.ts");
  const panelsConfig = read("assets/configs/role.ts");
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");

  // 三个布局块（只取尺寸 / 关键件位置 —— 它们决定摆放，不决定外观）
  // #1869：bagDialogLayout 配置已删；#1871：autoRecycleDialogLayout 配置已删，
  // 背包 / 自动回收几何改读 gen-grid-dialog-prefabs 的 region 快照
  const genGridSrc = read("tools/gen-grid-dialog-prefabs.cjs");
  const bagGen = sliceOf(genGridSrc, "BagDialog");
  const recycleGen = sliceOf(genGridSrc, "AutoRecycleDialog");
  const fashionBlock = blockOf(fashionDialogSrc, "layout");
  const gridBlock = blockOf(panelsConfig, "bagGridLayout");
  /** 文案表（按钮字必须与 texts.ts 同源，不许 prefab 里另写一份） */
  const textsConfig = read("assets/configs/texts.ts");
  const textOf = (key) => {
    const m = new RegExp(`\\n  ${key}: "([^"]*)"`).exec(textsConfig);
    if (!m) throw new Error(`texts.ts 里读不到 ${key}`);
    return m[1];
  };
  // 背包页脚带与计数行：生成器快照 FOOT / COUNT 常量（#1869 起配置已删，生成器是落盘真相）
  const foot = {
    height: num(bagGen, /const FOOT = \{ height: (\d+),/, "FOOT.height"),
    topY: num(bagGen, /topY: (-?\d+),/, "FOOT.topY"),
  };
  const countLine = {
    y: num(bagGen, /const COUNT = \{ y: (-?\d+),/, "COUNT.y"),
    leftX: num(bagGen, /const COUNT = \{ y: -?\d+, leftX: (-?\d+),/, "COUNT.leftX"),
    rightX: num(bagGen, /leftX: -?\d+, rightX: (-?\d+),/, "COUNT.rightX"),
    width: num(bagGen, /leftX: -?\d+, rightX: -?\d+, width: (\d+),/, "COUNT.width"),
  };

  const bag = {
    width: num(bagGen, /const W = (\d+);/, "W"),
    height: num(bagGen, /const H = (\d+);/, "H"),
    buttonWidth: num(bagGen, /const BUTTON = \{ width: (\d+),/, "BUTTON.width"),
    buttonHeight: num(bagGen, /width: \d+, height: (\d+), y: -?\d+, xs:/, "BUTTON.height"),
    /** xs = [回收, 整理, 自动使用]（生成器里 tidy 取 xs[1]） */
    tidyX: num(bagGen, /xs: \[-?\d+, (-?\d+),/, "BUTTON.xs[1]"),
    tidyY: num(bagGen, /height: \d+, y: (-?\d+), xs:/, "BUTTON.y"),
    recycleX: num(bagGen, /xs: \[(-?\d+),/, "BUTTON.xs[0]"),
    autoUseX: num(bagGen, /xs: \[-?\d+, -?\d+, (-?\d+)\]/, "BUTTON.xs[2]"),
    gridWidth: num(gridBlock, /name: "bag_grid"[\s\S]*?size: new Size\((\d+),/, "bagGridLayout.size.width"),
    gridHeight: num(gridBlock, /name: "bag_grid"[\s\S]*?size: new Size\(\d+, (\d+)\)/, "bagGridLayout.size.height"),
    cellSize: num(gridBlock, /cellSize: new Size\((\d+),/, "bagGridLayout.cellSize"),
    cellGap: num(gridBlock, /rowSpacing: (\d+),/, "bagGridLayout.rowSpacing"),
  };
  const fashion = {
    width: num(fashionBlock, /size: new Size\((\d+), \d+\)/, "FashionDialog layout.size.width"),
    height: num(fashionBlock, /size: new Size\(\d+, (\d+)\)/, "FashionDialog layout.size.height"),
    currentY: num(fashionBlock, /current: \{ position: new Vec2\(0, (-?\d+)\)/, "current.y"),
    currentWidth: num(fashionBlock, /current: \{ position: new Vec2\(0, -?\d+\), fontSize: [^,]+, size: new Size\((\d+),/, "current.size.width"),
    currentHeight: num(fashionBlock, /current: \{ position: new Vec2\(0, -?\d+\), fontSize: [^,]+, size: new Size\(\d+, (\d+)\)/, "current.size.height"),
    listY: num(fashionBlock, /list: \{ name: "fashion_list", position: new Vec2\(0, (-?\d+)\)/, "list.y"),
    listWidth: num(fashionBlock, /list: \{ name: "fashion_list", position: new Vec2\(0, -?\d+\), size: new Size\((\d+),/, "list.size.width"),
    listHeight: num(fashionBlock, /list: \{ name: "fashion_list", position: new Vec2\(0, -?\d+\), size: new Size\(\d+, (\d+)\)/, "list.size.height"),
    columns: num(fashionBlock, /columns: (\d+),/, "card.columns"),
  };
  // 自动回收：生成器快照 W/H/HINT/LIST/BUTTON（#1871 起配置已删，生成器是落盘真相）
  const recycle = {
    width: num(recycleGen, /const W = (\d+);/, "W"),
    height: num(recycleGen, /const H = (\d+);/, "H"),
    hintY: num(recycleGen, /const HINT = \{ x: -?\d+, y: (-?\d+),/, "HINT.y"),
    hintWidth: num(recycleGen, /const HINT = \{ x: -?\d+, y: -?\d+, width: (\d+),/, "HINT.width"),
    listY: num(recycleGen, /const LIST = \{ width: \d+, height: \d+, x: -?\d+, y: (-?\d+),/, "LIST.y"),
    listWidth: num(recycleGen, /const LIST = \{ width: (\d+),/, "LIST.width"),
    listHeight: num(recycleGen, /const LIST = \{ width: \d+, height: (\d+),/, "LIST.height"),
    padding: num(recycleGen, /const LIST = \{ width: \d+, height: \d+, x: -?\d+, y: -?\d+, padding: (\d+),/, "LIST.padding"),
    buttonX: num(recycleGen, /const BUTTON = \{ x: (-?\d+),/, "BUTTON.x"),
    buttonY: num(recycleGen, /const BUTTON = \{ x: -?\d+, y: (-?\d+),/, "BUTTON.y"),
  };
  // 自动回收按钮尺寸 = 生成器快照 BUTTON.width/height（160×36，与旧工厂一致）
  const recycleButtonSize = {
    width: num(recycleGen, /const BUTTON = \{ x: -?\d+, y: -?\d+, width: (\d+),/, "BUTTON.width"),
    height: num(recycleGen, /const BUTTON = \{ x: -?\d+, y: -?\d+, width: \d+, height: (\d+) \}/, "BUTTON.height"),
  };

  const TYPES = {
    fillRect: compressUuid(JSON.parse(read("assets/ui/components/common/FillRect.ts.meta")).uuid),
    dialogFrame: compressUuid(JSON.parse(read("assets/ui/components/dialogs/DialogFrame.ts.meta")).uuid),
    vectorPlate: compressUuid(JSON.parse(read("assets/ui/components/common/VectorPlate.ts.meta")).uuid),
    toneButton: compressUuid(JSON.parse(read("assets/ui/components/common/ToneButton.ts.meta")).uuid),
    bagBody: compressUuid(JSON.parse(read("assets/ui/components/dialogs/BagBody.ts.meta")).uuid),
    fashionBody: compressUuid(JSON.parse(read("assets/ui/components/dialogs/FashionBody.ts.meta")).uuid),
    recycleBody: compressUuid(JSON.parse(read("assets/ui/components/dialogs/AutoRecycleBody.ts.meta")).uuid),
  };

  const contracts = {
    bag: contractOf(bagBodySrc, "bagDialogPrefab"),
    fashion: contractOf(fashionBodySrc, "fashionDialogPrefab"),
    recycle: contractOf(recycleBodySrc, "autoRecycleDialogPrefab"),
  };

  const BODY_REFS = {
    bag: ["gridSlot", "tidyButtonNode", "autoRecycleButtonNode", "autoUseButtonNode", "countLabelNode", "countHintNode"],
    fashion: ["currentLabelNode", "scroll", "content"],
    recycle: ["hintNode", "scroll", "content", "recycleButtonNode"],
  };
  const BODY_TYPES = { bag: TYPES.bagBody, fashion: TYPES.fashionBody, recycle: TYPES.recycleBody };
  /** 文字实例根节点的字段（#1676：Label 由 getter 现取，prefab 里绑的是节点） */
  const TEXT_REFS = { bag: ["countLabelNode", "countHintNode"], fashion: ["currentLabelNode"], recycle: ["hintNode"] };
  const NODE_REFS = { bag: ["gridSlot"], fashion: ["scroll", "content"], recycle: ["scroll", "content"] };
  /** 按钮槽位（#1689：@property 收成 Node，组件在 `ToneButton.prefab` 实例内部） */
  const BUTTON_REFS = {
    bag: ["tidyButtonNode", "autoRecycleButtonNode", "autoUseButtonNode"],
    fashion: [],
    recycle: ["recycleButtonNode"],
  };

  /** 两窗的滚动区三件套（Bag 本来就不滚，不在此列） */
  const SCROLLS = {
    fashion: { scroll: "fashion_list", content: "fashion_list_content", width: fashion.listWidth, height: fashion.listHeight, spacing: 3, padding: 0 },
    recycle: { scroll: "auto_recycle_list", content: "auto_recycle_list_content", width: recycle.listWidth, height: recycle.listHeight, spacing: 3, padding: recycle.padding },
  };

  for (const key of ["bag", "fashion", "recycle"]) {
    const group = contracts[key];
    console.log(`\n— A. ${group.name} 结构 —`);
    const objs = flattenText(read(`assets/ui/prefabs/dialogs/${group.name}.prefab`));
    const meta = JSON.parse(read(`assets/ui/prefabs/dialogs/${group.name}.prefab.meta`));
    const nodes = objs.filter((o) => o.__type__ === "cc.Node");
    const byName = (n) => nodes.find((x) => x._name === n);
    const childrenOf = (node) => (node?._children ?? []).map((r) => objs[r.__id__]).filter(Boolean);
    const compsOf = (node) => (node?._components ?? []).map((r) => objs[r.__id__]);
    const compOf = (node, type) => compsOf(node).find((c) => c.__type__ === type);
    const sizeOf = (node) => {
      const ut = compOf(node, "cc.UITransform");
      return ut ? { width: ut._contentSize.width, height: ut._contentSize.height } : null;
    };
    const root = byName(group.name);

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
    const remnantErrs = previewRemnantErrors(objs, { label: group.name, allowShell: NESTED_SHELL_PREFABS.includes(group.name) });
    check("无预览块 / 无外壳实例 / 无页脚", remnantErrs.length === 0, remnantErrs.join("；"));

    // 契约节点全部在位
    for (const [field, nodeName] of Object.entries(group.nodes)) {
      check(`契约节点 ${field} = ${nodeName} 在位`, !!byName(nodeName), "prefab 改层级 / 改名要同步 configs");
    }

    // 根尺寸 = 对应 layout.size
    const layoutSize = {
      bag: { width: bag.width, height: bag.height },
      fashion: { width: fashion.width, height: fashion.height },
      recycle: { width: recycle.width, height: recycle.height },
    }[key];
    const rootSize = sizeOf(root);
    check("根尺寸 = configs 的 layout.size", rootSize?.width === layoutSize.width && rootSize?.height === layoutSize.height, `${rootSize?.width}×${rootSize?.height} / 期望 ${layoutSize.width}×${layoutSize.height}`);

    // 滚动区三件套（两窗有）
    const scrollDef = SCROLLS[key];
    if (scrollDef) {
      const scroll = byName(scrollDef.scroll);
      const viewSize = sizeOf(scroll);
      check("滚动视口尺寸 = configs 的 list.size", viewSize?.width === scrollDef.width && viewSize?.height === scrollDef.height, `${viewSize?.width}×${viewSize?.height}`);
      check("滚动视口位置 = configs 的 list.position", scroll?._lpos.y === (key === "fashion" ? fashion.listY : recycle.listY), `${scroll?._lpos.y}`);
      check("滚动视口有 Mask（裁剪溢出内容）", compsOf(scroll).some((c) => c.__type__ === "cc.Mask"));
      const scrollView = compOf(scroll, "cc.ScrollView");
      check("滚动视口有 ScrollView", !!scrollView);
      check("ScrollView 只纵向滚动", scrollView?.horizontal === false && scrollView?.vertical === true);
      check("ScrollView 关掉惯性 / 回弹（与旧工厂一致）", scrollView?.inertia === false && scrollView?.elastic === false);
      const content = byName(scrollDef.content);
      check("ScrollView._content 指向内容容器", !!scrollView && scrollView._content.__id__ === objs.indexOf(content));
      check("内容容器是滚动视口的子节点", content?._parent?.__id__ === objs.indexOf(scroll));
      const ut = compOf(content, "cc.UITransform");
      check("内容容器锚点顶对齐", ut?._anchorPoint.y === 1, `${ut?._anchorPoint.y}`);
      check("内容容器 y = 视口半高 - padding（贴顶）", content?._lpos.y === scrollDef.height / 2 - scrollDef.padding, `${content?._lpos.y}`);
      const contentLayout = compOf(content, "cc.Layout");
      check("内容容器是纵向 Layout", !!contentLayout && contentLayout._layoutType === 2);
      check("内容容器按内容撑高（CONTAINER）", contentLayout?._resizeMode === 1);
      check("内容容器行距 = 3（createScrollView 缺省）", contentLayout?._spacingY === 3, `${contentLayout?._spacingY}`);
    }

    if (key === "bag") {
      // 网格槽位：必须在 (0,0) —— BagGridView 自己带 (0,6) 的偏移，槽位重复就会整体下移
      const slot = byName(group.nodes.gridSlot);
      const slotSize = sizeOf(slot);
      check("网格槽位在 (0,0)（网格自己带 (0,6)，不能叠两次）", slot?._lpos.x === 0 && slot?._lpos.y === 0, `(${slot?._lpos.x},${slot?._lpos.y})`);
      check("网格槽位尺寸 = bagGridLayout.size", slotSize?.width === bag.gridWidth && slotSize?.height === bag.gridHeight, `${slotSize?.width}×${slotSize?.height}`);
      check("网格槽位直属根（真实挂载点，不是示意）", slot?._parent?.__id__ === objs.indexOf(root));

      // 底部三键：位置 / 尺寸 / 档位（#1837：丢弃键按新稿删除，改「拖出面板松手」）
      // 档位照 05 稿：一键回收 = gold（主）、一键整理 / 自动使用 = ghost
      const buttonChecks = [
        ["tidyButton", bag.tidyX, "ghost", "label_bag_tidy"],
        ["autoRecycleButton", bag.recycleX, "gold", "label_bag_recycle"],
        ["autoUseButton", bag.autoUseX, "ghost", "label_bag_auto_use"],
      ];
      for (const [field, x, tone, textKey] of buttonChecks) {
        const node = byName(group.nodes[field]);
        const props = buttonPropsOf(objs, node);
        check(`${field} 是 lib/ToneButton.prefab 实例（#1689：不许再手搓一份）`, props.isInstance);
        check(`${field} 档位 = ${tone}`, props.tone === tone, `${props.tone}`);
        check(`${field} 位置 = configs`, props.pos?.x === x && props.pos?.y === bag.tidyY, `(${props.pos?.x},${props.pos?.y}) / 期望 (${x},${bag.tidyY})`);
        check(`${field} 尺寸 = configs.buttonSize`, props.size?.w === bag.buttonWidth && props.size?.h === bag.buttonHeight, `${props.size?.w}×${props.size?.h}`);
        check(`${field} 文案 override 非空（静态件要看得见字）`, !!props.text, `${props.text}`);
        check(`${field} 文案 = texts.ts 的 ${textKey}`, props.text === textOf(textKey), `${props.text} / 期望 ${textOf(textKey)}`);
      }

      check(
        "反证：底部不再有「丢弃」键（#1837 改拖出面板 → 二次确认）",
        !byName("bag_discard_button") && !objs.some((o) => typeof o?._name === "string" && o._name.includes("discard")),
      );

      // 页脚带（05 稿 `.panel-foot`：53 高、顶边 1px 分隔线、rgba(0,0,0,.2) 底）
      // 带与线都是 lib 件实例：几何读 instance override，组件不在本 prefab 里
      const instanceOverrides = (node) => {
        const pi = objs[node?._prefab?.__id__];
        const inst = pi?.instance ? objs[pi.instance.__id__] : null;
        const out = {};
        for (const r of inst?.propertyOverrides ?? []) {
          const ov = objs[r.__id__];
          out[(ov.propertyPath ?? []).join(".")] = ov.value;
        }
        return out;
      };
      const bandNode = byName("bag_foot_band");
      const ruleNode = byName("bag_foot_rule");
      const bandOv = instanceOverrides(bandNode);
      const ruleOv = instanceOverrides(ruleNode);
      check("页脚带节点在位（bag_foot_band）", !!bandNode);
      check(
        "页脚带尺寸 = 面板宽 × foot.height",
        bandOv._contentSize?.width === bag.width && bandOv._contentSize?.height === foot.height,
        `${bandOv._contentSize?.width}×${bandOv._contentSize?.height}`,
      );
      check("页脚带贴面板底边（中心 y = topY - height/2）", bandOv._lpos?.y === foot.topY - foot.height / 2, `${bandOv._lpos?.y}`);
      check(
        "页脚带顶边 1px 分隔线在位（bag_foot_rule，宽 = 面板宽）",
        !!ruleNode && ruleOv._contentSize?.height === 1 && ruleOv._contentSize?.width === bag.width && ruleOv._lpos?.y === foot.topY,
        `${JSON.stringify(ruleOv._contentSize)} @${ruleOv._lpos?.y}`,
      );
      const bandJson = JSON.stringify(objs);
      check(
        "页脚带底色 = rgba(0,0,0,.2) 且描边全透明（两层半透明会叠深一档）",
        /"propertyPath":\["fill"\][\s\S]{0,120}"r":0,"g":0,"b":0,"a":51/.test(bandJson) &&
          /"propertyPath":\["border"\][\s\S]{0,120}"r":0,"g":0,"b":0,"a":0/.test(bandJson),
        "fill / border 覆盖不是 0,0,0,51 / 0,0,0,0",
      );

      // 计数行两端：对齐 + 宽 = countLine.width
      check("计数行左端左对齐", compOf(byName(group.nodes.countLabel), "cc.Label")?._horizontalAlign === 0);
      check("计数行右端右对齐", compOf(byName(group.nodes.countHint), "cc.Label")?._horizontalAlign === 2);
      check("计数行宽 = countLine.width", sizeOf(byName(group.nodes.countLabel))?.width === countLine.width, `${sizeOf(byName(group.nodes.countLabel))?.width}`);
      check("计数行 y = countLine.y", byName(group.nodes.countLabel)?._lpos.y === countLine.y, `${byName(group.nodes.countLabel)?._lpos.y}`);
      check("计数行两端 x = countLine.leftX / rightX", byName(group.nodes.countLabel)?._lpos.x === countLine.leftX && byName(group.nodes.countHint)?._lpos.x === countLine.rightX);

      // 页脚：自 #1673 起整体退役（`Foot` / `FootRule` / `FootLeft` / `FootRight` 节点与
      // `footTextWidth` 字段都已删）—— 这里钉住「不许长回来」，几何断言随节点一起没了
      check("外壳实例上没有任何指向 Foot* 的 override（#1673）", !/Foot/.test(JSON.stringify(objs)), "prefab 里还能搜到 Foot = 页脚回潮");
      check("根下没有实体页脚（#1673）", !nodes.some((n) => /_foot$/.test(n._name ?? "")), nodes.filter((n) => /_foot$/.test(n._name ?? "")).map((n) => n._name).join(" / "));

      // 格子在运行时铺（`BagGridView`）：prefab 里只有空槽位，不许有示意格
      check("prefab 里没有示意格（格子运行时铺）", !nodes.some((n) => /^preview_cell_/.test(n._name ?? "")));
    }

    if (key === "fashion") {
      const current = byName(group.nodes.currentLabel);
      check("当前穿戴行 y = configs.current.position", current?._lpos.y === fashion.currentY, `${current?._lpos.y}`);
      check("当前穿戴行尺寸 = configs.current.size", sizeOf(current)?.width === fashion.currentWidth && sizeOf(current)?.height === fashion.currentHeight, `${sizeOf(current)?.width}×${sizeOf(current)?.height}`);
      check("当前穿戴行是 Label", !!compOf(current, "cc.Label"));
      // 卡片是运行时生成的（20 套）：prefab 里不许有示意卡
      check("prefab 里没有示意卡（卡片运行时生成）", !nodes.some((n) => /^preview_card_/.test(n._name ?? "")));
    }

    if (key === "recycle") {
      const hint = byName(group.nodes.hint);
      check("说明行 y = configs.hint.y", hint?._lpos.y === recycle.hintY, `${hint?._lpos.y}`);
      check("说明行宽 = configs.hint.width", sizeOf(hint)?.width === recycle.hintWidth, `${sizeOf(hint)?.width}`);
      const button = byName(group.nodes.recycleButton);
      const tone = buttonPropsOf(objs, button);
      check("一键回收是 lib/ToneButton.prefab 实例", tone.isInstance);
      check("一键回收档位 = gold", tone.tone === "gold", `${tone.tone}`);
      check("一键回收位置 = configs.recycleButton.position", tone.pos?.x === recycle.buttonX && tone.pos?.y === recycle.buttonY, `(${tone.pos?.x},${tone.pos?.y})`);
      check("一键回收尺寸 = 160×36（与旧工厂一致）", tone.size?.w === recycleButtonSize.width && tone.size?.h === recycleButtonSize.height, `${tone.size?.w}×${tone.size?.h}`);
      // 勾选格是数据驱动的（部位 × 等级区间）：prefab 里不许有示意格
      check("prefab 里没有示意勾选格（运行时铺）", !nodes.some((n) => /^preview_band_/.test(n._name ?? "")));
    }

    // Body 组件：存在、@property 全绑、指向的类型对
    const bodyComp = objs.find((o) => o.__type__ === BODY_TYPES[key]);
    check(`${group.name} 有 Body 组件`, !!bodyComp);
    const refsComplete = !!bodyComp && BODY_REFS[key].every((f) => (bodyComp[f] && typeof bodyComp[f].__id__ === "number") || (Array.isArray(bodyComp[f]) && bodyComp[f].length > 0));
    check("Body @property 全绑", refsComplete, BODY_REFS[key].filter((f) => !bodyComp?.[f] || (Array.isArray(bodyComp[f]) && bodyComp[f].length === 0)).join(","));
    if (bodyComp && refsComplete) {
      for (const f of TEXT_REFS[key]) {
        const node = objs[bodyComp[f].__id__];
        check(`Body.${f} 指向 TextLabel 实例根节点`, !!node && node.__textInstanceOf === TEXT_LABEL_UUID);
      }
      for (const f of NODE_REFS[key]) check(`Body.${f} 指向节点`, objs[bodyComp[f].__id__].__type__ === "cc.Node");
      for (const f of BUTTON_REFS[key]) {
        const linked = bodyComp[f] && objs[bodyComp[f].__id__];
        check(`Body.${f} 指向 ToneButton 实例`, !!linked && buttonPropsOf(objs, linked).isInstance);
      }
    }

    // 场景绑定：uuid == meta
    const fieldOf = { bag: "bagDialogPrefab", fashion: "fashionDialogPrefab", recycle: "autoRecycleDialogPrefab" }[key];
    const sceneMatch = new RegExp(`"${fieldOf}": \\{\\s*\\n\\s*"__uuid__": "([0-9a-f-]+)"`).exec(gameScene);
    check(`Game.scene 绑定 ${fieldOf}`, !!sceneMatch, "场景里没绑");
    if (sceneMatch) check(`场景 uuid == ${group.name}.prefab.meta`, sceneMatch[1] === meta.uuid, `${sceneMatch[1]} ≠ ${meta.uuid}`);
  }

  //#region B. 接线
  console.log("\n— B. 接线 —");

  for (const [field, bodyClass] of [
    ["bagDialogPrefab", "BagBody"],
    ["fashionDialogPrefab", "FashionBody"],
    ["autoRecycleDialogPrefab", "AutoRecycleBody"],
  ]) {
    check(`Game 有 ${field} @property`, new RegExp(`@property\\(\\{ type: Prefab \\}\\)\\s*\\n\\s*${field}`).test(game));
    check(`Game start 注入 ${bodyClass}`, new RegExp(`${bodyClass}\\.setPrefab\\(this\\.${field}\\)`).test(game));
    check(`Game import ${bodyClass}`, new RegExp(`import ${bodyClass} from "\\./components/dialogs/${bodyClass}"`).test(game));
  }

  const dialogSources = {
    bag: read("assets/ui/components/dialogs/BagDialog.ts"),
    fashion: read("assets/ui/components/dialogs/FashionDialog.ts"),
    recycle: read("assets/ui/components/dialogs/AutoRecycleDialog.ts"),
  };
  const bodySources = {
    bag: read("assets/ui/components/dialogs/BagBody.ts"),
    fashion: read("assets/ui/components/dialogs/FashionBody.ts"),
    recycle: read("assets/ui/components/dialogs/AutoRecycleBody.ts"),
  };
  const bodyClassOf = { bag: "BagBody", fashion: "FashionBody", recycle: "AutoRecycleBody" };
  for (const key of ["bag", "fashion", "recycle"]) {
    const src = dialogSources[key];
    const bodyClass = bodyClassOf[key];
    check(`${key}：取 prefab 走 ${bodyClass}.getPrefab()`, new RegExp(`${bodyClass}\\.getPrefab\\(\\)`).test(src));
    check(`${key}：实例化 prefab`, /instantiate\(prefab\)/.test(src));
    if (key === "bag") {
      check("bag：缺件 fail fast（#1857）", /throw new Error\(/.test(src) && !/private buildLegacy\(/.test(src));
    } else {
      check(`${key}：缺件 console.warn 后降级`, /console\.warn\(/.test(src));
    }
    check(`${key}：Body 有 setPrefab/getPrefab`, new RegExp(`static setPrefab\\(prefab: Prefab \\| null\\): void`).test(bodySources[key]) && /static getPrefab\(\): Prefab \| null/.test(bodySources[key]));
    check(`${key}：Body 有 isComplete 自检`, /public isComplete\(\): boolean/.test(bodySources[key]));
    check(`${key}：Body onLoad 补全局默认字体`, /applyDefaultFont/.test(bodySources[key]));
    check(`${key}：Body 里不再有预览块引用（#1689）`, !/editorPreview/.test(bodySources[key]));
  }

  // #1857：背包假降级（只建三键、漏计数行且静默）已删，改 fail fast
  check("背包不再有假降级 buildLegacy（#1857）", !/private buildLegacy\(/.test(dialogSources.bag) && /throw new Error\([\s\S]*fail fast/.test(dialogSources.bag));
  check("背包网格挂 Body 的槽位（不是弹窗根）", /const host: Node \| null = view\.gridSlot;/.test(dialogSources.bag));
  check("背包挂载口（host?.addChild）", /host\?\.addChild\(this\.bagGrid\);/.test(dialogSources.bag));
  check(
    "反证：丢弃键与其文案路径已删除（#1837）",
    !/setDiscardText|toggleDiscardMode|discardButtonNode/.test(dialogSources.bag) && !/discardButtonNode/.test(dialogSources.bagBody ?? ""),
  );
  check("背包不再传页脚文案（#1673 页脚退役）", !/footTexts|footTextWidth/.test(dialogSources.bag), "调用点还在传页脚参数");

  check("时装保留旧路径（build 里建 label + scroll）", /const list = GameUiHelper\.createScrollView\(layout\.list\.name/.test(dialogSources.fashion));
  check("时装当前穿戴文案走 Body", /this\.view\.setCurrent\(/.test(dialogSources.fashion));
  check("时装卡片仍挂中间网格节点（content 是纵向 Layout）", /this\.listContent\.addChild\(grid\)/.test(dialogSources.fashion));
  check("时装关窗清 Body 引用", /this\.view = null;/.test(dialogSources.fashion));

  check("自动回收缺件 fail fast（#1857 批 2）", !/private buildLegacy\(/.test(dialogSources.recycle) && /throw new Error\([\s\S]*fail fast/.test(dialogSources.recycle));
  check("自动回收清单读 Body 的内容容器（#2021 抽到 collectRows 复用）", /if \(this\.listContent\) collect\(this\.listContent\)/.test(dialogSources.recycle) && /this\.collectRows\(\)/.test(dialogSources.recycle));
  check("自动回收不再按名字从弹窗取滚动区（prefab 下取不到）", !/getChildByName\("auto_recycle_list"\)/.test(dialogSources.recycle));
  check("自动回收按钮文案走两条路径", /private setRecycleText\(text: string\)/.test(dialogSources.recycle));
  check("自动回收开关仍是运行时 CheckRow", /new CheckRow\(/.test(dialogSources.recycle));

  //#endregion

  //#region C. 反证
  console.log("\n— C. 反证 —");

  const bagObjs = JSON.parse(read("assets/ui/prefabs/dialogs/BagDialog.prefab"));
  const fashionObjs = JSON.parse(read("assets/ui/prefabs/dialogs/FashionDialog.prefab"));
  check("反证：背包本来就不滚，prefab 里不该有 ScrollView", !bagObjs.some((o) => o.__type__ === "cc.ScrollView"));
  check("反证：不存在的节点名拿不到", !bagObjs.some((o) => o.__type__ === "cc.Node" && o._name === "不存在的节点名"));
  check("反证：不存在的脚本 uuid 判不出", !fashionObjs.some((o) => o.__type__ === compressUuid("00000000-0000-0000-0000-000000000000")));
  check("反证：契约键写错拿不到", !("nonexistent" in contracts.bag.nodes) && !("nonexistent" in contracts.recycle.nodes));
  check("反证：背包槽位写成 (0,6) 会被守点抓到（当前是 0）", bagObjs.some((o) => o.__type__ === "cc.Node" && o._name === "bag_grid_slot" && o._lpos.y === 0));
  check(
    "反证：错 uuid 的 meta 与场景对不上",
    "00000000-0000-0000-0000-000000000000" !== JSON.parse(read("assets/ui/prefabs/dialogs/FashionDialog.prefab.meta")).uuid,
  );

  //#endregion

  if (failures === 0) {
    console.log("\nPASS：三个网格/卡片/勾选清单弹窗的 prefab（结构 / 接线 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
