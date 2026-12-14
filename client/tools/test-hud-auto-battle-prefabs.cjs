#!/usr/bin/env node
/**
 * HUD 自动挂机 / 自动寻路一组 prefab 化单测（#1632 批 1）
 *
 * A. 三份 prefab 的结构：根节点排第一 / `cc.Prefab.data` 与所有 `PrefabInfo.root` 指向真实根 /
 *    每条 Info 恰好一个宿主 / 无 dangling / 契约节点在位 / 组件 @property 全部指向正确类型
 * B. 接线：Game 三个 @property + start 三处注入 + import；Game.scene 三个 uuid == prefab meta；
 *    控制器都「prefab 优先、缺件 console.warn 后退回旧路径」
 * C. 静态外观确实进了 prefab：挂机按钮的底板 / 图标都是静态 Sprite（帧烘在 prefab），
 *    它的开关状态**只由文字体现**（挂机中 / 挂机）；状态提示的底板 / 光晕 / 状态点仍是
 *    GlassPanel / FillCircle 载体（不是空节点 —— Graphics 现画的东西不进 prefab，#1572）
 *
 * 说明：**不锁**精确像素与配色值（外观归 prefab），只锁结构与绑定。
 *
 * 用法：node client/tools/test-hud-auto-battle-prefabs.cjs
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
  // #1795：底板/光晕/状态点/图标都改成 lib 实例，占位节点没有组件/几何。
  // 展开成运行时视图后，按名读组件与尺寸的断言照旧成立。
  const objs = expandInstances(flattenText(read(`assets/ui/prefabs/hud/${file}.prefab`)));
  const nodes = objs.filter((o) => o.__type__ === "cc.Node");
  const byName = (n) => nodes.find((x) => x._name === n);
  const compsOf = (node) => (node?._components ?? []).map((r) => objs[r.__id__]).filter(Boolean);
  const compOf = (node, type) => compsOf(node).find((c) => c.__type__ === type);
  const childOf = (node, name) => (node?._children ?? []).map((r) => objs[r.__id__]).find((x) => x?._name === name);
  const sizeOf = (node) => {
    const ut = compOf(node, "cc.UITransform");
    return ut ? { width: ut._contentSize.width, height: ut._contentSize.height } : null;
  };
  return { objs, nodes, byName, compsOf, compOf, childOf, sizeOf };
};

/** 三份 prefab 的结构体检（每条都是「坏了就整份打不开」的硬伤） */
const checkStructure = (name, file, scriptRel) => {
  const p = loadPrefab(file);
  const root = p.nodes[0];
  const rootIdx = p.objs.indexOf(root);
  check(`${name}：根节点排第一个 cc.Node`, Boolean(root) && root._parent === null);
  check(`${name}：Prefab.data 指向根`, p.objs[0]?.data?.__id__ === rootIdx, `data=${p.objs[0]?.data?.__id__} root=${rootIdx}`);
  const infos = p.objs.filter((o) => o.__type__ === "cc.PrefabInfo");
  check(`${name}：每条 PrefabInfo.root 都指向根`, infos.filter((info) => !info.instance).every((info) => info.root.__id__ === rootIdx));
  check(`${name}：PrefabInfo 数 == 节点数`, infos.length === p.nodes.length, `${infos.length} vs ${p.nodes.length}`);
  // 展开出来的运行时组件（带 __instanceOf）不是盘上真实组件，不参与 CompPrefabInfo 配对
  const comps = p.objs.filter((o) => o && !o.__textInstanceOf && !o.__instanceOf && !["cc.Prefab", "cc.Node", "cc.PrefabInfo", "cc.CompPrefabInfo", "cc.PrefabInstance"].includes(o.__type__) && !["cc.TargetInfo", "CCPropertyOverrideInfo"].includes(o.__type__));
  const cinfos = p.objs.filter((o) => o.__type__ === "cc.CompPrefabInfo");
  check(`${name}：CompPrefabInfo 数 == 组件数`, cinfos.length === comps.length, `${cinfos.length} vs ${comps.length}`);
  // 宿主唯一：每条 Info 只被一个对象引用
  const indegree = new Map();
  for (const o of p.objs) {
    for (const key of ["_prefab", "__prefab"]) {
      const ref = o?.[key];
      if (ref && typeof ref === "object" && "__id__" in ref) indegree.set(ref.__id__, (indegree.get(ref.__id__) ?? 0) + 1);
    }
  }
  const badHosts = p.objs.filter((o, i) => (o?.__type__ === "cc.PrefabInfo" || o?.__type__ === "cc.CompPrefabInfo") && !(o.__type__ === "cc.PrefabInfo" && o.instance) && indegree.get(i) !== 1);
  check(`${name}：每条 Info 恰好一个宿主`, badHosts.length === 0, `异常 ${badHosts.length} 条`);
  // dangling
  let dangling = 0;
  p.objs.forEach((o) => {
    if (!o) return;
    for (const [key, value] of Object.entries(o)) {
      if (value && typeof value === "object" && "__id__" in value && !(value.__id__ >= 0 && value.__id__ < p.objs.length)) dangling += 1;
    }
  });
  check(`${name}：无 dangling 引用`, dangling === 0, `${dangling} 处`);
  // 组件宿主引用
  const unhosted = p.objs.filter((o, i) => o && o.__type__ !== "cc.Node" && o.node && !(p.objs[o.node.__id__]?._components ?? []).some((r) => r.__id__ === i));
  check(`${name}：每个组件都被宿主节点引用`, unhosted.length === 0, `${unhosted.length} 个`);

  if (scriptRel) {
    const type = compressUuid(metaUuid(scriptRel));
    check(`${name}：根的脚本组件类型 == 脚本 meta 的压缩 uuid`, Boolean(p.compOf(root, type)));
  }
  return { ...p, root, rootIdx };
};

try {
  const game = read("assets/ui/Game.ts");
  const gameScene = read("assets/scenes/Game.scene");
  const autoFightSource = read("assets/ui/components/hud/AutoFightButton.ts");
  const tipsSource = read("assets/ui/core/AutoBattleTips.ts");
  const routeSource = read("assets/ui/core/RouteIndicator.ts");

  const glassType = compressUuid(metaUuid("assets/ui/components/common/GlassPanel.ts.meta"));
  const circleType = compressUuid(metaUuid("assets/ui/components/common/FillCircle.ts.meta"));

  //#region A. AutoFightButton

  const fight = checkStructure("AutoFightButton", "AutoFightButton", "assets/ui/components/hud/AutoFightButtonView.ts.meta");
  const fightRootSprite = fight.compOf(fight.root, "cc.Sprite");
  const fightIcon = fight.byName("AutoFightIcon");
  const fightLabel = fight.byName("Label");
  check("AutoFightButton：底板 / 图标槽 / 文字三件都在", Boolean(fightRootSprite && fightIcon && fightLabel));
  check("AutoFightButton：底板是根上的静态 Sprite（帧烘在 prefab，不靠代码画）", Boolean(fightRootSprite?._spriteFrame?.__uuid__));
  const fightIconSprite = fight.compOf(fightIcon, "cc.Sprite");
  check("AutoFightButton：图标槽是静态 Sprite（帧烘在 prefab，运行时不绘制）", Boolean(fightIconSprite) && Boolean(fightIconSprite._spriteFrame?.__uuid__));
  check("AutoFightButton：文字默认「挂机」", fight.compOf(fightLabel, "cc.Label")?._string === "挂机");

  const fightView = fight.compOf(fight.root, compressUuid(metaUuid("assets/ui/components/hud/AutoFightButtonView.ts.meta")));
  check("AutoFightButton：视图组件在根上", Boolean(fightView));
  const viewProp = (key, expectType) => {
    const ref = fightView?.[key]?.__id__;
    const target = fight.objs[ref];
    check(`AutoFightButton：@property ${key} 已绑且类型正确`, Boolean(target) && (expectType === "cc.Node" ? target.__type__ === "cc.Node" : target.__type__ === expectType), key);
  };
  viewProp("labelNode", "cc.Node");

  // 用户口径（2026-12-13）：状态只由文字体现 —— 边框 / 外圈 / 图标换色那套必须真的下线，
  // 否则「多显示效果」会从别处偷偷长回来
  const fightViewSource = read("assets/ui/components/hud/AutoFightButtonView.ts");
  check(
    "AutoFightButtonView：开关只切文案（挂机中 / 挂机，文案走 texts）",
    /this\.label\.string = enabled \? getText\("auto_fight_button_on"\) : getText\("auto_fight_button_idle"\)/.test(fightViewSource),
  );
  check(
    "AutoFightButtonView：边框 / 外圈 / 换色效果已下线",
    !/\.border\s*=|repaint\(|ring!?\.active|\.color\s*=/.test(fightViewSource),
  );

  //#endregion

  //#region A. AutoBattleTip

  const tip = checkStructure("AutoBattleTip", "AutoBattleTip", "assets/ui/components/hud/AutoBattleTipView.ts.meta");
  const tipPlate = tip.byName("TipPlate");
  const tipGlow = tip.byName("TipDotGlow");
  const tipDot = tip.byName("TipDot");
  const tipLabel = tip.byName("Label");
  check("AutoBattleTip：底板 / 光晕 / 状态点 / 文字四件都在", Boolean(tipPlate && tipGlow && tipDot && tipLabel));
  check("AutoBattleTip：底板是 GlassPanel 载体", Boolean(tip.compOf(tipPlate, glassType)));
  check("AutoBattleTip：光晕与状态点都是 FillCircle 载体", Boolean(tip.compOf(tipGlow, circleType) && tip.compOf(tipDot, circleType)));
  const tipSize = tip.sizeOf(tip.root);
  check("AutoBattleTip：胶囊 140×30", tipSize?.width === 140 && tipSize?.height === 30);
  check("AutoBattleTip：状态点比光晕小", (tip.sizeOf(tipDot)?.width ?? 0) < (tip.sizeOf(tipGlow)?.width ?? 0));
  check("AutoBattleTip：状态点与光晕同心（同一 x）", tipDot?._lpos.x === tipGlow?._lpos.x && tipDot?._lpos.y === tipGlow?._lpos.y);

  const tipView = tip.compOf(tip.root, compressUuid(metaUuid("assets/ui/components/hud/AutoBattleTipView.ts.meta")));
  check("AutoBattleTip：视图组件在根上", Boolean(tipView));
  const tipProp = (key, expectType) => {
    const target = tip.objs[tipView?.[key]?.__id__];
    check(`AutoBattleTip：@property ${key} 已绑且类型正确`, Boolean(target) && target.__type__ === expectType, key);
  };
  tipProp("plateNode", "cc.Node");
  tipProp("dotGlowNode", "cc.Node");
  tipProp("dotNode", "cc.Node");
  tipProp("labelNode", "cc.Node");

  //#endregion

  //#region A. RouteLine

  const route = checkStructure("RouteLine", "RouteLine");
  check("RouteLine：根上带 Graphics（绘制载体）", Boolean(route.compOf(route.root, "cc.Graphics")));
  check("RouteLine：只有根一个节点（点线不进 prefab）", route.nodes.length === 1, `${route.nodes.length} 个节点`);

  //#endregion

  //#region B. 接线（Game / 场景 / 控制器）

  check("Game：已删子件 @property autoFightButtonPrefab 不回流（外观进 BottomBar.prefab，#1813）",
    !/\bautoFightButtonPrefab: Prefab/.test(game));
  check("Game：start 注入 AutoBattleTips", /AutoBattleTips\.setPrefab\(this\.autoBattleTipPrefab\)/.test(game));
  check("Game：start 注入 RouteIndicator", /RouteIndicator\.setPrefab\(this\.routeLinePrefab\)/.test(game));
  check("Game：import AutoBattleTips", /import AutoBattleTips from/.test(game));

  const sceneUuidOf = (field) => {
    const m = new RegExp(`"${field}": \\{\\s*\\n\\s*"__uuid__": "([^"]+)",\\s*\\n\\s*"__expectedType__": "cc\\.Prefab"`).exec(gameScene);
    return m?.[1] ?? null;
  };
  const pairs = [
    ["autoBattleTipPrefab", "AutoBattleTip.prefab.meta"],
    ["routeLinePrefab", "RouteLine.prefab.meta"],
  ];
  for (const [field, meta] of pairs) {
    const bound = sceneUuidOf(field);
    const metaId = metaUuid(`assets/ui/prefabs/hud/${meta}`);
    check(`Game.scene：${field} 绑定的是 ${meta}`, bound === metaId, `scene=${bound} meta=${metaId}`);
  }
  check("Game.scene：孤儿字段 autoFightButtonPrefab 已清", !/"autoFightButtonPrefab"/.test(gameScene));

  // 控制器：外观取自 BottomBar.prefab 的嵌套实例，只传数据 / 绑事件（#1813）
  check("AutoFightButton：外观取自传入的 prefab 实例节点", /node\.getComponent\(AutoFightButtonView\)/.test(autoFightSource));
  check("AutoFightButton：缺件告警、不再退回样式工厂", /console\.warn\("\[auto-fight\] 实例缺 AutoFightButtonView/.test(autoFightSource) && !/applyAutoFightButtonStyle|instantiate\(/.test(autoFightSource));
  check("AutoFightButton：状态刷新走 view.setEnabled", /view\?\.setEnabled\(enabled\)/.test(autoFightSource));
  check("AutoFightButton：点击拦截登记在实例节点", /blockClickThrough\(node\)/.test(autoFightSource));

  check("AutoBattleTips：走 prefab 实例化", /instantiate\(prefab\)/.test(tipsSource));
  check("AutoBattleTips：缺件告警并退回 createAutoBattleTip", /console\.warn\("\[auto-battle-tips\][\s\S]{0,200}createAutoBattleTip/.test(tipsSource));
  check("AutoBattleTips：文字 / 强调色在调用处给", /view\.setText\(text\)/.test(tipsSource) && /view\.setAccent\(accent\)/.test(tipsSource));

  check("RouteIndicator：走 prefab 实例化", /instantiate\(this\.prefab!\)/.test(routeSource));
  check("RouteIndicator：缺注入退回旧节点工厂", /GameUiHelper\.createRouteLineLayer\(map\)/.test(routeSource));
  check("RouteIndicator：prefab 节点也对齐地图图层", /LayerManager\.setNodeToLayer\(node, map\.layer\)/.test(routeSource));

  //#endregion
} catch (error) {
  failures += 1;
  console.log(`  [!!] 单测自身异常：${error.message}`);
}

if (failures > 0) {
  console.log(`\n❌ HUD 自动挂机/寻路 prefab：${failures} 条失败`);
  process.exitCode = 1;
} else {
  console.log("\n✅ HUD 自动挂机/寻路 prefab：全部通过");
}
