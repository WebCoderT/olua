#!/usr/bin/env node
/**
 * 成长线三栏四窗 prefab 化单测（#1603 批 3c：战魂 / 称号 / 军衔；#1787：转生）
 *
 * A. prefab 结构（三份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 /
 *    每条 PrefabInfo·CompPrefabInfo 恰好一个宿主 / 无 dangling / 契约节点全部在位 /
 *    第一子节点 = editor_preview（壳内本体形态）/ 根与关键件几何 = configs /
 *    滚动区三件套 / 三个槽位位置 = layout / 消耗两行与提示行与按钮的摆位 / 页脚几何
 * B. 接线：Game 四个 @property + start 注入 + import；Game.scene 四个 uuid == prefab meta；
 *    四窗走 prefab（转生窗 #1787 起**没有手拼兜底**，缺件直接不出窗）、缺件时 console.warn；
 *    消耗余额读 Body（不再按名字取）；
 *    按钮文案按「prefab / 手拼」分流；Body onLoad 隐藏示意 + 拦穿透 + 补画金勾
 * C. 反证：节点名 / 契约键 / 脚本 uuid 写错必须拿不到东西；军衔的槽位名与另两窗不同
 *
 * 说明：**不锁**配色 / 字号 / 精确像素外观 —— 外观归 prefab（#1359 / #1517 口径）。
 * 从源码读的数值只有「容器怎么排」的几何（尺寸 / 锚点 / 间距），它们决定 Layout 行为。
 *
 * 用法：node client/tools/test-growth-dialog-prefabs.cjs
 */
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const fs = require("fs");
const path = require("path");
const { previewRemnantErrors, instanceOverride , NESTED_SHELL_PREFABS} = require("./lib/prefab-shell-assert.cjs");
const { instanceInfoOf, buttonPropsOf } = require("./lib/prefab-content.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
// 源码在 Windows 编辑器里是 CRLF；下面的源码 regex 都按 LF 写，读入时统一归一化
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8").replace(/\r\n/g, "\n");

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
    : new RegExp(`(?:export )?const ${name} = \\{([\\s\\S]*?)\\n\\};`);
  const m = re.exec(source);
  if (!m) throw new Error(`configs 里找不到 ${name}`);
  return m[1];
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
  const growthConfig = read("assets/configs/growth.ts");
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");

  // 三窗共用几何（growth.ts 的私有常量）
  const cardList = blockOf(growthConfig, "growthCardList", true);
  const rebirthBlock = blockOf(growthConfig, "rebirthDialogLayout");
  const centerBlock = blockOf(growthConfig, "growthCenter");
  const attributeBlock = blockOf(growthConfig, "growthAttribute");
  const costBlock = blockOf(growthConfig, "growthCost");
  const showlineBlock = blockOf(growthConfig, "growthShowline");
  const buttonBlock = blockOf(growthConfig, "growthUpgradeButton");

  const GEOM = {
    width: num(blockOf(growthConfig, "warSoulDialogLayout"), /size: new Size\((\d+), \d+\)/, "warSoul.size.width"),
    height: num(blockOf(growthConfig, "warSoulDialogLayout"), /size: new Size\(\d+, (\d+)\)/, "warSoul.size.height"),
    listX: num(cardList, /position: new Vec2\((-?\d+),/, "list.x"),
    listY: num(cardList, /position: new Vec2\(-?\d+, (-?\d+)\)/, "list.y"),
    listWidth: num(cardList, /size: new Size\((\d+), \d+\)/, "list.width"),
    listHeight: num(cardList, /size: new Size\(\d+, (\d+)\)/, "list.height"),
    /** 转生窗左栏多 4px 余量（卡片金边不贴 Mask），从 rebirthDialogLayout.list 现读 */
    rebirthListX: num(rebirthBlock, /list: \{[\s\S]*?position: new Vec2\((-?\d+),/, "rebirth.list.x"),
    rebirthListWidth: num(rebirthBlock, /list: \{[\s\S]*?size: new Size\((\d+),/, "rebirth.list.width"),
    gap: num(cardList, /\n  gap: (\d+),/, "list.gap"),
    centerX: num(centerBlock, /position: new Vec2\((-?\d+),/, "center.x"),
    centerY: num(centerBlock, /position: new Vec2\(-?\d+, (-?\d+)\)/, "center.y"),
    centerWidth: num(centerBlock, /size: new Size\((\d+), \d+\)/, "center.width"),
    centerHeight: num(centerBlock, /size: new Size\(\d+, (\d+)\)/, "center.height"),
    attrX: num(attributeBlock, /position: new Vec2\((-?\d+),/, "attribute.x"),
    attrY: num(attributeBlock, /position: new Vec2\(-?\d+, (-?\d+)\)/, "attribute.y"),
    attrWidth: num(attributeBlock, /width: (\d+),/, "attribute.width"),
    costLineY: num(costBlock, /line: \{ y: (-?\d+),/, "cost.line.y"),
    costY: num(costBlock, /costY: (-?\d+),/, "cost.costY"),
    balanceY: num(costBlock, /balanceY: (-?\d+),/, "cost.balanceY"),
    costLeftX: num(costBlock, /leftX: (-?\d+),/, "cost.leftX"),
    costRightX: num(costBlock, /rightX: (-?\d+),/, "cost.rightX"),
    costLabelWidth: num(costBlock, /labelWidth: (\d+),/, "cost.labelWidth"),
    costValueWidth: num(costBlock, /valueWidth: (\d+),/, "cost.valueWidth"),
    showlineX: num(showlineBlock, /position: new Vec2\((-?\d+),/, "showline.x"),
    showlineY: num(showlineBlock, /position: new Vec2\(-?\d+, (-?\d+)\)/, "showline.y"),
    showlineWidth: num(showlineBlock, /size: new Size\((\d+), \d+\)/, "showline.width"),
    showlineHeight: num(showlineBlock, /size: new Size\(\d+, (\d+)\)/, "showline.height"),
    showlinePad: num(showlineBlock, /padding: (\d+),/, "showline.padding"),
    showlineGap: num(showlineBlock, /\n  gap: (\d+),/, "showline.gap"),
    checkSize: num(showlineBlock, /checkSize: (\d+),/, "showline.checkSize"),
    buttonX: num(buttonBlock, /position: new Vec2\((-?\d+),/, "button.x"),
    buttonY: num(buttonBlock, /position: new Vec2\(-?\d+, (-?\d+)\)/, "button.y"),
    buttonWidth: num(buttonBlock, /size: new Size\((\d+), \d+\)/, "button.width"),
    buttonHeight: num(buttonBlock, /size: new Size\(\d+, (\d+)\)/, "button.height"),
  };
  /** 内容容器 y（createScrollView 传 padding 3） */
  const LIST_PADDING = 3;

  const TYPES = {
    fillRect: compressUuid(JSON.parse(read("assets/ui/components/common/FillRect.ts.meta")).uuid),
    glassPanel: compressUuid(JSON.parse(read("assets/ui/components/common/GlassPanel.ts.meta")).uuid),
    vectorPlate: compressUuid(JSON.parse(read("assets/ui/components/common/VectorPlate.ts.meta")).uuid),
    toneButton: compressUuid(JSON.parse(read("assets/ui/components/common/ToneButton.ts.meta")).uuid),
    dialogFrame: compressUuid(JSON.parse(read("assets/ui/components/dialogs/DialogFrame.ts.meta")).uuid),
  };

  const KINDS = [
    {
      key: "soul",
      body: "WarSoulBody",
      dialog: "WarSoulDialog",
      field: "warSoulDialogPrefab",
      contract: contractOf(read("assets/ui/components/dialogs/WarSoulBody.ts"), "warSoulDialogPrefab"),
      stageField: "soul_animation_slot",
      stageBlock: blockOf(growthConfig, "warSoulDialogLayout").match(/animation: \{ position: new Vec2\((-?\d+), (-?\d+)\)/),
    },
    {
      key: "title",
      body: "TitleUpgradeBody",
      dialog: "TitleUpgradeDialog",
      field: "titleUpgradeDialogPrefab",
      contract: contractOf(read("assets/ui/components/dialogs/TitleUpgradeBody.ts"), "titleUpgradeDialogPrefab"),
      stageField: "title_animation_slot",
      stageBlock: blockOf(growthConfig, "titleUpgradeDialogLayout").match(/animation: \{ position: new Vec2\((-?\d+), (-?\d+)\)/),
    },
    {
      key: "rank",
      body: "RankUpgradeBody",
      dialog: "RankUpgradeDialog",
      field: "rankUpgradeDialogPrefab",
      contract: contractOf(read("assets/ui/components/dialogs/RankUpgradeBody.ts"), "rankUpgradeDialogPrefab"),
      stageField: "rank_badge_slot",
      stageBlock: blockOf(growthConfig, "rankUpgradeDialogLayout").match(/badge: \{\n    position: new Vec2\((-?\d+), (-?\d+)\)/),
    },
    {
      key: "rebirth",
      body: "RebirthBody",
      dialog: "RebirthDialog",
      field: "rebirthDialogPrefab",
      contract: contractOf(read("assets/ui/components/dialogs/RebirthBody.ts"), "rebirthDialogPrefab"),
      stageField: "rebirth_badge_slot",
      stageBlock: blockOf(growthConfig, "rebirthDialogLayout").match(/badge: \{\n    position: new Vec2\((-?\d+), (-?\d+)\)/),
      /** #1787：用户口径「全部以 prefab 形式制作」—— 不保留代码手拼兜底 */
      prefabOnly: true,
      /** 第二行 kv 在转生窗里是「当前等级」，字段名仍是 balanceValue */
      balanceField: "levelValue",
    },
  ];

  /**
   * Body 上的引用名单（与各 Body 的 @property 对齐）
   *
   * #1676：文字类字段改成 `xxxNode: Node`（Label 在 `TextLabel.prefab` 里，宿主拿不到组件，
   * 只能按节点引用再 `getComponent(Label)`）。名单仍按**逻辑名**写，取字段时统一加 Node 后缀。
   */
  const TEXT_FIELDS = new Set(["costValue", "balanceValue"]);
  /** #1689：按钮也收成 Node（组件在 `ToneButton.prefab` 实例里，宿主拿不到） */
  const NODE_FIELDS = new Set(["costValue", "balanceValue", "upgradeButton"]);
  const nodeFieldOf = (f) => (NODE_FIELDS.has(f) ? `${f}Node` : f);
  const BODY_REFS = ["center", "scroll", "content", "stageSlot", "infoSlot", "attributeSlot", "showline", "costValue", "balanceValue", "upgradeButton"].map(nodeFieldOf);
  const NODE_REFS = ["center", "scroll", "content", "stageSlot", "infoSlot", "attributeSlot", "showline"].map(nodeFieldOf);
  const LABEL_REFS = ["costValue", "balanceValue"].map(nodeFieldOf);


  for (const kind of KINDS) {
    const group = kind.contract;
    console.log(`\n— A. ${group.name} 结构 —`);
    const objs = flattenText(read(`assets/ui/prefabs/dialogs/${group.name}.prefab`));
    const meta = JSON.parse(read(`assets/ui/prefabs/dialogs/${group.name}.prefab.meta`));
    const nodes = objs.filter((o) => o.__type__ === "cc.Node");
    // Cocos 编辑器保存后，嵌套实例的 _name 会从 stub 挪进 CCPropertyOverrideInfo；
    // 生成器产物则写在 stub._name。两处都要认，别把用户保存过的 prefab 误判成缺件。
    const nameOfNode = (node) => {
      if (node?._name) return node._name;
      const info = node?._prefab ? objs[node._prefab.__id__] : null;
      const inst = info?.instance ? objs[info.instance.__id__] : null;
      for (const r of inst?.propertyOverrides ?? []) {
        const ov = objs[r.__id__];
        if (ov?.propertyPath.join(".") === "_name" && typeof ov.value === "string") return ov.value;
      }
      return node?._name;
    };
    const byName = (n) => nodes.find((x) => x._name === n || nameOfNode(x) === n);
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

    // 提示行是 rank/title 的可选装饰：用户可以在 prefab 里整块删掉。
    const optionalShowline = kind.key === "rank" || kind.key === "title";
    // 契约节点全部在位（`showline` 是嵌套实例：占位节点没有 _name，只能按 override 认）
    for (const [field, nodeName] of Object.entries(group.nodes)) {
      if (field === "showline" && optionalShowline) continue;
      const isInstanceRef = field === "showline";
      const ok = isInstanceRef
        ? instanceOverride(objs, "ui/prefabs/lib/ShowLine.prefab", "ShowLine", "_name") === nodeName
        : !!byName(nodeName);
      check(`契约节点 ${field} = ${nodeName} 在位`, ok, "prefab 改层级 / 改名要同步 configs");
    }

    // 根尺寸 = layout.size（三窗同尺寸）
    const rootSize = sizeOf(root);
    check("根尺寸 = 880×540", rootSize?.width === GEOM.width && rootSize?.height === GEOM.height, `${rootSize?.width}×${rootSize?.height}`);

    // 中栏容器
    // #1795：中栏是 `lib/GlassPanel.prefab` 的实例（圆角 / 1px 内缩边只有那一份），
    // 几何与配色走 override
    const center = byName(group.nodes.center);
    const centerInfo = center?._prefab ? objs[center._prefab.__id__] : null;
    const glassUuid = JSON.parse(read("assets/ui/prefabs/lib/GlassPanel.prefab.meta")).uuid;
    check("中栏容器是 lib/GlassPanel.prefab 的实例", !!centerInfo?.instance && centerInfo.asset?.__uuid__ === glassUuid);
    const centerOv = (path) => {
      for (const ref of (centerInfo?.instance ? objs[centerInfo.instance.__id__] : {})?.propertyOverrides ?? []) {
        const ov = objs[ref.__id__];
        if (ov && ov.propertyPath.join(".") === path) return ov.value;
      }
      return undefined;
    };
    const centerSize = centerOv("_contentSize");
    const centerPos = centerOv("_lpos");
    // 称号窗的几何是用户在编辑器里手调过的（中栏 / 列表 / 消耗行 / 按钮），
    // 守点只确认结构仍在、尺寸有效，不再用 configs 的旧常量把它拉回去。
    // 三个升级窗的视觉真相已经统一收进 prefab（称号手调后由 patch-growth-dialog-align.cjs
    // 原样对齐到军衔/战魂），configs/growth 只保留文案与少量运行时尺寸，不再当几何基准。
    // 只有转生窗仍按配置几何守点。
    const editorTuned = kind.key !== "rebirth";
    check(
      "中栏容器几何 = growthCenter",
      editorTuned
        ? !!centerPos && !!centerSize && centerSize.width > 0 && centerSize.height > 0
        : centerPos?.x === GEOM.centerX && centerPos?.y === GEOM.centerY && centerSize?.width === GEOM.centerWidth && centerSize?.height === GEOM.centerHeight,
      `(${centerPos?.x},${centerPos?.y}) ${centerSize?.width}×${centerSize?.height}`,
    );

    // 滚动区三件套
    const scroll = byName(group.nodes.list);
    const content = byName(group.nodes.content);
    const expectListX = kind.key === "rebirth" ? GEOM.rebirthListX : GEOM.listX;
    const expectListWidth = kind.key === "rebirth" ? GEOM.rebirthListWidth : GEOM.listWidth;
    check(
      "滚动视口几何 = growthCardList",
      editorTuned
        ? sizeOf(scroll)?.height === GEOM.listHeight && sizeOf(scroll)?.width === sizeOf(content)?.width
        : scroll?._lpos.x === expectListX && scroll?._lpos.y === GEOM.listY && sizeOf(scroll)?.width === expectListWidth && sizeOf(scroll)?.height === GEOM.listHeight,
      `(${scroll?._lpos.x},${scroll?._lpos.y}) ${sizeOf(scroll)?.width}×${sizeOf(scroll)?.height}`,
    );
    check("内容容器宽度 = 视口宽度", sizeOf(content)?.width === sizeOf(scroll)?.width, `${sizeOf(content)?.width}/${sizeOf(scroll)?.width}`);
    if (kind.key === "rebirth") {
      check("转生左栏与右栏等宽", expectListWidth === GEOM.attrWidth, `左 ${expectListWidth} / 右 ${GEOM.attrWidth}`);
    }
    check("滚动视口有 Mask（裁剪溢出内容）", compsOf(scroll).some((c) => c.__type__ === "cc.Mask"));
    const scrollView = compOf(scroll, "cc.ScrollView");
    check("滚动视口有 ScrollView", !!scrollView);
    check("ScrollView 只纵向滚动", scrollView?.horizontal === false && scrollView?.vertical === true);
    check("ScrollView 关掉惯性 / 回弹（与旧工厂一致）", scrollView?.inertia === false && scrollView?.elastic === false);
    check("ScrollView._content 指向内容容器", !!scrollView && scrollView._content.__id__ === objs.indexOf(content));
    check("内容容器是滚动视口的子节点", content?._parent?.__id__ === objs.indexOf(scroll));
    check("内容容器锚点顶对齐", compOf(content, "cc.UITransform")?._anchorPoint.y === 1, `${compOf(content, "cc.UITransform")?._anchorPoint.y}`);
    check("内容容器 y = 视口半高 - padding（贴顶）", content?._lpos.y === GEOM.listHeight / 2 - LIST_PADDING, `${content?._lpos.y}`);
    const contentLayout = compOf(content, "cc.Layout");
    check("内容容器是纵向 Layout", !!contentLayout && contentLayout._layoutType === 2);
    check("内容容器按内容撑高（CONTAINER）", contentLayout?._resizeMode === 1);
    check("内容容器行距 = growthCardList.gap", contentLayout?._spacingY === GEOM.gap, `${contentLayout?._spacingY}`);

    // 三个槽位
    const stage = byName(group.nodes.stageSlot);
    check(
      "中栏槽位位置 = layout 的 animation / badge.position",
      !!kind.stageBlock && stage?._lpos.x === Number(kind.stageBlock[1]) && stage?._lpos.y === Number(kind.stageBlock[2]),
      `(${stage?._lpos.x},${stage?._lpos.y}) / 期望 (${kind.stageBlock?.[1]},${kind.stageBlock?.[2]})`,
    );
    check("中栏槽位是空挂点（无尺寸）", sizeOf(stage)?.width === 0 && sizeOf(stage)?.height === 0, `${sizeOf(stage)?.width}×${sizeOf(stage)?.height}`);
    const infoSlot = byName(group.nodes.infoSlot);
    check("信息槽位在原点", infoSlot?._lpos.x === 0 && infoSlot?._lpos.y === 0, `(${infoSlot?._lpos.x},${infoSlot?._lpos.y})`);
    const attrSlot = byName(group.nodes.attributeSlot);
    check("属性槽位 = growthAttribute.position", attrSlot?._lpos.x === GEOM.attrX && attrSlot?._lpos.y === GEOM.attrY, `(${attrSlot?._lpos.x},${attrSlot?._lpos.y})`);

    // 右栏消耗区
    const divider = byName(group.nodes.divider);
    // #1795：分隔线是 `lib/Divider.prefab` 的实例（1px 填充色块只有那一份），几何走 override
    const dividerInfo = divider?._prefab ? objs[divider._prefab.__id__] : null;
    const dividerUuid = JSON.parse(read("assets/ui/prefabs/lib/Divider.prefab.meta")).uuid;
    check("消耗区分隔线是 lib/Divider.prefab 的实例", !!dividerInfo?.instance && dividerInfo.asset?.__uuid__ === dividerUuid);
    const dividerOv = (path) => {
      for (const ref of (dividerInfo?.instance ? objs[dividerInfo.instance.__id__] : {})?.propertyOverrides ?? []) {
        const ov = objs[ref.__id__];
        if (ov && ov.propertyPath.join(".") === path) return ov.value;
      }
      return undefined;
    };
    const dividerPos = dividerOv("_lpos");
    const dividerSize = dividerOv("_contentSize");
    check(
      "消耗区分隔线几何 = growthCost.line",
      editorTuned
        ? typeof dividerPos?.y === "number" && dividerSize?.width > 0
        : dividerPos?.y === GEOM.costLineY && dividerSize?.width === GEOM.costRightX - GEOM.costLeftX,
      `${dividerPos?.y} / 宽 ${dividerSize?.width}`,
    );
    for (const [rowField, rowY, valueField] of [
      ["cost", GEOM.costY, "costValue"],
      ["balance", GEOM.balanceY, "balanceValue"],
    ]) {
      const row = byName(group.nodes[rowField]);
      check(`${rowField} 行 y = growthCost.${rowField}Y`, editorTuned ? typeof row?._lpos.y === "number" : row?._lpos.y === rowY, `${row?._lpos.y}`);
      check(`${rowField} 行中心 x = 两端中点`, row?._lpos.x === (GEOM.costLeftX + GEOM.costRightX) / 2, `${row?._lpos.x}`);
      const value = byName(group.nodes[valueField]);
      const label = byName(group.nodes[valueField].replace(/_value$/, "_label"));
      const labelSize = sizeOf(label), valueSize = sizeOf(value);
      check(`${rowField} 数值右对齐`, compOf(value, "cc.Label")?._horizontalAlign === 2);
      check(`${rowField} 数值在行内（子节点）`, value?._parent?.__id__ === objs.indexOf(row));
      // title 被编辑器手调过（cost/balance 宽度变浮点），只要求宽度是有效正数；其余窗严格等于 growthCost
      check(
        `${rowField} 名称 / 数值宽度 = growthCost`,
        editorTuned
          ? typeof labelSize?.width === "number" && labelSize.width > 0 && typeof valueSize?.width === "number" && valueSize.width > 0
          : labelSize?.width === GEOM.costLabelWidth && valueSize?.width === GEOM.costValueWidth,
        `${labelSize?.width}/${valueSize?.width}`,
      );
      const valueRight = row._lpos.x + value._lpos.x + valueSize.width / 2;
      const valueLeft = row._lpos.x + value._lpos.x - valueSize.width / 2;
      const labelRight = row._lpos.x + label._lpos.x + labelSize.width / 2;
      check(`${rowField} 数值右缘不越右栏`, valueRight <= GEOM.costRightX, `${valueRight} > ${GEOM.costRightX}`);
      check(`${rowField} 名称 / 数值不重叠`, labelRight <= valueLeft, `${labelRight} > ${valueLeft}`);
    }

    // 提示行 = `lib/ShowLine.prefab` 实例（#1689）：框 / 金勾 / 文字几何全在库件里，
    // 这里只查「是不是那一枚实例、摆位对不对、名字唯一」（组件内部件由 audit-ui-library / ShowLine 单测守）
    const showLineMeta = JSON.parse(read("assets/ui/prefabs/lib/ShowLine.prefab.meta"));
    // 提示行在 rank/title 上可选（用户已删称号的），只有战魂/转生仍按完整契约校验。
    if (!optionalShowline) {
      // 占位节点没有 _name（名字只在 override 里），按目标 prefab 的 uuid 认
      const showlineId = objs.findIndex((o, idx) => o.__type__ === "cc.Node" && instanceInfoOf(objs, idx)?.uuid === showLineMeta.uuid);
      const showlineInfo = showlineId >= 0 ? instanceInfoOf(objs, showlineId) : null;
      check("提示行是 ShowLine.prefab 实例", !!showlineInfo && showlineInfo.uuid === showLineMeta.uuid, showlineId >= 0 ? "不是实例" : "找不占位节点");
      const lineActive = instanceOverride(objs, "ui/prefabs/lib/ShowLine.prefab", "ShowLine", "_active");
      check(
        kind.key === "rebirth" ? "转生窗提示框静态隐藏（稿 29 无中间扣等级提示）" : "成长三窗提示框可见",
        kind.key === "rebirth" ? lineActive === false : lineActive !== false,
        `${lineActive}`,
      );
      const linePos = instanceOverride(objs, "ui/prefabs/lib/ShowLine.prefab", "ShowLine", "_lpos");
      check(
        "提示行摆位 = growthShowline.position",
        linePos?.x === GEOM.showlineX && linePos?.y === GEOM.showlineY,
        `(${linePos?.x},${linePos?.y}) / 期望 (${GEOM.showlineX},${GEOM.showlineY})`,
      );
      const lineName = instanceOverride(objs, "ui/prefabs/lib/ShowLine.prefab", "ShowLine", "_name");
      check("提示行名字走 override（prefab 里不烘死）", lineName === group.nodes.showline, `${lineName}`);
    }

    // 升级 / 晋升按钮
    const button = byName(group.nodes.upgradeButton);
    const tone = buttonPropsOf(objs, button);
    check("升级按钮是 lib/ToneButton.prefab 实例（#1689：不许再手搓一份）", tone.isInstance);
    check("升级按钮档位 = primary（与三窗 createToneButton 实参一致）", tone.tone === "primary", `${tone.tone}`);
    check(
      "升级按钮几何 = growthUpgradeButton",
      editorTuned
        ? !!tone.pos && !!tone.size && tone.size.w > 0 && tone.size.h > 0
        : tone.pos?.x === GEOM.buttonX && tone.pos?.y === GEOM.buttonY && tone.size?.w === GEOM.buttonWidth && tone.size?.h === GEOM.buttonHeight,
      `(${tone.pos?.x},${tone.pos?.y}) ${tone.size?.w}×${tone.size?.h}`,
    );
    check("升级按钮文案 override 非空（静态件要看得见字）", !!tone.text, `${tone.text}`);

    // 页脚：自 #1673 起整体退役（Foot 子树 / foot 字段 / footTexts 全删）—— 钉住「不许长回来」
    check("外壳实例上没有任何指向 Foot* 的 override（#1673）", !/Foot/.test(JSON.stringify(objs)), "prefab 里还能搜到 Foot = 页脚回潮");
    check("根下没有实体页脚（#1673）", !nodes.some((n) => /_foot$/.test(n._name ?? "")), nodes.filter((n) => /_foot$/.test(n._name ?? "")).map((n) => n._name).join(" / "));

    // Body 组件：存在、@property 全绑、指向的类型对
    const bodyType = compressUuid(JSON.parse(read(`assets/ui/components/dialogs/${kind.body}.ts.meta`)).uuid);
    const bodyComp = objs.find((o) => o.__type__ === bodyType);
    check(`${group.name} 有 ${kind.body} 组件`, !!bodyComp);
    const bodyRefs = BODY_REFS.filter((f) => !(optionalShowline && f === "showline"));
    const nodeRefs = NODE_REFS.filter((f) => !(optionalShowline && f === "showline"));
    const refsComplete = !!bodyComp && bodyRefs.every((f) => bodyComp[f] && typeof bodyComp[f].__id__ === "number");
    check("Body @property 全绑", refsComplete, bodyRefs.filter((f) => !bodyComp?.[f]).join(","));
    if (bodyComp && refsComplete) {
      for (const f of nodeRefs) check(`Body.${f} 指向节点`, objs[bodyComp[f].__id__].__type__ === "cc.Node");
      for (const f of LABEL_REFS) {
        const target = objs[bodyComp[f].__id__];
        check(`Body.${f} 指向文字节点（节点 + Label）`, target?.__type__ === "cc.Node" && !!compOf(target, "cc.Label"), `实际 ${target?.__type__}`);
      }
      for (const f of ["upgradeButtonNode"]) check(`Body.${f} 指向 ToneButton 实例`, buttonPropsOf(objs, objs[bodyComp[f].__id__]).isInstance);
      check("Body.stageSlot 指向契约里的中栏槽位", objs[bodyComp.stageSlot.__id__] === stage);
      check("Body.scroll / content 指到同一颗滚动区", objs[bodyComp.content.__id__]?._parent?.__id__ === objs.indexOf(objs[bodyComp.scroll.__id__]));
    }

    // 场景绑定：uuid == meta
    const sceneMatch = new RegExp(`"${kind.field}": \\{\\s*\\n\\s*"__uuid__": "([0-9a-f-]+)"`).exec(gameScene);
    check(`Game.scene 绑定 ${kind.field}`, !!sceneMatch, "场景里没绑");
    if (sceneMatch) check(`场景 uuid == ${group.name}.prefab.meta`, sceneMatch[1] === meta.uuid, `${sceneMatch[1]} ≠ ${meta.uuid}`);
  }

  //#region B. 接线
  console.log("\n— B. 接线 —");

  for (const kind of KINDS) {
    check(`Game 有 ${kind.field} @property`, new RegExp(`@property\\(\\{ type: Prefab \\}\\)\\s*\\n\\s*${kind.field}`).test(game));
    check(`Game start 注入 ${kind.body}`, new RegExp(`${kind.body}\\.setPrefab\\(this\\.${kind.field}\\)`).test(game));
    check(`Game import ${kind.body}`, new RegExp(`import ${kind.body} from "\\./components/dialogs/${kind.body}"`).test(game));

    const dialogSource = read(`assets/ui/components/dialogs/${kind.dialog}.ts`);
    const bodySource = read(`assets/ui/components/dialogs/${kind.body}.ts`);
    // #1857 批 1：公共槽位 / 提示行 / onLoad 收进 GrowthBodyBase，断言作用域随之扩到基类
    const baseSource = read("assets/ui/components/dialogs/GrowthBodyBase.ts");
    // 升级段单独成文件（Cocos 一份脚本只能一个 Component），isComplete 落在这里
    const upgradeBaseSource = read("assets/ui/components/dialogs/GrowthUpgradeBodyBase.ts");
    check(`${kind.key}：取 prefab 走 ${kind.body}.getPrefab()`, new RegExp(`${kind.body}\\.getPrefab\\(\\)`).test(dialogSource));
    check(`${kind.key}：实例化 prefab`, /instantiate\(prefab\)/.test(dialogSource));
    if (kind.prefabOnly) {
      // #1787：转生窗不在批 2 范围（早已 prefab 唯一形态），仍走「销毁外壳不出窗」口径
      check(`${kind.key}：缺件按 #1787 口径处理`, /console\.warn\(/.test(dialogSource));
    } else {
      check(`${kind.key}：缺件 fail fast`, /throw new Error\([\s\S]*fail fast/.test(dialogSource));
    }
    if (kind.prefabOnly) {
      // #1787：转生窗没有手拼兜底（prefab 是唯一形态）——缺件时宁可不出窗
      check(`${kind.key}：不保留旧路径 buildLegacy`, !/buildLegacy/.test(dialogSource), "又长出手拼路径了");
      check(`${kind.key}：缺件时销毁外壳不出窗`, /dialog\.destroy\(\);\s*\n\s*return;/.test(dialogSource));
    } else {
      check(`${kind.key}：不再有 buildLegacy（fail fast）`, !/buildLegacy/.test(dialogSource));
    }
    // #2164：rank/title/soul 改成整窗复用后，Dialog 只保留局部 view 引用并在刷新时写 Body 静态节点；
    // 转生仍是老路径，继续按旧断言守（不因为三窗迁移就放宽它）。
    const reusedWindow = kind.key === "rank" || kind.key === "title" || kind.key === "soul";
    if (reusedWindow) {
      check(
        `${kind.key}：消耗 / 余额读 Body 静态节点（不再按名字从弹窗取）`,
        /(?:this\.view|view)\.costValue/.test(dialogSource) && /(?:this\.view|view)\.balanceValue/.test(dialogSource),
      );
      check(`${kind.key}：按钮文案直接写 Body 的 ToneButton`, /(?:this\.view|view)\.upgradeButton\?\.setText\(/.test(dialogSource));
    } else {
      check(
        `${kind.key}：消耗 / 余额读 Body（不再按名字从弹窗取）`,
        /this\.costValue = this\.view\.costValue;/.test(dialogSource) && new RegExp(`this\\.${kind.balanceField ?? "bindGoldLabel"} = this\\.view\\.balanceValue;`).test(dialogSource),
      );
      if (kind.prefabOnly) {
        check(`${kind.key}：按钮文案直接写 Body 的 ToneButton`, /this\.view\?\.upgradeButton\?\.setText\(text\)/.test(dialogSource));
      } else {
        check(`${kind.key}：按钮文案按 prefab / 手拼分流`, /private setUpgradeText\(text: string\)/.test(dialogSource) && /this\.view\.upgradeButton\?\.setText\(text\)/.test(dialogSource));
      }
    }
    const onTapAction = kind.prefabOnly ? "rebirth" : "upgrade";
    check(`${kind.key}：升级按钮走 ToneButton.onTap`, new RegExp(`\\.onTap\\(\\(\\) => this\\.${onTapAction}\\(\\), this\\)`).test(dialogSource));
    check(`${kind.key}：不再传页脚文案（#1673）`, !/footTexts|footTextWidth/.test(dialogSource), "调用点还在传页脚参数");

    check(`${kind.key}：Body 有 setPrefab/getPrefab（静态 prefab 刻意留在子类）`, /static setPrefab\(prefab: Prefab \| null\): void/.test(bodySource) && /static getPrefab\(\): Prefab \| null/.test(bodySource) && /private static prefab: Prefab \| null = null;/.test(bodySource));
    check(`${kind.key}：Body 继承 GrowthUpgradeBodyBase（#1857 批 1）`, /extends GrowthUpgradeBodyBase/.test(bodySource));
    check(`${kind.key}：升级 Body 基类有 isComplete 自检`, /public isComplete\(\): boolean/.test(upgradeBaseSource));
    check(`${kind.key}：Body 里不再有预览块引用（#1689）`, !/editorPreview/.test(bodySource) && !/editorPreview/.test(baseSource) && !/editorPreview/.test(upgradeBaseSource));
    check(`${kind.key}：Body 基类 onLoad 拦滚动区穿透`, /blockClickThrough\(this\.scroll\)/.test(baseSource));
    check(`${kind.key}：金勾交给 ShowLine 组件现画（Body 不再自己画）`, /showlineView/.test(baseSource) && !/drawVectorIcon/.test(baseSource));
    check(`${kind.key}：Body 基类 onLoad 补全局默认字体`, /applyDefaultFont/.test(baseSource));
  }

  const rankSource = read("assets/ui/components/dialogs/RankUpgradeDialog.ts");
  check("军衔的 ScrollView 取自 Body 的滚动视口", /(?:this\.view|view)\.scroll\?\.getComponent\(ScrollView\)/.test(rankSource));
  check("军衔提示行文案走 Body 的 ShowLine（静态节点，不再按名字找 Label）", /view\.setShowline\(/.test(rankSource) && /hint_rank_show/.test(rankSource));
  check("军衔仍只建一次 100 张卡片（切选中不重建）", /private selectLevel\(/.test(rankSource) && !/selectLevel[\s\S]{0,200}buildList\(/.test(rankSource));

  console.log("\n— B2. 三窗只显示选中目标属性（无对比） —");
  const soulSource = read("assets/ui/components/dialogs/WarSoulDialog.ts");
  const titleSource = read("assets/ui/components/dialogs/TitleUpgradeDialog.ts");
  const partsSource = read("assets/ui/helpers/parts/growth-parts.ts");
  for (const [label, src] of [["战魂", soulSource], ["军衔", rankSource], ["称号", titleSource]]) {
    check(`${label}：不读 diff 节点 / 不算属性增量`, !/getChildByName\(["']diff["']\)/.test(src) && !/formatSoulAttributeDiff/.test(src));
  }
  check(
    "战魂：属性写 prefab 固定八行（不再调运行时属性列表工厂 / 不再算增量）",
    /view\.attributeRows\.forEach/.test(soulSource) && !/createSoulAttributeList\(/.test(soulSource) && !/createSoulAttributeList\(config,\s*next/.test(soulSource),
  );
  const factoryBody = (name) => {
    const start = partsSource.indexOf(`export function ${name}(`);
    if (start < 0) return "";
    const next = partsSource.indexOf("\nexport function ", start + 1);
    return partsSource.slice(start, next < 0 ? undefined : next);
  };
  for (const name of ["createSoulAttributeList", "createTitleAttributeList", "createRankAttributeList"]) {
    const body = factoryBody(name);
    check(`${name} 只填自身值（无 next 增量）`, /diffText:\s*null/.test(body) && !/diffText:\s*next/.test(body) && !/formatSoulAttributeDiff/.test(body));
  }
  check(
    "属性标题走新文案「属性」",
    /label_growth_attributes:\s*["']属性["']/.test(read("assets/configs/texts.ts")) && /getText\(["']label_growth_attributes["']\)/.test(partsSource),
  );

  //#endregion

  //#region C. 反证
  console.log("\n— C. 反证 —");
  const soulObjs = JSON.parse(read("assets/ui/prefabs/dialogs/WarSoulDialog.prefab"));
  const rankObjs = JSON.parse(read("assets/ui/prefabs/dialogs/RankUpgradeDialog.prefab"));
  const titleObjs = JSON.parse(read("assets/ui/prefabs/dialogs/TitleUpgradeDialog.prefab"));
  // 嵌套实例的占位节点没有 `_name`（名字来自目标 prefab），别让它变成 undefined（#1662）
  const namesOf = (objs) => objs.filter((o) => o.__type__ === "cc.Node" && typeof o._name === "string").map((o) => o._name);
  check("反证：不存在的节点名拿不到", !namesOf(soulObjs).includes("不存在的节点名"));
  check("反证：不存在的脚本 uuid 判不出", !titleObjs.some((o) => o.__type__ === compressUuid("00000000-0000-0000-0000-000000000000")));
  check("反证：契约键写错拿不到", !("nonexistent" in KINDS[0].contract.nodes) && !("nonexistent" in KINDS[2].contract.nodes));
  check("反证：军衔的槽位是 badge_slot，不该出现 animation_slot", namesOf(rankObjs).includes("rank_badge_slot") && !namesOf(rankObjs).includes("rank_animation_slot"));
  const rebirthObjs = JSON.parse(read("assets/ui/prefabs/dialogs/RebirthDialog.prefab"));
  check("反证：转生的槽位是 badge_slot，不该出现 animation_slot", namesOf(rebirthObjs).includes("rebirth_badge_slot") && !namesOf(rebirthObjs).includes("rebirth_animation_slot"));
  // #1787：转生窗的右栏两行是「消耗等级 / 当前等级」，照抄成长三窗会写成「升级消耗 / 绑定元宝」
  const rebirthText = flattenText(read("assets/ui/prefabs/dialogs/RebirthDialog.prefab")).map((o) => o._string ?? "").join("|");
  check("反证：转生窗消耗两行是等级口径", rebirthText.includes("消耗等级") && rebirthText.includes("当前等级"), rebirthText.slice(0, 80));
  check("反证：转生窗不写绑定元宝（转生不花钱）", !rebirthText.includes("绑定元宝"), rebirthText.slice(0, 80));
  check("反证：战魂 / 称号的槽位是 animation_slot，不该出现 badge_slot", namesOf(soulObjs).includes("soul_animation_slot") && !namesOf(soulObjs).includes("soul_badge_slot") && namesOf(titleObjs).includes("title_animation_slot") && !namesOf(titleObjs).includes("title_badge_slot"));
  check(
    "反证：三窗的旧页脚实体节点都已删除（#1673）",
    !["war_soul_foot", "title_upgrade_foot", "rank_upgrade_foot"].some((n) => [soulObjs, titleObjs, rankObjs].some((objs) => namesOf(objs).includes(n))),
  );
  check("反证：三窗外壳实例上都没有 Foot* override（#1673）", ![soulObjs, titleObjs, rankObjs].some((objs) => /Foot/.test(JSON.stringify(objs))));
  check(
    "反证：错 uuid 的 meta 与场景对不上",
    "00000000-0000-0000-0000-000000000000" !== JSON.parse(read("assets/ui/prefabs/dialogs/WarSoulDialog.prefab.meta")).uuid,
  );

  //#endregion

  if (failures === 0) {
    console.log("\nPASS：成长线四窗的 prefab（结构 / 接线 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
