#!/usr/bin/env node
/**
 * 壳内本体类弹窗 prefab 化单测（#1582 批 2b：设置 / 大陆传送官 / 悬停详情）
 *
 * A. prefab 结构（三份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 /
 *    每条 PrefabInfo·CompPrefabInfo 恰好一个宿主 / 无 dangling 引用 / 契约节点全部在位 /
 *    载体组件对得上（外壳示意 = VectorPlate、行底板 = GlassPanel、按钮 = ToneButton 且 label 已绑）；
 *    **形态**：设置与传送官『第一子节点 = editor_preview 且真实内容不在它下面』，
 *    悬停条『没有 editor_preview』（面板自己画，再 mock 就叠两层）；
 *    **几何与 configs 一致**（滚动视口 / 间距 / 单元格 = 结构，不是外观）
 * B. 接线：Game 三个 @property + start 注入；Game.scene 三个 uuid == prefab meta；
 *    三个弹窗走 prefab、缺件时 console.warn + 退回旧路径；
 *    设置两行按钮走 ToneButton.onTap；传送官两条路径共用一段填充循环；悬停条门面持有 node
 * C. 反证：节点名 / 契约键 / 脚本 uuid 写错必须拿不到东西（空结果一律判失败）
 *
 * 说明：**不锁**配色 / 字号 / 精确像素外观 —— 外观归 prefab，编辑器里随便改（#1359 / #1517 口径）。
 * 从源码读的数值只有两类：外壳尺寸（`tokens.stage`）与「容器怎么排」的几何
 * （视口 / 内容锚点 / 间距 / 单元格），它们决定 Layout 行为，属于结构。
 *
 * 用法：node client/tools/test-shell-dialog-prefabs.cjs
 */
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const fs = require("fs");
const path = require("path");
const { previewRemnantErrors , NESTED_SHELL_PREFABS} = require("./lib/prefab-shell-assert.cjs");
/** #1689：按钮是 lib 实例，有效值读 override */
const { buttonPropsOf } = require("./lib/prefab-content.cjs");
/** #1788：内容区里的真实地图文案 / 数量要与配置快照同源 */
const { readMapGroups } = require("./lib/config-seed.cjs");
const { isInstanceOf, overrideValue, geometry } = require("./lib/prefab-instance-assert.cjs");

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
  const m = new RegExp(`(?:export )?const ${name} = \\{([\\s\\S]*?)\\n\\};`).exec(source);
  if (!m) throw new Error(`configs 里找不到 ${name}`);
  return m[1];
};
const num = (src, re, label) => {
  const m = re.exec(src);
  if (!m) throw new Error(`configs 里读不到 ${label}`);
  return Number(m[1]);
};

try {
  const settingsDialogSrc = read("assets/ui/components/dialogs/SettingsDialog.ts");
  const settingsBodySrc = read("assets/ui/components/dialogs/SettingsDialogBody.ts");
  const tokens = read("assets/configs/tokens.ts");
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");
  const toneButtonSrc = read("assets/ui/components/common/ToneButton.ts");
  // #1865：mapTeleportDialogPrefab 契约移进组件文件；#1867：hoverTip 契约与 HOVER_TIP 同迁 HoverTipBody.ts
  const mapTeleportBodySrc = read("assets/ui/components/dialogs/MapTeleportBody.ts");
  const hoverTipBodySrc = read("assets/ui/components/dialogs/HoverTipBody.ts");

  // 外壳尺寸（tokens.stage）：三个弹窗的根尺寸都必须等于它或各自的 layout.size
  const stage = { width: num(tokens, /dlgWidthMd:\s*(\d+)/, "stage.dlgWidthMd"), height: num(tokens, /dlgHeightMd:\s*(\d+)/, "stage.dlgHeightMd") };

  // 两份 configs 布局块（传送官配置已删，#1865）
  const settingsBlock = blockOf(settingsDialogSrc, "layout");

  // 设置：行几何（两行共用）+ 两行的 y
  const settings = {
    width: num(settingsBlock, /size: new Size\((\d+),/, "settingsDialogLayout.size.width"),
    height: num(settingsBlock, /size: new Size\(\d+, (\d+)\)/, "settingsDialogLayout.size.height"),
    rowWidth: num(settingsBlock, /\n    width: (\d+),/, "rows.width"),
    rowHeight: num(settingsBlock, /\n    height: (\d+),/, "rows.height"),
    nameX: num(settingsBlock, /name: \{ x: (-?\d+),/, "rows.name.x"),
    nameWidth: num(settingsBlock, /name: \{ x: -?\d+, width: (\d+),/, "rows.name.width"),
    nameHeight: num(settingsBlock, /name: \{ x: -?\d+, width: \d+, height: (\d+),/, "rows.name.height"),
    nameOffsetY: num(settingsBlock, /name: \{ x: -?\d+, width: \d+, height: \d+, offsetY: (-?\d+),/, "rows.name.offsetY"),
    descX: num(settingsBlock, /desc: \{ x: (-?\d+),/, "rows.desc.x"),
    descWidth: num(settingsBlock, /desc: \{ x: -?\d+, width: (\d+),/, "rows.desc.width"),
    descHeight: num(settingsBlock, /desc: \{ x: -?\d+, width: \d+, height: (\d+),/, "rows.desc.height"),
    descOffsetY: num(settingsBlock, /desc: \{ x: -?\d+, width: \d+, height: \d+, offsetY: (-?\d+),/, "rows.desc.offsetY"),
    buttonWidth: num(settingsBlock, /buttonSize: new Size\((\d+),/, "rows.buttonSize.width"),
    buttonHeight: num(settingsBlock, /buttonSize: new Size\(\d+, (\d+)\)/, "rows.buttonSize.height"),
    buttonX: num(settingsBlock, /buttonX: (-?\d+),/, "rows.buttonX"),
    selectY: num(settingsBlock, /\n      y: (-?\d+),\n      button: \{ name: "settings_select_button"/, "settings.rows.select.y"),
    logoutY: num(settingsBlock, /\n      y: (-?\d+),\n      button: \{ name: "settings_logout_button"/, "settings.rows.logout.y"),
  };

  // 传送官：#1865 起 mapTeleportDialogLayout 已删（视口 / 间距 / 格子几何全归 prefab），配置对照组退役
  // —— 只留结构关系（贴顶 / 贴底 / 宽对齐视口）与文案同源断言
  // 中键按钮尺寸（uiSize.middleButtonSize）—— 单元格宽 = 按钮宽
  const sizesSrc = read("assets/configs/sizes.ts");
  const buttonW = num(sizesSrc, /middleButtonSize: new Size\((\d+),/, "uiSize.middleButtonSize.width");
  const buttonH = num(sizesSrc, /middleButtonSize: new Size\(\d+, (\d+)\)/, "uiSize.middleButtonSize.height");
  /** 「当前」角标文案（texts.ts 单一真相，prefab 里烘的样板字必须同源） */
  const textsSrc = read("assets/configs/texts.ts");
  const currentBadge = (/map_teleport_current_badge: "([^"]*)"/.exec(textsSrc) ?? [])[1];

  // 悬停条：面板尺寸 / 内边距 / 行距 / 标题行 / 信息行 / 描述（#1867 起几何常量住 HoverTipBody.ts，从源码解析）
  const hoverTip = {
    width: num(hoverTipBodySrc, /size: new Size\((\d+), \d+\)/, "HOVER_TIP.size.width"),
    height: num(hoverTipBodySrc, /size: new Size\(\d+, (\d+)\)/, "HOVER_TIP.size.height"),
    padding: num(hoverTipBodySrc, /\n  padding: (\d+),/, "HOVER_TIP.padding"),
    rowSpacing: num(hoverTipBodySrc, /\n  rowSpacing: (\d+),/, "HOVER_TIP.rowSpacing"),
    iconSize: num(hoverTipBodySrc, /iconSize: new Size\((\d+),/, "title.iconSize"),
    rowWidth: num(hoverTipBodySrc, /row: \{ fontSize: T\.fontSize\.f12, size: new Size\((\d+),/, "row.size.width"),
    rowHeight: num(hoverTipBodySrc, /row: \{ fontSize: T\.fontSize\.f12, size: new Size\(\d+, (\d+)\) \}/, "row.size.height"),
    lineHeight: num(hoverTipBodySrc, /description: \{ fontSize: T\.fontSize\.f12, lineHeight: (\d+),/, "description.lineHeight"),
  };

  const TYPES = {
    fillRect: compressUuid(JSON.parse(read("assets/ui/components/common/FillRect.ts.meta")).uuid),
    vectorPlate: compressUuid(JSON.parse(read("assets/ui/components/common/VectorPlate.ts.meta")).uuid),
    glassPanel: compressUuid(JSON.parse(read("assets/ui/components/common/GlassPanel.ts.meta")).uuid),
    toneButton: compressUuid(JSON.parse(read("assets/ui/components/common/ToneButton.ts.meta")).uuid),
    settingsBody: compressUuid(JSON.parse(read("assets/ui/components/dialogs/SettingsDialogBody.ts.meta")).uuid),
    teleportBody: compressUuid(JSON.parse(read("assets/ui/components/dialogs/MapTeleportBody.ts.meta")).uuid),
    hoverTipBody: compressUuid(JSON.parse(read("assets/ui/components/dialogs/HoverTipBody.ts.meta")).uuid),
  };

  /** 契约节点名（唯一真相在各 Body 组件文件的导出常量，#1865/#1867 迁入；这里只登记「该到哪些」与 Body 的 @property 名单） */
  const contractOf = (source, name) => {
    const m = new RegExp(`export const ${name} = \\{\\n  name: "([^"]+)",\\n  nodes: \\{([\\s\\S]*?)\\n  \\},\\n\\};`).exec(source);
    if (!m) throw new Error(`configs 里找不到 ${name} 契约`);
    return { name: m[1], nodes: Object.fromEntries([...m[2].matchAll(/(\w+): "([^"]+)"/g)].map(([, k, v]) => [k, v])) };
  };
  const contracts = {
    settings: contractOf(settingsBodySrc, "settingsDialogPrefab"),
    teleport: contractOf(mapTeleportBodySrc, "mapTeleportDialogPrefab"),
    hoverTip: contractOf(hoverTipBodySrc, "hoverTipDialogPrefab"),
  };

  /**
   * 文字类 @property（#1676：改成 `<name>Node: Node`，Label 在 `TextLabel.prefab` 里现取）。
   * 名单按**逻辑名**写，取字段时统一加 Node 后缀。
   */
  const TEXT_FIELDS = {
    settings: ["selectName", "selectDesc", "logoutName", "logoutDesc"],
    teleport: [],
    hoverTip: ["title", "rowTemplate", "descriptionTemplate"],
  };
  /** #1689：文字与按钮都收成 Node（Label / ToneButton 组件在 lib 实例里，宿主引不到） */
  const bodyFieldOf = (key, f) => (NODE_FIELDS[key].includes(f) ? `${f}Node` : f);
  const NODE_FIELDS = {
    settings: [...TEXT_FIELDS.settings, "selectButton", "logoutButton"],
    teleport: [],
    hoverTip: [...TEXT_FIELDS.hoverTip, "icon"],
  };
  const BODY_REFS = {
    settings: ["selectName", "selectDesc", "selectButton", "logoutName", "logoutDesc", "logoutButton"],
    // #1791：三件内容件改成 prefab 引用（标题 / 网格 / 格子），另按 uuid 核同源
    teleport: ["scroll", "content", "groupTitlePrefab", "gridPrefab"],
    hoverTip: ["header", "icon", "title", "rowTemplate", "descriptionTemplate"],
  };
  /** prefab 型 @property：字段名 → 目标 prefab（`__uuid__` 必须等于它的 .meta） */
  const PREFAB_REFS = {
    settings: {},
    teleport: {
      groupTitlePrefab: "ui/prefabs/dialogs/MapTeleportGroupTitle.prefab",
      gridPrefab: "ui/prefabs/dialogs/MapTeleportGrid.prefab",
    },
    hoverTip: {},
  };
  /** 传送官这些契约名在**内容件 prefab 内部**，不在 dialog 的节点树上（A 段另核） */
  const CONTENT_PART_FIELDS = new Set([
    "groupTitle",
    "grid",
    "cell",
    "titleText",
    "button",
    "level",
    "buttonLocked",
    "levelLocked",
    "buttonCurrent",
    "badgeCurrent",
  ]);
  const BODY_TYPES = { settings: TYPES.settingsBody, teleport: TYPES.teleportBody, hoverTip: TYPES.hoverTipBody };
  /** 指向文字的字段（节点 + Label）；其余按 NODE_REFS / BUTTON_REFS / SPRITE_REFS 分类 */
  const LABEL_REFS = TEXT_FIELDS;
  const NODE_REFS = {
    settings: [],
    teleport: ["scroll", "content"],
    hoverTip: ["header", "icon"],
  };
  const BUTTON_REFS = { settings: ["selectButton", "logoutButton"], teleport: [], hoverTip: [] };
  const SPRITE_REFS = { settings: [], teleport: [], hoverTip: [] };

  for (const key of ["settings", "teleport", "hoverTip"]) {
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

    // 形态（#1689）：三份 prefab 都只留真实静态件 —— 没有 editor_preview，也没有外壳实例
    const rootChildren = childrenOf(root);
    check("没有 editor_preview（#1689 只留真实静态件）", !byName("editor_preview"));
    const remnantErrs = previewRemnantErrors(objs, { label: group.name, allowShell: NESTED_SHELL_PREFABS.includes(group.name) });
    check("无预览块 / 无外壳实例 / 无页脚", remnantErrs.length === 0, remnantErrs.join("；"));
    if (key === "hoverTip") {
      check("根上挂 VectorPlate（面板本体）", !!compOf(root, TYPES.vectorPlate));
      const layout = compOf(root, "cc.Layout");
      check("根是纵向 Layout", !!layout && layout._layoutType === 2);
      check("根按内容自适应高度（CONTAINER）", layout?._resizeMode === 1);
      check("内边距 = configs.padding", layout?._paddingTop === hoverTip.padding && layout?._paddingLeft === hoverTip.padding, `${layout?._paddingTop}/${layout?._paddingLeft}`);
      check("行距 = configs.rowSpacing", layout?._spacingY === hoverTip.rowSpacing, `${layout?._spacingY}`);
      const rootSize = sizeOf(root);
      check("根尺寸 = configs.size（Layout 首帧前的占位）", rootSize?.width === hoverTip.width && rootSize?.height === hoverTip.height, `${rootSize?.width}×${rootSize?.height}`);
    } else {
      check("根下有真实静态件（不是空 prefab）", rootChildren.length > 0, `${rootChildren.length}`);
    }

    // 契约节点全部在位（传送官的标题 / 格子等名字在内容件 prefab 里，A 段单独核）
    for (const [field, nodeName] of Object.entries(group.nodes)) {
      if (key === "teleport" && CONTENT_PART_FIELDS.has(field)) continue;
      check(`契约节点 ${field} = ${nodeName} 在位`, !!byName(nodeName), "prefab 改层级 / 改名要同步 configs");
    }

    if (key === "settings") {
      const rootSize = sizeOf(root);
      check("根尺寸 = settingsDialogLayout.size", rootSize?.width === settings.width && rootSize?.height === settings.height, `${rootSize?.width}×${rootSize?.height}`);
      // 两行是**真实节点**：直属根（外壳由运行时 createDialog 建）
      for (const [rowKey, rowName, rowY] of [
        ["select", group.nodes.selectRow, settings.selectY],
        ["logout", group.nodes.logoutRow, settings.logoutY],
      ]) {
        const row = byName(rowName);
        check(`${rowKey} 行直属根（真实内容，不是示意）`, row?._parent?.__id__ === objs.indexOf(root));
        check(`${rowKey} 行 y = configs.rows.${rowKey}.y`, row?._lpos.y === rowY, `${row?._lpos.y}`);
        const rowSize = sizeOf(row);
        check(`${rowKey} 行尺寸 = configs.rows`, rowSize?.width === settings.rowWidth && rowSize?.height === settings.rowHeight, `${rowSize?.width}×${rowSize?.height}`);
        // 行底板 = GlassPanel（createGlassPlate 的组件载体），且填充色 = 玻璃底、直角
        const plate = byName(rowKey === "select" ? group.nodes.selectPlate : group.nodes.logoutPlate);
        check(`${rowKey} 行底板是 lib/GlassPanel.prefab 实例`, isInstanceOf(objs, plate, "GlassPanel"));
        check(`${rowKey} 行底板直角（旧工厂传 0）`, overrideValue(objs, plate, "radius") === 0, `${overrideValue(objs, plate, "radius")}`);
        const plateGeo = geometry(objs, plate);
        check(`${rowKey} 行底板尺寸 = configs.rows`, plateGeo.width === settings.rowWidth && plateGeo.height === settings.rowHeight, `${plateGeo.width}×${plateGeo.height}`);
        // 名称 / 说明：左对齐 + 几何与 configs 一致
        const nameLabel = compOf(byName(rowKey === "select" ? group.nodes.selectName : group.nodes.logoutName), "cc.Label");
        const descLabel = compOf(byName(rowKey === "select" ? group.nodes.selectDesc : group.nodes.logoutDesc), "cc.Label");
        check(`${rowKey} 名称左对齐`, nameLabel?._horizontalAlign === 0);
        check(`${rowKey} 说明左对齐`, descLabel?._horizontalAlign === 0);
        const nameNode = byName(rowKey === "select" ? group.nodes.selectName : group.nodes.logoutName);
        const descNode = byName(rowKey === "select" ? group.nodes.selectDesc : group.nodes.logoutDesc);
        check(
          `${rowKey} 名称几何 = configs.rows.name`,
          nameNode?._lpos.x === settings.nameX && nameNode?._lpos.y === settings.nameOffsetY && sizeOf(nameNode)?.width === settings.nameWidth && sizeOf(nameNode)?.height === settings.nameHeight,
          `${nameNode?._lpos.x},${nameNode?._lpos.y} ${sizeOf(nameNode)?.width}×${sizeOf(nameNode)?.height}`,
        );
        check(
          `${rowKey} 说明几何 = configs.rows.desc`,
          descNode?._lpos.x === settings.descX && descNode?._lpos.y === settings.descOffsetY && sizeOf(descNode)?.width === settings.descWidth && sizeOf(descNode)?.height === settings.descHeight,
          `${descNode?._lpos.x},${descNode?._lpos.y} ${sizeOf(descNode)?.width}×${sizeOf(descNode)?.height}`,
        );
        // 行内按钮：ToneButton + 文案子件属于它 + 几何与档位
        const buttonNode = byName(rowKey === "select" ? group.nodes.selectButton : group.nodes.logoutButton);
        // #1689：按钮是 lib/ToneButton.prefab 实例，组件与文字子件都在实例内部，有效值读 override
        const btn = buttonPropsOf(objs, buttonNode);
        check(`${rowKey} 按钮是 lib/ToneButton.prefab 实例（不许再手搓一份）`, btn.isInstance);
        check(`${rowKey} 按钮档位 = ${rowKey === "select" ? "gold" : "danger"}`, btn.tone === (rowKey === "select" ? "gold" : "danger"), `${btn.tone}`);
        check(`${rowKey} 按钮几何 = configs.rows`, btn.pos?.x === settings.buttonX && btn.size?.w === settings.buttonWidth && btn.size?.h === settings.buttonHeight, `${btn.pos?.x} ${btn.size?.w}×${btn.size?.h}`);
        check(`${rowKey} 按钮文案 override 非空（静态件要看得见字）`, !!btn.text, `${btn.text}`);
      }
    }

    if (key === "teleport") {
      const rootSize = sizeOf(root);
      check("根尺寸 = dialogFrame.size（tokens.stage）", rootSize?.width === stage.width && rootSize?.height === stage.height, `${rootSize?.width}×${rootSize?.height}`);
      // 滚动视口：Mask + ScrollView，且 _content 指向内容容器（#1865 起尺寸不锁配置值）
      const scroll = byName(group.nodes.scroll);
      const viewSize = sizeOf(scroll);
      check("滚动视口有尺寸", !!viewSize && viewSize.width > 0 && viewSize.height > 0, `${viewSize?.width}×${viewSize?.height}`);
      check("滚动视口有 Mask（裁剪溢出内容）", compsOf(scroll).some((c) => c.__type__ === "cc.Mask"));
      const scrollView = compOf(scroll, "cc.ScrollView");
      check("滚动视口有 ScrollView", !!scrollView);
      check("ScrollView 只纵向滚动", scrollView?.horizontal === false && scrollView?.vertical === true);
      check("ScrollView 关掉惯性 / 回弹（与旧工厂一致）", scrollView?.inertia === false && scrollView?.elastic === false);
      const content = byName(group.nodes.content);
      check("ScrollView._content 指向内容容器", !!scrollView && scrollView._content.__id__ === objs.indexOf(content));
      check("内容容器是滚动视口的子节点", content?._parent?.__id__ === objs.indexOf(scroll));
      // 内容容器：顶对齐 + 纵向 Layout CONTAINER + 分组间距
      const ut = compOf(content, "cc.UITransform");
      check("内容容器锚点顶对齐（新增分组往下排）", ut?._anchorPoint.y === 1, `${ut?._anchorPoint.y}`);
      check("内容容器 y = 视口半高（贴顶）", content?._lpos.y === viewSize.height / 2, `${content?._lpos.y}`);
      const contentLayout = compOf(content, "cc.Layout");
      check("内容容器是纵向 Layout", !!contentLayout && contentLayout._layoutType === 2);
      check("内容容器按内容撑高（CONTAINER）", contentLayout?._resizeMode === 1);
      // #1791：模板区退役 —— 内容件全部来自三份共用 prefab
      check("模板区已退役（map_templates 不再存在）", !byName("map_templates"));

      // —— 三份内容件 prefab：先读它们的 meta，再按 uuid 核 dialog 里的实例 ——
      const prefabTools = (rel) => {
        const list = flattenText(read(`assets/${rel}`));
        const nodesOf = list.filter((o) => o.__type__ === "cc.Node");
        const comps = (node) => (node?._components ?? []).map((r) => list[r.__id__]).filter(Boolean);
        return {
          objs: list,
          byName: (n) => nodesOf.find((x) => x._name === n),
          compOf: (node, type) => comps(node).find((c) => c.__type__ === type),
          childrenOf: (node) => (node?._children ?? []).map((r) => list[r.__id__]).filter(Boolean),
          sizeOf: (node) => {
            const t = comps(node).find((c) => c.__type__ === "cc.UITransform");
            return t ? { width: t._contentSize.width, height: t._contentSize.height } : null;
          },
        };
      };
      const titleRel = "ui/prefabs/dialogs/MapTeleportGroupTitle.prefab";
      const gridRel = "ui/prefabs/dialogs/MapTeleportGrid.prefab";
      const cellRel = "ui/prefabs/dialogs/MapTeleportCell.prefab";
      const titleUuid = JSON.parse(read(`assets/${titleRel}.meta`)).uuid;
      const gridUuid = JSON.parse(read(`assets/${gridRel}.meta`)).uuid;
      const cellUuid = JSON.parse(read(`assets/${cellRel}.meta`)).uuid;
      const instanceOf = (node) => {
        const info = node?._prefab && objs[node._prefab.__id__];
        if (!info || !info.asset || !info.asset.__uuid__) return null;
        return { uuid: info.asset.__uuid__, inst: info.instance ? objs[info.instance.__id__] : null };
      };
      const overrideValueOf = (inst, path) => {
        for (const ref of inst?.inst?.propertyOverrides ?? []) {
          const ov = objs[ref.__id__];
          if (ov && ov.propertyPath.join(".") === path) return ov.value;
        }
        return null;
      };
      // #1795：实例的名字在**占位节点**上（编辑器保存会丢掉 `_name` 这条 propertyOverride，
      // 连带清空节点名）。测试按运行时真正读的那一处断言。
      const stubNameOf = (node) => node?._name ?? "";
      const compTypeOf = (rel) => compressUuid(JSON.parse(read(`assets/${rel}.meta`)).uuid);
      const registered = new Set((objs[root._prefab.__id__].nestedPrefabInstanceRoots ?? []).map((r) => r.__id__));

      // 格子 prefab 自身：两态四件 + 结构几何（改共用件时这里红）
      const cellFile = prefabTools(cellRel);
      const cellRoot = cellFile.byName("MapTeleportCell");
      const cellRootSize = cellFile.sizeOf(cellRoot);
      const cellParts = cellFile.childrenOf(cellRoot);
      const cellPartNames = cellParts.map((node) => node?._name);
      check(
        "格子 prefab 三态齐全（正常 / 锁定 / 当前各一套按钮 + 等级行 + 当前角标）",
        [
          group.nodes.button,
          group.nodes.level,
          group.nodes.buttonLocked,
          group.nodes.levelLocked,
          group.nodes.buttonCurrent,
          group.nodes.badgeCurrent,
        ].every((name) => cellPartNames.includes(name)),
        cellPartNames.join(","),
      );
      const cellNormalButton = cellParts.find((node) => node?._name === group.nodes.button);
      const cellLockedButton = cellParts.find((node) => node?._name === group.nodes.buttonLocked);
      const normalTone = buttonPropsOf(cellFile.objs, cellNormalButton);
      const lockedTone = buttonPropsOf(cellFile.objs, cellLockedButton);
      check("格子常态按钮 = lib/ToneButton.prefab 实例（normal 档）", normalTone.isInstance && normalTone.tone === "normal", `${normalTone.tone}`);
      check("格子锁定态按钮 = disabled 档（不靠代码压暗）", lockedTone.isInstance && lockedTone.tone === "disabled", `${lockedTone.tone}`);
      check("按钮尺寸 = uiSize.middleButtonSize", normalTone.size?.w === buttonW && normalTone.size?.h === buttonH, `${normalTone.size?.w}×${normalTone.size?.h}`);
      check("按钮贴格子顶（多出来的高度全给等级行）", normalTone.pos?.y === (cellRootSize.height - buttonH) / 2, `${normalTone.pos?.y}`);
      check("格子 prefab 烘了样板文案（实例化后写不进真值，运行时补）", !!normalTone.text && !!lockedTone.text);
      const cellLevel = cellParts.find((node) => node?._name === group.nodes.level);
      const cellLevelLocked = cellParts.find((node) => node?._name === group.nodes.levelLocked);
      const levelHeight = cellFile.sizeOf(cellLevel)?.height ?? 0;
      check("等级行贴格子底", cellLevel?._lpos.y === -(cellRootSize.height - levelHeight) / 2, `${cellLevel?._lpos.y}`);
      check("等级行宽 = 按钮宽", cellFile.sizeOf(cellLevel)?.width === buttonW);
      check("等级行是 Label（TextLabel 实例展开后可读）", !!cellFile.compOf(cellLevel, "cc.Label"));
      check("锁定态等级行是独立的一份（两态各一套）", !!cellLevelLocked && cellLevelLocked !== cellLevel);
      // 读**未展开**的 JSON：flattenText 会把 TextLabel 实例展开，展开后拿不到那条 _active override
      const cellRaw = JSON.parse(read(`assets/${cellRel}`));
      const hiddenInPrefab = (name) => {
        const node = cellRaw.find((o) => o && o.__type__ === "cc.Node" && o._name === name);
        const info = node?._prefab && cellRaw[node._prefab.__id__];
        const inst = info?.instance ? cellRaw[info.instance.__id__] : null;
        return (inst?.propertyOverrides ?? []).some((ref) => {
          const ov = cellRaw[ref.__id__];
          return ov && ov.propertyPath.join(".") === "_active" && ov.value === false;
        });
      };
      check("锁定态两件 prefab 里默认隐藏（运行时只切 active）", hiddenInPrefab(group.nodes.buttonLocked) && hiddenInPrefab(group.nodes.levelLocked));
      check("当前图两件 prefab 里默认隐藏（运行时只切 active）", hiddenInPrefab(group.nodes.buttonCurrent) && hiddenInPrefab(group.nodes.badgeCurrent));
      const cellCurrentButton = cellParts.find((node) => node?._name === group.nodes.buttonCurrent);
      const currentTone = buttonPropsOf(cellFile.objs, cellCurrentButton);
      check("当前图按钮 = 金档（稿 35：当前所在图置金）", currentTone.isInstance && currentTone.tone === "gold", `${currentTone.tone}`);
      const cellBadge = cellParts.find((node) => node?._name === group.nodes.badgeCurrent);
      check("「当前」角标是文字（Label 在 TextLabel 实例里）", !!cellFile.compOf(cellBadge, "cc.Label"));
      check("「当前」角标文案 = texts.ts 单一真相（不许代码另写一份）", cellFile.compOf(cellBadge, "cc.Label")?._string === currentBadge, `${cellFile.compOf(cellBadge, "cc.Label")?._string}`);

      // 标题 prefab：一行字 + 宽度对齐视口（结构关系，不锁配置值）
      const titleFile = prefabTools(titleRel);
      const titleRoot = titleFile.byName("MapTeleportGroupTitle");
      check("标题 prefab 宽 = 视口宽", titleFile.sizeOf(titleRoot)?.width === viewSize.width, `${titleFile.sizeOf(titleRoot)?.width}`);
      const titleTextNode = titleFile.byName(group.nodes.titleText);
      check(`标题 prefab 里有文字节点 ${group.nodes.titleText}（运行时按名取 Label）`, !!titleTextNode && !!titleFile.compOf(titleTextNode, "cc.Label"));

      // 两份内容件根上的组件：文案 / 数据收成 props，编辑器里靠 executeInEditMode 显示真值
      const cellCompType = compTypeOf("ui/components/dialogs/MapTeleportCell.ts");
      const cellComp = cellFile.objs.find((o) => o && o.__type__ === cellCompType);
      check("格子 prefab 根上有 MapTeleportCell 组件", !!cellComp);
      check(
        "组件的六件引用都绑上了（三态按钮 + 两态等级行 + 当前角标）",
        ["button", "buttonLocked", "level", "levelLocked", "buttonCurrent", "badgeCurrent"].every((field) => typeof cellComp?.[field]?.__id__ === "number"),
        ["button", "buttonLocked", "level", "levelLocked", "buttonCurrent", "badgeCurrent"].filter((field) => typeof cellComp?.[field]?.__id__ !== "number").join(","),
      );
      check("组件带默认文案（样板值，弹窗逐格 override）", cellComp?.mapName === "地图" && cellComp?.levelText === "Lv.1");

      const titleCompType = compTypeOf("ui/components/dialogs/MapTeleportGroupTitle.ts");
      check("标题 prefab 根上有 MapTeleportGroupTitle 组件", titleFile.objs.some((o) => o && o.__type__ === titleCompType));

      // 网格 prefab：与 dialog 里的网格节点同一份构造（参数漂了就是两份定义）
      const gridFile = prefabTools(gridRel);
      const gridRoot = gridFile.byName("MapTeleportGrid");
      const gridPrefabLayout = gridFile.compOf(gridRoot, "cc.Layout");
      check("网格 prefab 是 GRID 布局", gridPrefabLayout?._layoutType === 3, `${gridPrefabLayout?._layoutType}`);
      check("网格 prefab 按内容撑高（CONTAINER）", gridPrefabLayout?._resizeMode === 1);
      check("网格 prefab 锚点顶对齐", gridFile.compOf(gridRoot, "cc.UITransform")?._anchorPoint.y === 1);
      check("网格 prefab 宽 = 视口宽", gridFile.sizeOf(gridRoot)?.width === viewSize.width);
      check("网格 prefab 有纵向间距（行距 > 0）", (gridPrefabLayout?._spacingY ?? 0) > 0);
      // #1962：行内方向必须 LEFT_TO_RIGHT = 0 —— 写 1（RIGHT_TO_LEFT）第一格贴右缘往左倒序，
      // #35 设计稿按钮从左向右排。horizontal 分支 #1853 修过同坑，grid 分支别再写回 1。
      check(
        "网格行内从左往右（LEFT_TO_RIGHT = 0）",
        gridPrefabLayout?._horizontalDirection === 0,
        `H=${gridPrefabLayout?._horizontalDirection}`,
      );
      check("网格换行往下叠（TOP_TO_BOTTOM = 1）", gridPrefabLayout?._verticalDirection === 1, `V=${gridPrefabLayout?._verticalDirection}`);
      // #1793：网格的「行为」在根组件里 —— 格子模板归它自己管，弹窗不再持有 cellPrefab
      const gridCompType = compTypeOf("ui/components/dialogs/MapTeleportGrid.ts");
      const gridComp = gridFile.objs.find((o) => o && o.__type__ === gridCompType);
      check("网格 prefab 根上有 MapTeleportGrid 组件", !!gridComp);
      check("网格组件持有 cellPrefab（= MapTeleportCell.prefab，运行时补格子用）", gridComp?.cellPrefab?.__uuid__ === cellUuid, `${gridComp?.cellPrefab?.__uuid__}`);

      // 内容区：真实内容 + 与配置快照同源（运营改库后没重跑生成器会在这里红）
      const contentKids = childrenOf(content);
      check("内容区不是空的（编辑器打开即真实效果）", contentKids.length > 0, `${contentKids.length} 个节点`);
      const seedGroups = readMapGroups().filter((seed) => seed.maps.length > 0);
      check("快照里至少有地图（守点本身要能验到东西）", seedGroups.length > 0);
      check("内容区子节点数 = 每组的「标题 + 网格」", contentKids.length === seedGroups.length * 2, `${contentKids.length} / 期望 ${seedGroups.length * 2}`);
      for (const seed of seedGroups) {
        const titleNode = byName(`${group.nodes.groupTitle}_${seed.type}`);
        const titleInst = instanceOf(titleNode);
        check(
          `分组 ${seed.type} 的标题是 MapTeleportGroupTitle 实例（共用件，不是手画）`,
          !!titleNode && !!titleInst && titleInst.uuid === titleUuid,
          titleInst ? titleInst.uuid : "不是实例",
        );
        check(`标题 ${seed.type} 的节点名 = 契约名（运行时按名取）`, stubNameOf(titleNode) === `${group.nodes.groupTitle}_${seed.type}`, `${stubNameOf(titleNode)}`);
        check(`标题 ${seed.type} 的文案 override = 「${seed.label}」（编辑器里显示真分组名）`, overrideValueOf(titleInst, "title") === seed.label, `${overrideValueOf(titleInst, "title")}`);
        check(`标题 ${seed.type} 登记在 nestedPrefabInstanceRoots`, registered.has(objs.indexOf(titleNode)));

        // #1793：网格是 MapTeleportGrid 的实例 —— 版式（朝向 / 行配置 / 间距 / 单元格）只有 prefab 一份
        const gridNode = byName(`${group.nodes.grid}_${seed.type}`);
        const gridInst = instanceOf(gridNode);
        check(
          `分组 ${seed.type} 的网格是 MapTeleportGrid 实例（改 prefab 三组同时变）`,
          !!gridNode && !!gridInst && gridInst.uuid === gridUuid,
          gridInst ? gridInst.uuid : "不是实例",
        );
        check(`网格 ${seed.type} 的节点名 = 契约名（运行时按名取）`, stubNameOf(gridNode) === `${group.nodes.grid}_${seed.type}`, `${stubNameOf(gridNode)}`);
        check(`网格 ${seed.type} 登记在 nestedPrefabInstanceRoots（顶层实例）`, registered.has(objs.indexOf(gridNode)));
        check("网格占位节点不带 _children（格子走 mountedChildren）", !!gridNode && !("_children" in gridNode) && !("_components" in gridNode));
        check("弹窗里不再有一份网格 Layout（版式只认 prefab）", !compOf(gridNode, "cc.Layout"));

        // 格子挂在网格实例的 mountedChildren 上，宿主的 targetInfo.localID = 网格 prefab 根 fileId
        const gridRootFileId = gridFile.objs[gridRoot?._prefab?.__id__]?.fileId;
        const gridInstObj = gridInst?.inst;
        const mountInfos = (gridInstObj?.mountedChildren ?? []).map((ref) => objs[ref.__id__]);
        // 只有 1 张图的组：第 1 格就是网格 prefab 的样板，一个也不用挂
        const expectMountInfos = seed.maps.length > 1 ? 1 : 0;
        check(
          `网格 ${seed.type} 的格子走 mountedChildren（一枚 info 装全组）`,
          mountInfos.length === expectMountInfos,
          `${mountInfos.length} 条 / 期望 ${expectMountInfos}`,
        );
        const mountTarget = objs[mountInfos[0]?.targetInfo?.__id__];
        check(
          `网格 ${seed.type} 的 mountedChildren 指向网格 prefab 根 fileId（引擎按它找宿主）`,
          !expectMountInfos || (mountTarget?.localID?.length === 1 && mountTarget.localID[0] === gridRootFileId),
          `${JSON.stringify(mountTarget?.localID)} vs ${gridRootFileId}`,
        );

        // #1795：网格 prefab 自带一颗样板格子承担**第 1 张图**，所以挂载数是「图数 - 1」；
        // 样板在编辑器里显示的是真数据（网格实例用两段 localID 把第一张图的文案打进去）。
        const cellsInPrefab = (mountInfos[0]?.nodes ?? []).map((ref) => objs[ref.__id__]);
        check(
          `分组 ${seed.type} 的格子数 = 样板 1 + 挂载 ${seed.maps.length - 1}`,
          cellsInPrefab.length === seed.maps.length - 1,
          `${cellsInPrefab.length} 挂 + 1 样板`,
        );
        const first = seed.maps[0];
        const overrideInfoOf = (raw, key) => {
          for (const ref of raw?.propertyOverrides ?? []) {
            const ov = objs[ref.__id__];
            if (ov && ov.propertyPath.join(".") === key) {
              const lid = objs[ov.targetInfo?.__id__]?.localID;
              return { value: ov.value, depth: lid?.length ?? 0, localID: lid ?? [] };
            }
          }
          return { value: null, depth: 0, localID: [] };
        };
        const sampleOverrides = {
          mapName: overrideInfoOf(gridInstObj, "mapName").value,
          levelText: overrideInfoOf(gridInstObj, "levelText").value,
          depth: overrideInfoOf(gridInstObj, "mapName").depth,
          localID: overrideInfoOf(gridInstObj, "mapName").localID,
        };
        check(
          `分组 ${seed.type} 的样板格子文案 = 第 1 张图「${first.label}」（两段 localID 打到网格 prefab 内部）`,
          sampleOverrides.mapName === first.label && sampleOverrides.levelText === (first.level > 0 ? `Lv.${first.level}` : "不限"),
          `mapName=${sampleOverrides.mapName} levelText=${sampleOverrides.levelText}`,
        );
        // #1925/#1927：两段形态必须是 [样板格 PrefabInstance.fileId, cell 资产里
        // MapTeleportCell 组件的 compPrefab fileId] —— mapName/levelText 是组件属性；
        // #1925 之前第一段用网格根 fileId、#1927 之前第二段用节点 fileId，两种都下标不到
        // 组件 → 覆盖静默跳过，首格永远显示样板默认文案
        {
          const gridAssetIds = (() => {
            const objs = JSON.parse(read(`assets/${gridRel}`));
            return {
              inst: new Set(objs.filter((o) => o?.__type__ === "cc.PrefabInstance" && o.fileId).map((o) => o.fileId)),
            };
          })();
          const cellCompId = (() => {
            const cellObjs = JSON.parse(read(`assets/${cellRel}`));
            const compType = JSON.parse(read("assets/ui/components/dialogs/MapTeleportCell.ts.meta"));
            const compressed = compressUuid(compType.uuid);
            const comp = cellObjs.find((o) => o?.__type__ === compressed);
            return comp && cellObjs[comp.__prefab.__id__]?.fileId;
          })();
          const [seg1, seg2] = sampleOverrides.localID;
          check(
            `分组 ${seed.type} 的样板 override 形态 = [PrefabInstance.fileId, MapTeleportCell 组件 fileId]（#1925/#1927）`,
            sampleOverrides.depth === 2 && gridAssetIds.inst.has(seg1) && seg2 === cellCompId,
            JSON.stringify(sampleOverrides.localID),
          );
        }
        for (const [index, map] of seed.maps.slice(1).entries()) {
          const cellNode = cellsInPrefab[index];
          check(`分组 ${seed.type} 第 ${index + 2} 格 = ${map.id}`, cellNode?._name === `map_cell_${map.id}`, `${cellNode?._name}`);
          check(`格子 ${map.id} 的 _parent 是网格实例（展开时挂回这里）`, cellNode?._parent?.__id__ === objs.indexOf(gridNode));
          const cellInst = instanceOf(cellNode);
          check(`格子 ${map.id} 是 MapTeleportCell 实例（共用件，不是手画）`, !!cellInst && cellInst.uuid === cellUuid, cellInst ? cellInst.uuid : "不是实例");
          check(`格子 ${map.id} 的节点名 = 契约名（静态工具与报错都靠它）`, stubNameOf(cellNode) === `map_cell_${map.id}`, `${stubNameOf(cellNode)}`);
          check(`格子 ${map.id} 的按钮文案 override = 「${map.label}」`, overrideValueOf(cellInst, "mapName") === map.label, `${overrideValueOf(cellInst, "mapName")}`);
          const expectLevel = map.level > 0 ? `Lv.${map.level}` : "不限";
          check(`格子 ${map.id} 的等级文案 override = 「${expectLevel}」`, overrideValueOf(cellInst, "levelText") === expectLevel, `${overrideValueOf(cellInst, "levelText")}`);
          // #1795：挂载节点**也**登记在根 —— 编辑器保存后的形态就是这样，生成器必须同构
          check(`格子 ${map.id} 也登记在 nestedPrefabInstanceRoots（编辑器形态）`, registered.has(objs.indexOf(cellNode)));
        }
      }
    }

    if (key === "hoverTip") {
      // 标题行是横向 Layout（图标 + 加粗标题）；眉题按 design 铁律 2 已删（#1852）
      check("悬停框已无眉题节点（#1852）", !byName("hover_tip_eyebrow"), "眉题回潮");
      const header = byName(group.nodes.header);
      const headerLayout = compOf(header, "cc.Layout");
      check("标题行是横向 Layout", !!headerLayout && headerLayout._layoutType === 1, `${headerLayout?._layoutType}`);
      check("标题行宽 = configs.row.size.width", sizeOf(header)?.width === hoverTip.rowWidth, `${sizeOf(header)?.width}`);
      const iconNode = byName(group.nodes.icon);
      check("图标是 lib/SpriteSlot.prefab 实例（数据没给图标时隐藏）", isInstanceOf(objs, iconNode, "SpriteSlot"));
      const iconGeo = geometry(objs, iconNode);
      check("图标尺寸 = configs.title.iconSize", iconGeo.width === hoverTip.iconSize && iconGeo.height === hoverTip.iconSize, `${iconGeo.width}×${iconGeo.height}`);
      const titleLabel = compOf(byName(group.nodes.title), "cc.Label");
      check("标题是 Label", !!titleLabel);
      check("标题加粗（旧工厂 isBold = true）", titleLabel?._isBold === true);
      check("标题宽度让出图标位", sizeOf(byName(group.nodes.title))?.width === hoverTip.rowWidth - hoverTip.iconSize - 8, `${sizeOf(byName(group.nodes.title))?.width}`);
      // 模板区：整块 inactive + 两份模板的排版口径
      const templates = byName(group.nodes.templates);
      check("模板区整块 inactive", templates?._active === false);
      check("模板区是根的最后一个子节点（克隆出来的行排在标题之后）", rootChildren[rootChildren.length - 1]?._name === group.nodes.templates);
      const rowNode = byName(group.nodes.row);
      check("信息行模板尺寸 = configs.row.size", sizeOf(rowNode)?.width === hoverTip.rowWidth && sizeOf(rowNode)?.height === hoverTip.rowHeight, `${sizeOf(rowNode)?.width}×${sizeOf(rowNode)?.height}`);
      check("信息行模板单行不换行", compOf(rowNode, "cc.Label")?._enableWrapText === false);
      const descNode = byName(group.nodes.description);
      const descLabel = compOf(descNode, "cc.Label");
      check("描述模板换行 + 高度自适应", !!descLabel && descLabel._overflow === 3 && descLabel._enableWrapText === true);
      check("描述模板行高 = configs.description.lineHeight", descLabel?._lineHeight === hoverTip.lineHeight, `${descLabel?._lineHeight}`);
      check("描述模板初始高度 0（由内容撑开）", sizeOf(descNode)?.height === 0);
    }

    // Body 组件：存在、@property 全绑、指向的类型对
    const bodyComp = objs.find((o) => o.__type__ === BODY_TYPES[key]);
    check(`${group.name} 有 Body 组件`, !!bodyComp);
    const hasRef = (f) => {
      const value = bodyComp?.[bodyFieldOf(key, f)];
      return !!value && (typeof value.__id__ === "number" || typeof value.__uuid__ === "string");
    };
    const refsComplete = !!bodyComp && BODY_REFS[key].every(hasRef);
    check("Body @property 全绑", refsComplete, BODY_REFS[key].filter((f) => !bodyComp?.[bodyFieldOf(key, f)]).join(","));
    // 引用缺一个就别继续按 id 取对象 —— 一处缺失报一条，不要拿异常把后面的断言全吞掉
    if (bodyComp && refsComplete) {
      for (const f of LABEL_REFS[key]) {
        const target = objs[bodyComp[bodyFieldOf(key, f)].__id__];
        check(`Body.${f} 指向文字节点（节点 + Label）`, target?.__type__ === "cc.Node" && !!compOf(target, "cc.Label"), `实际 ${target?.__type__}`);
      }
      for (const f of NODE_REFS[key]) check(`Body.${f} 指向节点`, objs[bodyComp[bodyFieldOf(key, f)].__id__].__type__ === "cc.Node");
      // #1689：按钮是 lib 实例，@property 只能指节点
      for (const f of BUTTON_REFS[key]) {
        check(`Body.${bodyFieldOf(key, f)} 指向 ToneButton 实例`, buttonPropsOf(objs, objs[bodyComp[bodyFieldOf(key, f)].__id__]).isInstance);
      }
      for (const f of SPRITE_REFS[key]) check(`Body.${f} 指向 Sprite 组件`, objs[bodyComp[bodyFieldOf(key, f)].__id__].__type__ === "cc.Sprite");
      if (key === "hoverTip") check("Body.iconNode 指向 SpriteSlot 实例", isInstanceOf(objs, objs[bodyComp.iconNode.__id__], "SpriteSlot"));
      // #1791：内容件是资源引用（属性面板里可见、可点开跳转），uuid 必须与 meta 一致
      for (const [f, rel] of Object.entries(PREFAB_REFS[key])) {
        const expected = JSON.parse(read(`assets/${rel}.meta`)).uuid;
        check(`Body.${f} 指向 ${path.basename(rel)}（资源引用，编辑器里可见可跳）`, bodyComp[f]?.__uuid__ === expected, `${bodyComp[f]?.__uuid__}`);
      }
    }

    // 场景绑定：uuid == meta
    const fieldOf = key === "settings" ? "settingsDialogPrefab" : key === "teleport" ? "mapTeleportDialogPrefab" : "hoverTipDialogPrefab";
    const sceneMatch = new RegExp(`"${fieldOf}": \\{\\s*\\n\\s*"__uuid__": "([0-9a-f-]+)"`).exec(gameScene);
    check(`Game.scene 绑定 ${fieldOf}`, !!sceneMatch, "场景里没绑");
    if (sceneMatch) check(`场景 uuid == ${group.name}.prefab.meta`, sceneMatch[1] === meta.uuid, `${sceneMatch[1]} ≠ ${meta.uuid}`);
  }

  //#region B. 接线
  console.log("\n— B. 接线 —");

  for (const [field, bodyClass] of [
    ["settingsDialogPrefab", "SettingsDialogBody"],
    ["mapTeleportDialogPrefab", "MapTeleportBody"],
    ["hoverTipDialogPrefab", "HoverTipBody"],
  ]) {
    check(`Game 有 ${field} @property`, new RegExp(`@property\\(\\{ type: Prefab \\}\\)\\s*\\n\\s*${field}`).test(game));
    check(`Game start 注入 ${bodyClass}`, new RegExp(`${bodyClass}\\.setPrefab\\(this\\.${field}\\)`).test(game));
    check(`Game import ${bodyClass}`, new RegExp(`import ${bodyClass} from "\\./components/dialogs/${bodyClass}"`).test(game));
  }

  const dialogSources = {
    settings: read("assets/ui/components/dialogs/SettingsDialog.ts"),
    teleport: read("assets/ui/components/dialogs/MapTeleportDialog.ts"),
    hoverTip: read("assets/ui/components/dialogs/HoverTipDialog.ts"),
  };
  const bodySources = {
    settings: read("assets/ui/components/dialogs/SettingsDialogBody.ts"),
    teleport: read("assets/ui/components/dialogs/MapTeleportBody.ts"),
    hoverTip: read("assets/ui/components/dialogs/HoverTipBody.ts"),
  };
  const bodyClassOf = { settings: "SettingsDialogBody", teleport: "MapTeleportBody", hoverTip: "HoverTipBody" };
  for (const key of ["settings", "teleport", "hoverTip"]) {
    const src = dialogSources[key];
    const bodyClass = bodyClassOf[key];
    // 悬停条门面只调 Body.mount（prefab 的取用与自检都在 Body 里），另两个直接取 prefab
    const prefabEntry = key === "hoverTip" ? new RegExp(`${bodyClass}\\.mount\\(`) : new RegExp(`${bodyClass}\\.getPrefab\\(\\)`);
    check(`${key}：取 prefab 走 ${bodyClass}（getPrefab / mount）`, prefabEntry.test(src));
    // 悬停条把「实例化 + 降级警告」放在 Body 里（门面只管摆位），所以两处源码一起看
    check(`${key}：实例化 prefab`, /instantiate\(prefab\)/.test(src + bodySources[key]));
    check(`${key}：缺件 console.warn 后降级`, /console\.warn\(/.test(src + bodySources[key]));
    check(`${key}：Body 有 setPrefab/getPrefab`, new RegExp(`static setPrefab\\(prefab: Prefab \\| null\\): void`).test(bodySources[key]) && /static getPrefab\(\): Prefab \| null/.test(bodySources[key]));
    check(`${key}：Body 有 isComplete 自检`, /public isComplete\(\): boolean/.test(bodySources[key]));
    // #1788：传送官的文字节点全部来自 prefab 里的 TextLabel 实例（自带全局字体），
    // 运行时不再克隆文字，所以不需要 applyDefaultFont；另两个仍要补（它们的文字是代码克隆的）
    if (key === "teleport") {
      check("teleport：不再克隆文字（无需 applyDefaultFont）", !/applyDefaultFont/.test(bodySources[key]));
    } else {
      check(`${key}：Body onLoad 补全局默认字体`, /applyDefaultFont/.test(bodySources[key]));
    }
  }

  check("设置保留旧路径 createActionRow", /private createActionRow\(/.test(dialogSources.settings));
  check("设置的按钮走 ToneButton.onTap（prefab 按钮的点击入口）", (dialogSources.settings.match(/\.onTap\(/g) ?? []).length >= 2);
  // #1788：传送官只剩 prefab 一条实现 —— 旧的手拼路径（自算 cellSize / 自建按钮）必须没了
  check(
    "传送官没有代码手拼路径（mountLegacy / MapContentParts / 自建滚动区与按钮）",
    !/private mountLegacy\(|interface MapContentParts|GameUiHelper\.createMiddleButton\(|GameUiHelper\.createScrollView\(/.test(dialogSources.teleport),
  );
  check("传送官只把数据交给 render", /view\.render\(/.test(dialogSources.teleport) && /private buildGroups\(\): MapGroupData\[\]/.test(dialogSources.teleport));
  check(
    "传送官把数据交给两个组件（标题 setTitle / 整组格子 setCells，Body 不再翻子件）",
    /getComponent\(MapTeleportGrid\)\?\.setCells\(/.test(bodySources.teleport) && /getComponent\(MapTeleportGroupTitle\)\?\.setTitle\(/.test(bodySources.teleport),
  );
  // #1791 → #1793：三件内容件是**资源引用**；格子模板挂在网格组件上，弹窗只持两份分组级 prefab
  check(
    "传送官两份分组级 prefab 是 prefab 型 @property（编辑器里可见可跳）",
    ["groupTitlePrefab", "gridPrefab"].every((name) =>
      new RegExp(`@property\\(\\{ type: Prefab \\}\\)\\s*\\n\\s*public ${name}: Prefab \\| null`).test(bodySources.teleport),
    ),
  );
  // 网格组件：格子模板 + 「按数据对齐子节点」都在它身上（拆解 / 封装公用组件）
  const gridSource = read("assets/ui/components/dialogs/MapTeleportGrid.ts");
  check(
    "网格组件持 cellPrefab 并自己 setCells（Body 不必知道格子）",
    /@property\(\{ type: Prefab \}\)\s*\n\s*public cellPrefab: Prefab \| null/.test(gridSource) && /public setCells\(data: MapCellData\[\]\): void/.test(gridSource),
  );
  check("网格组件把文案 / 两态交给 MapTeleportCell", /getComponent\(MapTeleportCell\)\?\.setData\(/.test(gridSource));
  // 样板格就是第 1 格：按数据刷新必须从 children[0] 起写。
  // 一排除样板就从第 2 格开始填 —— 第 1 张图被补成新格、样板留着「地图 / Lv.1」顶在最前，
  // 弹窗里每组都多出一格假数据（用户口径：弹窗里那些 prefab 的假数据）。
  check(
    "网格组件按数据刷新时把样板格算作第 1 格（不排除子节点）",
    /return this\.node\.children;/.test(gridSource) && !/sampleCell/.test(gridSource),
  );
  // prefab 里铺的组若服务端没下发，没人给它关 active —— 会顶着预置格子留在弹窗里
  check(
    "传送官先按数据收掉 prefab 里铺过的组（没下发的组不留预置内容）",
    /shown\.has\(type\)/.test(bodySources.teleport) && /child\.active = shown\.has/.test(bodySources.teleport),
  );
  check("传送官缺内容时实例化共用 prefab 兜底（不再克隆模板节点）", /instantiate\(prefab\)/.test(bodySources.teleport));
  // —— 代码只改数据：这三条是「不许把效果/位置写回代码」的硬闸 ——
  check("传送官不画图（没有 Graphics）", !/Graphics/.test(dialogSources.teleport + bodySources.teleport));
  check("传送官不写位置 / 尺寸（版式归 prefab）", !/setPosition\(|setContentSize\(/.test(dialogSources.teleport + bodySources.teleport));
  check("传送官不改颜色 / 透明度（锁定态在 prefab 里）", !/UIOpacity|\.color\s*=/.test(dialogSources.teleport + bodySources.teleport));
  check("复用的格子只绑一次点击（否则点一次发两次传送）", /tapped\.has\(cell\)/.test(gridSource) && /this\.tapped\.add\(cell\)/.test(gridSource));
  check("传送官滚动区在 onLoad 拦穿透（旧工厂 createScrollView 同款）", /blockClickThrough\(this\.scroll\)/.test(bodySources.teleport));

  // #1788：生成器里镜像的分组顺序 / 文案必须与服务端常量同源（改服务端忘了改生成器 → 这里红）
  const { MAP_GROUPS } = require("./lib/config-seed.cjs");
  const serverMapConfig = read("../server/src/common/constants/map-config.ts");
  const serverTypeOrder = [...serverMapConfig.matchAll(/(?:NORMAL|WILD|BOSS): "(\d)"/g)].map((m) => m[1]);
  check("生成器分组顺序 = 服务端 MapType 声明顺序", MAP_GROUPS.map((g) => g.type).join(",") === serverTypeOrder.join(","), `${MAP_GROUPS.map((g) => g.type).join(",")} vs ${serverTypeOrder.join(",")}`);
  for (const group of MAP_GROUPS) {
    check(`生成器分组文案「${group.label}」在服务端常量里有`, serverMapConfig.includes(`"${group.label}"`));
  }
  check("悬停条是门面：持有 node 而不是继承 Node", /export default class HoverTipDialog \{/.test(dialogSources.hoverTip) && /public readonly node: Node/.test(dialogSources.hoverTip));
  check("悬停条缺件 fail fast（#1857 批 2）", !/private buildLegacy\(/.test(dialogSources.hoverTip) && /throw new Error\([\s\S]*fail fast/.test(dialogSources.hoverTip));
  check("悬停条门面自己判有效 / 销毁（不是 Node）", /isValidNode\(\): boolean/.test(dialogSources.hoverTip) && /destroy\(\): void/.test(dialogSources.hoverTip));
  check("悬停条按模板克隆信息行与描述", /cloneLabel\(this\.rowTemplate/.test(bodySources.hoverTip) && /cloneLabel\(this\.descriptionTemplate/.test(bodySources.hoverTip));
  check("悬停条 prefab 实例化后自检（缺件退回手拼）", /public static mount\(data: HoverTipData\): HoverTipMount \| null/.test(bodySources.hoverTip));
  check("悬停条的缺件警告只打一次（悬停是高频路径）", /private static warnMissing\(/.test(bodySources.hoverTip) && /warnedMissing/.test(bodySources.hoverTip));

  const hoverTipManager = read("assets/ui/core/HoverTipManager.ts");
  check("HoverTipManager 往 UI 层加的是门面的 node", /addToUILayer\(dialog\.node\)/.test(hoverTipManager));
  check("HoverTipManager 拦穿透也拿 node", /markClickThrough\(dialog\.node\)/.test(hoverTipManager));
  check("ToneButton 提供 onTap（prefab 按钮的点击入口）", /public onTap\(handler: \(\) => void, target\?: unknown\): void/.test(toneButtonSrc));

  // 预览块自 #1689 起整体删除：三份 Body 里都不许再有 editorPreview 引用
  for (const key of ["settings", "teleport", "hoverTip"]) {
    check(`${key}：Body 里不再有预览块引用（#1689）`, !/editorPreview/.test(bodySources[key]));
  }

  //#endregion

  //#region C. 反证
  console.log("\n— C. 反证 —");

  const settingsObjs = JSON.parse(read("assets/ui/prefabs/dialogs/SettingsDialog.prefab"));
  const hoverTipObjs = JSON.parse(read("assets/ui/prefabs/dialogs/HoverTipDialog.prefab"));
  check("反证：不存在的节点名拿不到", !settingsObjs.some((o) => o.__type__ === "cc.Node" && o._name === "不存在的节点名"));
  check("反证：不存在的脚本 uuid 判不出", !settingsObjs.some((o) => o.__type__ === compressUuid("00000000-0000-0000-0000-000000000000")));
  check("反证：悬停条确实没有 editor_preview（不是被 byName 放过）", !hoverTipObjs.some((o) => o.__type__ === "cc.Node" && o._name === "editor_preview"));
  check("反证：契约键写错拿不到", !("nonexistent" in contracts.settings.nodes) && !("nonexistent" in contracts.teleport.nodes));
  check(
    "反证：错 uuid 的 meta 与场景对不上",
    "00000000-0000-0000-0000-000000000000" !== JSON.parse(read("assets/ui/prefabs/dialogs/MapTeleportDialog.prefab.meta")).uuid,
  );

  //#endregion

  if (failures === 0) {
    console.log("\nPASS：三个壳内本体弹窗的 prefab（结构 / 接线 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
