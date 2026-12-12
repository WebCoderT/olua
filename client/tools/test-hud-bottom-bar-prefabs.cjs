#!/usr/bin/env node
/**
 * HUD 底栏固定件 prefab 化单测（#1632 批 2）
 *
 * A. 三份子件 prefab（BottomNavButton / ShortcutKeySlot / BottomBar）的结构：根排第一 /
 *    data 与 PrefabInfo.root 指向真实根 / 每条 Info 恰好一个宿主 / 无 dangling /
 *    契约节点在位 / 组件 @property 全绑且类型正确
 * B. #1813：BottomBar.prefab 填满 —— 全部子件（6 按钮 / 10 快捷键 / 经验条 / 血蓝球 /
 *    挂机 / 成长入口）是嵌套实例，根上 BottomBarView 集中引用；文案烘进 prefab
 * C. 接线：Game 不再声明子件 @property、构造 BottomBar 只传 prefab；门面只
 *    「实例化 prefab + 按 View 引用传数据 / 绑事件」，不再退回样式工厂
 *
 * 说明：**不锁**精确像素与配色值（外观归 prefab），只锁结构与绑定。
 *
 * 用法：node client/tools/test-hud-bottom-bar-prefabs.cjs
 */
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const { expandInstances } = require("./lib/prefab-instance-assert.cjs");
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
const metaUuid = (rel) => JSON.parse(read(rel)).uuid;

const loadPrefab = (file) => {
  // #1795：底板/图标改成 lib 实例，展开成运行时视图后按名读组件/尺寸
  const objs = expandInstances(flattenText(read(`assets/ui/prefabs/hud/${file}.prefab`)));
  const nodes = objs.filter((o) => o.__type__ === "cc.Node");
  const byName = (n) => nodes.find((x) => x._name === n);
  const compsOf = (node) => (node?._components ?? []).map((r) => objs[r.__id__]).filter(Boolean);
  const compOf = (node, type) => compsOf(node).find((c) => c.__type__ === type);
  const sizeOf = (node) => {
    const ut = compOf(node, "cc.UITransform");
    return ut ? { width: ut._contentSize.width, height: ut._contentSize.height } : null;
  };
  return { objs, nodes, byName, compsOf, compOf, sizeOf };
};

const checkStructure = (name, file) => {
  const p = loadPrefab(file);
  const root = p.nodes[0];
  const rootIdx = p.objs.indexOf(root);
  check(`${name}：根节点排第一个 cc.Node`, Boolean(root) && root._parent === null);
  check(`${name}：Prefab.data 指向根`, p.objs[0]?.data?.__id__ === rootIdx);
  const infos = p.objs.filter((o) => o.__type__ === "cc.PrefabInfo");
  check(`${name}：每条 PrefabInfo.root 都指向根`, infos.filter((info) => !info.instance).every((info) => info.root.__id__ === rootIdx));
  check(`${name}：PrefabInfo 数 == 节点数`, infos.length === p.nodes.length);
  // 展开出来的运行时组件（带 __instanceOf）不是盘上真实组件，不参与 CompPrefabInfo 配对
  const comps = p.objs.filter((o) => o && !o.__textInstanceOf && !o.__instanceOf && !["cc.Prefab", "cc.Node", "cc.PrefabInfo", "cc.CompPrefabInfo", "cc.PrefabInstance"].includes(o.__type__) && !["cc.TargetInfo", "CCPropertyOverrideInfo"].includes(o.__type__));
  check(`${name}：CompPrefabInfo 数 == 组件数`, p.objs.filter((o) => o.__type__ === "cc.CompPrefabInfo").length === comps.length);
  const indegree = new Map();
  for (const o of p.objs) {
    for (const key of ["_prefab", "__prefab"]) {
      const ref = o?.[key];
      if (ref && typeof ref === "object" && "__id__" in ref) indegree.set(ref.__id__, (indegree.get(ref.__id__) ?? 0) + 1);
    }
  }
  const badHosts = p.objs.filter((o, i) => (o?.__type__ === "cc.PrefabInfo" || o?.__type__ === "cc.CompPrefabInfo") && !(o.__type__ === "cc.PrefabInfo" && o.instance) && indegree.get(i) !== 1);
  check(`${name}：每条 Info 恰好一个宿主`, badHosts.length === 0, `异常 ${badHosts.length} 条`);
  let dangling = 0;
  p.objs.forEach((o) => {
    if (!o) return;
    for (const value of Object.values(o)) {
      if (value && typeof value === "object" && "__id__" in value && !(value.__id__ >= 0 && value.__id__ < p.objs.length)) dangling += 1;
    }
  });
  check(`${name}：无 dangling 引用`, dangling === 0, `${dangling} 处`);
  const unhosted = p.objs.filter((o, i) => o && o.__type__ !== "cc.Node" && o.node && !(p.objs[o.node.__id__]?._components ?? []).some((r) => r.__id__ === i));
  check(`${name}：每个组件都被宿主节点引用`, unhosted.length === 0, `${unhosted.length} 个`);
  return { ...p, root, rootIdx };
};

try {
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");
  const navSource = read("assets/ui/components/hud/BottomNavButton.ts");
  const modifierSource = read("assets/ui/utils/input/ModifierKeys.ts");
  const slotSource = read("assets/ui/components/hud/ShortcutKeySlot.ts");
  const glassType = compressUuid(metaUuid("assets/ui/components/common/GlassPanel.ts.meta"));

  //#region A. BottomNavButton

  const nav = checkStructure("BottomNavButton", "BottomNavButton");
  const navPlate = nav.byName("NavPlate");
  const navIcon = nav.byName("NavIcon");
  const navLabel = nav.byName("Label");
  const navKey = nav.byName("ShortcutKey");
  check("BottomNavButton：底板 / 图标槽 / 名称 / 快捷键四件都在", Boolean(navPlate && navIcon && navLabel && navKey));
  check("BottomNavButton：底板是静态 Sprite（与左上角角色信息同款，非 GlassPanel）",
    Boolean(nav.compOf(navPlate, "cc.Sprite")) && !nav.compOf(navPlate, glassType));
  // SpriteSlot.prefab 默认 spriteFrame=null；不绑白图的 Sprite 不渲染 → 底板透明（本轮实测根因）
  const navPlateFrame = nav.compOf(navPlate, "cc.Sprite")?._spriteFrame?.__uuid__;
  check("BottomNavButton：底板绑 npc-solid 白图（无 frame 则 Sprite 不渲染）",
    typeof navPlateFrame === "string" && navPlateFrame.startsWith("3c6f7b8e-"), navPlateFrame || "无 frame");
  check("BottomNavButton：图标槽带 Graphics（矢量现画的落点）", Boolean(nav.compOf(navIcon, "cc.Graphics")));
  check("BottomNavButton：根 44×44（底栏一格）", nav.sizeOf(nav.root)?.width === 44 && nav.sizeOf(nav.root)?.height === 44);

  const navView = nav.compOf(nav.root, compressUuid(metaUuid("assets/ui/components/hud/BottomNavButtonView.ts.meta")));
  check("BottomNavButton：视图组件在根上", Boolean(navView));
  for (const [key, type] of [["plateNode", "cc.Node"], ["icon", "cc.Node"], ["labelNode", "cc.Node"], ["keyLabelNode", "cc.Node"]]) {
    const target = nav.objs[navView?.[key]?.__id__];
    check(`BottomNavButton：@property ${key} 已绑且类型正确`, Boolean(target) && target.__type__ === type, key);
  }

  //#endregion

  //#region A. ShortcutKeySlot

  const slot = checkStructure("ShortcutKeySlot", "ShortcutKeySlot");
  const slotPlate = slot.byName("SlotPlate");
  const slotIcon = slot.byName("SlotIcon");
  const slotEmpty = slot.byName("ShortcutEmpty");
  const slotKey = slot.byName("ShortcutKeyLabel");
  const slotCooldown = slot.byName("ShortcutCooldown");
  check("ShortcutKeySlot：底板 / 图标 / 空槽 / 按键名 / 冷却字五件都在", Boolean(slotPlate && slotIcon && slotEmpty && slotKey && slotCooldown));
  check("ShortcutKeySlot：底板是 GlassPanel 载体", Boolean(slot.compOf(slotPlate, glassType)));
  check("ShortcutKeySlot：图标是空 Sprite（运行时填帧）", Boolean(slot.compOf(slotIcon, "cc.Sprite")));
  check("ShortcutKeySlot：冷却字默认隐藏", slotCooldown?._active === false);
  check("ShortcutKeySlot：根 48×48（技能格）", slot.sizeOf(slot.root)?.width === 48 && slot.sizeOf(slot.root)?.height === 48);

  const slotView = slot.compOf(slot.root, compressUuid(metaUuid("assets/ui/components/hud/ShortcutKeySlotView.ts.meta")));
  check("ShortcutKeySlot：视图组件在根上", Boolean(slotView));
  for (const [key, type] of [["iconNode", "cc.Node"], ["emptyLabelNode", "cc.Node"], ["keyLabelNode", "cc.Node"], ["cooldownLabelNode", "cc.Node"]]) {
    const target = slot.objs[slotView?.[key]?.__id__];
    check(`ShortcutKeySlot：@property ${key} 已绑且类型正确`, Boolean(target) && target.__type__ === type, key);
  }

  //#endregion

  //#region B. BottomBar.prefab 填满（#1813：所见即所得，门面只传数据 / 绑事件）

  const bar = checkStructure("BottomBar", "BottomBar");
  const barView = bar.compOf(bar.root, compressUuid(metaUuid("assets/ui/components/hud/BottomBarView.ts.meta")));
  check("BottomBar：BottomBarView 组件在根上", Boolean(barView));
  const refLen = (key) => (Array.isArray(barView?.[key]) ? barView[key].length : 0);
  const refNode = (key) => bar.objs[barView?.[key]?.__id__];
  check("BottomBar：@property navButtons 引用 6 颗主按钮（#1839 稿删「抽奖」）", refLen("navButtons") === 6, `${refLen("navButtons")} 个`);
  check("BottomBar：@property settingsButton / expBar / hpOrb / mpOrb / autoFight / shortcutBar 全绑且是节点",
    ["settingsButton", "expBar", "hpOrb", "mpOrb", "autoFight", "shortcutBar"].every((k) => refNode(k)?.__type__ === "cc.Node"));
  check("BottomBar：@property shortcutSlots 引用 10 格快捷键（#1839 稿）", refLen("shortcutSlots") === 10, `${refLen("shortcutSlots")} 个`);
  check("BottomBar：@property growthEntries 引用 5 颗成长入口（#1839 稿 .nav-sub）", refLen("growthEntries") === 5, `${refLen("growthEntries")} 个`);

  for (const key of ["role", "bag", "skill", "group", "friend", "mall"]) {
    check(`BottomBar：嵌套实例 bottom_nav_${key} 在位`, Boolean(bar.byName(`bottom_nav_${key}`)));
  }
  check("BottomBar：抽奖按钮不回流（入口已挪小地图活动条，#1839 稿）", !bar.byName("bottom_nav_lottery"));
  check("BottomBar：独立设置按钮实例 bottom_nav_settings 在位", Boolean(bar.byName("bottom_nav_settings")));
  for (const label of ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"]) {
    check(`BottomBar：快捷键实例 shortcut_slot_${label} 在位`, Boolean(bar.byName(`shortcut_slot_${label}`)));
  }
  for (const name of ["RoleExpBar", "role_hporb", "role_mporb", "auto_fight_button", "growth_entry_title", "growth_entry_soul", "growth_entry_rebirth", "growth_entry_fashion", "growth_entry_noble"]) {
    check(`BottomBar：嵌套实例 ${name} 在位`, Boolean(bar.byName(name)));
  }
  // 文案烘进 prefab（所见即所得，真相源 = prefab 序列化；#1911 起运行时不再幂等覆写）——
  // hud 子件实例不被 expandInstances 展开（那只认 lib 目录），直接读盘上 override
  const rawBar = JSON.parse(read("assets/ui/prefabs/hud/BottomBar.prefab"));
  // stub 名解析（#1927）：编辑器保存会清 stub 的 `_name` 字段，名字只活在 `_name` override 里
  const stubNameOf = (srcObjs, stubObj) => {
    if (stubObj._name) return stubObj._name;
    const info = srcObjs[stubObj._prefab?.__id__];
    const inst = info?.instance && srcObjs[info.instance.__id__];
    for (const ref of inst?.propertyOverrides ?? []) {
      const ov = srcObjs[ref.__id__];
      if (ov?.propertyPath?.[0] === "_name") return ov.value;
    }
    return "";
  };
  const stubByName = (srcObjs, name) =>
    srcObjs.find((o) => o?.__type__ === "cc.Node" && o._prefab && stubNameOf(srcObjs, o) === name);
  const overrideStrings = (name) => {
    const node = stubByName(rawBar, name);
    const inst = node?._prefab && rawBar[node._prefab.__id__]?.instance && rawBar[rawBar[node._prefab.__id__].instance.__id__];
    return (inst?.propertyOverrides ?? []).map((r) => rawBar[r.__id__]).filter((ov) => ov?.propertyPath?.[0] === "_string").map((ov) => ov.value);
  };
  check("BottomBar：设置按钮文案「设置」烘进 prefab", overrideStrings("bottom_nav_settings").includes("设置"));
  check("BottomBar：血球小标题「生命」烘进 prefab", overrideStrings("role_hporb").includes("生命"));
  check("BottomBar：蓝球小标题「法力」烘进 prefab", overrideStrings("role_mporb").includes("法力"));
  // #1991：字母快捷键回归（角色 C / 背包 B / 技能 K / 组队 Z / 好友 F，#1949 的清空作废）；
  // 商城无字母（/ 键归 Game），字样烘进 prefab 且配置/生成器三处一致
  const navHotkeys = { role: "C", bag: "B", skill: "K", group: "Z", friend: "F", mall: "" };
  for (const [key, letter] of Object.entries(navHotkeys)) {
    const strings = overrideStrings(`bottom_nav_${key}`);
    check(`BottomBar：bottom_nav_${key} 快捷键字样「${letter || "无"}」烘进 prefab`,
      letter ? strings.includes(letter) && !strings.some((v) => /^[A-Z]$/.test(v ?? "") && v !== letter)
             : !strings.some((v) => /^[A-Z]$/.test(v ?? "")));
  }

  //#endregion

  //#region C. 接线（Game / 场景 / 门面）

  for (const gone of ["bottomNavButtonPrefab", "shortcutKeySlotPrefab", "growthEntryPrefab", "autoFightButtonPrefab", "roleExpBarPrefab", "roleOrbPrefab"]) {
    check(`Game：已删子件 @property ${gone} 不回流`, !new RegExp(`\\b${gone}: Prefab`).test(game));
  }
  check("Game：构造 BottomBar 传场景节点 + 两份聊天 prefab（#1829 实例住场景）",
    /new BottomBar\(role, this\.bottomBarNode!, this\.chatBoxPrefab!, this\.chatMessageRowPrefab\)/.test(game));
  check("Game.scene：孤儿 prefab 字段已清（与 Game.ts 的 @property 一一对应）",
    !/"(bottomNavButtonPrefab|shortcutKeySlotPrefab|growthEntryPrefab|autoFightButtonPrefab|roleExpBarPrefab|roleOrbPrefab|bottomBarPrefab)"/.test(gameScene));

  const barFacade = read("assets/ui/components/hud/BottomBar.ts");
  check("BottomBar 门面：场景里的 prefab 实例挂自己下面", /barNode\.setParent\(this\)/.test(barFacade));
  check("BottomBar 门面：按 BottomBarView 引用分发子件", /barNode\.getComponent\(BottomBarView\)/.test(barFacade) && /view\.isComplete\(\)/.test(barFacade));
  check("BottomBar 门面：缺件告警不半残打开", /console\.warn\("\[bottom-bar\] prefab 缺 BottomBarView/.test(barFacade));
  check("BottomBar 门面：不再改样式 / 自摆位（几何全在 prefab）",
    !/setContentSize|setPosition\(|addComponent\(Graphics\)|GameUiHelper\.create(VectorBar|RoundOrb|GlassPlate|Node|Label|Sprite)/.test(barFacade));

  check("BottomNavButton：外观取自传入的 prefab 实例节点", /node\.getComponent\(BottomNavButtonView\)/.test(navSource));
  check("BottomNavButton：缺件告警、不再退回样式工厂", /console\.warn\("\[bottom-nav\] 实例缺 BottomNavButtonView/.test(navSource) && !/applyBottomNavBarButtonStyle|instantiate\(/.test(navSource));
  check("BottomNavButton：图标按入口 key 现画", /navIconOf\(this\.config\.key\)/.test(navSource));
  // 导航按钮底板改成静态 Sprite（与左上角角色信息同款）：GlassPanel 是 Graphics 绘制，
  // native 首帧绘制会丢、repaint 兜底也不可靠（用户多轮打包验证底板仍透明）→ 换成静态
  // Sprite 所见即所得。锁「不再依赖 GlassPanel/repaint」这条行为，不锁配色（外观归 prefab）。
  const navViewSrc = read("assets/ui/components/hud/BottomNavButtonView.ts");
  const autoFightViewSrc = read("assets/ui/components/hud/AutoFightButtonView.ts");
  check("BottomNavButtonView：底板走静态 Sprite（getComponent(Sprite)，非 GlassPanel）",
    /getComponent\(Sprite\)/.test(navViewSrc) && !/getComponent\(GlassPanel\)/.test(navViewSrc));
  check("BottomNavButtonView：onLoad 不再 repaint 底板（静态 Sprite 无需重绘）",
    !/this\.plate\?\.repaint\(\)/.test(navViewSrc));
  check("AutoFightButtonView：挂机仍由 setEnabled 的 repaint 兜底（基准未回退）",
    /setEnabled\(enabled: boolean\)[\s\S]*?plate\.repaint\(\)/.test(autoFightViewSrc));
  check("BottomNavButton：点击拦截登记在实例节点", /blockClickThrough\(node\)/.test(navSource));
  // #1991：字母快捷键回归底栏（M/Tab/// 仍归 Game，Alt+Z 归 Game 的挂机组合键）
  const navConfig = read("assets/configs/bottomNav.ts");
  const navGen = read("tools/gen-bottom-bar-prefab.cjs");
  const navHotkeyRows = [
    ['key: "role"', 'shortcutKey: "C"'],
    ['key: "bag"', 'shortcutKey: "B"'],
    ['key: "skill"', 'shortcutKey: "K"'],
    ['key: "group"', 'shortcutKey: "Z"'],
    ['key: "friend"', 'shortcutKey: "F"'],
    ['key: "mall"', 'shortcutKey: ""'],
  ];
  check("底栏配置五颗字母快捷键齐全（商城无字母）",
    navHotkeyRows.every(([key, hotkey]) => navConfig.includes(`${key}, label:`) && new RegExp(`${key.replace(/[.()]/g, "\\$&")}[^\n]*${hotkey.replace(/[()[\]]/g, "\\$&")}`).test(navConfig)));
  check("底栏生成器同步烘五颗字母快捷键",
    /role.*shortcutKey:\s*"C"[\s\S]*?bag.*shortcutKey:\s*"B"[\s\S]*?skill.*shortcutKey:\s*"K"[\s\S]*?group.*shortcutKey:\s*"Z"[\s\S]*?friend.*shortcutKey:\s*"F"/.test(navGen));
  check("BottomNavButton.navKeyCode 解析单个大写字母键",
    /if \(\/\^\[A-Z\]\$\/\.test\(name\)\) return name\.charCodeAt\(0\);/.test(navSource));
  // #2038：Alt 让路收窄到 Alt+Z 一组 —— 早先「Alt 按住就吞掉所有字母键」，
  // 而 Alt 状态会因丢掉 KEY_UP 永久停在「按着」，整排 C/B/K/Z/F 一起静默失效
  check("BottomNavButton：Alt 让路只对 Z 生效（不再一票否决所有字母键）",
    /const keyCode = navKeyCode\(this\.config\.shortcutKey\);/.test(navSource)
      && /if \(keyCode === KeyCode\.KEY_Z && isAltPressed\(\)\) return;/.test(navSource)
      && !/if \(isAltPressed\(\)\) return;/.test(navSource));
  check("Game：Alt+Z 走 AutoBattle 挂机开关",
    /event\.keyCode === KeyCode\.KEY_Z && isAltPressed\(\)/.test(game) && /AutoBattle\.setHangEnabled\(!AutoBattle\.isHangEnabled\(\)\)/.test(game));
  check("ModifierKeys：Alt 状态追踪 + 超窗自愈（丢 KEY_UP 后不再永久「按着」）",
    /if \(event\.keyCode === KeyCode\.ALT_LEFT\) \{/.test(modifierSource)
      && /altDownAt = altPressed \? Date\.now\(\) : 0;/.test(modifierSource)
      && /export function isAltPressed\(\): boolean/.test(modifierSource)
      && /inputTimings\.altStaleMs/.test(modifierSource));
  // 反证：让路退回「一票否决」形态（#2038 的线上根因）→ 守点应拦
  const revertedAltGuard = navSource.replace(
    "if (keyCode === KeyCode.KEY_Z && isAltPressed()) return;",
    "if (isAltPressed()) return;",
  );
  check("反证：Alt 让路退回一票否决会被拦",
    revertedAltGuard !== navSource && /if \(isAltPressed\(\)\) return;/.test(revertedAltGuard));
  // 反证：字母解析回潮成只认 Enter（#1949 旧形态）→ 守点应拦
  const revertedNav = navSource.replace(
    "if (/^[A-Z]$/.test(name)) return name.charCodeAt(0);",
    "",
  );
  check("反证：navKeyCode 退回只认 Enter 会被拦",
    !/if \(\/\^\[A-Z\]\$\/\.test\(name\)\) return name\.charCodeAt\(0\);/.test(revertedNav));

  check("ShortcutKeySlot：外观取自传入的 prefab 实例节点", /node\.getComponent\(ShortcutKeySlotView\)/.test(slotSource));
  check("ShortcutKeySlot：缺件告警、不再退回样式工厂", /console\.warn\("\[shortcut-slot\] 实例缺 ShortcutKeySlotView/.test(slotSource) && !/applyShortcutKeyStyle|instantiate\(/.test(slotSource));
  // #1911：按键名烘进 prefab（真相源 = 序列化值），运行时不再构造期覆写 —— 反向守点
  check("ShortcutKeySlot：按键名烘 prefab，运行时不覆写", !/setKeyLabel\(/.test(slotSource));
  check("ShortcutKeySlot：点击拦截登记在实例节点", /blockClickThrough\(node\)/.test(slotSource));

  //#endregion

  //#region D. 多段 localID 形态（#1925 第一段 + #1927 第二段）

  // 引擎 targetMap 语义：嵌套实例占位节点按 [PrefabInstance.fileId] 开子图，子图里登记的是
  // **嵌套资产内部的对象**（按资产内 fileId）。所以文字 override 必须是
  // `[PrefabInstance.fileId, 嵌套资产里 cc.Label 组件的 compPrefab fileId]`：
  // - #1925 之前的错法：第一段用实例根 fileId → 逐段下标取空；
  // - #1927 之前的错法：第二段用占位节点在宿主里的 PrefabInfo.fileId（= TextLabel 资产根
  //   节点）→ 下标到节点上，节点没有 `_string` 属性 → 仍整条静默跳过（全变「角色」/「称号」）。
  // 守点 = 逐条 override 跨文件核对两段身份，第二段必须精确等于 TextLabel 的 Label 组件 id。
  const assetIds = (rel) => {
    const objs = JSON.parse(read(rel));
    return {
      inst: new Set(objs.filter((o) => o?.__type__ === "cc.PrefabInstance" && o.fileId).map((o) => o.fileId)),
      info: new Set(objs.filter((o) => o?.__type__ === "cc.PrefabInfo" && o.fileId).map((o) => o.fileId)),
    };
  };
  const TARGET_ASSETS = {
    bottom_nav: assetIds("assets/ui/prefabs/hud/BottomNavButton.prefab"),
    growth_entry: assetIds("assets/ui/prefabs/hud/GrowthEntryButton.prefab"),
    shortcut_slot: assetIds("assets/ui/prefabs/hud/ShortcutKeySlot.prefab"),
    orb: assetIds("assets/ui/prefabs/hud/RoleOrb.prefab"),
  };
  // 嵌套 TextLabel 资产里 cc.Label 组件自己的 compPrefab fileId（第二段的唯一合法值）
  const textLabelObjs = JSON.parse(read("assets/ui/prefabs/lib/TextLabel.prefab"));
  const labelCompInfo = textLabelObjs.find((o) => o?.__type__ === "cc.Label");
  const LABEL_COMP_ID = textLabelObjs[labelCompInfo.__prefab.__id__]?.fileId;
  check("TextLabel.prefab：cc.Label 组件带 compPrefab fileId（#1927 判据前提）", typeof LABEL_COMP_ID === "string" && LABEL_COMP_ID.length > 0);
  // TextLabel 资产根节点 fileId（旧错法第二段用的就是它 —— 对占位节点来说 PrefabInfo.fileId = 资产根 fileId）
  const textLabelRootInfo = textLabelObjs.find((o) => o?.__type__ === "cc.PrefabInfo" && o.fileId && o.root);
  const TEXT_ROOT_ID = textLabelRootInfo.fileId;
  check("判据前提：Label 组件 id ≠ TextLabel 根节点 id", LABEL_COMP_ID !== TEXT_ROOT_ID);
  // 归属判定：stub 节点名前缀 → 目标 prefab（名字由生成器登记，稳定）
  const targetOfStub = (stubName) =>
    stubName.startsWith("bottom_nav_") ? "bottom_nav"
    : stubName.startsWith("growth_entry_") ? "growth_entry"
    : stubName.startsWith("shortcut_slot_") ? "shortcut_slot"
    : stubName.startsWith("role_") && stubName.includes("orb") ? "orb" : null;
  /** 多段 localID 逐条核对：第一段 ∈ 目标资产的 PrefabInstance.fileId 集，第二段 = Label 组件 id */
  const multiSegBad = (srcObjs) => {
    const bad = [];
    for (const obj of srcObjs) {
      if (obj?.__type__ !== "cc.PrefabInstance") continue;
      // 找到挂这条实例的占位节点（PrefabInfo.instance 指回它）
      const stubObj = srcObjs.find((o) => {
        if (o?.__type__ !== "cc.Node" || !o._prefab) return false;
        const info = srcObjs[o._prefab.__id__];
        return info?.instance && srcObjs[info.instance.__id__] === obj;
      });
      const targetKey = targetOfStub(stubObj ? stubNameOf(srcObjs, stubObj) : "");
      if (!targetKey) continue;
      for (const ref of obj.propertyOverrides ?? []) {
        const ov = srcObjs[ref.__id__];
        const lid = srcObjs[ov?.targetInfo?.__id__]?.localID;
        if (Array.isArray(lid) && lid.length > 1) {
          const ids = TARGET_ASSETS[targetKey];
          if (!ids.inst.has(lid[0]) || lid[1] !== LABEL_COMP_ID) bad.push([stubNameOf(srcObjs, stubObj), lid, ov.propertyPath]);
        }
      }
    }
    return bad;
  };
  check("BottomBar：多段 localID 全部 [PrefabInstance.fileId, Label组件fileId] 形态（#1925/#1927）", multiSegBad(rawBar).length === 0, JSON.stringify(multiSegBad(rawBar)));
  const navLabels = ["bottom_nav_role", "bottom_nav_bag", "bottom_nav_skill", "bottom_nav_group", "bottom_nav_friend", "bottom_nav_mall"].map((n) => overrideStrings(n).find((v) => v.length > 1));
  check("BottomBar：6 颗主按钮文案互不相同（不再全显资产默认）", new Set(navLabels).size === 6, navLabels.join("/"));
  const growthLabels = ["growth_entry_title", "growth_entry_soul", "growth_entry_rebirth", "growth_entry_fashion", "growth_entry_noble"].map((n) => overrideStrings(n).find((v) => v.length > 1));
  check("BottomBar：5 颗成长入口文案互不相同", new Set(growthLabels).size === 5, growthLabels.join("/"));
  // 反证一：第二段改回旧错法（TextLabel 资产根节点 fileId）—— #1927 修的就是这个，必须红
  const brokenSecondSeg = JSON.parse(JSON.stringify(rawBar));
  for (const obj of brokenSecondSeg) {
    if (obj?.__type__ !== "cc.PrefabInstance") continue;
    for (const ref of obj.propertyOverrides ?? []) {
      const ti = brokenSecondSeg[brokenSecondSeg[ref.__id__]?.targetInfo?.__id__];
      if (Array.isArray(ti?.localID) && ti.localID.length > 1) ti.localID = [ti.localID[0], TEXT_ROOT_ID];
    }
  }
  check("反证：第二段改回「TextLabel 根节点 fileId」旧错法后守点必须红", multiSegBad(brokenSecondSeg).length > 0);
  // 反证二：第一段改回 #1925 之前的错法（实例根 fileId 打头），守点必须红
  const brokenForm = JSON.parse(JSON.stringify(rawBar));
  {
    const stubObj = stubByName(brokenForm, "bottom_nav_role");
    const rootInfo = brokenForm[stubObj._prefab.__id__];
    for (const ref of brokenForm[rootInfo.instance.__id__].propertyOverrides ?? []) {
      const ti = brokenForm[brokenForm[ref.__id__].targetInfo.__id__];
      if (Array.isArray(ti.localID) && ti.localID.length > 1) ti.localID = [rootInfo.fileId, ti.localID[1]];
    }
  }
  check("反证：文字 override 改回「实例根 fileId 打头」旧错法后守点必须红", multiSegBad(brokenForm).length > 0);

  //#endregion
} catch (error) {
  failures += 1;
  console.log(`  [!!] 单测自身异常：${error.message}`);
}

if (failures > 0) {
  console.log(`\n❌ HUD 底栏 prefab：${failures} 条失败`);
  process.exitCode = 1;
} else {
  console.log("\n✅ HUD 底栏 prefab：全部通过");
}
