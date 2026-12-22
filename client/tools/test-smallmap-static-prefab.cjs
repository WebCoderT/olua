#!/usr/bin/env node
/**
 * 小地图静态件只读 prefab 的逻辑守点（#2264）
 *
 * 只校验源码行为与 prefab 结构接线，不读素材 / 外观资源：
 * 根 UITransform / 视口 Mask / 路线层 / 点位层 Graphics 全烘进 SmallMap.prefab
 * （Game.scene 的实例），SmallMap 组件只读引用、缺件 fail-fast，不再 addComponent 补静态件、
 * 不再从 mapNode 复制根尺寸/位置、不再走旧工厂降级。底图 / 网格两层已由用户从 prefab 删除，
 * 对应路径表项、渲染逻辑与本守点断言一并移除（删掉即不要，不加回）。
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8").replace(/\r\n/g, "\n");
/** 守点基于剥注释后的源码，避免历史说明里的旧写法命中误报 */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

try {
  const hud = code(read("assets/ui/components/hud/SmallMap.ts"));
  const game = code(read("assets/ui/Game.ts"));
  const hudCfg = code(read("assets/configs/hud.ts"));
  const prefab = JSON.parse(read("assets/ui/prefabs/hud/SmallMap.prefab"));

  // 1. 运行时零补静态件 / 零旧工厂 / 零根尺寸位置复制
  check(!/addComponent\((UITransform|Mask|UIOpacity|Graphics|Sprite|Label|Button|Layout)/.test(hud), "SmallMap 不 addComponent 引擎 UI 组件");
  check(!/createSmallMapMapView|createSmallMapMapImage|createSmallMapGrid|createSmallMapRouteLayer|createSmallMapDotLayer/.test(hud), "SmallMap 不再走旧工厂兜底");
  check(!/FALLBACK_CONTENT|MAP_VIEW/.test(hud), "SmallMap 删掉兜底尺寸 / 内联样式常量");
  check(!/getComponent\(UITransform\)!\.contentSize|setPosition\(mapNode\.position/.test(hud), "SmallMap 不再从 mapNode 复制根尺寸/位置");
  check(!/extends Node/.test(hud) && /extends Component/.test(hud), "SmallMap 改为 extends Component（挂 prefab 根）");
  check(/@ccclass\("SmallMap"\)/.test(hud), "SmallMap 带 @ccclass 装饰器");
  check(!/\bupdate\(\)\s*\{/.test(hud) && /\btick\(\)\s*\{/.test(hud), "update 改名 tick，避免 Component 被双驱动");
  check(/\.bind\(this\.roleDisplay\)/.test(game) && /this\.smallMapNode\.addComponent\(SmallMap\)/.test(game), "Game 组合根 addComponent + bind 接线");
  check(/this\.smallMap\?\.tick\(\)/.test(game) && !/this\.smallMap\?\.update\(\)/.test(game), "Game 每帧驱动改调 tick");

  // 2. 静态件只读引用 + 缺件 fail-fast
  check(/throw new Error\(`\[small-map\] prefab 缺节点/.test(hud), "prefab 缺节点直接抛错");
  check(/throw new Error\(`\[small-map\] 节点缺 \$\{name\} 组件/.test(hud), "节点缺静态组件直接抛错");
  check(/requireComponent\(paths\.view, Mask, "Mask"\)/.test(hud), "视口 Mask 只读引用");
  check(/requireComponent\(paths\.route, Graphics, "Graphics"\)/.test(hud) && /requireComponent\(paths\.dots, Graphics, "Graphics"\)/.test(hud), "路线 / 点位 Graphics 只读引用");
  check(!/paths\.image|paths\.grid|mapImage|updateMapImage|applyMapBase/.test(hud), "底图 / 网格层代码已随 prefab 删除一并移除");

  // 3. 保留的动态逻辑（数据驱动，不是静态外观）
  check(/(?:GameUiHelper\.)?drawRouteLine\(/.test(hud) && /(?:GameUiHelper\.)?drawSmallMapDots\(/.test(hud) && /(?:GameUiHelper\.)?clearRouteLayer\(/.test(hud), "路线 / 点位走数据绘制接口");
  check(/smallMapConfig\.refreshInterval/.test(hud) && /mapPreviewDialog\.open\(\)/.test(hud), "文本节流刷新 / 点击开弹窗保留");

  // 4. 契约路径表
  const hudBarrel = code(read("assets/configs/hudLayout.ts"));
  check(/export const smallMapPrefab = \{/.test(hudCfg) && /export \* from "\.\/hud"/.test(hudBarrel), "smallMapPrefab 契约存在（hud barrel 转出）");
  check(/mapView: "MapViewAnchor"/.test(hudCfg) && /view: "MapViewAnchor\/small_map_view"/.test(hudCfg), "节点路径表登记视口/锚点");
  check(/route: "MapViewAnchor\/small_map_view\/small_map_route"/.test(hudCfg) && /dots: "MapViewAnchor\/small_map_dots"/.test(hudCfg), "节点路径表登记路线/点位层");
  check(!/small_map_image|small_map_grid/.test(hudCfg), "路径表不含已删的底图/网格层");

  // 5. prefab 结构：静态件全烘 + 0 dangling
  const valid = (r) => r && Number.isInteger(r.__id__) && r.__id__ >= 0 && r.__id__ < prefab.length;
  let dangling = 0;
  prefab.forEach((o) => {
    if (!o) return;
    for (const k of Object.keys(o)) {
      if (o[k] && typeof o[k] === "object" && "__id__" in o[k] && !valid(o[k])) dangling += 1;
    }
    for (const k of ["_children", "_components"]) (o[k] ?? []).forEach((r) => { if (!valid(r)) dangling += 1; });
  });
  check(dangling === 0, "SmallMap.prefab 0 dangling 引用");

  const nodeAt = (name) => prefab.find((o) => o && o.__type__ === "cc.Node" && o._name === name);
  const compsOf = (node) => (node?._components ?? []).map((r) => prefab[r.__id__]);
  const root = nodeAt("SmallMap");
  check(!!root && compsOf(root).some((c) => c && c.__type__ === "cc.UITransform"), "根节点烘 cc.UITransform");
  check(!!nodeAt("MapViewAnchor"), "内容区锚点烘在 prefab");
  const view = nodeAt("small_map_view");
  check(!!view && compsOf(view).some((c) => c && c.__type__ === "cc.Mask"), "small_map_view 烘 cc.Mask");
  check(!!nodeAt("small_map_route") && compsOf(nodeAt("small_map_route")).some((c) => c && c.__type__ === "cc.Graphics"), "small_map_route 烘 cc.Graphics");
  check(!!nodeAt("small_map_dots") && compsOf(nodeAt("small_map_dots")).some((c) => c && c.__type__ === "cc.Graphics"), "small_map_dots 烘 cc.Graphics");

  check(!prefab.some((o) => o && o.__type__ === "cc.Node" && o._name === "small_map_image") &&
    !prefab.some((o) => o && o.__type__ === "cc.PrefabInstance" &&
      (o.propertyOverrides ?? []).some((r) => {
        const ov = prefab[r.__id__];
        return ov && ov.propertyPath?.[0] === "_name" && (ov.value === "small_map_image" || ov.value === "small_map_grid");
      })), "prefab 不含已删的底图 / 网格层");

  if (failures === 0) {
    console.log("PASS：小地图静态件只读 prefab 逻辑守点（零补件 / fail-fast / 静态件烘焙 / 动态逻辑保留 / 0 dangling）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
