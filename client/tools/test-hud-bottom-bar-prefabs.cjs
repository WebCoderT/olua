#!/usr/bin/env node
/**
 * HUD 底栏固定件 prefab 化单测（#1632 批 2）
 *
 * A. 两份 prefab 的结构：根排第一 / data 与 PrefabInfo.root 指向真实根 / 每条 Info 恰好一个宿主 /
 *    无 dangling / 契约节点在位 / 组件 @property 全绑且类型正确
 * B. 接线：Game 两个 @property + start 两处注入 + import；Game.scene 两个 uuid == prefab meta；
 *    两个门面都「prefab 优先、缺件 console.warn 后退回旧样式工厂」，点击拦截两条路都登记
 * C. 载体检查：底板是 GlassPanel、图标槽有 Graphics / 空 Sprite（Graphics 现画与 Sprite 填帧的落点）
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
  const slotSource = read("assets/ui/components/hud/ShortcutKeySlot.ts");
  const glassType = compressUuid(metaUuid("assets/ui/components/common/GlassPanel.ts.meta"));

  //#region A. BottomNavButton

  const nav = checkStructure("BottomNavButton", "BottomNavButton");
  const navPlate = nav.byName("NavPlate");
  const navIcon = nav.byName("NavIcon");
  const navLabel = nav.byName("Label");
  const navKey = nav.byName("ShortcutKey");
  check("BottomNavButton：底板 / 图标槽 / 名称 / 快捷键四件都在", Boolean(navPlate && navIcon && navLabel && navKey));
  check("BottomNavButton：底板是 GlassPanel 载体", Boolean(nav.compOf(navPlate, glassType)));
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

  //#region B. 接线

  for (const field of ["bottomNavButtonPrefab", "shortcutKeySlotPrefab"]) {
    check(`Game：声明 @property ${field}`, new RegExp(`@property\\(\\{ type: Prefab \\}\\)\\s*\\n\\s*${field}: Prefab \\| null`).test(game));
  }
  check("Game：start 注入 BottomNavButton", /BottomNavButton\.setPrefab\(this\.bottomNavButtonPrefab\)/.test(game));
  check("Game：start 注入 ShortcutKeySlot", /ShortcutKeySlot\.setPrefab\(this\.shortcutKeySlotPrefab\)/.test(game));
  check("Game：import BottomNavButton / ShortcutKeySlot", /import BottomNavButton from/.test(game) && /import ShortcutKeySlot from/.test(game));

  const sceneUuidOf = (field) => {
    const m = new RegExp(`"${field}": \\{\\s*\\n\\s*"__uuid__": "([^"]+)",\\s*\\n\\s*"__expectedType__": "cc\\.Prefab"`).exec(gameScene);
    return m?.[1] ?? null;
  };
  for (const [field, meta] of [["bottomNavButtonPrefab", "BottomNavButton.prefab.meta"], ["shortcutKeySlotPrefab", "ShortcutKeySlot.prefab.meta"]]) {
    const bound = sceneUuidOf(field);
    const metaId = metaUuid(`assets/ui/prefabs/hud/${meta}`);
    check(`Game.scene：${field} 绑定的是 ${meta}`, bound === metaId, `scene=${bound} meta=${metaId}`);
  }

  check("BottomNavButton：走 prefab 实例化", /instantiate\(prefab\)/.test(navSource));
  check("BottomNavButton：缺件告警并退回旧样式工厂", /console\.warn\("\[bottom-nav\][\s\S]{0,300}applyBottomNavBarButtonStyle/.test(navSource));
  check("BottomNavButton：图标按入口 key 现画", /navIconOf\(this\.config\.key\)/.test(navSource));
  check("BottomNavButton：点击拦截在 prefab 路径也登记", /blockClickThrough\(this\)/.test(navSource));

  check("ShortcutKeySlot：走 prefab 实例化", /instantiate\(prefab\)/.test(slotSource));
  check("ShortcutKeySlot：缺件告警并退回旧样式工厂", /console\.warn\("\[shortcut-slot\][\s\S]{0,300}applyShortcutKeyStyle/.test(slotSource));
  check("ShortcutKeySlot：按键名在调用处给", /view\.setKeyLabel\(label\)/.test(slotSource));
  check("ShortcutKeySlot：点击拦截在 prefab 路径也登记", /blockClickThrough\(this\)/.test(slotSource));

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
