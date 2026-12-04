#!/usr/bin/env node
/**
 * 单列表 / 勾选清单四窗 prefab 化单测（#1593 批 3a：技能列表 / 快捷键设置 / 自动使用 / 仓库）
 *
 * A. prefab 结构（四份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 /
 *    每条 PrefabInfo·CompPrefabInfo 恰好一个宿主 / 无 dangling 引用 / 契约节点全部在位 /
 *    第一子节点 = editor_preview（壳内本体形态）/ 外壳示意含页脚（本批新增，有页脚的窗）/ 载体组件对得上；
 *    滚动区『Mask + ScrollView + 顶对齐内容容器（纵向 Layout CONTAINER）』三件套 + _content 指向内容容器；
 *    根尺寸 / 视口尺寸 / 卡片尺寸与 configs 一致（结构，不是外观）
 * B. 接线：Game 四个 @property + start 注入；Game.scene 四个 uuid == prefab meta；
 *    四个弹窗走 prefab、缺件时 console.warn + 退回旧路径；仓库网格挂内容容器（不是视口）
 * C. 反证：节点名 / 契约键 / 脚本 uuid 写错必须拿不到东西（空结果一律判失败）
 *
 * 说明：**不锁**配色 / 字号 / 精确像素外观 —— 外观归 prefab（#1359 / #1517 口径）。
 * 从源码读的数值只有「容器怎么排」的几何（尺寸 / 锚点 / 间距），它们决定 Layout 行为。
 *
 * 用法：node client/tools/test-simple-list-dialog-prefabs.cjs
 */
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const fs = require("fs");
const path = require("path");
const { previewRemnantErrors, NESTED_SHELL_PREFABS } = require("./lib/prefab-shell-assert.cjs");
/** #1689：按钮是 lib 实例，有效值读 override */
const { buttonPropsOf } = require("./lib/prefab-content.cjs");
/** #1795：可见件全是 lib 实例，断言按「是哪枚库件 + override」读 */
const { isInstanceOf } = require("./lib/prefab-instance-assert.cjs");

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
  const characterConfig = read("assets/configs/character.ts");
  const skillListBodySrc = read("assets/ui/components/dialogs/SkillListBody.ts");
  // #1877 economy.ts 已删：自动使用 / 仓库契约迁进 Body 组件导出，单一真相随组件走
  const autoUseBodySrc = read("assets/ui/components/dialogs/AutoUseBody.ts");
  const warehouseBodySrc = read("assets/ui/components/dialogs/WarehouseBody.ts");
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");

  // 四个布局块（只取尺寸与滚动区几何 —— 它们决定 Layout 行为）
  const skillListBlock = blockOf(characterConfig, "skillListDialogLayout");
  // #1871：autoUseDialogLayout 配置已删，自动使用几何改读 gen-simple-list 的 AutoUseDialog region 快照
  const genSimpleSrc = read("tools/gen-simple-list-dialog-prefabs.cjs");
  const autoUseGen = sliceOf(genSimpleSrc, "AutoUseDialog");
  const warehouseGen = sliceOf(genSimpleSrc, "WarehouseDialog");

  const skillList = {
    width: num(skillListBlock, /size: new Size\((\d+), \d+\)/, "skillListDialogLayout.size.width"),
    height: num(skillListBlock, /size: new Size\(\d+, (\d+)\)/, "skillListDialogLayout.size.height"),
    listWidth: num(skillListBlock, /list: \{ name: "skill_list", position: new Vec2\(0, -?\d+\), size: new Size\((\d+),/, "skillListDialogLayout.list.size.width"),
    listHeight: num(skillListBlock, /list: \{ name: "skill_list", position: new Vec2\(0, -?\d+\), size: new Size\(\d+, (\d+)\)/, "skillListDialogLayout.list.size.height"),
  };
  const autoUse = {
    width: num(autoUseGen, /const W = (\d+);/, "W"),
    height: num(autoUseGen, /const H = (\d+);/, "H"),
    listWidth: num(autoUseGen, /const LIST = \{ width: (\d+),/, "LIST.width"),
    listHeight: num(autoUseGen, /const LIST = \{ width: \d+, height: (\d+),/, "LIST.height"),
    rowSpacing: num(autoUseGen, /const LIST = \{[^}]*rowSpacing: (\d+)/, "LIST.rowSpacing"),
    padding: num(autoUseGen, /const LIST = \{[^}]*padding: (\d+),/, "LIST.padding"),
  };
  const warehouse = {
    width: num(warehouseGen, /const W = (\d+);/, "W"),
    height: num(warehouseGen, /const H = (\d+);/, "H"),
    // 生成器快照 LIST：滚动视口（网格 580 宽 + 左右各 3px 遮罩余量）
    scrollWidth: num(warehouseGen, /const LIST = \{ width: (\d+),/, "LIST.width"),
    scrollHeight: num(warehouseGen, /const LIST = \{ width: \d+, height: (\d+),/, "LIST.height"),
  };

  const TYPES = {
    fillRect: compressUuid(JSON.parse(read("assets/ui/components/common/FillRect.ts.meta")).uuid),
    glassPanel: compressUuid(JSON.parse(read("assets/ui/components/common/GlassPanel.ts.meta")).uuid),
    toneButton: compressUuid(JSON.parse(read("assets/ui/components/common/ToneButton.ts.meta")).uuid),
    dialogFrame: compressUuid(JSON.parse(read("assets/ui/components/dialogs/DialogFrame.ts.meta")).uuid),
    skillListBody: compressUuid(JSON.parse(read("assets/ui/components/dialogs/SkillListBody.ts.meta")).uuid),
    autoUseBody: compressUuid(JSON.parse(read("assets/ui/components/dialogs/AutoUseBody.ts.meta")).uuid),
    warehouseBody: compressUuid(JSON.parse(read("assets/ui/components/dialogs/WarehouseBody.ts.meta")).uuid),
  };

  const contracts = {
    skillList: contractOf(skillListBodySrc, "skillListDialogPrefab"),
    autoUse: contractOf(autoUseBodySrc, "autoUseDialogPrefab"),
    warehouse: contractOf(warehouseBodySrc, "warehouseDialogPrefab"),
  };

  const BODY_REFS = {
    // #1795：listContent 不再序列化（内容容器在 ScrollArea.prefab 内部，组件现取）
    skillList: ["pointsValue", "scroll"],
    autoUse: ["hint", "scroll", "content", "emptyTip"],
    warehouse: ["scroll", "content", "tidyButton", "countLabel", "countHint"],
  };
  const BODY_TYPES = {
    skillList: TYPES.skillListBody,
    autoUse: TYPES.autoUseBody,
    warehouse: TYPES.warehouseBody,
  };
  /** 指向文字的字段（#1676：改成 `<name>Node: Node`，Label 在 TextLabel.prefab 里现取） */
  const LABEL_REFS = {
    skillList: ["pointsValue"],
    autoUse: ["hint"],
    warehouse: ["countLabel", "countHint"],
  };
  /** #1689：按钮也收成 Node（组件在 `ToneButton.prefab` 实例里） */
  const BUTTON_REFS = { skillList: [], autoUse: [], warehouse: ["tidyButton"] };
  const bodyFieldOf = (key, f) => (LABEL_REFS[key].includes(f) || BUTTON_REFS[key].includes(f) ? `${f}Node` : f);
  const NODE_REFS = {
    skillList: ["scroll"],
    autoUse: ["scroll", "content", "emptyTip"],
    warehouse: ["scroll", "content"],
  };

  /** 三份 prefab 的滚动区三件套（节点名、期望尺寸） */
  const SCROLLS = {
    // `content: null` = 内容容器在 ScrollArea.prefab 内部（不再是本 prefab 的节点）
    skillList: { scroll: "skill_list_scroll", content: null, width: skillList.listWidth, height: skillList.listHeight, spacing: 3, padding: 0 },
    autoUse: { scroll: "auto_use_list", content: "auto_use_list_content", width: autoUse.listWidth, height: autoUse.listHeight, spacing: autoUse.rowSpacing, padding: autoUse.padding },
    warehouse: { scroll: "warehouse_dialog_scroll", content: "warehouse_dialog_scroll_content", width: warehouse.scrollWidth, height: warehouse.scrollHeight, spacing: 3, padding: 3 },
  };

  for (const key of ["skillList", "autoUse", "warehouse"]) {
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
    // 嵌套实例的 PrefabInfo 例外：它的 root 指向自己的占位节点（`instance` 非空）
    check(
      "全部 PrefabInfo.root 指向根节点（嵌套实例指向自己的占位节点）",
      objs.filter((o) => o.__type__ === "cc.PrefabInfo").every((o) => o.instance || o.root.__id__ === objs.indexOf(root)),
    );

    let dangling = 0;
    for (const o of objs) {
      for (const v of Object.values(o ?? {})) {
        if (!v || typeof v !== "object") continue;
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

    // 形态（#1689 / #1717）：prefab 只留真实静态件 —— 没有 editor_preview / 页脚；
    // 清单内的壳内本体弹窗允许 root 下恰好一枚真壳实例（编辑时可见完整外壳）
    const rootChildren = childrenOf(root);
    check("没有 editor_preview（#1689 只留真实静态件）", !byName("editor_preview"));
    check("根下有真实静态件（不是空 prefab）", rootChildren.length > 0, `${rootChildren.length}`);
    const remnantErrs = previewRemnantErrors(objs, { label: group.name, allowShell: NESTED_SHELL_PREFABS.includes(group.name) });
    check("无预览块 / 无外壳实例 / 无页脚", remnantErrs.length === 0, remnantErrs.join("；"));
    check("外壳实例上没有 Foot* override（#1673 页脚退役）", !/Foot/.test(JSON.stringify(objs)), "prefab 里还能搜到 Foot = 页脚回潮");
    check("根下没有实体页脚（#1673）", !nodes.some((n) => /_foot$/.test(n._name ?? "")), nodes.filter((n) => /_foot$/.test(n._name ?? "")).map((n) => n._name).join(" / "));

    // 契约节点全部在位
    for (const [field, nodeName] of Object.entries(group.nodes)) {
      check(`契约节点 ${field} = ${nodeName} 在位`, !!byName(nodeName), "prefab 改层级 / 改名要同步 configs");
    }

    // 根尺寸 = 对应 layout.size
    const layoutSize = {
      skillList: { width: skillList.width, height: skillList.height },
      autoUse: { width: autoUse.width, height: autoUse.height },
      warehouse: { width: warehouse.width, height: warehouse.height },
    }[key];
    const rootSize = sizeOf(root);
    check("根尺寸 = configs 的 layout.size", rootSize?.width === layoutSize.width && rootSize?.height === layoutSize.height, `${rootSize?.width}×${rootSize?.height} / 期望 ${layoutSize.width}×${layoutSize.height}`);

    // 滚动区三件套（三窗有）
    const scrollDef = SCROLLS[key];
    const instanceUuidOf = (node) => {
      const info = node?._prefab ? objs[node._prefab.__id__] : null;
      return info?.instance ? info.asset?.__uuid__ : undefined;
    };
    const overrideEntry = (node, path) => {
      const info = node?._prefab ? objs[node._prefab.__id__] : null;
      const inst = info?.instance ? objs[info.instance.__id__] : null;
      for (const ref of inst?.propertyOverrides ?? []) {
        const ov = objs[ref.__id__];
        if (ov && ov.propertyPath.join(".") === path) {
          const target = objs[ov.targetInfo?.__id__];
          return { value: ov.value, depth: target?.localID?.length ?? 0 };
        }
      }
      return { value: undefined, depth: 0 };
    };
    if (scrollDef) {
      const scroll = byName(scrollDef.scroll);
      // #1795：技能列表的滚动区已经是 `lib/ScrollArea.prefab` 的实例 —— 视口与内容容器
      // 只有那一份，这里只核「引用对不对 + override 值」；内部结构在库件自检里核一次。
      const scrollAreaUuid = JSON.parse(read("assets/ui/prefabs/lib/ScrollArea.prefab.meta")).uuid;
      const isScrollArea = instanceUuidOf(scroll) === scrollAreaUuid;
      if (isScrollArea) {
        const sizeOv = overrideEntry(scroll, "_contentSize");
        check(
          "滚动区尺寸 override = configs 的 list.size",
          sizeOv.value?.width === scrollDef.width && sizeOv.value?.height === scrollDef.height,
          `${sizeOv.value?.width}×${sizeOv.value?.height}`,
        );
        const spacingOv = overrideEntry(scroll, "_spacingY");
        check("滚动区行距 override = configs", spacingOv.value === scrollDef.spacing, `${spacingOv.value}`);
        const sample = byName("skill_row_sample");
        check("技能行样板挂在滚动区实例下（占位节点的 _parent）", sample?._parent?.__id__ === objs.indexOf(scroll));
        // 库件自身结构核一次（视口 / 内容容器 / 纵向 Layout / _content 自绑）
        const sa = JSON.parse(read("assets/ui/prefabs/lib/ScrollArea.prefab"));
        const saRoot = sa.find((o) => o.__type__ === "cc.Node" && o._parent === null);
        const saContent = sa.find((o) => o.__type__ === "cc.Node" && o._name === "ScrollAreaContent");
        const saComps = (n) => (n?._components ?? []).map((r) => sa[r.__id__]);
        const saView = saComps(saRoot).find((c) => c.__type__ === "cc.ScrollView");
        const saLayout = saComps(saContent).find((c) => c.__type__ === "cc.Layout");
        check("ScrollArea.prefab 视口有 Mask（裁剪溢出）", saComps(saRoot).some((c) => c.__type__ === "cc.Mask"));
        check("ScrollArea.prefab 只纵向滚动、无惯性/回弹", saView?.horizontal === false && saView?.vertical === true && saView?.inertia === false && saView?.elastic === false);
        check("ScrollArea.prefab 的 _content 指向内部内容容器", saView?._content?.__id__ === sa.indexOf(saContent));
        check("ScrollArea.prefab 内容容器锚点顶对齐", saComps(saContent).find((c) => c.__type__ === "cc.UITransform")?._anchorPoint.y === 1);
        check("ScrollArea.prefab 内容容器是纵向 CONTAINER Layout", saLayout?._layoutType === 2 && saLayout?._resizeMode === 1);
        // #1925：挂载 TargetInfo 必须是单段 —— ScrollAreaContent 是 ScrollArea.prefab 里的
        // 普通子节点，generateTargetMap() 把它平铺进同一层，单段即可命中；旧两段形态
        // 「实例根 fileId 打头」逐段下标取空 → 挂载整条静默跳过（滚动区内容永远是空的）
        const saContentFileId = sa[saContent._prefab?.__id__]?.fileId;
        const scrollInstObj = objs[scroll._prefab?.__id__]?.instance && objs[objs[scroll._prefab.__id__].instance.__id__];
        const mountLids = (scrollInstObj?.mountedChildren ?? []).map((r) => objs[r.__id__]).map((m) => objs[m.targetInfo?.__id__]?.localID ?? []);
        check(
          "滚动区挂载 TargetInfo = 单段 ScrollAreaContent fileId（#1925）",
          mountLids.length === 1 && mountLids[0].length === 1 && mountLids[0][0] === saContentFileId,
          JSON.stringify(mountLids),
        );
      } else {
      const viewSize = sizeOf(scroll);
      check("滚动视口尺寸 = configs 的 list.size", viewSize?.width === scrollDef.width && viewSize?.height === scrollDef.height, `${viewSize?.width}×${viewSize?.height}`);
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
      check("内容容器行距 = configs", contentLayout?._spacingY === scrollDef.spacing, `${contentLayout?._spacingY}`);
      }
    }

    if (key === "skillList") {
      // 技能点行：直属根（真实内容），数值右对齐，分隔线是 FillRect
      const points = byName(group.nodes.points);
      check("技能点行直属根（真实内容，不是示意）", points?._parent?.__id__ === objs.indexOf(root));
      check("技能点行宽 = 列表宽", sizeOf(points)?.width === skillList.listWidth, `${sizeOf(points)?.width}`);
      const caption = compOf(byName(group.nodes.pointsCaption), "cc.Label");
      const value = compOf(byName(group.nodes.pointsValue), "cc.Label");
      check("技能点标签是 Label 且左对齐", !!caption && caption._horizontalAlign === 0);
      check("技能点数值是 Label 且右对齐", !!value && value._horizontalAlign === 2);
      // #1795：分隔线是 `lib/Divider.prefab` 的实例（宽度走 override）
      const dividerUuid = JSON.parse(read("assets/ui/prefabs/lib/Divider.prefab.meta")).uuid;
      check("技能点分隔线是 lib/Divider.prefab 的实例", instanceUuidOf(byName(group.nodes.pointsRule)) === dividerUuid);
      check("技能点分隔线宽 override = 列表宽", overrideEntry(byName(group.nodes.pointsRule), "_contentSize")?.value?.width === skillList.listWidth);
    }

    if (key === "autoUse") {
      // 空态：prefab 里默认隐藏；骨架里有 Label
      const empty = byName(group.nodes.empty);
      check("空态默认隐藏（有物品时不该露出来）", empty?._active === false);
      check("空态是 Label", !!compOf(empty, "cc.Label"));
      // 内容容器顶边 = 视口半高 - padding（与 createScrollView 同款：y = h/2 - padding）
      const content = byName(group.nodes.content);
      check("内容容器 y = 视口半高 - padding", content?._lpos.y === autoUse.listHeight / 2 - autoUse.padding, `${content?._lpos.y}`);
    }

    if (key === "warehouse") {
      // 一键整理：ToneButton（稿 31 是金档）+ 几何与 configs 一致
      const tidy = byName(group.nodes.tidyButton);
      // #1689：按钮是 lib/ToneButton.prefab 实例，有效值读 override
      const tone = buttonPropsOf(objs, tidy);
      check("一键整理是 lib/ToneButton.prefab 实例（不许再手搓一份）", tone.isInstance);
      check("一键整理档位 = gold（稿 31 `.panel-foot .btn` 是主档金键）", tone.tone === "gold", `${tone.tone}`);
      check("一键整理 y = -203（与背包按钮条同高）", tone.pos?.y === -203, `${tone.pos?.y}`);
      check("一键整理宽 = 背包按钮宽（118）", tone.size?.w === 118, `${tone.size?.w}`);
      check("一键整理文案 override 非空（静态件要看得见字）", !!tone.text, `${tone.text}`);
      // 计数行两端：左对齐 / 右对齐 + 宽 = configs.countLine.width
      check("计数行左端左对齐", compOf(byName(group.nodes.countLabel), "cc.Label")?._horizontalAlign === 0);
      check("计数行右端右对齐", compOf(byName(group.nodes.countHint), "cc.Label")?._horizontalAlign === 2);
      const countLineWidth = num(warehouseGen, /const COUNT = \{ y: -?\d+, leftX: -?\d+, rightX: -?\d+, width: (\d+),/, "COUNT.width");
      check("计数行宽 = configs.countLine.width", sizeOf(byName(group.nodes.countLabel))?.width === countLineWidth, `${sizeOf(byName(group.nodes.countLabel))?.width} / ${countLineWidth}`);
      // 页脚带（稿 31 `.panel-foot`：53 高、顶边 1px 分隔线、rgba(0,0,0,.2) 底）
      const band = byName("warehouse_foot_band");
      const rule = byName("warehouse_foot_rule");
      const ovOf = (node) => {
        const pi = objs[node?._prefab?.__id__];
        const inst = pi?.instance ? objs[pi.instance.__id__] : null;
        const out = {};
        for (const r of inst?.propertyOverrides ?? []) {
          const ov = objs[r.__id__];
          out[(ov.propertyPath ?? []).join(".")] = ov.value;
        }
        return out;
      };
      const bandOv = ovOf(band);
      const ruleOv = ovOf(rule);
      check("页脚带 600×53 贴面板底边（y = −203.5）", bandOv._contentSize?.width === 600 && bandOv._contentSize?.height === 53 && bandOv._lpos?.y === -203.5, `${bandOv._contentSize?.width}×${bandOv._contentSize?.height} @${bandOv._lpos?.y}`);
      check("页脚带顶边 1px 分隔线（宽 600 @ y = −177）", !!rule && ruleOv._contentSize?.height === 1 && ruleOv._contentSize?.width === 600 && ruleOv._lpos?.y === -177, `${JSON.stringify(ruleOv._contentSize)} @${ruleOv._lpos?.y}`);
      // 页脚：自 #1673 起整体退役（Foot 子树 / footTextWidth / footTexts 全删）—— 只剩「不许长回来」
      check("仓库窗也没有页脚几何 override（#1673）", !/Foot/.test(JSON.stringify(objs)));
    }

    // Body 组件：存在、@property 全绑、指向的类型对
    const bodyComp = objs.find((o) => o.__type__ === BODY_TYPES[key]);
    check(`${group.name} 有 Body 组件`, !!bodyComp);
    const refsComplete = !!bodyComp && BODY_REFS[key].every((f) => (bodyComp[bodyFieldOf(key, f)] && typeof bodyComp[bodyFieldOf(key, f)].__id__ === "number") || (Array.isArray(bodyComp[bodyFieldOf(key, f)]) && bodyComp[bodyFieldOf(key, f)].length > 0));
    check("Body @property 全绑", refsComplete, BODY_REFS[key].filter((f) => !bodyComp?.[bodyFieldOf(key, f)] || (Array.isArray(bodyComp[bodyFieldOf(key, f)]) && bodyComp[bodyFieldOf(key, f)].length === 0)).join(","));
    if (bodyComp && refsComplete) {
      for (const f of LABEL_REFS[key]) {
        const target = objs[bodyComp[bodyFieldOf(key, f)].__id__];
        check(`Body.${f} 指向文字节点（节点 + Label）`, target?.__type__ === "cc.Node" && !!compOf(target, "cc.Label"), `实际 ${target?.__type__}`);
      }
      for (const f of NODE_REFS[key]) check(`Body.${f} 指向节点`, objs[bodyComp[f].__id__].__type__ === "cc.Node");
      // #1689：按钮是 lib 实例，@property 只能指节点
      for (const f of BUTTON_REFS[key]) {
        check(`Body.${f}Node 指向 ToneButton 实例`, buttonPropsOf(objs, objs[bodyComp[`${f}Node`].__id__]).isInstance);
      }
      if (key === "skillList") {
        // #1655：技能行的引用是**资源引用**（{__uuid__, __expectedType__}），不是节点 / 组件 id ——
        // 属性面板里能看到「技能行 Prefab」并点它跳过去，靠的就是这一条
        const rowMeta = JSON.parse(read("assets/ui/prefabs/dialogs/SkillRow.prefab.meta"));
        const ref = bodyComp.rowPrefab;
        check(
          "Body.rowPrefab 指向 SkillRow.prefab",
          ref?.__uuid__ === rowMeta.uuid && ref?.__expectedType__ === "cc.Prefab",
          `${ref?.__uuid__} ≠ ${rowMeta.uuid}`,
        );
      }
    }

    // 场景绑定：uuid == meta
    const fieldOf = {
      skillList: "skillListDialogPrefab",
      autoUse: "autoUseDialogPrefab",
      warehouse: "warehouseDialogPrefab",
    }[key];
    const sceneMatch = new RegExp(`"${fieldOf}": \\{\\s*\\n\\s*"__uuid__": "([0-9a-f-]+)"`).exec(gameScene);
    check(`Game.scene 绑定 ${fieldOf}`, !!sceneMatch, "场景里没绑");
    if (sceneMatch) check(`场景 uuid == ${group.name}.prefab.meta`, sceneMatch[1] === meta.uuid, `${sceneMatch[1]} ≠ ${meta.uuid}`);
  }

  //#region B. 接线
  console.log("\n— B. 接线 —");

  for (const [field, bodyClass] of [
    ["skillListDialogPrefab", "SkillListBody"],
    ["autoUseDialogPrefab", "AutoUseBody"],
    ["warehouseDialogPrefab", "WarehouseBody"],
  ]) {
    check(`Game 有 ${field} @property`, new RegExp(`@property\\(\\{ type: Prefab \\}\\)\\s*\\n\\s*${field}`).test(game));
    check(`Game start 注入 ${bodyClass}`, new RegExp(`${bodyClass}\\.setPrefab\\(this\\.${field}\\)`).test(game));
    check(`Game import ${bodyClass}`, new RegExp(`import ${bodyClass} from "\\./components/dialogs/${bodyClass}"`).test(game));
  }

  const dialogSources = {
    skillList: read("assets/ui/components/dialogs/SkillListDialog.ts"),
    autoUse: read("assets/ui/components/dialogs/AutoUseDialog.ts"),
    warehouse: read("assets/ui/components/dialogs/WarehouseDialog.ts"),
  };
  const bodySources = {
    skillList: read("assets/ui/components/dialogs/SkillListBody.ts"),
    autoUse: read("assets/ui/components/dialogs/AutoUseBody.ts"),
    warehouse: read("assets/ui/components/dialogs/WarehouseBody.ts"),
  };
  const bodyClassOf = { skillList: "SkillListBody", autoUse: "AutoUseBody", warehouse: "WarehouseBody" };
  for (const key of ["skillList", "autoUse", "warehouse"]) {
    const src = dialogSources[key];
    const bodyClass = bodyClassOf[key];
    check(`${key}：取 prefab 走 ${bodyClass}.getPrefab()`, new RegExp(`${bodyClass}\\.getPrefab\\(\\)`).test(src));
    check(`${key}：实例化 prefab`, /instantiate\(prefab\)/.test(src));
    if (key === "skillList") {
      check("skillList：缺件 fail fast（#1857）", /throw new Error\(/.test(src) && !/private buildLegacy\(/.test(src));
    } else {
      check(`${key}：缺件 console.warn 后降级`, /console\.warn\(/.test(src));
    }
    check(`${key}：Body 有 setPrefab/getPrefab`, new RegExp(`static setPrefab\\(prefab: Prefab \\| null\\): void`).test(bodySources[key]) && /static getPrefab\(\): Prefab \| null/.test(bodySources[key]));
    check(`${key}：Body 有 isComplete 自检`, /public isComplete\(\): boolean/.test(bodySources[key]));
    check(`${key}：Body onLoad 补全局默认字体`, /applyDefaultFont/.test(bodySources[key]));
    check(`${key}：Body 里不再有预览块引用（#1689）`, !/editorPreview/.test(bodySources[key]));
    // #1921：滚动区引用必须是 Node 型 @property —— ScrollArea 组件在 lib prefab 内部，宿主文件没有
    // 可指的组件条目；组件型序列化成 {"__id__": <node>} 后引擎反序列化原样赋值（拿到 Node），
    // .content 恒 undefined，isComplete() 恒 false。组件只能 getter 现取。
    check(`${key}：Body.scroll 是 Node 型 @property（#1921）`, /@property\(\{ type: Node \}\)\s*\n\s*public scroll: Node \| null = null;/.test(bodySources[key]));
    check(`${key}：Body 不再声明组件型 ScrollArea @property（#1921）`, !/@property\(\{ type: ScrollArea \}\)/.test(bodySources[key]));
  }

  // #1857：技能列表假降级（降级后列表永远空）已删，改 fail fast
  check("技能列表不再有假降级 buildLegacy（#1857）", !/private buildLegacy\(/.test(dialogSources.skillList) && /throw new Error\([\s\S]*fail fast/.test(dialogSources.skillList));
  check("技能列表不再传页脚文案（#1673）", !/footTexts|footTextWidth/.test(dialogSources.skillList), "调用点还在传页脚参数");
  // 快捷键设置弹窗已删（#1837）：设键唯一入口 = SkillRow 图标拖到 ShortcutKeyBar
  check("快捷键弹窗已删：Game 不再注入 SkillShortcutSettingBody", !/SkillShortcutSettingBody/.test(game));
  check("快捷键弹窗已删：SkillListDialog 不再持有子弹窗", !/SkillShortcutSettingDialog/.test(dialogSources.skillList));
  check("自动使用缺件 fail fast（#1857 批 2）", !/private buildLegacy\(/.test(dialogSources.autoUse) && /throw new Error\([\s\S]*fail fast/.test(dialogSources.autoUse));
  check("自动使用空态走 Body.setEmpty", /view\.setEmpty\(/.test(dialogSources.autoUse));
  check("仓库缺件 fail fast（#1857 批 2）", !/private buildLegacy\(/.test(dialogSources.warehouse) && /throw new Error\([\s\S]*fail fast/.test(dialogSources.warehouse));
  check("仓库网格挂内容容器（修正：改造前挂视口，滚不动）", /host\?\.addChild\(this\.grid\)/.test(dialogSources.warehouse));
  check("仓库不再把网格挂在滚动视口上", !/scroll\.addChild\(this\.grid\)/.test(dialogSources.warehouse));
  check("仓库不再传页脚文案（#1673）", !/footTexts|footTextWidth/.test(dialogSources.warehouse), "调用点还在传页脚参数");
  check("仓库整理走 ToneButton.onTap", /view\.tidyButton\?\.onTap\(/.test(dialogSources.warehouse));
  check("仓库网格挂在内容的 content 上（Body.content）", /host = view\.content;/.test(dialogSources.warehouse));

  //#endregion

  //#region C. 反证
  console.log("\n— C. 反证 —");

  const skillListObjs = JSON.parse(read("assets/ui/prefabs/dialogs/SkillListDialog.prefab"));
  check("反证：不存在的节点名拿不到", !skillListObjs.some((o) => o.__type__ === "cc.Node" && o._name === "不存在的节点名"));
  check("反证：不存在的脚本 uuid 判不出", !skillListObjs.some((o) => o.__type__ === compressUuid("00000000-0000-0000-0000-000000000000")));
  check("反证：契约键写错拿不到", !("nonexistent" in contracts.skillList.nodes) && !("nonexistent" in contracts.warehouse.nodes));
  check("反证：快捷键弹窗 prefab 已不在库", !fs.existsSync("assets/ui/prefabs/dialogs/SkillShortcutSettingDialog.prefab"));
  check(
    "反证：错 uuid 的 meta 与场景对不上",
    "00000000-0000-0000-0000-000000000000" !== JSON.parse(read("assets/ui/prefabs/dialogs/AutoUseDialog.prefab.meta")).uuid,
  );
  // #1921 反证：组件型 @property 的写法确实会被判据抓出来
  check("反证：ScrollArea 组件型 @property 判据能抓错", /@property\(\{ type: ScrollArea \}\)/.test("mock: @property({ type: ScrollArea })\n  public scroll: ScrollArea | null = null;"));
  check("反证：Node 型 scroll 声明能命中判据", /@property\(\{ type: Node \}\)\s*\n\s*public scroll: Node \| null = null;/.test("mock: @property({ type: Node })\n  public scroll: Node | null = null;"));

  //#endregion

  if (failures === 0) {
    console.log("\nPASS：三个单列表弹窗的 prefab（结构 / 接线 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
