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
 *   且**挡位与 NPC 完全一致**（同一份 100×60 碰撞常量 + 同一个寻路障碍登记，#1545）；服务端快照确实带 `teleports`
 * · 守点：节点结构与 NPC **逐项同构**（容器 100×170 / 名字条 100×20 / 精灵区 100×150 /
 *   偏移相对精灵区中心），光效挂在精灵区里不破坏竖排（#1535）
 * · 守点：管理端也能像 NPC 一样编 —— 画布拖标记松手即保存、模板页有对齐工作台（#1535）
 * · 行为：小地图弹窗的点击命中与走近判定（#1541）—— 命中半径随缩放折算、取最近的一扇、
 *   超出不算命中；走近判定按世界距离算边界
 * · 守点：小地图弹窗真的画传送点（白点 + 绿字）、点门优先于寻路、落点从点击传到进图定位（#1541）
 * · 守点：世界里点门也能用（#1552）—— 节点绑 TOUCH_END + markWorldInteractive，走近判定与
 *   走去再触发只有一份实现（`ui/utils/map/teleportAction.ts`），世界与弹窗两处半径同值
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
        files: [
          path.join(PROJECT_ROOT, "assets/configs/game-config.ts"),
          // 纯函数（无引擎依赖）：小地图上的点击命中与走近判定（#1541）
          path.join(PROJECT_ROOT, "assets/ui/utils/map/teleportHit.ts"),
        ],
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
  const { pickTeleportMark, isNearTeleport } = require(path.join(outDir, "ui/utils/map/teleportHit.js"));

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
  // 挡位（#1545）：用户口径「添加与 NPC 相同的碰撞区域」—— 碰撞盒 / 调试显示 / 寻路障碍三样都要与 NPC 同源，
  // 任何一样只加给 NPC 就会出现「NPC 挡人、门能穿过」这种对不上的表现
  check(
    spawnTeleports.includes("addObstacleCollider(teleportNode, POINT_COLLIDER_SIZE, POINT_COLLIDER_OFFSET)"),
    "门挂碰撞盒，尺寸/偏移与 NPC 共用同一组常量（100×60 贴脚底）",
  );
  check(
    spawnTeleports.includes("showColliderRange(teleportNode, point.label)"),
    "碰撞范围调试显示同享（与 NPC 一样受同一个开关控制）",
  );
  check(spawnTeleports.includes("registerStaticObstacle(teleportNode)"), "门登记进寻路障碍（A* 不穿门）");
  // 点击换图（#1552）：世界里点门此前完全没有绑定 —— 只做了显示与挡位，点上去等于点地面
  check(
    spawnTeleports.includes("teleportNode.on(Node.EventType.TOUCH_END, () => this.interactTeleport(point), this)"),
    "世界场景点门绑了点击（#1552：此前只有显示与挡位，点了等于点地面）",
  );
  check(
    spawnTeleports.includes("markWorldInteractive(teleportNode)"),
    "门标记为「世界可交互」（按住它不走路、点它不清攻击目标，与 NPC 同款）",
  );
  const interactTeleport = bodyOf(spawnerSrc, "private interactTeleport(");
  check(interactTeleport.length > 0, "切到 interactTeleport 方法体", `${interactTeleport.length} 字符`);
  check(interactTeleport.includes("useTeleportTarget("), "世界点门与弹窗点白点共用同一份实现（不写第二份走近判定）");
  check(
    interactTeleport.includes("toMapId: point.toMapId") && interactTeleport.includes("toX: point.toX"),
    "换图参数原样来自放置行（去哪张图 / 站哪）",
  );
  check(interactTeleport.includes("POINT_INTERACT_RADIUS"), "走近半径与 NPC 点击共用同一个常量");
  check(
    spawnerSrc.includes("const POINT_INTERACT_RADIUS = 120") && !spawnerSrc.includes("NPC_INTERACT_RADIUS"),
    "常量从 NPC 专属改名为点位共用（120 与服务端 QUEST_NPC_RADIUS 同口径）",
  );
  const spawnNpcBody = bodyOf(spawnerSrc, "private spawnNpc(");
  check(
    spawnNpcBody.includes("addObstacleCollider(npcNode, POINT_COLLIDER_SIZE, POINT_COLLIDER_OFFSET)") &&
      spawnNpcBody.includes("registerStaticObstacle(npcNode)"),
    "NPC 用的是同一组常量与同一个登记方法（两边同步才叫「相同」）",
  );
  check(
    spawnerSrc.includes("const POINT_COLLIDER_SIZE = new Size(100, 60)") &&
      spawnerSrc.includes("const POINT_COLLIDER_OFFSET = new Vec2(0, 30)"),
    "常量本身是 100×60 / 中心 +30（与 #1342 定下的 NPC 挡位同值）",
  );
  const autoBattleSrc = read(path.join(PROJECT_ROOT, "assets/ui/core/AutoBattle.ts"));
  check(
    autoBattleSrc.includes("static registerStaticObstacle(") && !autoBattleSrc.includes("registerNpcObstacle"),
    "寻路障碍登记已泛化（NPC 与传送点同一个列表，不再叫 NPC 专属）",
  );
  // 静态层（ensureGrid 建网格时烙的那批）也要有门：否则「建网格那一刻」与「每次重算」两张表不一致，
  // 表现为传送落点吸附 / 首帧寻路能穿门
  // 注意：`readStaticObstacles` 的签名带 `{ rects: ...; polys: ... }` 返回类型字面量，
  // bodyOf 会切到类型上（老坑），这里按两个稳定标记切
  const staticObstacles = sliceOf(autoBattleSrc, "private static readStaticObstacles(", "/** 放弃当前目标");
  check(staticObstacles.length > 0, "切到 readStaticObstacles 方法体", `${staticObstacles.length} 字符`);
  check(staticObstacles.includes("layout?.teleports.forEach("), "静态网格也烙传送点（与 NPC 同一条占位盒逻辑）");
  check(
    staticObstacles.includes("if (!point.src) return;"),
    "素材为空的放置不烙占位（与 spawnTeleports 跳过空 src 同一判据，没有隐形墙）",
  );
  check(
    staticObstacles.includes("stampPoint(point)") && staticObstacles.includes("layout?.npcs.forEach(stampPoint)"),
    "NPC 与门共用同一个 stampPoint（尺寸/偏移只有一处）",
  );

  const partsSrc = read(path.join(PROJECT_ROOT, "assets/ui/helpers/parts/monster-parts.ts"));
  const teleportNode = bodyOf(partsSrc, "export function createTeleportNode(");
  check(teleportNode.length > 0, "切到 createTeleportNode 函数体", `${teleportNode.length} 字符`);
  check(teleportNode.includes("playLoopWithDir(") && teleportNode.includes("point.src"), "素材走整包循环动画（point.src）");
  check(teleportNode.includes("playLoopAtlasWithDuration(") && teleportNode.includes("point.effect"), "光效也播（point.effect 非空时）");

  // —— prefab 实例化（#2166）：几何全烘进 prefab，TS 只 instantiate + 填后端快照数据 ——
  const npcNode = bodyOf(partsSrc, "export function createNpcNode(");
  check(teleportNode.includes("instantiateEntity(") && npcNode.includes("instantiateEntity("),
    "两类实体都走 prefab 实例化（不再代码拼控件）");
  check(!/new Node\(|createFlexCol\(|createSprite\(|createLabel\(|new Size\(|setAnchorPoint\(/.test(teleportNode + npcNode),
    "createXxxNode 里没有 new Node / createXxx / setAnchorPoint 等样式代码（#2142 硬规则）");
  check(teleportNode.includes("view.setName(point.label)") && teleportNode.includes("view.setArtScale(point.scaleX, point.scaleY)"),
    "名字 / 缩放是后端快照数据，走 MapEntity setter 填写");
  check(teleportNode.includes("point.effect") && teleportNode.includes("view.effectNode.active = true"),
    "光效按快照 effect 数据开关（挂哪个节点在 prefab 里定）");
  check(npcNode.includes("view.setName(npc.label)") && npcNode.includes("npc.src"),
    "NPC 名字 / 素材同样来自快照");
  // prefab 几何单一来源：容器 100×170 锚点 0.5/0、名字条 100×20、精灵区 100×150
  for (const rel of ["assets/ui/prefabs/map/NpcEntity.prefab", "assets/ui/prefabs/map/TeleportEntity.prefab"]) {
    const tpl = read(path.join(PROJECT_ROOT, rel));
    check(tpl.includes('"_name": "entity_label"') && tpl.includes('"_name": "entity_art_area"'),
      `${path.basename(rel)} 有名字条 / 精灵区两个静态子件`);
    check(tpl.includes('"__type__": "cc.Sprite"'), `${path.basename(rel)} 外观挂 cc.Sprite（动画目标）`);
    // 编辑器样板值：打开 prefab 能看到字与图；运行时由 setName / 播帧覆盖（后端数据才是唯一来源）
    check(/"_string": "(NPC|传送点)"/.test(tpl) && tpl.includes('"__expectedType__": "cc.SpriteFrame"'),
      `${path.basename(rel)} 有编辑器可见的样板文案与占位图`);
  }
  check(partsSrc.includes("setName") && partsSrc.includes("playLoopWithDir"),
    "样板值在运行时被 setName / 播帧覆盖（数据仍只来自后端快照）");
  // #2170：nameLabel 必须声明为 Node（prefab 里引用的是节点），setName 现取 Label —— 
  // 声明成 Label 时 Cocos 把 Node 强转，写 .string 落在 Node 上被静默丢弃 → 所有实体显示同一个样板名
  const entitySrc = read(path.join(PROJECT_ROOT, "assets/ui/components/map/MapEntity.ts"));
  check(entitySrc.includes("@property({ type: Node })") && entitySrc.includes("public nameLabel: Node") &&
    entitySrc.includes("getComponent(Label)") && !entitySrc.includes("getComponent(Label)?.string ="),
    "nameLabel 声明为 Node，setName 现取 Label（否则名字写不进，全显示样板名）");
  const tpTpl = read(path.join(PROJECT_ROOT, "assets/ui/prefabs/map/TeleportEntity.prefab"));
  check(tpTpl.includes('"_name": "entity_effect"') && !read(path.join(PROJECT_ROOT, "assets/ui/prefabs/map/NpcEntity.prefab")).includes('"_name": "entity_effect"'),
    "光效节点只在传送点 prefab 里（NPC 没有）");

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
  // 保存仍是「部分更新」：门坐标必报，进门站位只在拖过时带上（#1587）——
  // 模板 / 目标图 / 名字一个都不传，服务端的 update 才会原样保留它们
  check(
    detailSrc.includes("mapsApi.updateTeleport(detail.id, String(op.id), {") &&
      detailSrc.includes("x: op.x,") &&
      detailSrc.includes("y: op.y,") &&
      detailSrc.includes("...(op.landX !== undefined && op.landY !== undefined ? { landX: op.landX, landY: op.landY } : {})"),
    "保存走部分更新：只报门坐标与（拖过的）进门站位，模板 / 目标图 / 名字原样不动",
  );
  // 进门站位单独一条拖动通道（#1587）：与门的拖动不共用同一个回调，
  // 否则上层分不清「挪门」与「挪站位」，两个字段会互相覆盖
  const moveLand = bodyOf(detailSrc, "const onMoveTeleportLand =");
  check(moveLand.includes('kind: "teleport"'), "拖站位也走同一笔暂存（同一扇门后写覆盖前写）");
  check(
    moveLand.includes("landX") && moveLand.includes("landY") && moveLand.includes("current.x"),
    "拖站位时报最新门坐标 + 新站位（不能把刚拖过的门按旧坐标报回去）",
  );

  const teleportsPage = read(path.join(ADMIN, "src/pages/TeleportsPage.tsx"));
  check(teleportsPage.includes("<SpriteAlignWorkbench"), "模板页有对齐工作台（首帧预览 + 拖拽调偏移 + 缩放联动）");
  check(teleportsPage.includes("collider={POINT_COLLIDER}"), "传送点页也画碰撞框（#1545：与 NPC 相同的挡位）");

  const workbenchSrc = read(path.join(ADMIN, "src/components/SpriteAlignWorkbench.tsx"));
  check(workbenchSrc.includes("if (props.collider)"), "碰撞盒是可选 prop（画不画由调用方给不给决定）");
  check(
    workbenchSrc.includes("export const POINT_COLLIDER") &&
      workbenchSrc.includes("{ width: 100, height: 60, centerY: 30 }"),
    "工作台导出的挡位常量是 100×60 / 中心 +30（与客户端同值）",
  );
  check(
    workbenchSrc.includes("const CONTAINER_W = 100") && workbenchSrc.includes("const LABEL_H = 20") && workbenchSrc.includes("const SPRITE_H = 150"),
    "工作台几何与客户端字面量同值（100×170 / 名字条 20 / 精灵区 150）",
  );
  const npcsPage = read(path.join(ADMIN, "src/pages/NpcsPage.tsx"));
  check(npcsPage.includes("collider={POINT_COLLIDER}"), "NPC 页仍画碰撞框（泛化没丢功能）");

  console.log("\n— G. 小地图：点中哪扇门 / 走近了没有（#1541，跑真实纯函数）—");

  /** 一扇门的标记（局部坐标 + 世界坐标 + 换图参数） */
  const mark = (over = {}) => ({ id: 1, label: "东门", wx: 500, wy: -1000, x: 10, y: 20, toMapId: "1", toX: 1944, toY: -1488, ...over });
  const twoMarks = [mark(), mark({ id: 2, label: "西门", x: 100 })];

  check(pickTeleportMark(twoMarks, 10, 20, 12, 1)?.id === 1, "点在白点上 → 命中那扇门");
  check(pickTeleportMark(twoMarks, 21, 20, 12, 1)?.id === 1, "偏离 11px（< 12）仍算命中");
  check(pickTeleportMark(twoMarks, 30, 20, 12, 1) === null, "偏离 20px → 不算命中（门口地面照旧能寻路）");
  check(pickTeleportMark(twoMarks, 95, 20, 100, 1)?.id === 2, "两扇都在半径内时取最近的一扇");
  // 缩放折算：zoom=2 时屏幕上 12px 只占局部 6px —— 局部偏 8px 在 zoom=1 命中、zoom=2 不命中
  check(pickTeleportMark(twoMarks, 18, 20, 12, 1)?.id === 1, "zoom=1：局部偏 8px（屏幕 8px）命中");
  check(pickTeleportMark(twoMarks, 18, 20, 12, 2) === null, "zoom=2：同样局部偏 8px 已是屏幕 16px → 超半径不命中");
  check(pickTeleportMark([], 0, 0, 12, 1) === null, "本图没有门 → 恒不命中（不抛）");

  check(isNearTeleport(500, -1000, mark(), 120), "站在门脚下（距离 0）→ 已走近");
  check(isNearTeleport(619, -1000, mark(), 120), "离 119px（< 120）→ 算走近");
  check(!isNearTeleport(621, -1000, mark(), 120), "离 121px → 还没走近（先走过去再换图）");
  check(!isNearTeleport(500, -800, mark(), 120), "纵向 200px → 没走近（不是只看横向）");

  console.log("\n— H. 守点：小地图画传送点 + 点门换图带落点（#1541）—");

  // #1865：marker 样式内联进 MapPreviewDialog（MARKER_STYLE），守点改读组件源码
  const previewSrc = read(path.join(PROJECT_ROOT, "assets/ui/components/dialogs/MapPreviewDialog.ts"));
  const markerBlock = sliceOf(previewSrc, "const MARKER_STYLE = {", "};");
  check(markerBlock.length > 0, "切到 MARKER_STYLE 常量段", `${markerBlock.length} 字符`);
  check(markerBlock.includes("teleportDotColor: Color.WHITE"), "白点（用户口径「白色的点」）");
  check(markerBlock.includes("teleportLabelColor: T.jade"), "绿字（用户口径「绿的文字」）");
  check(
    markerBlock.includes("teleportHitRadius: 12") && markerBlock.includes("teleportNearRadius: 120"),
    "命中半径与走近半径都在常量里（集中一处，不散写）",
  );
  // 走近判定与 MapObjectSpawner.POINT_INTERACT_RADIUS 同值（120），改一处必须同步另一处
  check(/POINT_INTERACT_RADIUS = 120/.test(read(path.join(PROJECT_ROOT, "assets/ui/components/map/MapObjectSpawner.ts"))), "走近判定与世界场景交互半径同源（120）");

  const buildBody = bodyOf(previewSrc, "private buildMarkers(");
  check(buildBody.includes("config.teleports.forEach"), "开窗时按快照扫传送点（不是写死 / 另查表）");
  check(buildBody.includes("marker.teleportDotColor") && buildBody.includes("marker.teleportLabelColor"), "点与名字都用传送点配色");
  check(buildBody.includes("this.teleportMarks.push("), "白点坐标同时存进命中表（画出来的与点得中的是同一份）");
  check(buildBody.includes("if (!point.src) return;"), "没有素材的门不画也不进命中表（看不见的不能被点中）");
  check(
    buildBody.includes("drawNames(npcMarkers") && buildBody.includes("drawNames(teleportMarkers"),
    "NPC 与门共用一套名字排版（不是第二份几何）",
  );

  const clickBody = bodyOf(previewSrc, "const handleClick =");
  check(
    clickBody.indexOf("this.pickTeleportAt(screenPoint)") >= 0 &&
      clickBody.indexOf("this.pickTeleportAt(screenPoint)") < clickBody.indexOf("this.toWorldPoint(screenPoint)"),
    "点门优先于点地（先判命中，再换算寻路落点）",
  );
  check(clickBody.includes("this.useTeleport(mark)"), "命中的门交给 useTeleport");
  check(previewSrc.includes("pickTeleportMark(this.teleportMarks"), "命中判定跑纯函数（不在这里手写距离）");

  const useBody = bodyOf(previewSrc, "private useTeleport(");
  check(
    useBody.includes("useTeleportTarget(mark, MARKER_STYLE.teleportNearRadius)"),
    "弹窗点门走共用实现（#1552 起世界里点门也是这一份）",
  );
  // 反证：弹窗里不该再各写一份「走过去」—— 两份迟早漂成「弹窗能走、世界不能」
  check(!useBody.includes("requestMoveToNear("), "弹窗侧不再自己写一遍走过去（走近判定只有一份）");

  const actionSrc = read(path.join(PROJECT_ROOT, "assets/ui/utils/map/teleportAction.ts"));
  check(actionSrc.includes("export function useTeleport("), "共用实现导出 useTeleport");
  check(
    actionSrc.includes("StorageManager.changeOnMap(target.toMapId as MapId, { x: target.toX, y: target.toY })"),
    "换图带上落点（放置行的 toX / toY）",
  );
  check(actionSrc.includes("isNearTeleport(me.x, me.y, target, nearRadius)"), "先判走近（口径仍在纯函数里）");
  check(actionSrc.includes("AutoBattle.requestMoveToNear("), "没走近就自动走过去（与 NPC 点击交互同一条路径）");
  check(
    markerBlock.includes("teleportNearRadius: 120") && /POINT_INTERACT_RADIUS = 120/.test(read(path.join(PROJECT_ROOT, "assets/ui/components/map/MapObjectSpawner.ts"))),
    "弹窗常量与世界常量两处走近半径同值（120，改一处必须同步另一处）",
  );

  const transitionSrc = read(path.join(PROJECT_ROOT, "assets/ui/core/storage/map-transition.ts"));
  check(
    transitionSrc.includes("static changeOnMap(mapId: MapId, landing?: { x: number; y: number })"),
    "changeOnMap 接受落点（其他换图入口不传 → 回复活点）",
  );
  check(
    transitionSrc.includes("MapTransition.pendingLanding = landing ? { x: landing.x, y: landing.y } : null;"),
    "落点在服务端放行之后才记（被拒的换图不留落点）",
  );
  check(transitionSrc.includes("static consumeLanding()"), "落点有取走接口（取走即清 + TTL）");

  const gameMapSrc = read(path.join(PROJECT_ROOT, "assets/ui/components/map/GameMap.ts"));
  check(gameMapSrc.includes("const landing = StorageManager.consumeMapLanding()"), "进图定位先取落点");
  check(gameMapSrc.includes("const restored = this.restoredPosition()"), "再取服务端持久落点（#1812）");
  check(
    gameMapSrc.includes("landing ? new Vec3(landing.x, landing.y, 0) : (restored ?? objectSpawner.getRevivePoint())"),
    "落点优先级：本次传送 > 上次位置 > 复活点",
  );
  check(gameMapSrc.includes("last.mapId !== this.onMapId"), "跨图旧落点一律不恢复");
  check(gameMapSrc.includes("!Number.isFinite(last.x) || !Number.isFinite(last.y)"), "脏坐标不恢复");
  const roleSrc = read(path.join(PROJECT_ROOT, "assets/entities/Role.ts"));
  check(
    roleSrc.includes("lastPosition: { mapId: string; x: number; y: number } | null = null"),
    "角色实体带回服务端落点（老档为 null）",
  );

  finish("✅ 地图传送点：行为与守点全部通过");
}

main();
