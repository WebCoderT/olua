#!/usr/bin/env node
/**
 * 成长线三栏三窗 prefab 化单测（#1603 批 3c：战魂 / 称号 / 军衔）
 *
 * A. prefab 结构（三份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 /
 *    每条 PrefabInfo·CompPrefabInfo 恰好一个宿主 / 无 dangling / 契约节点全部在位 /
 *    第一子节点 = editor_preview（壳内本体形态）/ 根与关键件几何 = configs /
 *    滚动区三件套 / 三个槽位位置 = layout / 消耗两行与提示行与按钮的摆位 / 页脚几何
 * B. 接线：Game 三个 @property + start 注入 + import；Game.scene 三个 uuid == prefab meta；
 *    三窗走 prefab、缺件时 console.warn + 退回旧路径；消耗余额读 Body（不再按名字取）；
 *    按钮文案按「prefab / 手拼」分流；Body onLoad 隐藏示意 + 拦穿透 + 补画金勾
 * C. 反证：节点名 / 契约键 / 脚本 uuid 写错必须拿不到东西；军衔的槽位名与另两窗不同
 *
 * 说明：**不锁**配色 / 字号 / 精确像素外观 —— 外观归 prefab（#1359 / #1517 口径）。
 * 从源码读的数值只有「容器怎么排」的几何（尺寸 / 锚点 / 间距），它们决定 Layout 行为。
 *
 * 用法：node client/tools/test-growth-dialog-prefabs.cjs
 */
const fs = require("fs");
const path = require("path");
const { shellPreviewErrors } = require("./lib/prefab-shell-assert.cjs");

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
  const growthConfig = read("assets/configs/layout/dialogs/growth.ts");
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");

  // 三窗共用几何（growth.ts 的私有常量）
  const cardList = blockOf(growthConfig, "growthCardList", true);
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
    gap: num(cardList, /\n  gap: (\d+),/, "list.gap"),
    centerX: num(centerBlock, /position: new Vec2\((-?\d+),/, "center.x"),
    centerY: num(centerBlock, /position: new Vec2\(-?\d+, (-?\d+)\)/, "center.y"),
    centerWidth: num(centerBlock, /size: new Size\((\d+), \d+\)/, "center.width"),
    centerHeight: num(centerBlock, /size: new Size\(\d+, (\d+)\)/, "center.height"),
    attrX: num(attributeBlock, /position: new Vec2\((-?\d+),/, "attribute.x"),
    attrY: num(attributeBlock, /position: new Vec2\(-?\d+, (-?\d+)\)/, "attribute.y"),
    costLineY: num(costBlock, /line: \{ y: (-?\d+),/, "cost.line.y"),
    costY: num(costBlock, /costY: (-?\d+),/, "cost.costY"),
    balanceY: num(costBlock, /balanceY: (-?\d+),/, "cost.balanceY"),
    costLeftX: num(costBlock, /leftX: (-?\d+),/, "cost.leftX"),
    costRightX: num(costBlock, /rightX: (-?\d+),/, "cost.rightX"),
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
  /** 页脚 textWidth（三窗都是 dialogFootLayout(size, 300)） */
  const FOOT_TEXT_WIDTH = 300;

  const TYPES = {
    fillRect: compressUuid(JSON.parse(read("assets/ui/components/common/FillRect.ts.meta")).uuid),
    glassPanel: compressUuid(JSON.parse(read("assets/ui/components/common/GlassPanel.ts.meta")).uuid),
    vectorPlate: compressUuid(JSON.parse(read("assets/ui/components/common/VectorPlate.ts.meta")).uuid),
    toneButton: compressUuid(JSON.parse(read("assets/ui/components/common/ToneButton.ts.meta")).uuid),
    dialogFoot: compressUuid(JSON.parse(read("assets/ui/components/dialogs/DialogFoot.ts.meta")).uuid),
  };

  const KINDS = [
    {
      key: "soul",
      body: "WarSoulBody",
      dialog: "WarSoulDialog",
      field: "warSoulDialogPrefab",
      contract: contractOf(growthConfig, "warSoulDialogPrefab"),
      stageField: "soul_animation_slot",
      stageBlock: blockOf(growthConfig, "warSoulDialogLayout").match(/animation: \{ position: new Vec2\((-?\d+), (-?\d+)\)/),
    },
    {
      key: "title",
      body: "TitleUpgradeBody",
      dialog: "TitleUpgradeDialog",
      field: "titleUpgradeDialogPrefab",
      contract: contractOf(growthConfig, "titleUpgradeDialogPrefab"),
      stageField: "title_animation_slot",
      stageBlock: blockOf(growthConfig, "titleUpgradeDialogLayout").match(/animation: \{ position: new Vec2\((-?\d+), (-?\d+)\)/),
    },
    {
      key: "rank",
      body: "RankUpgradeBody",
      dialog: "RankUpgradeDialog",
      field: "rankUpgradeDialogPrefab",
      contract: contractOf(growthConfig, "rankUpgradeDialogPrefab"),
      stageField: "rank_badge_slot",
      stageBlock: blockOf(growthConfig, "rankUpgradeDialogLayout").match(/badge: \{\n    position: new Vec2\((-?\d+), (-?\d+)\)/),
    },
  ];

  /** Body 上的引用名单（与各 Body 的 @property 对齐） */
  const BODY_REFS = ["editorPreview", "center", "scroll", "content", "stageSlot", "infoSlot", "attributeSlot", "showline", "showlineCheck", "showlineText", "costValue", "balanceValue", "upgradeButton", "foot"];
  const NODE_REFS = ["editorPreview", "center", "scroll", "content", "stageSlot", "infoSlot", "attributeSlot", "showline", "showlineCheck"];
  const LABEL_REFS = ["showlineText", "costValue", "balanceValue"];
  const COMP_REFS = [
    ["upgradeButton", "toneButton"],
    ["foot", "dialogFoot"],
  ];

  for (const kind of KINDS) {
    const group = kind.contract;
    console.log(`\n— A. ${group.name} 结构 —`);
    const objs = JSON.parse(read(`assets/ui/prefabs/dialogs/${group.name}.prefab`));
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
    check("第一子节点是 editor_preview（外壳示意压在最底层）", rootChildren[0]?._name === group.nodes.editorPreview, `实际是 ${rootChildren[0]?._name}`);
    // 外壳 = DialogFrame.prefab 的嵌套实例（#1662）：标题 / 眉题走 override，不再手画。
    // 三窗页脚都是**根下实体** `*_foot`（Body 的 @property 组件引用），预览里不该再挂实例。
    const shellErrs = shellPreviewErrors(objs, { label: group.name });
    check("外壳是 DialogFrame 实例且文案走属性传递", shellErrs.length === 0, shellErrs.join("；"));

    // 契约节点全部在位
    for (const [field, nodeName] of Object.entries(group.nodes)) {
      check(`契约节点 ${field} = ${nodeName} 在位`, !!byName(nodeName), "prefab 改层级 / 改名要同步 configs");
    }

    // 根尺寸 = layout.size（三窗同尺寸）
    const rootSize = sizeOf(root);
    check("根尺寸 = 880×540", rootSize?.width === GEOM.width && rootSize?.height === GEOM.height, `${rootSize?.width}×${rootSize?.height}`);

    // 中栏容器
    const center = byName(group.nodes.center);
    check("中栏容器是 GlassPanel（深底 + 1px 内缩边）", !!compOf(center, TYPES.glassPanel));
    check(
      "中栏容器几何 = growthCenter",
      center?._lpos.x === GEOM.centerX && center?._lpos.y === GEOM.centerY && sizeOf(center)?.width === GEOM.centerWidth && sizeOf(center)?.height === GEOM.centerHeight,
      `(${center?._lpos.x},${center?._lpos.y}) ${sizeOf(center)?.width}×${sizeOf(center)?.height}`,
    );

    // 滚动区三件套
    const scroll = byName(group.nodes.list);
    const content = byName(group.nodes.content);
    check(
      "滚动视口几何 = growthCardList",
      scroll?._lpos.x === GEOM.listX && scroll?._lpos.y === GEOM.listY && sizeOf(scroll)?.width === GEOM.listWidth && sizeOf(scroll)?.height === GEOM.listHeight,
      `(${scroll?._lpos.x},${scroll?._lpos.y}) ${sizeOf(scroll)?.width}×${sizeOf(scroll)?.height}`,
    );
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
    check("消耗区分隔线是 FillRect（1px 描边实机不渲染）", !!compOf(divider, TYPES.fillRect));
    check(
      "消耗区分隔线几何 = growthCost.line",
      divider?._lpos.y === GEOM.costLineY && sizeOf(divider)?.width === GEOM.costRightX - GEOM.costLeftX,
      `${divider?._lpos.y} / 宽 ${sizeOf(divider)?.width}`,
    );
    for (const [rowField, rowY, valueField] of [
      ["cost", GEOM.costY, "costValue"],
      ["balance", GEOM.balanceY, "balanceValue"],
    ]) {
      const row = byName(group.nodes[rowField]);
      check(`${rowField} 行 y = growthCost.${rowField}Y`, row?._lpos.y === rowY, `${row?._lpos.y}`);
      check(`${rowField} 行中心 x = 两端中点`, row?._lpos.x === (GEOM.costLeftX + GEOM.costRightX) / 2, `${row?._lpos.x}`);
      const value = byName(group.nodes[valueField]);
      check(`${rowField} 数值右对齐`, compOf(value, "cc.Label")?._horizontalAlign === 2);
      check(`${rowField} 数值在行内（子节点）`, value?._parent?.__id__ === objs.indexOf(row));
    }

    // 提示行
    const showline = byName(group.nodes.showline);
    check(
      "提示行几何 = growthShowline",
      showline?._lpos.x === GEOM.showlineX && showline?._lpos.y === GEOM.showlineY && sizeOf(showline)?.width === GEOM.showlineWidth && sizeOf(showline)?.height === GEOM.showlineHeight,
      `(${showline?._lpos.x},${showline?._lpos.y}) ${sizeOf(showline)?.width}×${sizeOf(showline)?.height}`,
    );
    check("提示行底色是 GlassPanel", !!compOf(childrenOf(showline)[0], TYPES.glassPanel));
    const checkNode = byName(group.nodes.showlineCheck);
    check("提示行金勾槽位尺寸 = growthShowline.checkSize", sizeOf(checkNode)?.width === GEOM.checkSize && sizeOf(checkNode)?.height === GEOM.checkSize, `${sizeOf(checkNode)?.width}×${sizeOf(checkNode)?.height}`);
    check(
      "提示行金勾贴左内边距",
      checkNode?._lpos.x === -GEOM.showlineWidth / 2 + GEOM.showlinePad + GEOM.checkSize / 2,
      `${checkNode?._lpos.x}`,
    );
    const showlineText = byName(group.nodes.showlineText);
    check("提示行文本换行（长文案不溢出）", compOf(showlineText, "cc.Label")?._enableWrapText === true);
    check(
      "提示行文本宽 = 框宽 - 两侧内边距 - 勾 - 间距",
      sizeOf(showlineText)?.width === GEOM.showlineWidth - GEOM.showlinePad * 2 - GEOM.checkSize - GEOM.showlineGap,
      `${sizeOf(showlineText)?.width}`,
    );
    check("提示行文本在框内垂直居中区域，贴勾右侧", showlineText?._lpos.x > checkNode?._lpos.x, `${showlineText?._lpos.x} / 勾 ${checkNode?._lpos.x}`);

    // 升级 / 晋升按钮
    const button = byName(group.nodes.upgradeButton);
    const tone = compOf(button, TYPES.toneButton);
    check("升级按钮是 ToneButton", !!tone);
    check("升级按钮档位 = primary（与三窗 createToneButton 实参一致）", tone?.tone === "primary", `${tone?.tone}`);
    check(
      "升级按钮几何 = growthUpgradeButton",
      button?._lpos.x === GEOM.buttonX && button?._lpos.y === GEOM.buttonY && sizeOf(button)?.width === GEOM.buttonWidth && sizeOf(button)?.height === GEOM.buttonHeight,
      `(${button?._lpos.x},${button?._lpos.y}) ${sizeOf(button)?.width}×${sizeOf(button)?.height}`,
    );
    check("升级按钮 label 已绑 Label", !!tone?.label && objs[tone.label.__id__].__type__ === "cc.Label");

    // 页脚：实体 DialogFoot（本窗页脚一直是手工建的，不走 openFrame）
    const footNode = byName(group.nodes.foot);
    const footComp = compOf(footNode, TYPES.dialogFoot);
    check("页脚挂 DialogFoot 组件", !!footComp);
    check("页脚分隔线是 FillRect", !!compOf(byName(group.nodes.footRule), TYPES.fillRect));
    check("页脚分隔线 y = -H/2 + 24", byName(group.nodes.footRule)?._lpos.y === -GEOM.height / 2 + 24, `${byName(group.nodes.footRule)?._lpos.y}`);
    check("页脚分隔线宽 = dialogFootLayout 的 textWidth", sizeOf(byName(group.nodes.footRule))?.width === FOOT_TEXT_WIDTH, `${sizeOf(byName(group.nodes.footRule))?.width}`);
    check("页脚左字 x = -W/2 + 20 + 150", byName(group.nodes.footLeft)?._lpos.x === -GEOM.width / 2 + 20 + FOOT_TEXT_WIDTH / 2, `${byName(group.nodes.footLeft)?._lpos.x}`);
    check("页脚右字 x = W/2 - 20 - 150", byName(group.nodes.footRight)?._lpos.x === GEOM.width / 2 - 20 - FOOT_TEXT_WIDTH / 2, `${byName(group.nodes.footRight)?._lpos.x}`);
    check("页脚字 y = -H/2 + 8", byName(group.nodes.footLeft)?._lpos.y === -GEOM.height / 2 + 8, `${byName(group.nodes.footLeft)?._lpos.y}`);
    if (footComp) {
      check("DialogFoot.rule 指向分隔线", objs[footComp.rule?.__id__] === byName(group.nodes.footRule));
      check("DialogFoot.leftLabel 指向左字", objs[footComp.leftLabel?.__id__] === compOf(byName(group.nodes.footLeft), "cc.Label"));
      check("DialogFoot.rightLabel 指向右字", objs[footComp.rightLabel?.__id__] === compOf(byName(group.nodes.footRight), "cc.Label"));
    }

    // Body 组件：存在、@property 全绑、指向的类型对
    const bodyType = compressUuid(JSON.parse(read(`assets/ui/components/dialogs/${kind.body}.ts.meta`)).uuid);
    const bodyComp = objs.find((o) => o.__type__ === bodyType);
    check(`${group.name} 有 ${kind.body} 组件`, !!bodyComp);
    const refsComplete = !!bodyComp && BODY_REFS.every((f) => bodyComp[f] && typeof bodyComp[f].__id__ === "number");
    check("Body @property 全绑", refsComplete, BODY_REFS.filter((f) => !bodyComp?.[f]).join(","));
    if (bodyComp && refsComplete) {
      for (const f of NODE_REFS) check(`Body.${f} 指向节点`, objs[bodyComp[f].__id__].__type__ === "cc.Node");
      for (const f of LABEL_REFS) check(`Body.${f} 指向 Label 组件`, objs[bodyComp[f].__id__].__type__ === "cc.Label");
      for (const [f, type] of COMP_REFS) check(`Body.${f} 指向 ${type}`, objs[bodyComp[f].__id__].__type__ === TYPES[type]);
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
    check(`${kind.key}：取 prefab 走 ${kind.body}.getPrefab()`, new RegExp(`${kind.body}\\.getPrefab\\(\\)`).test(dialogSource));
    check(`${kind.key}：实例化 prefab`, /instantiate\(prefab\)/.test(dialogSource));
    check(`${kind.key}：缺件 console.warn 后降级`, /console\.warn\(/.test(dialogSource));
    check(`${kind.key}：保留旧路径 buildLegacy`, /private buildLegacy\(dialog: Node\)/.test(dialogSource));
    check(`${kind.key}：消耗 / 余额读 Body（不再按名字从弹窗取）`, /this\.costValue = this\.view\.costValue;/.test(dialogSource) && /this\.bindGoldLabel = this\.view\.balanceValue;/.test(dialogSource));
    check(`${kind.key}：按钮文案按 prefab / 手拼分流`, /private setUpgradeText\(text: string\)/.test(dialogSource) && /this\.view\.upgradeButton\?\.setText\(text\)/.test(dialogSource));
    check(`${kind.key}：升级按钮走 ToneButton.onTap`, /\.onTap\(\(\) => this\.upgrade\(\), this\)/.test(dialogSource));
    check(`${kind.key}：页脚文案走 Body`, /view\.setFootTexts\(/.test(dialogSource));

    check(`${kind.key}：Body 有 setPrefab/getPrefab`, /static setPrefab\(prefab: Prefab \| null\): void/.test(bodySource) && /static getPrefab\(\): Prefab \| null/.test(bodySource));
    check(`${kind.key}：Body 有 isComplete 自检`, /public isComplete\(\): boolean/.test(bodySource));
    check(`${kind.key}：Body onLoad 隐藏 editor_preview`, /if \(this\.editorPreview\) this\.editorPreview\.active = false;/.test(bodySource));
    check(`${kind.key}：Body onLoad 拦滚动区穿透`, /blockClickThrough\(this\.scroll\)/.test(bodySource));
    check(`${kind.key}：Body onLoad 补画金勾（Graphics 现画不进 prefab）`, /drawVectorIcon\(this\.showlineCheck, icons\.growthCheck/.test(bodySource));
    check(`${kind.key}：Body onLoad 补全局默认字体`, /applyDefaultFont/.test(bodySource));
  }

  const rankSource = read("assets/ui/components/dialogs/RankUpgradeDialog.ts");
  check("军衔的 ScrollView 取自 Body 的滚动视口", /this\.listView = this\.view\.scroll\?\.getComponent\(ScrollView\)/.test(rankSource));
  check("军衔提示行文案走 Body 的 Label", /this\.showlineLabel = this\.view\.showlineText;/.test(rankSource));
  check("军衔仍只建一次 100 张卡片（切选中不重建）", /private selectLevel\(/.test(rankSource) && !/selectLevel[\s\S]{0,200}buildList\(/.test(rankSource));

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
  check("反证：战魂 / 称号的槽位是 animation_slot，不该出现 badge_slot", namesOf(soulObjs).includes("soul_animation_slot") && !namesOf(soulObjs).includes("soul_badge_slot") && namesOf(titleObjs).includes("title_animation_slot") && !namesOf(titleObjs).includes("title_badge_slot"));
  check("反证：三窗页脚名各不相同（各自的旧名）", ["war_soul_foot", "title_upgrade_foot", "rank_upgrade_foot"].every((n) => [soulObjs, titleObjs, rankObjs].filter((objs) => namesOf(objs).includes(n)).length === 1));
  check(
    "反证：错 uuid 的 meta 与场景对不上",
    "00000000-0000-0000-0000-000000000000" !== JSON.parse(read("assets/ui/prefabs/dialogs/WarSoulDialog.prefab.meta")).uuid,
  );

  //#endregion

  if (failures === 0) {
    console.log("\nPASS：成长线三窗的 prefab（结构 / 接线 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
