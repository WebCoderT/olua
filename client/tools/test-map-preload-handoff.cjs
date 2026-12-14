#!/usr/bin/env node
/**
 * 进图黑屏 A 方案守点：地图资源「预加载一次、GameMap 同步挂图」
 *
 * 盯的不变量：
 * · PreloadManager 是地图资源唯一加载口：缓存已载资源 + 首加载期间 Promise 去重；
 * · GameMap 命中缓存时在构造器里同步挂图，未命中才等那一份 Promise，且不再自己 resources.load；
 * · Game.start 先起预加载再建图，等预加载放在建图之后 —— 地图不必等几十个帧动画目录；
 * · 异步补载加 isValid 闸，场景切走后不挂图。
 *
 * 用法：node client/tools/test-map-preload-handoff.cjs
 */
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
const has = (src, needle) => src.includes(needle);
const between = (src, from, to) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to);
  return a >= 0 && b > a ? src.slice(a, b) : "";
};

const preload = read("assets/ui/core/PreloadManager.ts");
const gameMap = read("assets/ui/components/map/GameMap.ts");
const game = read("assets/ui/Game.ts");

// PreloadManager：地图资源单一加载口
check("预加载器缓存地图资源", has(preload, "private static readonly mapAssets = new Map<string, TiledMapAsset>()"));
check("提供同步取缓存接口", has(preload, "static cachedMapAsset(mapId: string): TiledMapAsset | null"));
check("提供统一加载口", has(preload, "static loadMapAsset(mapId: string): Promise<TiledMapAsset>"));
check("首加载期间请求去重", has(preload, "const pending = this.mapLoadings.get(mapId)") && has(preload, "if (pending) return pending;"));
check("加载成功后写缓存", has(preload, "this.mapAssets.set(mapId, asset);"));
check("预加载阶段走统一加载口", has(preload, 'await this.timed("地图信息", startedAt, () => this.loadMapAsset(mapId))'));

// GameMap：命中缓存同步挂图，未命中共享 Promise，不再自己加载资源
const constructorBody = between(gameMap, "constructor() {", "private async loadMap");
check("构造器同步命中缓存", has(constructorBody, "PreloadManager.cachedMapAsset(this.onMapId)") && has(constructorBody, "if (cached) this.applyMapAsset(cached)"));
check("未命中走异步补载", has(constructorBody, "else void this.loadMap(this.onMapId)"));
check("异步补载共享预加载 Promise", has(gameMap, "const mapAsset = await PreloadManager.loadMapAsset(mapId);"));
check("异步补载有失效保护", has(gameMap, "if (!isValid(this)) return;"));
check("挂图逻辑收在同一方法", has(gameMap, "private applyMapAsset(mapAsset: TiledMapAsset)") && has(gameMap, "tiledMap.tmxAsset = mapAsset"));
check("GameMap 不再直接加载资源", !has(gameMap, "loadResourceAsync") && !has(gameMap, "mapSrcOf"));

// Game.start：先起预加载，建图在前、等待在后
const startBody = between(game, "async start() {", "/** 全局键盘按下");
const preloadAt = startBody.indexOf("const preloading = role");
const mapAt = startBody.indexOf("this.gameMap = new GameMap();");
const awaitAt = startBody.indexOf("await preloading;");
check("Game.start 起了预加载", preloadAt >= 0);
check("建图在预加载之后启动", mapAt > preloadAt, `preload@${preloadAt}, map@${mapAt}`);
check("等待完整预加载在建图之后", awaitAt > mapAt, `map@${mapAt}, await@${awaitAt}`);
check("等待后仍校验组件有效", has(between(startBody, "await preloading;", "this.roleDisplay = new RoleDisplay"), "if (!isValid(this)) return;"));

if (failures) {
  console.error(`\n[map-preload-handoff] ${failures} 项断言未通过`);
  process.exit(1);
}
console.log("[map-preload-handoff] 地图资源预加载交接守点通过");
