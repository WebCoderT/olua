#!/usr/bin/env node
/**
 * 地图传送点（快照 → 运行时表 → 进图渲染）回归单测（#1502）
 *
 * 背景：传送点在 #1472 拆成「模板 + 地图放置」两层，服务端一直有数据，但客户端从没消费过 ——
 * 进图看不到门。现在服务端把模板外观摊平进 `GET /game-config` 的 `maps[].teleports`，
 * 客户端按快照摆节点。这条链路哪里断了都表现为「门不见了」，所以两边都要盯住。
 *
 * 盯的不变量（行为断言跑的是真实的 `applyMapRows`，不是复刻）：
 * · 快照里的放置 → 运行时表：坐标 / 目标图 / 落点 / 外观（素材 / 光效 / 缩放偏移）逐项映射
 * · 老服务端没有 `teleports` 段 → 空数组、不抛（`maps` 段照常用）
 * · `src` 为空的行**保留**（服务端允许先放门后配素材），画不画由渲染侧决定
 * · 缺 `id` 的行丢掉；缩放 0 / 缺字段兜底成 1（缩放 0 会让节点整个消失）
 * · 整表重建：后一份快照把上一份的传送点整个换掉，不会滚雪球
 * · 守点：客户端真的会摆节点（`spawnTeleports` → `createTeleportNode`）、会预载素材，
 *   且**不挂碰撞 / 不登记寻路障碍**（门要能走上去）；服务端快照确实带 `teleports`
 *
 * 用法：node client/tools/test-map-teleports.cjs
 * 找不到 tsc 时可用 TSC=/path/to/typescript/bin/tsc 指定。
 */
const fs = require("fs");
const path = require("path");
const { PROJECT_ROOT, prepare, check, finish, fail } = require("./lib/configs-sandbox.cjs");

const SERVER = path.resolve(PROJECT_ROOT, "..", "server");

/** 读一份源码（守点用） */
function read(rel) {
  return fs.readFileSync(rel, "utf8");
}

/**
 * 取一个类方法 / 函数的函数体（按大括号配对）
 *
 * 与 test-map-preview 同一手法：方法体里嵌着模板串与对象字面量，只有配对着数括号才切得准。
 * 名字写错时返回空串 —— 断言会立刻红，不会「找不到就当通过」。
 */
function bodyOf(src, header) {
  const at = src.indexOf(header);
  if (at < 0) return "";
  const open = src.indexOf("{", at + header.length);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }
  return "";
}

/** 一条地图行（`applyMapRows` 的入参形状；只写这个单测要用到的字段） */
const mapRow = (over = {}) => ({
  id: "0",
  src: "map/0/0",
  label: "桃源",
  type: "0",
  typeLabel: "安全",
  level: 0,
  npcs: [],
  revive: null,
  spawnAreas: [],
  collisions: [],
  teleports: [],
  maxPlayersPerRoom: 0,
  maxChannels: 1,
  transferCostMoney: 0,
  ...over,
});

/** 一条传送点（服务端摊平后的形状） */
const teleportRow = (over = {}) => ({
  id: 1,
  teleportId: 7,
  label: "东门",
  x: 512,
  y: -980,
  toMapId: "1",
  toX: 1944,
  toY: -1488,
  src: "teleport/00003",
  effect: "effect/light/light-1",
  scaleX: 1,
  scaleY: 1,
  posX: 0,
  posY: 0,
  ...over,
});

function main() {
  let outDir;
  try {
    outDir = prepare("olua-map-teleports", ["configs/game-config.ts"]);
  } catch (error) {
    fail(String(error.message ?? error));
    return;
  }
  const { maps, applyMapRows } = require(path.join(outDir, "configs/game-config.js"));

  console.log("\n— A. 快照 → 运行时表 —");

  applyMapRows([mapRow({ teleports: [teleportRow()] })], []);
  const map = maps.get("0");
  check(!!map && Array.isArray(map.teleports) && map.teleports.length === 1, "一条放置进表", `${map?.teleports?.length}`);
  const tp = map.teleports[0];
  check(tp.x === 512 && tp.y === -980, "坐标原样（已是世界坐标，不再换算）", `(${tp.x}, ${tp.y})`);
  check(tp.toMapId === "1" && tp.toX === 1944 && tp.toY === -1488, "目标图与落点随行下发", `${tp.toMapId} → (${tp.toX}, ${tp.toY})`);
  check(tp.src === "teleport/00003", "素材目录来自模板（外观已摊平）", tp.src);
  check(tp.effect === "effect/light/light-1", "光效来自模板", tp.effect);
  check(tp.label === "东门", "显示名跟着放置行走（同一套门可以叫「东门」「西门」）", tp.label);

  console.log("\n— B. 缺段 / 脏行 —");

  const legacyRow = mapRow();
  delete legacyRow.teleports;
  applyMapRows([legacyRow], []);
  check(
    Array.isArray(maps.get("0").teleports) && maps.get("0").teleports.length === 0,
    "老服务端没有 teleports 段 → 空数组，不抛",
    `${maps.get("0").teleports.length}`,
  );

  applyMapRows([mapRow({ teleports: [teleportRow({ src: "" })] })], []);
  check(maps.get("0").teleports.length === 1, "src 为空的行保留（先放门后配素材，画不画由渲染侧决定）");

  applyMapRows([mapRow({ teleports: [teleportRow({ id: undefined })] })], []);
  check(maps.get("0").teleports.length === 0, "缺 id 的行丢掉（拿不到 key 的行不进表）");

  applyMapRows([mapRow({ teleports: [teleportRow({ scaleX: 0, scaleY: undefined })] })], []);
  const scaled = maps.get("0").teleports[0];
  check(scaled.scaleX === 1 && scaled.scaleY === 1, "缩放 0 / 缺字段兜底成 1（0 会让节点整个消失）", `${scaled.scaleX} / ${scaled.scaleY}`);

  console.log("\n— C. 整表重建 —");

  applyMapRows([mapRow({ teleports: [teleportRow({ id: 2, label: "西门" })] })], []);
  const rebuilt = maps.get("0").teleports;
  check(rebuilt.length === 1 && rebuilt[0].id === 2, "后一份快照把上一份的传送点整个换掉（不滚雪球）", `${rebuilt.length} 条 / #${rebuilt[0]?.id}`);

  console.log("\n— D. 守点：客户端真的会摆出来 —");

  const spawnerSrc = read(path.join(PROJECT_ROOT, "assets/ui/components/map/MapObjectSpawner.ts"));
  const spawnAll = bodyOf(spawnerSrc, "spawnAll()");
  const spawnTeleports = bodyOf(spawnerSrc, "private spawnTeleports(");
  check(spawnAll.includes("this.spawnTeleports(config)"), "进图生成流程会摆传送点（spawnAll 调 spawnTeleports）");
  check(spawnTeleports.length > 0, "切到 spawnTeleports 方法体（按大括号配对）", `${spawnTeleports.length} 字符`);
  check(spawnTeleports.includes("createTeleportNode("), "节点由 createTeleportNode 建（外观统一入口）");
  check(spawnTeleports.includes("if (!point.src)"), "只跳过「没有素材」的那些，其余照摆");
  check(
    !spawnTeleports.includes("addObstacleCollider") && !spawnTeleports.includes("registerNpcObstacle"),
    "传送点不挂碰撞体、不登记寻路障碍（门要能走上去）",
  );

  const partsSrc = read(path.join(PROJECT_ROOT, "assets/ui/helpers/parts/monster-parts.ts"));
  const teleportNode = bodyOf(partsSrc, "export function createTeleportNode(");
  check(teleportNode.length > 0, "切到 createTeleportNode 函数体", `${teleportNode.length} 字符`);
  check(teleportNode.includes("playLoopWithDir(") && teleportNode.includes("point.src"), "素材走整包循环动画（point.src）");
  check(teleportNode.includes("playLoopAtlasWithDuration(") && teleportNode.includes("point.effect"), "光效也播（point.effect 非空时）");
  check(teleportNode.includes("setAnchorPoint(0.5, 0)"), "锚点在脚底（与 NPC / 角色同口径）");
  check(teleportNode.includes("setScale(point.scaleX, point.scaleY"), "模板缩放生效");

  const preload = bodyOf(read(path.join(PROJECT_ROOT, "assets/ui/core/PreloadManager.ts")), "private static getMapAnimationTasks(");
  check(preload.includes("config.teleports"), "进图预载会扫传送点（不预载会先看到空地）");
  check(preload.includes("point.effect"), "光效也进预载任务");

  console.log("\n— E. 守点：服务端快照真的带 teleports —");

  const serviceSrc = read(path.join(SERVER, "src/modules/map/map.service.ts"));
  const configsBody = bodyOf(serviceSrc, "configs(): MapConfigDto[]");
  check(configsBody.includes("teleports:"), "MapService.configs() 下发 teleports 段");
  check(configsBody.includes("this.mapTeleports.listAll()"), "放置一次读全、按图分组（不是逐图 N+1）");

  const dtoSrc = read(path.join(SERVER, "src/modules/map/dto/map.dto.ts"));
  check(dtoSrc.includes("teleports: MapConfigTeleportDto[];"), "MapConfigDto 有 teleports 字段");

  const modelSrc = read(path.join(PROJECT_ROOT, "assets/ui/utils/net/ApiModels.ts"));
  check(
    /export type MapConfig = \{[\s\S]*?teleports: MapConfigTeleport\[\];/.test(modelSrc),
    "生成物 ApiModels 的 MapConfig 带 teleports（契约一路到客户端）",
  );

  finish("✅ 地图传送点：11 条行为 + 14 条守点全部通过");
}

main();
