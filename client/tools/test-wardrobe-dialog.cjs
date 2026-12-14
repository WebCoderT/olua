#!/usr/bin/env node
/**
 * 成长线总览弹窗单测（#1406 双槽位：称号总览 / 元神总览 + WardrobeFrame prefab 化骨架）
 *
 * A. prefab 结构：头部五件 + 四个内容锚点在位、组件引用完整（_prefab / __prefab 全解析）；
 *    —— 注意**不锁**颜色/字号/位置精确值：外观归 prefab，编辑器里随便改（#1359 口径）
 * B. 接线：Game 的 wardrobeFramePrefab @property + 场景 uuid == prefab meta；
 *    WardrobeFrame.start 行为接线（拦截穿透 / 抬升 / 拖拽 / 关闭销毁）
 * C. 双槽位语义：外显读佩戴槽（titleWorn / soulWorn，0 = 隐藏）、预载读佩戴档；
 *    wearGrowth 双槽位接口存在；WarSoulDialog 勾选框已废弃（createSoulShowToggle 连根删除）
 * D. 弹窗引擎：两个总览弹窗共用 GrowthWardrobeDialog（BaseDialog 整窗复用），差分参数各传各的链与槽位；
 *    #2178 两窗拆成独立 prefab，属性列只显示自身值；BottomBar 入口与文案 key 已登记
 * E. TabStrip 页签条 prefab（#1417）+ 组件库基础件（#1422 TabItem/ToneButton/GlassPanel）：
 *    骨架结构在位、Game 注入 + 场景绑定；两窗都走 TabBar 实例，初始选中态由 setup 首绘；
 *    页签项样式下沉 TabItem、按钮/底板走组件库
 * F. 反证法：节点名 / 组件 uuid 写错必须拿到空匹配（空串一律判失败）
 *
 * 用法：node client/tools/test-wardrobe-dialog.cjs
 */
const fs = require("fs");
const path = require("path");
const { isTextNode } = require("./lib/prefab-text-assert.cjs");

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

try {
  const prefab = JSON.parse(read("assets/ui/prefabs/dialogs/WardrobeFrame.prefab"));
  const prefabMeta = JSON.parse(read("assets/ui/prefabs/dialogs/WardrobeFrame.prefab.meta"));
  const componentMeta = JSON.parse(read("assets/ui/components/dialogs/WardrobeFrame.ts.meta"));
  const sceneText = read("assets/scenes/Game.scene");
  const game = read("assets/ui/Game.ts");
  const frameComponent = read("assets/ui/components/dialogs/WardrobeFrame.ts");
  // #1857 批 4：几何重排 / onLoad 收进 DialogFrameBase，断言作用域随之扩到基类
  const frameBase = read("assets/ui/components/dialogs/DialogFrameBase.ts");
  const roleDisplay = read("assets/ui/components/role/RoleDisplay.ts");
  const roleCache = read("assets/ui/core/storage/role-cache.ts");
  const preload = read("assets/ui/core/PreloadManager.ts");
  const growthService = read("assets/ui/core/storage/growth-service.ts");
  const warSoulDialog = read("assets/ui/components/dialogs/WarSoulDialog.ts");
  const growthParts = read("assets/ui/helpers/parts/growth-parts.ts");
  const engine = read("assets/ui/components/dialogs/GrowthWardrobeDialog.ts");
  const titleDialog = read("assets/ui/components/dialogs/TitleWardrobeDialog.ts");
  const soulDialog = read("assets/ui/components/dialogs/SoulWardrobeDialog.ts");
  const titleBody = read("assets/ui/components/dialogs/TitleWardrobeBody.ts");
  const soulBody = read("assets/ui/components/dialogs/SoulWardrobeBody.ts");
  // #2178 复检：TS 只允许逻辑（文本 / active / 换帧 / 事件），不许改 UI 定义
  const UI_MUTATION = /setContentSize\s*\(|setPosition\s*\(|setScale\s*\(|\.color\s*=|\.fontSize\s*=|\.lineHeight\s*=|\.opacity\s*=|\.fillColor\s*=|addComponent\(\s*(?:cc\.)?(?:Graphics|UITransform|Sprite|Label|Button|Layout|Mask)\s*\)/;
  for (const [name, src] of Object.entries({ engine, titleDialog, soulDialog, titleBody, soulBody })) {
    check(`${name}: TS 不改 UI（只填数据 / 切状态）`, !UI_MUTATION.test(src));
  }
  const titlePrefabMeta = JSON.parse(read("assets/ui/prefabs/dialogs/TitleWardrobeDialog.prefab.meta"));
  const soulPrefabMeta = JSON.parse(read("assets/ui/prefabs/dialogs/SoulWardrobeDialog.prefab.meta"));
  const bottomBar = read("assets/ui/components/hud/BottomBar.ts");
  const growthLayout = read("assets/configs/growth.ts");
  const gameConfig = read("assets/configs/game-config.ts");
  const texts = read("assets/configs/texts.ts");

  // ── A. prefab 结构 ──────────────────────────────────────────────
  const objs = Array.isArray(prefab) ? prefab : prefab.__objects__;
  const byName = (name) => objs.find((o) => o.__type__ === "cc.Node" && o._name === name);
  const INFO_TYPES = new Set(["cc.PrefabInfo", "cc.CompPrefabInfo"]);
  const nodes = objs.filter((o) => o.__type__ === "cc.Node");
  // 「组件」= 挂在节点上的对象（有 `node` 字段）：按类型排除会漏掉嵌套实例的
  // `cc.PrefabInstance` / `cc.TargetInfo` / `CCPropertyOverrideInfo`（它们不挂节点）
  const comps = objs.filter((o) => o.node);

  check("prefab 根节点为弹窗本体", byName("WardrobeFrame") !== undefined);
  // 头部五件（DialogFrame 同款）+ 四个内容锚点（#1406 独有）
  const expectedNodes = ["WardrobeFrame", "HeadDrag", "CloseButton", "Title", "TitleRule", "ListSlot", "CenterSlot", "SideSlot", "ButtonRowSlot"];
  check("头部五件与四个内容锚点全在位", expectedNodes.every((n) => byName(n) !== undefined), expectedNodes.filter((n) => !byName(n)).join(","));

  // 组件在位：骨架组件 + VectorPlate / Draggable / FillRect / cc.Button（压缩 uuid 从各 meta 现算，不手抄）
  const wardrobeType = compressUuid(componentMeta.uuid);
  const vectorPlateType = compressUuid(JSON.parse(read("assets/ui/components/common/VectorPlate.ts.meta")).uuid);
  const fillRectType = compressUuid(JSON.parse(read("assets/ui/components/common/FillRect.ts.meta")).uuid);
  const draggableType = compressUuid(JSON.parse(read("assets/ui/components/input/Draggable.ts.meta")).uuid);
  const typeSet = new Set(objs.map((o) => o.__type__));
  check("骨架组件挂在根节点", typeSet.has(wardrobeType), `缺 ${wardrobeType}`);
  check("底板/拖拽/金线/关闭键组件全在位", [vectorPlateType, fillRectType, draggableType, "cc.Button", "cc.UITransform"].every((t) => typeSet.has(t)));
  // #1676：文案（标题 / 关闭键的「×」）都是 TextLabel 实例，宿主里已经没有裸 cc.Label；#1852 眉题已删
  check(
    "眉题 / 标题 / 关闭键文案都是 TextLabel 实例",
    ["Title", "CloseButton"].every((n) => isTextNode(objs, byName(n)) || (byName(n)?._children ?? []).some((r) => isTextNode(objs, objs[r.__id__]))),
  );
  check(
    "骨架不再有眉题节点（#1852）",
    !byName("Eyebrow"),
  );

  // 引用完整性：每个节点的 _prefab 与每个组件的 __prefab / node 都能解引，无 dangling __id__
  const validId = (ref) => ref && Number.isInteger(ref.__id__) && ref.__id__ >= 0 && ref.__id__ < objs.length;
  let dangling = 0;
  for (const o of objs) {
    for (const key of ["_prefab", "__prefab", "node", "_parent"]) {
      if (o[key] && !validId(o[key])) dangling += 1;
    }
    for (const key of ["_children", "_components"]) {
      if (Array.isArray(o[key])) dangling += o[key].filter((r) => !validId(r)).length;
    }
  }
  check("无 dangling __id__ 引用", dangling === 0, `${dangling} 处`);
  check("每个节点都有 PrefabInfo", nodes.every((n) => validId(n._prefab) && objs[n._prefab.__id__].__type__ === "cc.PrefabInfo"));
  check("每个组件都有 CompPrefabInfo 与 node 反指", comps.every((c) => validId(c.__prefab) && objs[c.__prefab.__id__].__type__ === "cc.CompPrefabInfo" && validId(c.node)));
  // 骨架组件的槽位引用：头部五件指向对应节点/Label，内容锚点指向四个 slot 节点
  const wardrobeComp = objs.find((o) => o.__type__ === wardrobeType);
  const refNameOf = (key) => {
    const ref = wardrobeComp[key];
    if (!validId(ref)) return "";
    const target = objs[ref.__id__];
    // Label 的 _name 是空串（?? 不会落空）：空名回落到组件类型名
    return target._name || target.__type__;
  };
  check("头部五件引用齐全", ["HeadDrag", "CloseButton", "TitleRule"].every((k, i) => [refNameOf("headDrag"), refNameOf("closeButtonNode"), refNameOf("titleRule")][i] === k));
  check("内容锚点四槽位引用齐全", ["ListSlot", "CenterSlot", "SideSlot", "ButtonRowSlot"].every((k, i) => [refNameOf("listSlot"), refNameOf("centerSlot"), refNameOf("sideSlot"), refNameOf("buttonRowSlot")][i] === k));
  // #1676：文字引用改成 `xxxLabelNode: Node`（Label 在 TextLabel.prefab 里现取）
  check("标题引用节点在位", refNameOf("titleLabelNode") === "Title");
  // 组件含九个 @property 引用 + 头部几何字段（缺省值走 dialogFrame 配置，不锁数值）
  check("骨架组件含全部槽位与几何字段", ["headDrag", "closeButtonNode", "titleLabelNode", "titleRule", "listSlot", "centerSlot", "sideSlot", "buttonRowSlot", "headDragHeight", "closeButtonInsetX"].every((k) => k in wardrobeComp));

  // ── B. 接线 ─────────────────────────────────────────────────────
  check("Game 有 wardrobeFramePrefab @property", /wardrobeFramePrefab: Prefab \| null = null;/.test(game));
  check("Game.start 注入 WardrobeFrame", /WardrobeFrame\.setPrefab\(this\.wardrobeFramePrefab\)/.test(game));
  check("场景绑定 uuid == prefab meta", new RegExp(`"wardrobeFramePrefab": \\{\\s*"__uuid__": "${prefabMeta.uuid}"`).test(sceneText));
  // 行为接线在 start（不在 onLoad）：拦截穿透 / 抬升 / 拖拽 / 关闭销毁
  check("骨架组件行为接线齐全", /blockClickThrough\(this\.node\)/.test(frameComponent) && /bindDialogRaiseOnPress\(this\.node\)/.test(frameComponent) && /draggable\.dragTarget = this\.node/.test(frameComponent) && /this\.closeButtonNode\.on\(Node\.EventType\.TOUCH_END/.test(frameComponent));
  check("WardrobeFrame 继承 DialogFrameBase（#1857 批 4）", /extends DialogFrameBase/.test(frameComponent));
  check("几何重排在基类 onLoad、行为接线在子类 start", /protected onLoad\(\)/.test(frameBase) && /protected start\(\)/.test(frameComponent));

  // ── C. 双槽位语义 ───────────────────────────────────────────────
  check("头顶名牌读佩戴槽 titleWorn（共享装配件）", /mountTitleShow\(this\.head, role\.titleWorn\)/.test(roleDisplay));
  check("头顶灵体读佩戴槽 soulWorn", /updateSoulShow[\s\S]*?getSoulLevel\(role\.soulWorn\)/.test(roleDisplay), "");
  check("读档兜底：titleWorn 回落进度、soulWorn 回落旧 soulShow 勾选", /role\.titleWorn = role\.title;/.test(roleCache) && /role\.soulShow \? role\.soulOfWar : 0/.test(roleCache));
  check("预载读佩戴档帧目录", /getTitleLevel\(role\.titleWorn\)/.test(preload));
  check("wearGrowth 双槽位接口存在", /static async wearGrowth\(kind: "title" \| "soul", slot: "worn" \| "effective", level: number\): Promise<boolean>/.test(growthService));
  // 外显勾选框连根删除（零件 + 调用点 + 布局条目）
  check("createSoulShowToggle 已删（零件与调用点双清）", !/createSoulShowToggle/.test(growthParts) && !/createSoulShowToggle/.test(warSoulDialog));
  check("WarSoulDialog 不再读写 role.soulShow", !/role\.soulShow/.test(warSoulDialog));
  check("布局里 toggle 条目已删", !/toggle: \{ position/.test(growthLayout));

  // ── D. 弹窗引擎 ─────────────────────────────────────────────────
  // #2178：整窗复用 + 静态 prefab + 卡片样例克隆一次
  check("引擎整窗复用（BaseDialog + retainDialogOnClose）", /extends BaseDialog/.test(engine) && /retainDialogOnClose = true/.test(engine) && /openFrame\(/.test(engine) && /this\.reopen/.test(engine));
  check("引擎含三栏与双按钮结构", /buildCardPool/.test(engine) && /attributeRows/.test(engine) && /wear\("worn"\)/.test(engine) && /wear\("effective"\)/.test(engine));
  check("卡片只从 prefab 样例克隆一次，切选中不重建", /instantiate\(template\)/.test(engine) && /cardView\.applyData/.test(engine) && !/clearChildren\(this\.listCards/.test(engine));
  check("属性只写自身值、不再画差值列", /formatSoulAttributeValue\(config\.attributes\[spec\.key\]/.test(engine) && !/wardrobeDiff/.test(engine) && !/diffText/.test(engine));
  check("动画只在固定槽换帧，空卡清尾帧", /playAnimation\(animationNode/.test(engine) && /clearWardrobeAnimation\(animationNode\)/.test(engine) && !/animationSlot\.addChild/.test(engine));
  check("佩戴走 StorageManager.wearGrowth（服务端权威，本地不预检链序）", /StorageManager\.wearGrowth\(this\.config\.kind, slot, level\)/.test(engine));
  check("佩戴槽变化同步头顶外显", /updateTitleShow\(\)/.test(engine) && /updateSoulShow\(\)/.test(engine));
  // 两窗拆成独立 prefab，中栏几何烘死；Game + 场景各注入各的
  check("两窗各自 Body + 独立 prefab", /bodyKind: "title"/.test(titleDialog) && /bodyKind: "soul"/.test(soulDialog) && /public static setPrefab/.test(titleBody) && /public static setPrefab/.test(soulBody));
  check("Game 注入两份总览 prefab 且场景 uuid 各自对齐", /TitleWardrobeBody\.setPrefab\(this\.titleWardrobeDialogPrefab\)/.test(game) && /SoulWardrobeBody\.setPrefab\(this\.soulWardrobeDialogPrefab\)/.test(game) && new RegExp(`"titleWardrobeDialogPrefab": \\{\\s*"__uuid__": "${titlePrefabMeta.uuid}"`).test(sceneText) && new RegExp(`"soulWardrobeDialogPrefab": \\{\\s*"__uuid__": "${soulPrefabMeta.uuid}"`).test(sceneText));
  // 差分参数：两个薄壳各传各的链与槽位
  check("称号总览传称号链与称号槽位", /chain: titleUpgradeChain/.test(titleDialog) && /progressOf: \(role\) => role\.title/.test(titleDialog) && /wornOf: \(role\) => role\.titleWorn/.test(titleDialog) && /effectiveOf: \(role\) => role\.titleEffective/.test(titleDialog));
  // #1428：称号「全部」页签画 titles 全量（catalog），已获得仍按升级链判（ownedOf 链外档恒 false）
  check("称号总览传全量清单与已获得判定（#1428）", /catalog: titleWardrobeCatalog/.test(titleDialog) && /ownedOf: \(role, item\) =>/.test(titleDialog) && /if \(index < 0\) return false;/.test(titleDialog));
  check("game-config 派生全量清单（升级链在前 + 非升级链按等级号在后）", /export const titleWardrobeCatalog: TitleLevelConfig\[\] = \[\];/.test(gameConfig) && /rebuildTitleWardrobeCatalog\(\);/.test(gameConfig) && /titleWardrobeCatalog\.push\(\.\.\.titleUpgradeChain\);/.test(gameConfig) && /acquireChannel !== "upgrade"/.test(gameConfig));
  check("引擎缺省清单 = chain 且 ownedOf 优先于链序兜底", /this\.config\.catalog \?\? this\.config\.chain/.test(engine) && /private isOwned\(role: Role, item: WardrobeLevelConfig\)/.test(engine));
  check("元神总览传战魂链与战魂槽位", /chain: soulUpgradeChain/.test(soulDialog) && /progressOf: \(role\) => role\.soulOfWar/.test(soulDialog) && /wornOf: \(role\) => role\.soulWorn/.test(soulDialog) && /effectiveOf: \(role\) => role\.soulEffective/.test(soulDialog));
  check("元神总览不传全量清单（无渠道概念，走缺省链）", !/catalog:/.test(soulDialog) && !/ownedOf:/.test(soulDialog));
  check("两窗共用一份引擎、换帧不写几何", /new GrowthWardrobeDialog\(config\)/.test(titleDialog) && /new GrowthWardrobeDialog\(config\)/.test(soulDialog) && /playWardrobeAnimation\(node, key, config\.animation/.test(titleDialog) && !/setScale\s*\(/.test(engine) && !/fitSize/.test(soulDialog));
  check("BottomBar 成长线入口换成总览弹窗", /new TitleWardrobeDialog\(\)/.test(bottomBar) && /new SoulWardrobeDialog\(\)/.test(bottomBar) && !/new TitleUpgradeDialog\(\)/.test(bottomBar) && !/new WarSoulDialog\(\)/.test(bottomBar));
  check("升级弹窗文件保留（角色信息入口仍在）", fs.existsSync(path.join(PROJECT_ROOT, "assets/ui/components/dialogs/TitleUpgradeDialog.ts")) && fs.existsSync(path.join(PROJECT_ROOT, "assets/ui/components/dialogs/WarSoulDialog.ts")));
  // 布局：双按钮 + 页签 + 空卡（差值三色仅留配置快照，运行时不再画）
  check("总览布局含页签/双按钮/空卡", /wardrobeTabs/.test(growthLayout) && /wardrobeActions/.test(growthLayout) && /noneCard: \{ stepText/.test(growthLayout));
  // 文案 key 全部登记
  const keys = ["label_wardrobe_tab_all", "label_wardrobe_tab_owned", "label_wardrobe_attr_title", "label_wardrobe_source_title", "label_wardrobe_source_locked", "label_wardrobe_source_soul", "label_wardrobe_source_none", "label_wardrobe_state_worn", "label_wardrobe_state_effective", "label_wardrobe_state_both", "label_wardrobe_state_owned", "label_wardrobe_state_locked"];
  check("总览文案 key 全部登记", keys.every((k) => new RegExp(`${k}: "`).test(texts)), keys.filter((k) => !new RegExp(`${k}: "`).test(texts)).join(","));
  // 未解锁档可预览，动作双按钮禁用
  check("未解锁档可预览（点击守卫不再拦未获得）", /if \(this\.selected === key\) return;/.test(engine) && !/!isOwned \|\| this\.selected === key/.test(engine));
  check("wear 拒发未获得档（链外/未解锁不发请求）", /!this\.isOwned\(role, item\)/.test(engine) && /label_wardrobe_source_locked/.test(engine));
  check("双按钮随已获得切可用态", /setInteractable\(selectedOwned\)/.test(engine) && /selectedOwned = this\.selected === 0 \|\|/.test(engine));

  // ── E. TabBar 页签条 prefab（#1417 起、#1681 改成「槽位来自 prefab」）+ 组件库基础件（#1422） ────
  const tabPrefab = JSON.parse(read("assets/ui/prefabs/lib/TabBar.prefab"));
  const tabPrefabMeta = JSON.parse(read("assets/ui/prefabs/lib/TabBar.prefab.meta"));
  const tabComponentMeta = JSON.parse(read("assets/ui/components/dialogs/TabStrip.ts.meta"));
  const tabComponent = read("assets/ui/components/dialogs/TabStrip.ts");
  const tabObjs = Array.isArray(tabPrefab) ? tabPrefab : tabPrefab.__objects__;
  const tabByName = (name) => tabObjs.find((o) => o.__type__ === "cc.Node" && o._name === name);
  const tabTypeSet = new Set(tabObjs.map((o) => o.__type__));
  const tabCompType = compressUuid(tabComponentMeta.uuid);
  check("TabBar prefab 根节点在位", tabByName("TabBar") !== undefined);
  // #1681：页签条不再只有一根空骨架 —— 6 颗页签是 TabItem.prefab 的嵌套实例，编辑器里看得见
  const tabInstances = tabObjs.filter((o) => o.__type__ === "cc.PrefabInstance");
  check("TabBar 烘了 6 颗页签（TabItem 嵌套实例）", tabInstances.length === 6);
  check("TabBar 槽位名 Tab0~Tab5", [0, 1, 2, 3, 4, 5].every((i) => tabByName(`Tab${i}`) !== undefined));
  // #1686：必须是**根节点 `_prefab` 指向的那一份** —— 引擎展开只读 `node.prefab`。
  // 写成 `some(...length === 6)` 会让「登记在别的 PrefabInfo 上」也过（12 份 prefab 就是这么漏的）。
  const tabRootIdx = tabObjs.findIndex((o) => o.__type__ === "cc.Node" && o._parent === null);
  const tabRegistered = tabObjs[tabObjs[tabRootIdx]._prefab.__id__].nestedPrefabInstanceRoots ?? [];
  const tabStubIds = tabObjs.map((o, i) => (o.__type__ === "cc.Node" && tabObjs[o._prefab?.__id__]?.instance ? i : -1)).filter((i) => i >= 0);
  check(
    "TabBar 根 PrefabInfo 登记了全部 6 枚占位节点（引擎只读根那份）",
    tabRegistered.length === 6 && tabStubIds.length === 6 && tabStubIds.every((id) => tabRegistered.some((r) => r.__id__ === id)),
    `登记 ${tabRegistered.length} / 占位 ${tabStubIds.length}`,
  );
  // 引用完整性（与 WardrobeFrame 段同判据）
  let tabDangling = 0;
  for (const o of tabObjs) {
    for (const key of ["_prefab", "__prefab", "node", "_parent", "_target"]) if (o[key] && !(Number.isInteger(o[key].__id__) && o[key].__id__ >= 0 && o[key].__id__ < tabObjs.length)) tabDangling += 1;
    for (const key of ["_children", "_components"]) if (Array.isArray(o[key])) tabDangling += o[key].filter((r) => !(Number.isInteger(r.__id__) && r.__id__ >= 0 && r.__id__ < tabObjs.length)).length;
  }
  check("TabBar prefab 无 dangling __id__ 引用", tabDangling === 0, `${tabDangling} 处`);
  const tabCompObj = tabObjs.find((o) => o.__type__ === tabCompType);
  check("TabStrip 组件反指根节点", tabCompObj && tabObjs[tabCompObj.node.__id__]?._name === "TabBar");
  // #1422：TabStrip 引用 TabItem.prefab（uuid 与 meta 一致），单颗样式下沉 TabItem
  const tabItemMeta = JSON.parse(read("assets/ui/prefabs/lib/TabItem.prefab.meta"));
  check("TabStrip 组件带 tabItemPrefab 引用且 uuid == TabItem meta", tabCompObj?.tabItemPrefab?.__uuid__ === tabItemMeta.uuid);
  check("TabStrip 组件 slots 指向 6 个 Tab0~Tab5 占位节点", Array.isArray(tabCompObj?.slots) && tabCompObj.slots.length === 6 && tabCompObj.slots.every((r) => /^Tab\d$/.test(tabObjs[r.__id__]?._name ?? "")));
  check("TabStrip 组件只剩条级几何（配色已下沉 TabItem）", /public gap/.test(tabComponent) && /public itemWidth/.test(tabComponent) && /public itemHeight/.test(tabComponent) && !/activeFill|idleBorder|activeText/.test(tabComponent));
  check("TabStrip 缺槽位模板时抛错暴露", /未引用 TabItem\.prefab/.test(tabComponent));
  // #1681：槽位点击只登记一次（点击音挂在同一个 TOUCH_END 上，off 掉就再也绑不回来）
  check("槽位点击登记有幂等守卫（不许 off TOUCH_END）", /__tabStripWired/.test(tabComponent) && !/node\.off\(Node\.EventType\.TOUCH_END/.test(tabComponent));
  // #1417 接线：Game 注入 + 场景绑定 + 引擎分支 + 初始首绘
  check("Game 有 tabStripPrefab @property 并注入", /tabStripPrefab: Prefab \| null = null;/.test(game) && /TabStrip\.setPrefab\(this\.tabStripPrefab\)/.test(game));
  check("场景绑定 TabStrip prefab uuid == meta", new RegExp(`"tabStripPrefab": \\{\\s*"__uuid__": "${tabPrefabMeta.uuid}"`).test(sceneText));
  check("引擎页签走 TabBar 实例、不再有 tab-kit 建条分支（#1857 批 2）", /tabBar\.setup\(\{/.test(engine) && /instantiate\(prefab\)/.test(engine) && !/createTabStrip\(dialog/.test(engine));
  check("页签摆位由 prefab 烘死，不再运行时算 columns 中点", !/columns\[columns\.length - 1\]/.test(engine));
  check("切页签重画走 TabStrip.paint + TabItem.setActive 两路径", /this\.tabStrip\.paint\(this\.tab\)/.test(engine) && /this\.tabItems\.get\("all"\)\?\.setActive/.test(engine) && !/paintTabStrip/.test(engine));
  check("初始选中态由 TabBar.setup 首绘（build 不再手拼页签）", /tabBar\.setup\(\{[\s\S]*?active: this\.tab/.test(engine));
  check("两窗都走 TabBar 实例（不再有 tab-kit 分支）", !/tabStripPrefab/.test(titleDialog) && !/tabStripPrefab/.test(soulDialog));

  // ── E2. 组件库基础件（#1422）：TabItem / ToneButton / GlassPanel ──
  const tabItemMeta2 = JSON.parse(read("assets/ui/components/dialogs/TabItem.ts.meta"));
  // Game.toneButtonPrefab 是运行时 getPrefab()+setTone() 的通用模板，落 PrimaryButton
  const toneMeta = JSON.parse(read("assets/ui/prefabs/lib/PrimaryButton.prefab.meta"));
  const toneCompMeta = JSON.parse(read("assets/ui/components/common/ToneButton.ts.meta"));
  const glassMeta = JSON.parse(read("assets/ui/prefabs/lib/GlassPanel.prefab.meta"));
  const glassCompMeta = JSON.parse(read("assets/ui/components/common/GlassPanel.ts.meta"));
  const tabItemPrefab = JSON.parse(read("assets/ui/prefabs/lib/TabItem.prefab"));
  const tonePrefab = JSON.parse(read("assets/ui/prefabs/lib/PrimaryButton.prefab"));
  const glassPrefab = JSON.parse(read("assets/ui/prefabs/lib/GlassPanel.prefab"));
  const tabItemSource = read("assets/ui/components/dialogs/TabItem.ts");
  const toneSource = read("assets/ui/components/common/ToneButton.ts");
  const glassSource = read("assets/ui/components/common/GlassPanel.ts");
  const sizesSource = read("assets/configs/sizes.ts");
  /** 通用结构自检：无 dangling、PrefabInfo 数 == 节点数、CompPrefabInfo 数 == 组件数 */
  const structOk = (name, objs) => {
    const INFO = new Set(["cc.PrefabInfo", "cc.CompPrefabInfo"]);
    const valid = (ref) => ref && Number.isInteger(ref.__id__) && ref.__id__ >= 0 && ref.__id__ < objs.length;
    let bad = 0;
    for (const o of objs) {
      for (const key of ["_prefab", "__prefab", "node", "_parent", "_target"]) if (o[key] && !valid(o[key])) bad += 1;
      for (const key of ["_children", "_components"]) if (Array.isArray(o[key])) bad += o[key].filter((r) => !valid(r)).length;
    }
    const nodes = objs.filter((o) => o.__type__ === "cc.Node").length;
    // 「组件」= 挂在节点上的对象（有 `node` 字段）：按类型排除会漏掉嵌套实例的
    // `cc.PrefabInstance` / `cc.TargetInfo` / `CCPropertyOverrideInfo`（它们不挂节点）
    const comps = objs.filter((o) => o.node).length;
    const okRefs = bad === 0 && objs.filter((o) => o.__type__ === "cc.PrefabInfo").length === nodes && objs.filter((o) => o.__type__ === "cc.CompPrefabInfo").length === comps;
    return okRefs && objs.find((o) => o.__type__ === "cc.Node" && o._name === name) !== undefined;
  };
  check("TabItem.prefab 结构自检（root + Label 子件 + 信息对象全解析）", structOk("TabItem", tabItemPrefab));
  check("PrimaryButton.prefab 结构自检（root + 底板 + Button + Label 子件）", structOk("PrimaryButton", tonePrefab) && tonePrefab.some((o) => o.__type__ === "cc.Graphics" || o.__type__ === "cc.Sprite") && tonePrefab.some((o) => o.__type__ === "cc.Button" && o._transition === 3));
  check("GlassPanel.prefab 结构自检（root + Graphics，无子件）", structOk("GlassPanel", glassPrefab) && glassPrefab.some((o) => o.__type__ === "cc.Graphics") && glassPrefab.filter((o) => o.__type__ === "cc.Node").length === 1);
  // #1426 回归：cc.Prefab.data 与 PrefabInfo.root 必须指根节点——错指组件会让 instantiate 克隆出非 Node（setPosition 崩溃）
  const dataOk = (objs) => {
    const rootIdx = objs.findIndex((o) => o.__type__ === "cc.Node" && o._parent === null);
    // 嵌套实例（含 #1676 的文字实例）的 PrefabInfo.root 指向占位节点，不是本 prefab 的根
    return rootIdx > 0 && objs[0].__type__ === "cc.Prefab" && objs[0].data.__id__ === rootIdx && objs.every((o) => o.__type__ !== "cc.PrefabInfo" || o.instance || o.root.__id__ === rootIdx);
  };
  check("六份库 / 外壳 prefab 的 data/root 指根节点（#1426：错指组件会让 instantiate 返回非节点）", [JSON.parse(read("assets/ui/prefabs/dialogs/WardrobeFrame.prefab")), JSON.parse(read("assets/ui/prefabs/lib/TabBar.prefab")), tabItemPrefab, tonePrefab, glassPrefab].every(dataOk));
  // TabItem：单颗页签样式全在 @property（token 缺省），executeInEditMode 预览，setText/setActive 运行时接口
  const tabItemType = compressUuid(tabItemMeta2.uuid);
  check("TabItem 组件挂在 TabItem.prefab 根节点", tabItemPrefab.some((o) => o.__type__ === tabItemType && tabItemPrefab[o.node.__id__]?._name === "TabItem"));
  check("TabItem 两态配色 @property 从 token 取（不写裸 RGB）", /T\.gold\[3\]\.clone\(\)/.test(tabItemSource) && /T\.text\.onGold\.clone\(\)/.test(tabItemSource) && /T\.surface\.input\.clone\(\)/.test(tabItemSource));
  check("TabItem 编辑器预览与运行时接口", /executeInEditMode/.test(tabItemSource) && /public setText/.test(tabItemSource) && /public setActive/.test(tabItemSource) && /1px 描边在实机整条不渲染/.test(tabItemSource));
  // ToneButton：tone 档位映射 buttonTone、四条 1px 边填充画、行为接线在 start
  check("ToneButton 色调档位映射 buttonTone", /buttonTone\[this\.tone\]/.test(toneSource) && /public tone: ToneKey = "primary"/.test(toneSource) && /fillTopRatio/.test(toneSource));
  // #1430：禁用态 = disabled 档配色 + cc.Button 联动；sizes 里要有 disabled 档
  check("ToneButton 禁用态（disabled 档 + 交互联动）", /public setInteractable\(on: boolean\)/.test(toneSource) && /buttonTone\.disabled/.test(toneSource) && /button\.interactable = on/.test(toneSource) && /disabled: \{/.test(sizesSource));
  check("ToneButton 绘制与行为接线齐全", /graphics\.rect\(-w \/ 2, h \/ 2 - bw, w, bw\)/.test(toneSource) && /SoundManager\.bindClick\(this\.node\)/.test(toneSource) && /blockClickThrough\(this\.node\)/.test(toneSource) && /executeInEditMode/.test(toneSource));
  // GlassPanel：尺寸随 UITransform 重画、swallowClick 开关、token 缺省
  check("GlassPanel 尺寸随 UITransform 重画 + 拦穿透开关", /protected update\(\)/.test(glassSource) && /public swallowClick: boolean = false/.test(glassSource) && /T\.surface\.sunken\.clone\(\)/.test(glassSource) && /T\.line\[1\]\.clone\(\)/.test(glassSource));
  // Game 注入与场景绑定（两个新 prefab）
  check("Game 有 toneButtonPrefab/glassPanelPrefab 并注入", /toneButtonPrefab: Prefab \| null = null;/.test(game) && /glassPanelPrefab: Prefab \| null = null;/.test(game) && /ToneButton\.setPrefab\(this\.toneButtonPrefab\)/.test(game) && /GlassPanel\.setPrefab\(this\.glassPanelPrefab\)/.test(game));
  check("场景绑定两个组件库 prefab（uuid == meta）", new RegExp(`"toneButtonPrefab": \\{\\s*"__uuid__": "${toneMeta.uuid}"`).test(sceneText) && new RegExp(`"glassPanelPrefab": \\{\\s*"__uuid__": "${glassMeta.uuid}"`).test(sceneText));
  // 引擎接线：两颗按钮走 ToneButton、中栏底走 GlassPanel、文案刷新走 setText
  check("引擎双按钮由 Body 的实体 ToneButton 接线（#1857 批 2）", /view\.wearButton\?\.onTap\(/.test(engine) && /view\.effectiveButton\?\.onTap\(/.test(engine) && !/makeToneButton\(|makeGlassPanel\(/.test(engine));
  check("按钮文案刷新走 ToneButton.setText", /view\.wearButton\.setText\(/.test(engine) && /view\.effectiveButton\.setText\(/.test(engine));
  check("引擎缺 prefab 时 fail fast 暴露（#1857 批 2）", /throw new Error\([\s\S]*fail fast/.test(engine));

  // ── F. 反证法：名字写错必须拿到空匹配 ────────────────────────────
  const wrong = byName("WardrobeFrameX") || objs.find((o) => o.__type__ === "cc.Node" && o._name === "ListSlotX");
  check("反证法：错误节点名拿到空匹配", wrong === undefined);
  const wrongType = compressUuid("00000000-0000-0000-0000-000000000000");
  check("反证法：错误组件 uuid 不在 prefab 里", !typeSet.has(wrongType) && !tabTypeSet.has(wrongType));
} catch (error) {
  failures += 1;
  console.log(`  [!!] 测试脚本身亡：${error.message}`);
}

if (failures) {
  console.log(`\n!! 有 ${failures} 项断言不通过`);
  process.exit(1);
} else {
  console.log("\nPASS：WardrobeFrame prefab 结构、双槽位接线与总览弹窗引擎全部通过。");
}
