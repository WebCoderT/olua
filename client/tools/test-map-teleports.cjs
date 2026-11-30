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
 * · 守点：节点结构与 NPC **逐项同构**（容器 100×170 / 名字条 100×20 / 精灵区 100×150 /
 *   偏移相对精灵区中心），光效挂在精灵区里不破坏竖排（#1535）
 * · 守点：管理端也能像 NPC 一样编 —— 画布拖标记松手即保存、模板页有对齐工作台（#1535）
 *
 * 用法：node client/tools/test-map-teleports.cjs
 * 找不到 tsc 时可用 TSC=/path/to/typescript/bin/tsc 指定。
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

// 本脚本在 client/tools/ 下：client/ 即 Cocos 工程根（assets 与 temp 都在它下面）
const PROJECT_ROOT = path.resolve(__dirname, "..");
const SERVER = path.resolve(PROJECT_ROOT, "..", "server");

//#region 编译 game-config（自带，#1520 删掉 configs-sandbox 之后不再共用）
//
// 只编一个入口 `assets/configs/game-config.ts`：它顺着 import 把依赖一起编掉，
// 产物落在临时目录，`cc` 用一个只实现四个纯数据类的垫片顶替 —— 配置层没有引擎行为。

const CC_SHIM = `/** cc 垫片：configs 只用这四个类做数据构造 */
class Vec2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } }
class Vec3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } }
class Size { constructor(width = 0, height = 0) { this.width = width; this.height = height; } }
class Color {
  constructor(r = 255, g = 255, b = 255, a = 255) {
    if (typeof r === "string") { this.hex = r; this.r = 0; this.g = 0; this.b = 0; this.a = 255; return; }
    this.r = r; this.g = g; this.b = b; this.a = a;
  }
}
Color.WHITE = new Color(255, 255, 255, 255);
Color.BLACK = new Color(0, 0, 0, 255);
module.exports = { Vec2, Vec3, Size, Color };
`;

/** 找 tsc：环境变量 → 工程 node_modules → Cocos Creator 自带 */
function findTsc() {
  const candidates = [process.env.TSC, path.join(PROJECT_ROOT, "node_modules/typescript/bin/tsc")];
  for (const creatorRoot of ["/Applications/Cocos/Creator", "/Applications/CocosCreator"]) {
    if (!fs.existsSync(creatorRoot)) continue;
    for (const version of fs.readdirSync(creatorRoot)) {
      const base = path.join(creatorRoot, version, "CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin");
      candidates.push(path.join(base, "tsc"), path.join(base, "tsc.js"));
    }
  }
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? null;
}

/** 编译 `assets/configs/game-config.ts`，返回 CommonJS 产物目录（里面有 configs/game-config.js） */
function prepare(sandboxName) {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), sandboxName);
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(sandbox, "node_modules/cc"), { recursive: true });
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/index.js"), CC_SHIM);
  fs.writeFileSync(path.join(sandbox, "node_modules/cc/package.json"), JSON.stringify({ name: "cc", main: "index.js" }, null, 2));
  const configPath = path.join(sandbox, "tsconfig.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2019",
          module: "CommonJS",
          moduleResolution: "node",
          strict: false,
          skipLibCheck: true,
          esModuleInterop: true,
          experimentalDecorators: true,
          noEmitOnError: false,
          rootDir: path.join(PROJECT_ROOT, "assets"),
          outDir,
          baseUrl: PROJECT_ROOT,
          // 类型仍用工程自己的声明（只影响编译期），运行期走上面的垫片
          paths: { cc: [path.join(PROJECT_ROOT, "temp/declarations/cc.d.ts")] },
          types: [],
        },
        files: [path.join(PROJECT_ROOT, "assets/configs/game-config.ts")],
      },
      null,
      2,
    ),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", configPath], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`configs 编译失败（tsc 退出码 ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  return outDir;
}

//#endregion

//#region 断言小工具

let failed = 0;

function check(ok, label, detail = "") {
  if (ok) console.log(`  [OK] ${label}${detail ? " —— " + detail : ""}`);
  else {
    failed++;
    console.log(`  [!!] ${label}${detail ? " —— " + detail : ""}`);
  }
}

/** 末尾统一收口：有失败项时置非零退出码 */
function finish(passMessage) {
  if (failed) {
    console.log(`\n!! 有 ${failed} 项断言不通过`);
    process.exitCode = 1;
    return false;
  }
  console.log(`\n${passMessage}`);
  return true;
}

/** 前置检查失败（例如找不到 tsc）时用 */
function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

//#endregion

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

/** 取一段源码（startMarker → endMarker）：切不到就给空串，断言立刻红，不会「找不到就当通过」 */
function sliceOf(src, startMarker, endMarker) {
  const at = src.indexOf(startMarker);
  if (at < 0) return "";
  const end = src.indexOf(endMarker, at + startMarker.length);
  return end < 0 ? "" : src.slice(at, end);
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
    outDir = prepare("olua-map-teleports");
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

  // —— 与 NPC 同构（#1535）：容器 / 名字条 / 精灵区 / 光效挂载位置，任一项改了这条链路就与 NPC 走偏 ——
  const npcNode = bodyOf(partsSrc, "export function createNpcNode(");
  check(
    teleportNode.includes('createFlexCol("teleport_node", 0, new Vec2(), new Size(100, 170))'),
    "容器 = flexCol 100×170（与 createNpcNode 同一个骨架）",
  );
  check(
    teleportNode.includes('createLabel("teleport_label", point.label') && teleportNode.includes("new Size(100, 20)"),
    "头顶名字条 100×20，画放置行的 label（与 NPC 头顶那行字同口径）",
  );
  check(
    teleportNode.includes('createSprite("teleport_sprite_node", "", new Vec2(), new Size(100, 150))'),
    "精灵区 100×150（偏移以它的中心为原点）",
  );
  check(teleportNode.includes("artArea.addChild(art)"), "素材挂在精灵区里（不是直接挂容器）");
  check(
    teleportNode.includes("artArea.addChild(effect)") && !teleportNode.includes("teleportNode.addChild(effect)"),
    "光效也挂精灵区（挂容器会占掉竖排的一格，门就被挤歪了）",
  );
  check(
    npcNode.includes("new Size(100, 170)") && npcNode.includes("new Size(100, 20)") && npcNode.includes("new Size(100, 150)"),
    "三个尺寸字面量在 createNpcNode 里也还是这些值（两边同构的前提）",
  );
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

  console.log("\n— F. 守点：管理端也能像 NPC 一样编（#1535）—");

  const ADMIN = path.resolve(PROJECT_ROOT, "..", "admin");
  const canvasSrc = read(path.join(ADMIN, "src/components/map/MapCanvas.tsx"));
  const teleportBlock = sliceOf(canvasSrc, "{/* 传送点（服务端 map_teleports", "点位模式下，拖动中的点位画一条");
  check(teleportBlock.length > 0, "切到画布的传送点标记块", `${teleportBlock.length} 字符`);
  check(teleportBlock.includes('draggable={mode === "teleport"}'), "传送点标记在 teleport 模式可拖（与 NPC 同口径）");
  check(
    teleportBlock.includes('startDragPoint(event, { kind: "teleport", teleport: row }'),
    "拖动走与 NPC 同一条 startDragPoint 路径（不是另写一套）",
  );
  check(teleportBlock.includes("const at = moving ? dragging!.at : origin"), "拖动中标记跟着手走");
  const releaseBody = bodyOf(canvasSrc, "const releasePointer =");
  check(releaseBody.includes("onMoveTeleport?.(subject.teleport, point)"), "松手把新坐标交给上层保存");
  check(releaseBody.includes("onPickTeleport?.(subject.teleport)"), "没拖动 = 点击 → 打开表单（与 NPC 同判据）");
  // 注意：不能拿 bodyOf 切 startDragPoint —— 它的参数表里带 `{ kind: ... }` 类型字面量，
  // 按大括号配对会切到类型上（这正是「切错就当空串」要防的假绿），所以直接匹配那一行
  check(
    canvasSrc.includes('const wanted = subject ? (subject.kind === "npc" ? "npc" : "teleport") : "revive";'),
    "点位拖动按 subject 分模式（NPC / 传送点 / 复活点共用一条）",
  );

  const detailSrc = read(path.join(ADMIN, "src/pages/MapDetailPage.tsx"));
  const moveTeleport = bodyOf(detailSrc, "const onMoveTeleport =");
  check(moveTeleport.includes('kind: "teleport"'), "画布改动进暂存（与 NPC 一样先暂存、再点保存）");
  check(
    detailSrc.includes("mapsApi.updateTeleport(detail.id, String(op.id), { x: op.x, y: op.y })"),
    "保存走部分更新：只报坐标，模板 / 目标图 / 名字原样不动",
  );

  const teleportsPage = read(path.join(ADMIN, "src/pages/TeleportsPage.tsx"));
  check(teleportsPage.includes("<SpriteAlignWorkbench"), "模板页有对齐工作台（首帧预览 + 拖拽调偏移 + 缩放联动）");

  const workbenchSrc = read(path.join(ADMIN, "src/components/SpriteAlignWorkbench.tsx"));
  check(workbenchSrc.includes("if (props.collider)"), "碰撞盒是可选 prop（NPC 画红框、传送点不画）");
  check(
    workbenchSrc.includes("const CONTAINER_W = 100") && workbenchSrc.includes("const LABEL_H = 20") && workbenchSrc.includes("const SPRITE_H = 150"),
    "工作台几何与客户端字面量同值（100×170 / 名字条 20 / 精灵区 150）",
  );
  const npcsPage = read(path.join(ADMIN, "src/pages/NpcsPage.tsx"));
  check(npcsPage.includes("collider={NPC_COLLIDER}"), "NPC 页仍画碰撞框（泛化没丢功能）");

  finish("✅ 地图传送点：11 条行为 + 35 条守点全部通过");
}

main();
