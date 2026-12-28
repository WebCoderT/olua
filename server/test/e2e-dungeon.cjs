#!/usr/bin/env node
/**
 * 副本配置 + 运行时专项 e2e（server/test/e2e-dungeon.cjs）
 *
 * 盯的不变量（改副本配置 / 快照 / 实时进程开局与通关结算时必须全绿）：
 *
 * 一、**配置 CRUD**：`POST/PATCH/DELETE /admin/dungeons`
 *    - 单人本人数被强制 1/1（运营填 5~10 也不认）；组队本校验 `min ≤ max`
 *    - 底图不存在 / 底图不是副本地图 / 散场回图是副本地图 / 通关要求为空 / 奖励物品不存在 → 409 `50184`
 *    - id 由服务端分配（请求体传了也不认）、删不存在的 id → 404 `50182`
 *    - 列表按排序值返回、关键字与模式筛得到
 * 二、**快照下发**：`GET /game-config` 的 `dungeons` 段与库同源（含 `clearConditions` / `clearRewards`）
 * 三、**按需开局（单人本）**：`DungeonRuntimeService.enter`
 *    - 第一次开：写一行 `map_instances`（`dungeon_id` / 名单 = 自己 / 人数 1 / `party_id` 空）
 *    - 同一角色再进：复用同一场（不新增行、不重复扣次数）
 *    - 每日次数：进本即扣；用完拒绝 `limit`（`need = dailyLimit`）
 *    - 等级门槛：不够拒绝 `level`（`need = minLevel`）
 * 四、**组队本必须有队伍**：没队伍进组队本拒绝 `party`
 * 五、**通关结算**：`beginRun` + 击杀事件（带 `zoneId` / `slot`）累计
 *    - 通关要求只有 `clear_all`（清光全场）：击杀数达到进本那一刻的怪物总数
 *      → 回调 `onCleared`、`finishRun` 带 `rewards`
 *    - 通关奖励真的发到角色存档（`bindGold` 增加）
 * 六、**删定义拒删**：还有没打完的场次 → 409 `50185`，收场后才能删
 * 七、**聊天指令（#test_dungeon:<id>）**：管理端只读清单与常量同源（1 条、字段齐、无写口）；
 *    `matchChatCommand` 命中/不命中口径；测试模式（`test: true`）在每日次数用完时仍能开局、
 *    不扣次数，但等级门槛照拒
 * 八、**指令真链路（真 WS）**：self 连接发 `chat` 帧 `#test_dungeon:<id>` → 收到
 *    `dungeonEnterResult.ok=true` + 副本场 `world`（`slot` 形如 `iN`）、不广播成聊天、不扣次数；
 *    随后模拟换图重载再发 `worldJoin(副本底图)` 仍留在同一场；坏参数 / 不存在的副本回 `error` 帧；
 *    副本地图 930 不能当普通地图直接进（从 931 发 `worldJoin(930)` → `mapEnterResult` `field=dungeon`）
 * 九、**副本地图刷怪区（副本的怪就来自这里）**：建怪 + 给副本地图 930 画刷怪区；
 *    副本配置里没有怪物字段（副本配置不配怪，所有数据读副本地图自己的配置）
 * 十、**副本地图上的副本房**：按 930 的刷怪区一次铺满（`areaId` = 刷怪区 / `noRespawn` / `fixedMonsters`），
 *    打死不补不重生（`respawnAt=null`、刷新 / 裁剪返回 0、reload 按刷怪区重播一份）；
 *    `preloadRooms` 跳过副本地图；手开测试场（`dungeon_id=0`，底图是副本地图）同样按固定怪铺
 * 十一、**房间隔离**：两个账号进同一副本各开一场（房间键不同）；掉落出现 / 捡走 / 稀有公告
 *    只推本房观看者（另一账号三条连接都收不到）；隔房 `pick` → `not_on_map`；本房能捡
 * 十二、**管理端实时房间数**：`adminSnapshot.data.dungeonRooms`（total + 按副本分组）与
 *    `dungeonRoomCountsOf` 同源；开一场下一帧对应组 +1；手动测试场归到 `dungeonId = 0`
 * 十三、**收场回图（#2402）**：从另一张公共图进本并通关，后台配了 `origin_map_id` 时
 *    直接传送回配置图（不留副本、不退回进本前那张图），未配时才退回进本前那张图
 *
 * 进程内起 Nest（与 e2e-return-stone 同款）：HTTP 验配置，运行期直接注入
 * `DungeonRuntimeService` / `MapInstanceService` / `GameEventsService` 验开局与结算；
 * 第八段走真 WS（三条连接 + 取票）验聊天指令从聊天框进副本的整条链路；
 * 第十一 / 十二段也是真 WS（第二个玩家三条连接 + 管理端 observer 连接）。
 *
 * 用法：先 `npm run build`，再 `node test/e2e-dungeon.cjs`
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-dungeon-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

//#region 临时地图 fixture（必须在 AppModule 之前定好目录）

const RES_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "olua-dungeon-e2e-"));

/** 写一张最小 TMX：几何只由头部的 cols / rows / tile 尺寸决定 */
function writeTmx(id, cols, rows) {
  const dir = path.join(RES_ROOT, "map", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, `${id}.tmx`),
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<map version="1.10" tiledversion="1.11.0" orientation="orthogonal" renderorder="right-down" ` +
      `width="${cols}" height="${rows}" tilewidth="128" tileheight="128" infinite="0" nextlayerid="2" nextobjectid="1">\n` +
      ` <layer id="1" name="ground" width="${cols}" height="${rows}">\n` +
      `  <data encoding="csv">0</data>\n` +
      ` </layer>\n` +
      `</map>\n`,
    "utf8",
  );
}

writeTmx("930", 20, 15); // 副本底图
writeTmx("931", 10, 8); // 散场回图（后台配置）
writeTmx("932", 10, 8); // 另一张公共图（验证「配置回图优先于进本前那张图」）
process.env.MAP_RESOURCES_DIR = RES_ROOT;

// 建怪要 `resourceDir` 命中扫盘清单（#1542）：给一份最小素材目录（一个目录 + stand.plist + 同名 png）
process.env.MONSTER_RESOURCES_DIR = RES_ROOT;
fs.mkdirSync(path.join(RES_ROOT, "monster", "out", "dungeon_wolf", "stand"), { recursive: true });
fs.writeFileSync(path.join(RES_ROOT, "monster", "out", "dungeon_wolf", "stand", "stand.plist"), "");
fs.mkdirSync(path.join(RES_ROOT, "monster", "icon"), { recursive: true });
fs.writeFileSync(path.join(RES_ROOT, "monster", "icon", "dungeon_wolf.png"), "");

//#endregion

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { DungeonRuntimeService } = require("../dist/modules/realtime/dungeon-runtime.service");
const { MapInstanceService, roomKeyOf } = require("../dist/modules/world/map-instance.service");
const { WorldService } = require("../dist/modules/world/world.service");
const { GameEventsService } = require("../dist/common/events/game-events.service");
const { DatabaseService } = require("../dist/database/database.service");
const { DropService } = require("../dist/modules/realtime/drop.service");
const { RoomManager } = require("../dist/modules/world/room/room.manager");
const { matchChatCommand, CHAT_COMMANDS } = require("../dist/common/constants/chat-commands");
const WebSocket = require("ws");

//#region 断言小工具（与 e2e-return-stone 同款口径）

let passed = 0;
const failures = [];

function check(condition, label, extra) {
  if (condition) {
    passed += 1;
    return true;
  }
  failures.push(extra === undefined ? label : `${label}（实际：${extra}）`);
  return false;
}

function checkEqual(actual, expected, label) {
  return check(actual === expected, label, `${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
}

function group(title) {
  console.log(`\n— ${title} —`);
}

function finish(message) {
  fs.rmSync(RES_ROOT, { recursive: true, force: true });
  console.log("");
  if (failures.length === 0) {
    console.log(`${message}（共 ${passed} 条断言）`);
    process.exit(0);
  }
  console.log(`FAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
  failures.forEach((item, index) => console.log(`  ${index + 1}. ${item}`));
  process.exit(1);
}

//#endregion

/** 管理端请求所在的区（#960） */
const ADMIN_ZONE = 1;

let baseUrl = "";

async function api(method, route, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}/${route}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const envelope = await response.json().catch(() => null);
  return {
    status: response.status,
    code: envelope ? envelope.code : -1,
    message: envelope && typeof envelope.message === "string" ? envelope.message : "",
    data: envelope ? envelope.data : null,
  };
}

async function startApp() {
  const app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
  app.setGlobalPrefix("api");
  app.useGlobalPipes(httpValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new TransformInterceptor());
  await app.listen(0);
  baseUrl = `${await app.getUrl()}/api`;
  return app;
}

/** 解析角色存档（发奖断言用） */
function roleDataOf(db, roleId) {
  const row = db.get("SELECT data FROM roles WHERE id = ?", [roleId]);
  return row ? JSON.parse(row.data) : null;
}

(async () => {
  let app = null;
  const sockets = [];
  try {
    //#region 零、准备：起服 → 超管 / 玩家 / 角色 → 两张图

    group("零、准备：起服 → 超管与玩家 → 建号 → 副本底图 + 散场回图");

    app = await startApp();
    check(true, "进程内起服（realtime 入口）成功");

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_dungeon", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = superAdmin.data && superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "注册超管拿到令牌", superAdmin.message);

    const player = await api("POST", "auth/register", { body: { username: "dg_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家拿到令牌", player.message);

    const role = await api("POST", "roles", {
      token: playerToken,
      body: { name: "副本哥", occupation: "1", sex: "1" },
    });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号成功", role.message);
    check(role.data && role.data.online === true, "建号即在线（通关发奖要求在线角色）", JSON.stringify(role.data && role.data.online));

    const createMap = async (id, label, type) => {
      const res = await api("POST", "admin/maps", {
        token: adminToken,
        zoneId: ADMIN_ZONE,
        body: { id, label, type, level: 0, tmxId: id },
      });
      check(res.code === 0, `建图 ${id}（${label} / type=${type}）`, res.message);
      return res;
    };

    const dungeonMapRes = await createMap("930", "试炼古墓", "3"); // type=3 副本地图：只在开副本时用
    const DUNGEON_MAP = dungeonMapRes.data && dungeonMapRes.data.id;
    const townMapRes = await createMap("931", "青溪村", "0");
    const TOWN_MAP = townMapRes.data && townMapRes.data.id;

    const dungeons = app.get(DungeonRuntimeService);
    const instanceService = app.get(MapInstanceService);
    const events = app.get(GameEventsService);
    const db = app.get(DatabaseService);
    const world = app.get(WorldService);
    const drops = app.get(DropService);
    const roomManager = app.get(RoomManager);
    const accountId = db.get("SELECT account_id FROM roles WHERE id = ?", [roleId]).account_id;
    // 通关发奖的收件人是「此刻真在这间房里的人」：进房登记一条观看者（等价于 WS 附着）
    const attachViewer = (row) => world.join(roomKeyOf(row), accountId);
    const tick = () => new Promise((resolve) => setImmediate(resolve));

    //#endregion

    //#region 一、配置 CRUD 与校验

    group("一、配置 CRUD：单人本人数强制 1/1、组队本校验人数、非法配置 409");

    const solo = await api("POST", "admin/dungeons", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        label: "试炼之地",
        description: "e2e 单人本",
        sort: 5,
        mode: "solo",
        mapId: DUNGEON_MAP,
        originMapId: TOWN_MAP,
        ttlMs: 600_000,
        minLevel: 0,
        dailyLimit: 0,
        minPlayers: 5,
        maxPlayers: 10,
        clearConditions: [{ type: "clear_all" }],
        clearRewards: { bindGold: 100, exp: 50, items: [] },
      },
    });
    check(solo.code === 0, "建单人副本", solo.message);
    const soloId = solo.data && solo.data.id;
    check(typeof soloId === "string" && /^[0-9a-f-]{36}$/.test(soloId), "新建不填 id，服务端分配 UUID", JSON.stringify(soloId));
    checkEqual(solo.data && solo.data.minPlayers, 1, "单人本最少人数被强制 1");
    checkEqual(solo.data && solo.data.maxPlayers, 1, "单人本最多人数被强制 1");
    checkEqual(solo.data && solo.data.mode, "solo", "模式落库");
    checkEqual(solo.data && solo.data.originMapId, TOWN_MAP, "散场回图落库");
    checkEqual(solo.data && solo.data.sort, 5, "排序值落库");
    checkEqual(solo.data && solo.data.enabled, true, "缺省上架");

    const withId = await api("POST", "admin/dungeons", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: "trial_solo", label: "手填 id 不认", mapId: DUNGEON_MAP, clearConditions: [{ type: "clear_all" }] },
    });
    check(withId.code === 0, "请求体里带 id 也能建（白名单忽略、服务端自己分配）", withId.message);
    check(
      withId.data && typeof withId.data.id === "string" && /^[0-9a-f-]{36}$/.test(withId.data.id) && withId.data.id !== soloId,
      "id 是服务端新分配的 UUID，不是请求体里传的那个",
      JSON.stringify(withId.data && withId.data.id),
    );
    const dropped = await api("DELETE", `admin/dungeons/${withId.data && withId.data.id}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    checkEqual(dropped.data && dropped.data.removed, 1, "删掉这条多出来的");
    checkEqual(dropped.data && dropped.data.id, withId.data && withId.data.id, "删除回执带被删的 id（UUID）");

    const badMap = await api("POST", "admin/dungeons", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "底图不存在", mapId: "999", clearConditions: [{ type: "clear_all" }] },
    });
    checkEqual(badMap.status, 409, "底图不存在 → 409");
    checkEqual(badMap.code, 50184, "码是 50184（配置不合法）");
    check(badMap.message.includes("999"), "消息点名底图 id", badMap.message);

    const noConditions = await api("POST", "admin/dungeons", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "没有通关要求", mapId: DUNGEON_MAP, clearConditions: [] },
    });
    checkEqual(noConditions.status, 409, "通关要求为空 → 409");
    checkEqual(noConditions.code, 50184, "码是 50184");

    const notDungeonMap = await api("POST", "admin/dungeons", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        label: "底图不是副本地图",
        mapId: TOWN_MAP,
        clearConditions: [{ type: "clear_all" }],
      },
    });
    checkEqual(notDungeonMap.status, 409, "底图不是副本地图 → 409");
    checkEqual(notDungeonMap.code, 50184, "码是 50184");
    check(
      notDungeonMap.message.includes("副本地图") && notDungeonMap.message.includes(TOWN_MAP),
      "消息点名 931 不是副本地图",
      notDungeonMap.message,
    );

    const originDungeon = await api("POST", "admin/dungeons", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        label: "散场回副本地图",
        mapId: DUNGEON_MAP,
        originMapId: DUNGEON_MAP,
        clearConditions: [{ type: "clear_all" }],
      },
    });
    checkEqual(originDungeon.status, 409, "散场回图不能是副本地图 → 409");
    checkEqual(originDungeon.code, 50184, "码是 50184");
    check(
      originDungeon.message.includes("散场回图") && originDungeon.message.includes("副本地图"),
      "文案点名散场回图不能是副本地图",
      originDungeon.message,
    );

    const ghostItem = await api("POST", "admin/dungeons", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        label: "奖励物品不存在",
        mapId: DUNGEON_MAP,
        clearConditions: [{ type: "clear_all" }],
        clearRewards: { items: [{ goodId: "no_such_item", count: 1 }] },
      },
    });
    checkEqual(ghostItem.code, 50184, "奖励物品不存在 → 50184");

    const killRejected = await api("POST", "admin/dungeons", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "旧击杀条件", mapId: DUNGEON_MAP, clearConditions: [{ type: "kill", count: 1 }] },
    });
    checkEqual(killRejected.status, 400, "通关要求只接受 clear_all：kill → DTO 层 400");

    const badParty = await api("POST", "admin/dungeons", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        label: "人数反了",
        mode: "party",
        mapId: DUNGEON_MAP,
        minPlayers: 3,
        maxPlayers: 2,
        clearConditions: [{ type: "clear_all" }],
      },
    });
    checkEqual(badParty.status, 409, "组队本 min > max → 409");
    checkEqual(badParty.code, 50184, "码是 50184");

    const party = await api("POST", "admin/dungeons", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        label: "组队试炼",
        sort: 9,
        mode: "party",
        mapId: DUNGEON_MAP,
        minPlayers: 2,
        maxPlayers: 2,
        clearConditions: [{ type: "clear_all" }],
        clearRewards: { exp: 10, items: [] },
      },
    });
    check(party.code === 0, "建组队副本（清光本场）", party.message);
    const partyId = party.data && party.data.id;
    checkEqual(party.data && party.data.minPlayers, 2, "组队本最少人数保留");
    checkEqual(party.data && party.data.maxPlayers, 2, "组队本最多人数保留");
    checkEqual(party.data && party.data.clearConditions[0] && party.data.clearConditions[0].type, "clear_all", "清光条件落库");

    const allKill = await api("POST", "admin/dungeons", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        label: "清场试炼",
        sort: 1,
        mapId: DUNGEON_MAP,
        minLevel: 10,
        clearConditions: [{ type: "clear_all" }],
        clearRewards: { bindGold: 5, exp: 0, items: [] },
      },
    });
    check(allKill.code === 0, "建清场副本（等级门槛 10）", allKill.message);
    const allId = allKill.data && allKill.data.id;

    const listed = await api("GET", "admin/dungeons?page=1&size=50", { token: adminToken, zoneId: ADMIN_ZONE });
    check(listed.code === 0, "列表能读", listed.message);
    const listIds = ((listed.data && listed.data.list) || []).map((item) => item.id);
    checkEqual(
      listIds.join(","),
      [allId, soloId, partyId].join(","),
      "按排序值升序（1 / 5 / 9），id 是服务端分配的那几个",
    );

    const byKeyword = await api("GET", `admin/dungeons?page=1&size=50&keyword=${encodeURIComponent("试炼")}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    const keywordIds = ((byKeyword.data && byKeyword.data.list) || []).map((item) => item.id);
    check(
      keywordIds.includes(soloId) && keywordIds.includes(allId) && keywordIds.includes(partyId),
      "关键字按名称能筛到三条",
      keywordIds.join(","),
    );

    const byMode = await api("GET", "admin/dungeons?page=1&size=50&mode=party", { token: adminToken, zoneId: ADMIN_ZONE });
    const modeIds = ((byMode.data && byMode.data.list) || []).map((item) => item.id);
    checkEqual(modeIds.join(","), String(partyId), "按模式只筛出组队本");

    const patched = await api("PATCH", `admin/dungeons/${soloId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "试炼之地（改）", dailyLimit: 1 },
    });
    check(patched.code === 0, "PATCH 部分更新", patched.message);
    checkEqual(patched.data && patched.data.label, "试炼之地（改）", "名称改了");
    checkEqual(patched.data && patched.data.dailyLimit, 1, "每日次数改成 1");
    checkEqual(patched.data && patched.data.clearConditions.length, 1, "没传的通关要求原样保留");

    const missing = await api("PATCH", "admin/dungeons/999999", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "x" },
    });
    checkEqual(missing.status, 404, "改不存在的副本 → 404");
    checkEqual(missing.code, 50182, "码是 50182");

    //#endregion

    //#region 二、快照下发

    group("二、配置快照：`dungeons` 段与库同源");

    const snapshot = await api("GET", "game-config", { token: playerToken });
    check(snapshot.code === 0, "配置快照能读", snapshot.message);
    const snapshotRows = (snapshot.data && snapshot.data.dungeons) || [];
    check(Array.isArray(snapshotRows), "快照带 `dungeons` 段", JSON.stringify(snapshotRows));
    checkEqual(snapshotRows.length, 3, "三条副本都在快照里（含下架前的全部定义）");
    const soloRow = snapshotRows.find((row) => row.id === soloId);
    check(!!soloRow, "快照里有刚建的单人本（按数字 id 找得到）");
    checkEqual(soloRow && soloRow.label, "试炼之地（改）", "快照里的名称是改后的");
    checkEqual(soloRow && soloRow.clearRewards && soloRow.clearRewards.bindGold, 100, "快照带通关奖励");
    checkEqual(soloRow && soloRow.clearConditions[0] && soloRow.clearConditions[0].type, "clear_all", "快照带通关条件（清光全场）");
    check(!soloRow || !("monsters" in soloRow), "快照副本行不再有独立怪物字段");

    //#endregion

    //#region 三、按需开局（单人本 / 每日次数 / 等级门槛）

    group("三、按需开局：单人本开一场、重进复用、每日次数进本即扣、等级门槛");

    const firstDay = Math.floor((Date.now() - 5 * 3_600_000) / 86_400_000);
    const dailyCount = () =>
      db.get("SELECT count FROM dungeon_daily WHERE role_id = ? AND dungeon_id = ? AND day >= ?", [roleId, soloId, firstDay - 1]);
    check(dailyCount() === undefined, "开局前没有 daily 行");

    const enter1 = dungeons.enter({ zoneId: ADMIN_ZONE, roleId, totalLevel: 1, dungeonId: soloId, now: Date.now() });
    check(enter1.ok === true, "首次 enter 成功", JSON.stringify(enter1));
    const row1 = enter1.ok ? enter1.row : null;
    checkEqual(row1 && row1.dungeon_id, soloId, "场次行带上 dungeon_id（数字）");
    checkEqual(row1 && row1.party_id, "", "单人本 party_id 为空");
    checkEqual(row1 && row1.max_players, 1, "单人本人数上限 1");
    checkEqual(row1 && row1.origin_map_id, TOWN_MAP, "场次行记了散场回图");
    checkEqual(row1 && row1.ttl_ms, 600_000, "场次行记了时限");
    check(
      row1 && JSON.parse(row1.owner_role_ids).join(",") === roleId,
      "名单只有自己",
      row1 && row1.owner_role_ids,
    );
    checkEqual(dailyCount() && dailyCount().count, 1, "进本即扣：daily 行 count = 1");
    const instanceCount = () =>
      db.count("SELECT COUNT(1) AS total FROM map_instances WHERE dungeon_id = ?", [soloId]);
    checkEqual(instanceCount(), 1, "库里只有一场这个副本的场次");

    const enter2 = dungeons.enter({ zoneId: ADMIN_ZONE, roleId, totalLevel: 1, dungeonId: soloId, now: Date.now() });
    check(enter2.ok === true && enter2.row.id === row1.id, "再进复用同一场（同 id）", JSON.stringify(enter2));
    checkEqual(instanceCount(), 1, "复用不新增场次行");
    checkEqual(dailyCount() && dailyCount().count, 1, "复用不重复扣次数");

    const enterLevel = dungeons.enter({ zoneId: ADMIN_ZONE, roleId, totalLevel: 5, dungeonId: allId, now: Date.now() });
    check(enterLevel.ok === false && enterLevel.field === "level", "等级不够拒绝 `level`", JSON.stringify(enterLevel));
    checkEqual(enterLevel.need, 10, "need = 等级门槛 10");

    const enterPartySolo = dungeons.enter({ zoneId: ADMIN_ZONE, roleId, totalLevel: 999, dungeonId: partyId, now: Date.now() });
    check(enterPartySolo.ok === false && enterPartySolo.field === "party", "没队伍进组队本拒绝 `party`", JSON.stringify(enterPartySolo));

    const delInUse = await api("DELETE", `admin/dungeons/${soloId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(delInUse.status, 409, "还有没打完的场次 → 拒删 409");
    checkEqual(delInUse.code, 50181 + 4, "码是 50185（场次还在用）");

    instanceService.markClosed(row1, "expired", Date.now());
    const enterLimit = dungeons.enter({ zoneId: ADMIN_ZONE, roleId, totalLevel: 1, dungeonId: soloId, now: Date.now() });
    check(enterLimit.ok === false && enterLimit.field === "limit", "次数用完拒绝 `limit`", JSON.stringify(enterLimit));
    checkEqual(enterLimit.need, 1, "need = 每日上限 1");
    checkEqual(dailyCount() && dailyCount().count, 1, "被拒时不扣次数");

    //#endregion

    //#region 四、组队本的场次行形态 + 拒删

    group("四、组队本场次行：party_id 落行、名单是整队；拒删与删除");

    const partyRow = instanceService.openDungeonInstance({
      zoneId: ADMIN_ZONE,
      dungeonId: partyId,
      mapId: DUNGEON_MAP,
      originMapId: DUNGEON_MAP,
      ownerRoleIds: [roleId, "role_teammate"],
      maxPlayers: 2,
      ttlMs: 600_000,
      partyId: "party_e2e_1",
      now: Date.now(),
    });
    checkEqual(partyRow.party_id, "party_e2e_1", "组队场次行带上 party_id");
    checkEqual(partyRow.max_players, 2, "组队场次行人数上限 2");

    const delPartyInUse = await api("DELETE", `admin/dungeons/${partyId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(delPartyInUse.status, 409, "组队本场次还在 → 拒删 409");
    checkEqual(delPartyInUse.code, 50185, "码是 50185（场次还在用）");

    instanceService.markClosed(partyRow, "forced", Date.now());
    const delParty = await api("DELETE", `admin/dungeons/${partyId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(delParty.code === 0, "收场后能删", delParty.message);
    checkEqual(delParty.data && delParty.data.removed, 1, "回执带 removed = 1");

    const delAgain = await api("DELETE", `admin/dungeons/${partyId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(delAgain.status, 404, "再删一次 → 404");
    checkEqual(delAgain.code, 50182, "码是 50182");

    //#endregion

    //#region 五、通关结算：clear_all（清光全场）+ 发奖 + onCleared

    group("五、通关结算：击杀事件按房间累计、凑满发奖、回调 onCleared");

    const clearedRows = [];
    const realOnCleared = dungeons.onCleared;
    dungeons.onCleared = (row) => clearedRows.push(row);
    // 上一段把这个单人本的 daily 用完了：换一次 dailyLimit=0，开一场干净的
    const patchedFree = await api("PATCH", `admin/dungeons/${soloId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { dailyLimit: 0 },
    });
    check(patchedFree.code === 0, "把单人本每日次数改回不限", patchedFree.message);

    const runEnter = dungeons.enter({ zoneId: ADMIN_ZONE, roleId, totalLevel: 20, dungeonId: soloId, now: Date.now() });
    check(runEnter.ok === true, "单人本再开一场（不被旧场次挡）", JSON.stringify(runEnter));
    const runRow = runEnter.ok ? runEnter.row : null;
    check(runRow && runRow.id !== row1.id, "被收场的旧场次不复用");
    attachViewer(runRow);
    dungeons.beginRun(runRow, 2);

    const goldBefore = (roleDataOf(db, roleId) || {}).bindGold || 0;
    const kill = async (times, slot) => {
      for (let i = 0; i < times; i += 1) {
        events.emit("monster:killed", {
          accountId,
          roleId,
          roleName: "副本哥",
          monsterKey: "dungeon_wolf",
          monsterLabel: "试炼狼",
          monsterTier: "normal",
          mapId: DUNGEON_MAP,
          x: 1,
          y: 1,
          zoneId: ADMIN_ZONE,
          slot,
        });
      }
      await tick();
    };

    await kill(1, runRow.slot);
    checkEqual(clearedRows.length, 0, "只杀 1 只还没通关（本场 2 只，clear_all 要求杀满）");
    await kill(1, runRow.slot);
    checkEqual(clearedRows.length, 1, "第 2 只击杀触发通关回调");
    check(clearedRows[0] && clearedRows[0].id === runRow.id, "回调带的就是这一场的行");

    const goldAfter = (roleDataOf(db, roleId) || {}).bindGold || 0;
    checkEqual(goldAfter - goldBefore, 100, "通关奖励发进存档（bindGold +100）");

    const summary = dungeons.finishRun(runRow, "cleared");
    check(!!summary, "finishRun 返回摘要");
    checkEqual(summary && summary.result, "cleared", "摘要 result = cleared");
    checkEqual(summary && summary.rewards && summary.rewards.bindGold, 100, "摘要带奖励");
    checkEqual(summary && summary.kills, 2, "摘要带本场击杀数");
    checkEqual(summary && summary.mailedAccounts.length, 0, "没转邮件");

    // 别的房间（slot 对不上）的击杀不进这一场的账：再开一场，往不存在的 slot 上灌击杀
    const runEnter2 = dungeons.enter({ zoneId: ADMIN_ZONE, roleId, totalLevel: 20, dungeonId: soloId, now: Date.now() });
    check(runEnter2.ok === true, "再开一场验「别的房间的击杀不串账」", JSON.stringify(runEnter2));
    const runRow2 = runEnter2.ok ? runEnter2.row : null;
    attachViewer(runRow2);
    dungeons.beginRun(runRow2, 1);
    clearedRows.length = 0;
    await kill(5, "no_such_slot");
    checkEqual(clearedRows.length, 0, "别的房间（slot 对不上）的击杀不触发这一场通关");
    const summary2 = dungeons.finishRun(runRow2, "forced");
    checkEqual(summary2 && summary2.kills, 0, "别的房间的击杀没记进这一场");

    //#endregion

    //#region 六、clear_all 用进本那一刻的怪物总数

    group("六、clear_all：击杀数达到进本时怪物总数才通关");

    const allEnter = dungeons.enter({ zoneId: ADMIN_ZONE, roleId, totalLevel: 20, dungeonId: allId, now: Date.now() });
    check(allEnter.ok === true, "等级够了能进清场副本", JSON.stringify(allEnter));
    const allRow = allEnter.ok ? allEnter.row : null;
    attachViewer(allRow);
    dungeons.beginRun(allRow, 2);
    clearedRows.length = 0;
    const killAll = async (times) => {
      for (let i = 0; i < times; i += 1) {
        events.emit("monster:killed", {
          accountId,
          roleId,
          roleName: "副本哥",
          monsterKey: "skeleton",
          monsterLabel: "骷髅",
          monsterTier: "normal",
          mapId: DUNGEON_MAP,
          x: 1,
          y: 1,
          zoneId: ADMIN_ZONE,
          slot: allRow.slot,
        });
      }
      await tick();
    };
    await killAll(1);
    checkEqual(clearedRows.length, 0, "清场要求 2 只：1 只时不通关");
    await killAll(1);
    checkEqual(clearedRows.length, 1, "杀满 2 只触发通关（clear_all 按进本时怪物总数）");

    //#endregion

    //#region 七、聊天指令：只读清单 + 文本匹配 + 测试模式只免每日次数

    group("七、聊天指令：管理端只读清单、文本匹配、测试模式只免每日次数");

    const cmdList = await api("GET", "admin/chat-commands", { token: adminToken, zoneId: ADMIN_ZONE });
    check(cmdList.code === 0, "管理端指令清单能读", cmdList.message);
    const commands = (cmdList.data && cmdList.data.list) || [];
    checkEqual(cmdList.data && cmdList.data.total, 1, "先只有一条指令（#test_dungeon）");
    checkEqual(commands.length, CHAT_COMMANDS.length, "接口条数与常量同源");
    const testCmd = commands[0] || {};
    checkEqual(testCmd.key, "test_dungeon", "指令标识 key");
    checkEqual(testCmd.label, "测试进入副本", "指令名称");
    checkEqual(testCmd.prefix, "#test_dungeon:", "触发前缀");
    checkEqual(testCmd.usage, "#test_dungeon:<副本id>", "用法写法");
    check(
      /^#test_dungeon:[0-9a-f-]{36}$/.test(String(testCmd.example)),
      "示例（UUID 形状的副本 id）",
      String(testCmd.example),
    );
    checkEqual(testCmd.testMode, true, "标为测试模式");
    check(
      Array.isArray(testCmd.params) && testCmd.params.length === 1 && testCmd.params[0].name === "副本id",
      "参数列有「副本id」",
      JSON.stringify(testCmd.params),
    );
    check(Array.isArray(testCmd.notes) && testCmd.notes.length >= 1, "带补充说明");

    const cmdDenied = await api("GET", "admin/chat-commands", { token: playerToken, zoneId: ADMIN_ZONE });
    check(
      cmdDenied.status === 401 || cmdDenied.status === 403,
      "玩家令牌读管理端指令清单被拒",
      `status=${cmdDenied.status}`,
    );

    const cmdWrite = await api("POST", "admin/chat-commands", { token: adminToken, zoneId: ADMIN_ZONE, body: {} });
    checkEqual(cmdWrite.status, 404, "只读页：没有写入口（POST → 404）");

    const hit = matchChatCommand("#test_dungeon:7");
    check(!!hit && hit.command.key === "test_dungeon" && hit.arg === "7", "匹配：#test_dungeon:7 → 参数 7", JSON.stringify(hit && hit.arg));
    const padded = matchChatCommand("  #test_dungeon: 12  ");
    check(!!padded && padded.arg === "12", "首尾空白忽略、参数再 trim", JSON.stringify(padded && padded.arg));
    const emptyArg = matchChatCommand("#test_dungeon:");
    check(!!emptyArg && emptyArg.arg === "", "缺参数仍命中前缀（由执行方报用法）");
    checkEqual(matchChatCommand("#test_dungeon"), null, "缺冒号不命中（照常当聊天发）");
    checkEqual(matchChatCommand("来打 #test_dungeon:1"), null, "句中出现不命中");
    checkEqual(matchChatCommand("#other"), null, "没登记的指令不命中");
    checkEqual(matchChatCommand("今天天气不错"), null, "普通文本不命中");

    // 把单人本的场次全收场、次数上限压到 1：此时再看「正常进本被拒、测试模式仍进」才是真的
    for (const row of db.all("SELECT * FROM map_instances WHERE dungeon_id = ?", [soloId])) {
      instanceService.markClosed(row, "forced", Date.now());
    }
    const patchedLimit = await api("PATCH", `admin/dungeons/${soloId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { dailyLimit: 1 },
    });
    check(patchedLimit.code === 0, "把单人本每日次数改成 1", patchedLimit.message);
    const countBeforeCommand = dailyCount().count || 0;
    check(countBeforeCommand >= 1, "此刻今日次数已经用过（≥ 1 次）", String(countBeforeCommand));

    const normalBlocked = dungeons.enter({ zoneId: ADMIN_ZONE, roleId, totalLevel: 20, dungeonId: soloId, now: Date.now() });
    check(normalBlocked.ok === false && normalBlocked.field === "limit", "次数用完：正常进本仍被拒 `limit`", JSON.stringify(normalBlocked));

    const testEnter = dungeons.enter({ zoneId: ADMIN_ZONE, roleId, totalLevel: 20, dungeonId: soloId, test: true, now: Date.now() });
    check(testEnter.ok === true, "测试模式：次数用完仍能开一场", JSON.stringify(testEnter));
    checkEqual(dailyCount().count, countBeforeCommand, "测试模式不扣每日次数");
    const testLevel = dungeons.enter({ zoneId: ADMIN_ZONE, roleId, totalLevel: 5, dungeonId: allId, test: true, now: Date.now() });
    check(testLevel.ok === false && testLevel.field === "level", "测试模式也要过等级门槛（其余流程不变）", JSON.stringify(testLevel));

    //#endregion

    //#region 八、指令真链路：WS 聊天框发指令

    group("八、指令真链路：WS 发聊天指令 → dungeonEnterResult + 副本场 world；坏参数回 error；切图留在原场");

    // 再收一次场：让指令这条路是「真开一场」，而不是复用上面直调服务开的场
    for (const row of db.all("SELECT * FROM map_instances WHERE dungeon_id = ?", [soloId])) {
      instanceService.markClosed(row, "forced", Date.now());
    }
    const dailyBeforeWs = dailyCount().count || 0;

    // 新号还没有位置记录（`mapAt` 缺失）：只准进「落地图」——把 931 设为落地图（type 0、等级 0）
    const setStart = await api("PATCH", "admin/maps/initial", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { mapId: TOWN_MAP },
    });
    check(setStart.code === 0, "把 931 设为落地图（供新号先进公共图）", setStart.message);

    const selected = await api("POST", `roles/${roleId}/select`, { token: playerToken });
    check(selected.code === 0, "选角（WS 握手要在线角色）", selected.message);
    const ticketRes = await api("POST", "realtime/ticket", { token: playerToken });
    const ticket = ticketRes.data || {};
    check(
      ticketRes.code === 0 && !!ticket.channels && !!ticket.channels.self && !!ticket.channels.map && !!ticket.channels.combat,
      "取票三张",
      ticketRes.message,
    );

    const wsBase = baseUrl.replace(/^http/, "ws");
    const connectWs = (url) =>
      new Promise((resolve) => {
        const socket = new WebSocket(url);
        const frames = [];
        const state = { socket, frames, welcome: null };
        const timer = setTimeout(() => resolve(state), 3000);
        socket.on("message", (raw) => {
          try {
            const frame = JSON.parse(String(raw));
            frames.push(frame);
            if (frame.type === "welcome") {
              state.welcome = frame;
              clearTimeout(timer);
              resolve(state);
            }
          } catch {
            /* ignore */
          }
        });
        socket.on("close", () => {
          clearTimeout(timer);
          resolve(state);
        });
        socket.on("error", () => undefined);
      });

    const selfCon = await connectWs(`${wsBase}/realtime?ticket=${encodeURIComponent(ticket.channels.self)}`);
    const mapCon = await connectWs(`${wsBase}/realtime/map?ticket=${encodeURIComponent(ticket.channels.map)}`);
    const combatCon = await connectWs(`${wsBase}/realtime/combat?ticket=${encodeURIComponent(ticket.channels.combat)}`);
    sockets.push(selfCon.socket, mapCon.socket, combatCon.socket);
    check(!!selfCon.welcome && !!mapCon.welcome && !!combatCon.welcome, "三条连接都握手成功");
    const allFrames = () => [...selfCon.frames, ...mapCon.frames, ...combatCon.frames];
    const worldFramesOf = (conn) => conn.frames.filter((f) => f.type === "world");
    const errorTextsOf = (conn) =>
      conn.frames.filter((f) => f.type === "error").map((f) => String(f.data && f.data.message));
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // 等某一帧到齐（按条件轮询，不靠固定睡眠猜时间）
    const waitFor = async (predicate, timeoutMs = 3000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (predicate()) return true;
        await wait(50);
      }
      return predicate();
    };

    // 先落到公共图 931（副本散场回的那张图）
    selfCon.socket.send(JSON.stringify({ type: "worldJoin", data: { mapId: TOWN_MAP } }));
    await waitFor(() => worldFramesOf(mapCon).some((f) => f.data && f.data.mapId === TOWN_MAP));
    const joinFrame = worldFramesOf(mapCon).pop();
    check(!!joinFrame && joinFrame.data.mapId === TOWN_MAP, "先落地到公共图 931", JSON.stringify(joinFrame && joinFrame.data.mapId));

    // 真实客户端进图后会立刻开始报位置：聊天与指令的身份（在场条目）来自这一帧
    selfCon.socket.send(JSON.stringify({ type: "pos", data: { mapId: TOWN_MAP, x: 100, y: 100, hp: 100, moving: false } }));
    await wait(200);

    // 副本地图不能当普通地图直接进：站在 931 上 worldJoin(930) → 被拒 field = dungeon、不发 world 帧
    const deniedMark = mapCon.frames.length;
    selfCon.socket.send(JSON.stringify({ type: "worldJoin", data: { mapId: DUNGEON_MAP } }));
    await waitFor(() =>
      selfCon.frames.some((f) => f.type === "mapEnterResult" && f.data && f.data.mapId === DUNGEON_MAP && f.data.ok === false),
    );
    const deniedFrame = selfCon.frames.filter((f) => f.type === "mapEnterResult" && f.data && f.data.mapId === DUNGEON_MAP).pop();
    check(
      !!deniedFrame && deniedFrame.data.ok === false && deniedFrame.data.field === "dungeon",
      "普通 worldJoin 副本地图 930 → 被拒 field = dungeon",
      JSON.stringify(deniedFrame && deniedFrame.data),
    );
    await wait(150);
    check(
      !mapCon.frames.slice(deniedMark).some((f) => f.type === "world" && f.data && f.data.mapId === DUNGEON_MAP),
      "被拒后不登记观看者、不发 930 的 world 帧",
      JSON.stringify(mapCon.frames.slice(deniedMark).map((f) => f.type)),
    );

    // 聊天框发指令：应当当成「进副本」执行，走正常进本流程回帧
    selfCon.socket.send(JSON.stringify({ type: "chat", data: { channel: "world", text: `#test_dungeon:${soloId}` } }));
    await waitFor(() => allFrames().some((f) => f.type === "dungeonEnterResult"));
    await waitFor(() => worldFramesOf(mapCon).some((f) => f.data && f.data.mapId === DUNGEON_MAP));
    await wait(150);
    const enterResults = allFrames().filter((f) => f.type === "dungeonEnterResult");
    const enterResult = enterResults[enterResults.length - 1];
    check(
      !!enterResult && enterResult.data && enterResult.data.ok === true && enterResult.data.dungeonId === soloId,
      "聊天指令回 dungeonEnterResult.ok = true",
      JSON.stringify(enterResult && enterResult.data),
    );
    checkEqual(enterResult && enterResult.data && enterResult.data.mapId, DUNGEON_MAP, "回执带副本底图 930");
    const instanceWorld = worldFramesOf(mapCon).pop();
    const instanceSlot = instanceWorld && instanceWorld.data && instanceWorld.data.slot;
    check(
      !!instanceWorld && instanceWorld.data.mapId === DUNGEON_MAP,
      "收到副本场的 world 帧（map 频道）",
      JSON.stringify(instanceWorld && instanceWorld.data && instanceWorld.data.mapId),
    );
    check(typeof instanceSlot === "string" && instanceSlot.startsWith("i"), "落进副本场（slot 形如 iN）", String(instanceSlot));
    check(
      !allFrames().some((f) => f.type === "chat" && JSON.stringify(f.data).includes("#test_dungeon")),
      "指令不当聊天广播出去",
    );
    checkEqual(dailyCount().count, dailyBeforeWs, "指令进本也不扣每日次数");

    // 客户端因换图重载场景后会再发一次 worldJoin（目标 = 副本底图）：必须留在同一场，不被选去公共线
    const worldsBeforeReload = worldFramesOf(mapCon).length;
    selfCon.socket.send(JSON.stringify({ type: "worldJoin", data: { mapId: DUNGEON_MAP } }));
    await waitFor(() => worldFramesOf(mapCon).length > worldsBeforeReload);
    const stayedWorld = worldFramesOf(mapCon).pop();
    check(
      !!stayedWorld && stayedWorld.data.mapId === DUNGEON_MAP && stayedWorld.data.slot === instanceSlot,
      "重载后 worldJoin 仍在同一副本场（slot 不变）",
      JSON.stringify(stayedWorld && { map: stayedWorld.data.mapId, slot: stayedWorld.data.slot, roomId: stayedWorld.data.roomId }),
    );

    // 参数不是正整数 → error 帧报用法
    selfCon.socket.send(JSON.stringify({ type: "chat", data: { channel: "world", text: "#test_dungeon:abc" } }));
    await waitFor(() => errorTextsOf(selfCon).some((m) => m.includes("用法：#test_dungeon:<副本id>")));
    const errorsAfterBadArg = errorTextsOf(selfCon);
    check(
      errorsAfterBadArg.some((f) => f.includes("用法：#test_dungeon:<副本id>")),
      "参数不是正整数 → error 帧报用法",
      JSON.stringify(errorsAfterBadArg),
    );

    // 副本不存在（UUID 形状但库里没有）→ error 帧点名 id
    const ghostId = "00000000-0000-4000-8000-000000000000";
    selfCon.socket.send(JSON.stringify({ type: "chat", data: { channel: "world", text: `#test_dungeon:${ghostId}` } }));
    await waitFor(() => errorTextsOf(selfCon).some((m) => m.includes(`没有 id 为 ${ghostId} 的副本`)));
    const errorsAfterGhost = errorTextsOf(selfCon);
    check(
      errorsAfterGhost.some((f) => f.includes(`没有 id 为 ${ghostId} 的副本`)),
      "副本不存在 → error 帧点名 id",
      JSON.stringify(errorsAfterGhost),
    );

    //#endregion

    //#region 九、副本地图刷怪区（副本房的怪就来自这里）

    group("九、副本地图刷怪区：建怪 → 给副本地图 930 画一个刷怪区（副本的怪就来自这里）");

    const ZERO_ATTRIBUTES = {
      physicalAttack: { min: 0, max: 0 },
      magicAttack: { min: 0, max: 0 },
      taoistAttack: { min: 0, max: 0 },
      physicalDefense: { min: 0, max: 0 },
      magicDefense: { min: 0, max: 0 },
      taoistDefense: { min: 0, max: 0 },
    };
    const createdMonster = await api("POST", "admin/monsters", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "试炼狼", maxHp: 300, attributes: ZERO_ATTRIBUTES, resourceDir: "dungeon_wolf" },
    });
    const monsterKey = createdMonster.data && createdMonster.data.id;
    check(createdMonster.code === 0 && !!monsterKey, "建一只怪（key 由服务端分配）", createdMonster.message);

    const spawnAreaRes = await api("POST", `admin/maps/${DUNGEON_MAP}/spawn-areas`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "试炼场", monsterKey, count: 3, cx: 500, cy: -400, w: 200, h: 200 },
    });
    check(spawnAreaRes.code === 0, "副本地图 930 能画刷怪区（副本地图不是安全地图）", spawnAreaRes.message);
    const spawnAreaId = spawnAreaRes.data && spawnAreaRes.data.id;
    checkEqual(spawnAreaRes.data && spawnAreaRes.data.max, 3, "刷怪区落库 max = 3（副本房按每区 max 铺满）");
    check(!!spawnAreaId, "刷怪区有行 id", JSON.stringify(spawnAreaRes.data));

    // 副本配置里没有怪物字段：上面一段 / 快照段已断言请求体里的 monsters 不落库、快照里也没有
    //#endregion

    //#region 十、副本地图上的副本房：按刷怪区固定铺满、不刷新不重生

    group("十、副本地图副本房：按 930 刷怪区一次铺满（固定数量）、不刷新 / 不补 / 不重生");

    // 把单人本前面的场次全收掉、每日次数改回不限：这一段要真开一场干净的副本房
    for (const row of db.all("SELECT * FROM map_instances WHERE dungeon_id = ?", [soloId])) {
      instanceService.markClosed(row, "forced", Date.now());
    }
    const patchedUnlimited = await api("PATCH", `admin/dungeons/${soloId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { dailyLimit: 0 },
    });
    check(patchedUnlimited.code === 0, "把单人本每日次数改回不限", patchedUnlimited.message);

    const fixedEnter = dungeons.enter({ zoneId: ADMIN_ZONE, roleId, totalLevel: 20, dungeonId: soloId, now: Date.now() });
    check(fixedEnter.ok === true, "副本开一场（单人）", JSON.stringify(fixedEnter));
    const fixedRow = fixedEnter.ok ? fixedEnter.row : null;
    const fixedRoomId = roomKeyOf(fixedRow);
    // 世界由第一个观看者惰性加载：用探针账号触发，不打扰前面 WS 里那个账号的所在房间
    world.join(fixedRoomId, "e2e_probe_fixed");
    const fixedRoom = roomManager.get(fixedRoomId);
    check(!!fixedRoom && fixedRoom.fixedMonsters === true, "副本地图上的副本房标了 fixedMonsters（按地图刷怪区铺怪）");
    const fixedMonsters = world.monstersOf(fixedRoomId);
    checkEqual(fixedMonsters.length, 3, "创建时按刷怪区 count 铺满 3 只（数量固定）");
    check(
      fixedMonsters.every((m) => m.monsterKey === monsterKey),
      "每只的 monsterKey 就是刷怪区配的怪",
      JSON.stringify(fixedMonsters.map((m) => m.monsterKey)),
    );
    check(
      fixedMonsters.every((m) => m.areaId === spawnAreaId),
      "每只都归属刷怪区（areaId = 刷怪区 id）",
      JSON.stringify(fixedMonsters.map((m) => m.areaId)),
    );
    check(fixedMonsters.every((m) => m.noRespawn === true), "标了 noRespawn（不重生）");
    check(
      fixedMonsters.every((m) => m.x >= 400 && m.x <= 600 && m.y >= -500 && m.y <= -300),
      "落点都在刷怪区框内（cx 500 / cy -400 / 200×200）",
      JSON.stringify(fixedMonsters.map((m) => [m.x, m.y])),
    );

    // 打死一只：不设重生时刻；刷新 / 裁剪接口直接返回 0；过一拍 tick 也不会补回来
    const fixedVictim = fixedMonsters[0];
    const fixedKill = world.applyDamage(fixedVictim.instanceId, 999_999);
    check(!!fixedKill && fixedKill.killed === true, "打死一只", JSON.stringify(fixedKill));
    check(fixedVictim.alive === false, "那只死了");
    checkEqual(fixedVictim.respawnAt, null, "noRespawn：重生时刻留空（客户端不显示倒计时）");
    checkEqual(roomManager.refreshSpawnAreas(fixedRoom, Date.now() + 3_600_000), 0, "刷怪区检查点不补怪（副本地图副本房）");
    checkEqual(roomManager.alignTrim(fixedRoom, Date.now()), 0, "密度裁剪不动副本房固定怪");
    await wait(400);
    const fixedAfterTick = world.monstersOf(fixedRoomId);
    checkEqual(fixedAfterTick.length, 3, "tick 过一拍不重生 / 不清尸（固定数量）");
    checkEqual(fixedAfterTick.filter((m) => m.alive).length, 2, "仍只有 2 只活着");

    // 重载副本房：按副本地图当前的刷怪区重来一份
    const fixedReload = roomManager.reload(fixedRoom);
    checkEqual(fixedReload.seeded, 3, "副本房重载：按刷怪区重播 3 只");
    check(
      world.monstersOf(fixedRoomId).every((m) => m.alive && m.noRespawn),
      "重载后 3 只都是新的存活实例",
    );

    // 副本地图不预加载：preloadRooms 不会给 930 建常驻的公共线房间
    roomManager.preloadRooms([ADMIN_ZONE]);
    check(
      !roomManager.list().some((room) => room.mapId === DUNGEON_MAP && !String(room.slot).startsWith("i")),
      "preloadRooms 跳过副本地图 930（没有公共线的常驻房间）",
      JSON.stringify(roomManager.list().map((room) => `${room.mapId}/${room.slot}`)),
    );

    // 管理端手开的测试场（dungeon_id = 0）：判据是「底图是不是副本地图」，930 是 → 同样按固定怪铺
    const manualRow = instanceService.openDungeonInstance({
      zoneId: ADMIN_ZONE,
      dungeonId: 0,
      mapId: DUNGEON_MAP,
      originMapId: TOWN_MAP,
      ownerRoleIds: [roleId],
      maxPlayers: 5,
      ttlMs: 600_000,
      partyId: "",
      now: Date.now(),
    });
    const manualRoomId = roomKeyOf(manualRow);
    world.join(manualRoomId, "e2e_probe_manual");
    const manualRoom = roomManager.get(manualRoomId);
    check(!!manualRoom && manualRoom.fixedMonsters === true, "手开测试场在副本地图上同样按 930 刷怪区铺固定怪");
    checkEqual(world.monstersOf(manualRoomId).length, 3, "手开测试场同样铺 3 只");

    // 收掉这两场、退掉探针观看者，别影响后面的房间数口径
    instanceService.markClosed(fixedRow, "forced", Date.now());
    instanceService.markClosed(manualRow, "forced", Date.now());
    world.leave("e2e_probe_fixed");
    world.leave("e2e_probe_manual");

    //#endregion

    //#region 十一、掉落与拾取按房间隔离（真 WS，两个账号）

    group("十一、房间隔离：两个账号各开一间副本，掉落 / 捡走 / 公告都不串房");

    const dropItem = await api("POST", "admin/items", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        type: "material",
        label: "试炼碎屑",
        description: "e2e 掉落",
        icon: "item/2010210",
        level: 1,
        sellPrice: 1,
        maxStack: 50,
      },
    });
    check(dropItem.code === 0, "造一件能被拾取的物品", dropItem.message);
    const dropItemId = dropItem.data && dropItem.data.id;
    check(typeof dropItemId === "string" && /^[0-9a-f-]{36}$/.test(dropItemId), "物品 id 由服务端分配为 UUID", JSON.stringify(dropItemId));

    const player2 = await api("POST", "auth/register", { body: { username: "dg_player2", password: "pass1234" } });
    const player2Token = player2.data && player2.data.token;
    check(player2.code === 0 && !!player2Token, "注册第二个玩家", player2.message);
    const role2 = await api("POST", "roles", { token: player2Token, body: { name: "副本弟", occupation: "1", sex: "1" } });
    const roleId2 = role2.data && role2.data.id;
    check(role2.code === 0 && !!roleId2, "第二玩家建号", role2.message);
    const accountId2 = db.get("SELECT account_id FROM roles WHERE id = ?", [roleId2]).account_id;

    // 第二个玩家选中角色、取票、连三条通道（与真实客户端一致）
    const selected2 = await api("POST", `roles/${roleId2}/select`, { token: player2Token });
    check(selected2.code === 0, "第二玩家选角", selected2.message);
    const ticketRes2 = await api("POST", "realtime/ticket", { token: player2Token });
    const ticket2 = ticketRes2.data || {};
    check(
      ticketRes2.code === 0 &&
        !!ticket2.channels &&
        !!ticket2.channels.self &&
        !!ticket2.channels.map &&
        !!ticket2.channels.combat,
      "第二玩家取票三张",
      ticketRes2.message,
    );
    const bSelf = await connectWs(`${wsBase}/realtime?ticket=${encodeURIComponent(ticket2.channels.self)}`);
    const bMap = await connectWs(`${wsBase}/realtime/map?ticket=${encodeURIComponent(ticket2.channels.map)}`);
    const bCombat = await connectWs(`${wsBase}/realtime/combat?ticket=${encodeURIComponent(ticket2.channels.combat)}`);
    sockets.push(bSelf.socket, bMap.socket, bCombat.socket);
    const bAllFrames = () => [...bSelf.frames, ...bMap.frames, ...bCombat.frames];

    // 建隔离测试副本（底图仍是副本地图 930；怪按 930 的刷怪区铺，副本配置里不填怪）
    const isoDungeon = await api("POST", "admin/dungeons", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        label: "隔离试炼",
        sort: 21,
        mode: "solo",
        mapId: DUNGEON_MAP,
        originMapId: TOWN_MAP,
        ttlMs: 600_000,
        minLevel: 0,
        dailyLimit: 0,
        clearConditions: [{ type: "clear_all" }],
        clearRewards: { bindGold: 0, exp: 0, items: [] },
      },
    });
    check(isoDungeon.code === 0, "建隔离测试副本（底图 930 副本地图）", isoDungeon.message);
    const isoId = isoDungeon.data && isoDungeon.data.id;

    // 第二玩家走真实客户端那条路进副本（聊天框指令）：落 931 → 报位置 → `#test_dungeon:<isoId>`。
    // 副本地图 930 不能 worldJoin（被拒 field=dungeon），只有「进副本」这一条正路能落到 930 上，
    // 同时把存档里的 mapAt 记成 930（拾取的地图闸门才放行到房间判定）
    bSelf.socket.send(JSON.stringify({ type: "worldJoin", data: { mapId: TOWN_MAP } }));
    const bReached931 = await waitFor(() => bMap.frames.some((f) => f.type === "world" && f.data && f.data.mapId === TOWN_MAP));
    check(bReached931, "第二玩家先落到 931（落地图）");
    bSelf.socket.send(JSON.stringify({ type: "pos", data: { mapId: TOWN_MAP, x: 100, y: 100, hp: 100, moving: false } }));
    await wait(150);
    bSelf.socket.send(JSON.stringify({ type: "chat", data: { channel: "world", text: `#test_dungeon:${isoId}` } }));
    const bGotEnterResult = await waitFor(() =>
      bAllFrames().some((f) => f.type === "dungeonEnterResult" && f.data && f.data.ok === true && f.data.dungeonId === isoId),
    );
    check(
      bGotEnterResult,
      "第二玩家用聊天指令进副本得到 dungeonEnterResult.ok=true",
      JSON.stringify(bAllFrames().filter((f) => f.type === "dungeonEnterResult")),
    );
    const bReached930 = await waitFor(() =>
      bMap.frames.some((f) => f.type === "world" && f.data && f.data.mapId === DUNGEON_MAP && String(f.data.slot || "").startsWith("i")),
    );
    check(bReached930, "第二玩家落进自己的副本房（mapAt 记成 930、房间 slot 是 iN）");

    const enterA = dungeons.enter({ zoneId: ADMIN_ZONE, roleId, totalLevel: 20, dungeonId: isoId, now: Date.now() });
    const enterB = dungeons.enter({ zoneId: ADMIN_ZONE, roleId: roleId2, totalLevel: 20, dungeonId: isoId, now: Date.now() });
    check(enterA.ok === true && enterB.ok === true, "两个账号进同一个副本都开局成功", JSON.stringify([enterA, enterB]));
    const isoRowA = enterA.ok ? enterA.row : null;
    const isoRowB = enterB.ok ? enterB.row : null;
    check(
      !!isoRowA && !!isoRowB && isoRowA.id !== isoRowB.id,
      "两个账号各开一场（场次行不同）",
      JSON.stringify([isoRowA && isoRowA.id, isoRowB && isoRowB.id]),
    );
    const isoRoomA = roomKeyOf(isoRowA);
    const isoRoomB = roomKeyOf(isoRowB);
    check(isoRoomA !== isoRoomB, "两个房间键不同（各自独立房间）", `${isoRoomA} / ${isoRoomB}`);

    // B 是真实通道进的房（`attachToRoom` 已登记观看者）；A 用服务层直接登记
    world.join(isoRoomA, accountId);
    const curRoomA = world.currentRoomOf(accountId);
    const curRoomB = world.currentRoomOf(accountId2);
    check(
      !!curRoomA && curRoomA.roomId === isoRoomA && !!curRoomB && curRoomB.roomId === isoRoomB,
      "A / B 各自在自己房间（世界层观看者按房间登记）",
      JSON.stringify([curRoomA && curRoomA.roomId, curRoomB && curRoomB.roomId]),
    );

    // 拾取要真进背包：新号背包是空的（0 格），先用管理端把 A 的背包铺成 6×11（占最后一格触发扩容）
    const bagSeeded = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 5, col: 10, id: dropItemId, count: 1 }] },
    });
    check(bagSeeded.code === 0, "给 A 的背包铺格（供拾取入包）", bagSeeded.message);

    const sourceMonsterA = world.monstersOf(isoRoomA)[0];
    const sourceMonsterId = sourceMonsterA ? sourceMonsterA.instanceId : "m_unknown";
    const aMark = mapCon.frames.length;
    const bMark = bMap.frames.length;

    const spawnA = drops.spawn({
      roomId: isoRoomA,
      x: 500,
      y: -400,
      owner: { accountId, roleId, name: "副本哥" },
      partyId: null,
      source: { instanceId: sourceMonsterId, monsterKey, label: "副本狼", tier: "normal" },
      drops: [{ goodId: dropItemId, count: 1, bound: false }],
    });
    const dropIdA = spawnA[0] && spawnA[0].dropId;
    check(!!dropIdA, "A 房间掉出一件物品", JSON.stringify(spawnA));
    await waitFor(() =>
      mapCon.frames.slice(aMark).some((f) => f.type === "dropSpawn" && f.data && f.data.drops.some((d) => d.dropId === dropIdA)),
    );
    await wait(250);

    const aNewFrames = mapCon.frames.slice(aMark);
    const bNewFrames = bMap.frames.slice(bMark);
    check(
      aNewFrames.some((f) => f.type === "dropSpawn" && f.data && f.data.drops.some((d) => d.dropId === dropIdA)),
      "A（本房）收到 dropSpawn",
    );
    check(!bNewFrames.some((f) => f.type === "dropSpawn"), "B（另一间房）收不到这帧 dropSpawn（不串房）", JSON.stringify(bNewFrames.map((f) => f.type)));
    check(!bAllFrames().some((f) => JSON.stringify(f).includes(dropIdA)), "B 三条连接的任何帧里都没有 A 的掉落 id");

    // 隔房拾取：B 拿着 A 房间的 dropId 也捡不到（地图闸门放行后卡在「同房间」这一条）
    const pickedByB = drops.pick(accountId2, dropIdA);
    check(pickedByB.ok === false && pickedByB.code === "not_on_map", "B 捡不到 A 房间的掉落（not_on_map）", JSON.stringify(pickedByB));
    check(
      typeof pickedByB.message === "string" && pickedByB.message.includes("房间"),
      "拒绝文案点明不在同一房间",
      pickedByB.message,
    );

    // 本房能捡：A 捡起来，dropRemove 只回 A 的 map 频道
    const pickedByA = drops.pick(accountId, dropIdA);
    check(pickedByA.ok === true, "A 能捡起自己房间的掉落", JSON.stringify(pickedByA));
    await waitFor(() =>
      mapCon.frames.slice(aMark).some((f) => f.type === "dropRemove" && (f.data.dropIds || []).includes(dropIdA)),
    );
    await wait(250);
    const removedFrame = mapCon.frames
      .slice(aMark)
      .find((f) => f.type === "dropRemove" && (f.data.dropIds || []).includes(dropIdA));
    check(
      !!removedFrame && removedFrame.data.reason === "picked" && removedFrame.data.byName === "副本哥",
      "A 收到 dropRemove（picked + byName）",
      JSON.stringify(removedFrame && removedFrame.data),
    );
    check(!bMap.frames.slice(bMark).some((f) => f.type === "dropRemove"), "B 收不到 A 房间的 dropRemove");

    // 稀有掉落公告（boss）：副本房里只推本房观看者，不广播给别房
    const aMark2 = mapCon.frames.length;
    const bMark2 = bMap.frames.length;
    const spawnBoss = drops.spawn({
      roomId: isoRoomA,
      x: 520,
      y: -420,
      owner: { accountId, roleId, name: "副本哥" },
      partyId: null,
      source: { instanceId: sourceMonsterId, monsterKey, label: "副本狼王", tier: "boss" },
      drops: [{ goodId: dropItemId, count: 1, bound: false }],
    });
    const bossDropId = spawnBoss[0] && spawnBoss[0].dropId;
    const gotNotice = await waitFor(() => mapCon.frames.slice(aMark2).some((f) => f.type === "dropNotice"));
    await wait(250);
    const noticeA = mapCon.frames.slice(aMark2).find((f) => f.type === "dropNotice");
    check(!!bossDropId && gotNotice && !!noticeA && noticeA.data.monsterLabel === "副本狼王", "A 收到副本内稀有掉落公告 dropNotice", JSON.stringify(noticeA && noticeA.data));
    check(
      !bAllFrames().some(
        (f) =>
          f.type === "dropNotice" ||
          (f.type === "dropSpawn" && f.data && f.data.drops && f.data.drops.some((d) => d.dropId === bossDropId)),
      ),
      "B 收不到副本内的稀有公告 / boss 掉落",
    );
    check(!bMap.frames.slice(bMark2).some((f) => f.type === "dropSpawn"), "B 的 map 频道没有新的 dropSpawn");

    //#endregion

    //#region 十二、管理端实时副本房间数（adminSnapshot.dungeonRooms）

    group("十二、管理端实时房间数：adminSnapshot.dungeonRooms 与场次登记同源、下一拍随开随变");

    const manualCountRow = instanceService.openDungeonInstance({
      zoneId: ADMIN_ZONE,
      dungeonId: 0,
      mapId: DUNGEON_MAP,
      originMapId: TOWN_MAP,
      ownerRoleIds: [roleId],
      maxPlayers: 5,
      ttlMs: 600_000,
      partyId: "",
      now: Date.now(),
    });
    const roomCounts = dungeons.dungeonRoomCountsOf(ADMIN_ZONE);
    const roomTotal = roomCounts.reduce((sum, entry) => sum + entry.rooms, 0);
    const isoGroup = roomCounts.find((entry) => entry.dungeonId === isoId);
    checkEqual(isoGroup && isoGroup.rooms, 2, "分组：隔离试炼 2 间（A / B 各一间）");
    checkEqual(isoGroup && isoGroup.label, "隔离试炼", "分组标签是副本名");
    const manualGroup = roomCounts.find((entry) => entry.dungeonId === "");
    checkEqual(manualGroup && manualGroup.rooms, 1, "分组：无副本定义的手开场归到 dungeonId 空串");
    checkEqual(manualGroup && manualGroup.label, "测试场（手动开）", "dungeonId 空串的显示名");
    check(
      roomCounts.every((entry, index) => index === 0 || roomCounts[index - 1].rooms >= entry.rooms),
      "分组按房间数降序",
      JSON.stringify(roomCounts),
    );

    const adminTicketRes = await api("POST", "realtime/admin-ticket", { token: adminToken, zoneId: ADMIN_ZONE });
    const adminTicket = adminTicketRes.data && adminTicketRes.data.ticket;
    check(adminTicketRes.code === 0 && !!adminTicket, "管理端取观察者票据", adminTicketRes.message);
    const adminCon = await connectWs(`${wsBase}/realtime/admin?ticket=${encodeURIComponent(adminTicket)}`);
    sockets.push(adminCon.socket);
    check(!!adminCon.welcome, "观察者连接 /realtime/admin 握手成功");
    const gotAdminSnap = await waitFor(() => adminCon.frames.some((f) => f.type === "adminSnapshot"));
    check(gotAdminSnap, "观察者连上就收到 adminSnapshot");
    const adminSnap = adminCon.frames.find((f) => f.type === "adminSnapshot");
    const roomsView = adminSnap && adminSnap.data && adminSnap.data.dungeonRooms;
    check(
      !!roomsView && typeof roomsView.total === "number" && Array.isArray(roomsView.byDungeon),
      "adminSnapshot 带 dungeonRooms 段",
      JSON.stringify(roomsView),
    );
    checkEqual(roomsView && roomsView.total, roomTotal, "total = 各分组之和");
    checkEqual(
      JSON.stringify(roomsView && roomsView.byDungeon),
      JSON.stringify(roomCounts),
      "byDungeon 与 dungeonRoomCountsOf 同源同序",
    );

    // 再开一间 → 下一拍（约 1s）的帧里该副本组 +1、total +1（实时）
    const extraRow = instanceService.openDungeonInstance({
      zoneId: ADMIN_ZONE,
      dungeonId: isoId,
      mapId: DUNGEON_MAP,
      originMapId: TOWN_MAP,
      ownerRoleIds: ["role_extra_probe"],
      maxPlayers: 1,
      ttlMs: 600_000,
      partyId: "",
      now: Date.now(),
    });
    const snapMark = adminCon.frames.length;
    const grew = await waitFor(
      () =>
        adminCon.frames.slice(snapMark).some((f) => {
          if (f.type !== "adminSnapshot") return false;
          const rooms = f.data && f.data.dungeonRooms;
          const group = rooms && (rooms.byDungeon || []).find((entry) => entry.dungeonId === isoId);
          return !!group && group.rooms === 3 && rooms.total === roomTotal + 1;
        }),
      4000,
    );
    check(
      grew,
      "新开一间后下一拍 adminSnapshot 该副本组 +1、total +1",
      JSON.stringify(adminCon.frames.slice(snapMark).map((f) => f.type)),
    );

    // 收掉两间（extra 与手开测试场），总数回落
    instanceService.markClosed(extraRow, "forced", Date.now());
    instanceService.markClosed(manualCountRow, "forced", Date.now());
    const afterCloseCounts = dungeons.dungeonRoomCountsOf(ADMIN_ZONE);
    checkEqual(
      afterCloseCounts.reduce((sum, entry) => sum + entry.rooms, 0),
      roomTotal - 1,
      "收掉 extra 与手开测试场后总数回落",
    );
    checkEqual(
      afterCloseCounts.find((entry) => entry.dungeonId === isoId).rooms,
      2,
      "隔离试炼回到 2 间（A / B 仍在里面）",
    );

    //#endregion

    //#region 十三、收场直接传送回后台配置的散场回图（#2402）

    group("十三、收场直接传送回后台配置的散场回图：不留副本、不退回进本前的其他图");

    const otherMapRes = await createMap("932", "另一座城", "0");
    const OTHER_MAP = otherMapRes.data && otherMapRes.data.id;
    // 第五组为了验摘要覆盖过通关回调，这里恢复通道侧的真实收场链路
    dungeons.onCleared = realOnCleared;

    // 从「另一张公共图」进本：只要后台配了散场回图，收场就必须去配置的那张图，而不是 OTHER_MAP
    const joinOther = async () => {
      const mark = worldFramesOf(mapCon).length;
      selfCon.socket.send(JSON.stringify({ type: "worldJoin", data: { mapId: OTHER_MAP } }));
      await waitFor(() => worldFramesOf(mapCon).slice(mark).some((f) => f.data && f.data.mapId === OTHER_MAP));
      selfCon.socket.send(
        JSON.stringify({ type: "pos", data: { mapId: OTHER_MAP, x: 120, y: 120, hp: 100, moving: false } }),
      );
      await wait(150);
      checkEqual(roleDataOf(db, roleId).mapAt, OTHER_MAP, "进本前角色在另一张公共图 932");
    };
    const enterByFrameAndClear = async (totalMonsters) => {
      const mark = worldFramesOf(mapCon).length;
      selfCon.socket.send(JSON.stringify({ type: "dungeonEnter", data: { dungeonId: soloId } }));
      await waitFor(() => worldFramesOf(mapCon).slice(mark).some((f) => f.data && f.data.mapId === DUNGEON_MAP));
      const slot = worldFramesOf(mapCon).slice(mark).pop().data.slot;
      const row = instanceService.findRow(ADMIN_ZONE, DUNGEON_MAP, slot);
      check(!!row && row.slot === slot, "dungeonEnter 开出了副本场", JSON.stringify(row && row.slot));
      // 这一场还没建刷怪区，进本时怪物总数 = 0；补开一份账让一次击杀就能走真实通关链路
      dungeons.finishRun(row, "forced");
      dungeons.beginRun(row, totalMonsters);
      const beforeResult = allFrames().filter((f) => f.type === "dungeonResult").length;
      events.emit("monster:killed", {
        accountId,
        roleId,
        roleName: "副本哥",
        monsterKey: "dungeon_wolf",
        monsterLabel: "试炼狼",
        monsterTier: "normal",
        mapId: DUNGEON_MAP,
        x: 1,
        y: 1,
        zoneId: ADMIN_ZONE,
        slot,
      });
      await waitFor(() => allFrames().filter((f) => f.type === "dungeonResult").length > beforeResult, 3000);
      await wait(150);
      return { slot, row };
    };

    await joinOther();
    const configuredExit = await enterByFrameAndClear(1);
    const exitWorlds = worldFramesOf(mapCon).filter((f) => f.data && f.data.mapId === TOWN_MAP);
    const lastExitWorld = exitWorlds[exitWorlds.length - 1];
    check(!!lastExitWorld, "收场后收到后台配置回图的 world 帧");
    checkEqual(lastExitWorld && lastExitWorld.data.mapId, TOWN_MAP, "收场直接传送到后台配置的散场回图（青溪村）");
    check(
      lastExitWorld && !String(lastExitWorld.data.slot).startsWith("i"),
      "落在公共线，不是副本房",
      String(lastExitWorld && lastExitWorld.data.slot),
    );
    checkEqual(roleDataOf(db, roleId).mapAt, TOWN_MAP, "角色存档位置已切到后台配置回图");
    check(
      !instanceService.listOpenDungeonInstances(ADMIN_ZONE, soloId).some((r) => r.slot === configuredExit.slot),
      "副本场次行已收场销毁",
    );
    check(![...world.viewersOf(roomKeyOf(configuredExit.row))].includes(accountId), "角色已不在副本房观看者中");
    check(
      allFrames().some((f) => f.type === "dungeonResult" && f.data && f.data.result === "cleared"),
      "收到 cleared 的 dungeonResult 帧",
    );

    // 后台没配散场回图时，仍退回「进本前那张图」（保留旧口径兜底）
    const clearedOrigin = await api("PATCH", `admin/dungeons/${soloId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { originMapId: "" },
    });
    check(clearedOrigin.code === 0, "临时清空散场回图配置", clearedOrigin.message);
    await joinOther();
    const fallbackExit = await enterByFrameAndClear(1);
    const fallbackWorld = worldFramesOf(mapCon).pop();
    checkEqual(fallbackWorld && fallbackWorld.data.mapId, OTHER_MAP, "未配回图时退回进本前那张图 932");
    checkEqual(roleDataOf(db, roleId).mapAt, OTHER_MAP, "存档位置退回进本前那张图");
    check(
      !instanceService.listOpenDungeonInstances(ADMIN_ZONE, soloId).some((r) => r.slot === fallbackExit.slot),
      "兜底收场也销毁副本场次",
    );
    const restoreOrigin = await api("PATCH", `admin/dungeons/${soloId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { originMapId: TOWN_MAP },
    });
    check(restoreOrigin.code === 0, "恢复散场回图配置", restoreOrigin.message);

    //#endregion

    finish("副本配置 + 快照 + 按需开局 + 每日次数 + 通关结算 + 聊天指令 + 副本地图刷怪区 + 房间隔离 + 实时房间数 + 收场回配置图，全部通过");
  } catch (error) {
    console.error("\n异常中断：", error);
    finish("副本 e2e 异常中断");
  } finally {
    for (const socket of sockets) {
      try {
        socket.close();
      } catch {
        /* ignore */
      }
    }
    if (app) await app.close();
  }
})();
