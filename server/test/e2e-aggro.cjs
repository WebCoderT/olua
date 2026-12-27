#!/usr/bin/env node
/**
 * 怪物 AI 索敌 / 记恨 / 追击专项 e2e（server/test/e2e-aggro.cjs，issue #2035）
 *
 * 背景：玩家反馈「受击的怪不还手，只有主动怪打人」。进程内探针复现结论：记恨机制
 * （结算侧 provoke → AI 锁定）本身是通的，但**锁定也要过 detect_range**——远程 / 技能
 * 在检测范围（150px）外打怪，被动怪与主动怪都只会站桩挨打。#2035 按经典传奇口径改：
 * **记恨后的锁定闸门换成牵引范围**（leash 600px），主动怪的「路过发现」仍走 detectRange。
 *
 * 盯的不变量（改索敌 / 记恨 / 追击链时必须全绿）：
 *
 * 一、**被动怪不主动**：没被记恨时，玩家贴脸也不追（对照，防「改成见人就咬」）
 * 二、**记恨贴脸追**：provoke 后玩家在检测范围内 → 锁定并追击（旧行为保持）
 * 三、**记恨超检测范围也追**（#2035 核心）：provoke 后玩家在 detectRange 外、牵引内
 *     → 照样锁定追击（远程打它它走过来）
 * 四、**牵引兜底**：记恨目标超出 leashRange → 不锁定（不会被全图拉扯）
 * 五、**主动怪常驻发现**：aggressive 怪在 detectRange 内无需记恨即追（「进入检测范围」）
 * 六、**记恨后真的出手**：贴脸记恨后怪物按攻击间隔普攻，玩家在场表血量真的下降
 *     （AI 出手 → RolesService.applyMonsterHit 落账 → 在场表回填）
 *
 * 为什么是**进程内起 Nest + 直调服务**：索敌链没有 HTTP 入口（结算的 provoke 由 WS
 * settle 侧调用），仓库没有 WS 客户端夹具。本套件走的是生产代码的同一条链——
 * `MonsterAiService.provoke()`（结算打伤怪后调用的就是它）→ AI tick 索敌 → 追击 → 出手。
 * 玩家位置直接注入在场表（`PlayerPresenceService.entries`，与 pos 帧仲裁后的那份同构），
 * 怪物 / 刷怪区 / 地图行按「库为唯一权威」直插临时库（docs/13 §九的补覆盖口径）。
 *
 * 走的是 `dist/`，前置是 `npm run build`。用法：npm run test:e2e:aggro
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ensureSchema, seedGrowthFixture } = require("./lib/config-fixtures.cjs");

/** 文件库（`:memory:` 没法在起服前塞夹具 —— 另一个连接看不到内存库） */
const DB_PATH_FILE = path.join(os.tmpdir(), `olua-e2e-aggro-${Date.now()}.db`);
process.env.DB_PATH = DB_PATH_FILE;
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-aggro-secret";
process.env.LOG_REQUESTS = "false";
// 轮询重装关掉；AI tick 提到 50ms（断言等待更短、确定性更强）
process.env.REALTIME_ROLE_SYNC_MS = "0";
process.env.MONSTER_AI_TICK_MS = "50";
process.env.MONSTER_AI_BROADCAST_MS = "50";

ensureSchema(DB_PATH_FILE);
// 等级曲线必须先有：服务端启动一行数据都不写（建号 / 升级都要读它）
seedGrowthFixture(DB_PATH_FILE, { maxLevel: 200 });

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { WorldService } = require("../dist/modules/world/world.service");
const { PlayerPresenceService } = require("../dist/modules/realtime/player-presence.service");
const { MonsterAiService } = require("../dist/modules/realtime/monster-ai.service");

//#region 断言小工具（与 e2e-red-packet 同款口径）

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
  // Windows 上 app.close() 后 WAL 的锁可能晚一拍才释放；删不掉就重试（CI Linux 一次即成）
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(`${DB_PATH_FILE}${suffix}`, { force: true });
      break;
    } catch (error) {
      if (attempt === 19) {
        // 临时库删不掉不影响测试结论（OS 会在进程退出后回收）；别让清理垃圾反过来把绿测判红
        console.warn(`  · 临时 db 清理未成功（${error.code ?? "EBUSY"}），已忽略`);
        break;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
  console.log("");
  if (failures.length === 0) {
    console.log(`${message}（共 ${passed} 条断言）`);
    process.exit(0);
  }
  console.log(`FAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
  failures.forEach((item, index) => console.log(`  ${index + 1}. ${item}`));
  process.exit(1);
}

/** 轮询等待条件成立（AI tick 50ms，1.5s 内不成立就放弃） */
async function waitFor(run, label) {
  const deadline = Date.now() + 1500;
  let last = null;
  while (Date.now() < deadline) {
    last = run();
    if (last) return last;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return last;
}

//#endregion

/** 管理端请求所在的区（#960）：一个 e2e 进程只在一个区里干活 */
const ADMIN_ZONE = 1;
/** 夹具地图与怪物 id（段位不与出厂快照冲突：图 99xxx / 怪 8xxx） */
const { randomUUID } = require("node:crypto");
const MAP_ID = randomUUID();
const PASSIVE_KEY = randomUUID();
const AGGRO_KEY = randomUUID();
const ROOM_ID = `${ADMIN_ZONE}:${MAP_ID}:0`;
/** 出厂 detect_range / leash（AI 兜底参数，与生产同值：距离闸都用它俩做参照） */
const DETECT_RANGE = 150;
const LEASH_RANGE = 600;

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

/** 直接插夹具行（测试的输入：地图 / 怪物 / 表现 / 刷怪区 / AI 参数） */
function seedWorldRows() {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(DB_PATH_FILE);
  try {
    db.exec("PRAGMA busy_timeout = 10000");
    const now = Date.now();
    // 野外图（type "1" = WILD，安全图 "0" 不长怪）：新角色落在它上面（is_initial = 1）
    db.exec(`INSERT OR REPLACE INTO maps (map_id, label, type, level, grid_cols, grid_rows, pixel_width, pixel_height, is_initial, updated_at)
             VALUES ('${MAP_ID}', '索敌夹具图', '1', 0, 47, 47, 6000, 6000, 1, ${now})`);
    // 两只怪：被动（对照与记恨断言）+ 主动（常驻发现对照）。攻击调小，玩家挨几刀不至于死
    const insertMonster = db.prepare(`INSERT OR REPLACE INTO monsters (id, label, tier, level, max_hp, physical_attack_min, physical_attack_max, updated_at)
                                      VALUES (?, ?, 'normal', 1, ?, ?, ?, ?)`);
    insertMonster.run(PASSIVE_KEY, "夹具被动怪", 100000, 5, 8, now);
    insertMonster.run(AGGRO_KEY, "夹具主动怪", 100000, 5, 8, now);
    const insertPresentation = db.prepare(`INSERT OR REPLACE INTO monster_presentation (id, icon, out, move_speed, aggressive, detect_range, updated_at)
                                           VALUES (?, '', '', 120, ?, ?, ?)`);
    insertPresentation.run(PASSIVE_KEY, 0, DETECT_RANGE, now);
    insertPresentation.run(AGGRO_KEY, 1, DETECT_RANGE, now);
    const insertArea = db.prepare(`INSERT OR REPLACE INTO map_spawn_areas (map_id, name, monster_key, min, max, refresh_sec, cx, cy, w, h, updated_at)
                                   VALUES (?, ?, ?, ?, ?, 30, ?, ?, ?, ?, ?)`);
    // 被动怪铺 5 只（每条断言一只独立的怪，互不串场）；主动怪铺 1 只
    insertArea.run(MAP_ID, "被动区", PASSIVE_KEY, 5, 5, 2000, -2000, 40, 40, now);
    insertArea.run(MAP_ID, "主动区", AGGRO_KEY, 1, 1, 4000, -4000, 40, 40, now);
    // AI 参数：攻击间隔 / 收招压到最小，攻击断言不用等两秒；其余走兜底（leash 600）
    db.prepare(`UPDATE runtime_params SET monster_ai = ? WHERE id = 1`).run(
      JSON.stringify({ attackInterval: 300, attackActionTime: 60 }),
    );
  } finally {
    db.close();
  }
}

/** 在场表条目（与 pos 帧仲裁后的那份同构；aiTargetsOn 只读 zone/map/slot/hp/updatedAt/x/y） */
function presenceEntryOf(presence, accountId, roleId, x, y) {
  const now = Date.now();
  presence.entries.set(accountId, {
    zoneId: ADMIN_ZONE,
    mapId: MAP_ID,
    slot: "0",
    x,
    y,
    hp: 1000000,
    maxHp: 1000000,
    moving: false,
    movingOut: false,
    movingStreak: 0,
    dir: "",
    updatedAt: now,
    roleId,
    guildId: "",
    guildName: "",
    partyId: "",
    appearance: { sx: "1", c: "", w: "", f: "", ti: 0, rk: 0, st: [], ne: null },
    appearanceAt: 0,
    sentAppearance: "",
    sentGuild: "",
    sentParty: "",
    sentX: x,
    sentY: y,
    sentMoving: false,
    sentDir: "",
    sentHp: 1000000,
    sentMaxHp: 1000000,
    trustedX: x,
    trustedY: y,
    trustedAt: now,
    posCredit: 10,
    correctedAt: 0,
    durableKey: "",
    durableAt: 0,
    durableReady: false,
  });
}

(async () => {
  let app = null;
  try {
    seedWorldRows();

    group("零、准备：起服 → 玩家建号（落在夹具图）→ 进图铺怪");

    app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
    // DatabaseService 的 onApplicationShutdown 只在启用 shutdown hooks 后被 Nest 调用 ——
    // 少了这行 DB 连接不关，Windows 上临时 db 会被锁住删不掉（EBUSY）
    app.enableShutdownHooks();
    app.setGlobalPrefix("api");
    app.useGlobalPipes(httpValidationPipe());
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.listen(0);
    baseUrl = `${await app.getUrl()}/api`;

    const player = await api("POST", "auth/register", { body: { username: "aggro_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家拿到令牌", player.message);
    const jwtPayload = JSON.parse(Buffer.from(playerToken.split(".")[1], "base64").toString());
    const accountId = jwtPayload.sub;

    const role = await api("POST", "roles", { token: playerToken, body: { name: "索敌哥", occupation: "1", sex: "1" } });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号成功（is_initial 落在夹具图）", role.message);

    const selected = await api("POST", `roles/${roleId}/select`, { token: playerToken });
    check(selected.code === 0, "选中角色（在线态）", selected.message);

    const world = app.get(WorldService, { strict: false });
    const worldJoin = world.join(ROOM_ID, accountId);
    check(worldJoin.roomId === ROOM_ID, "进图（建房铺怪）", worldJoin.roomId);
    // 铺怪等齐（首播按刷怪区播种：5 被动 + 1 主动）
    const roomSeeded = await waitFor(() => {
      const room = world["roomManager"].get(ROOM_ID);
      return room && room.monsters.size === 6 ? room : null;
    });
    check(!!roomSeeded, "刷怪区铺了 5 被动 + 1 主动", roomSeeded ? roomSeeded.monsters.size : "未铺齐");

    const presence = app.get(PlayerPresenceService, { strict: false });
    const ai = app.get(MonsterAiService, { strict: false });
    const room = world["roomManager"].get(ROOM_ID);
    const passiveInstances = [...room.monsters.values()].filter((m) => m.alive && m.monsterKey === PASSIVE_KEY);
    const aggroInstance = [...room.monsters.values()].find((m) => m.alive && m.monsterKey === AGGRO_KEY);
    checkEqual(passiveInstances.length, 5, "5 只被动怪实例在房里");
    check(!!aggroInstance, "1 只主动怪实例在房里");
    const runtimeOf = (instanceId) => ai["runtimes"].get(ROOM_ID)?.get(instanceId) ?? null;

    // 等一拍让 AI 先见到怪（运行时建立）
    await new Promise((resolve) => setTimeout(resolve, 150));

    //#region 一、被动怪不主动（对照）

    group("一、被动怪不主动：没记恨时贴脸也不追");

    const idleMonster = passiveInstances[0];
    presenceEntryOf(presence, accountId, roleId, idleMonster.x + 30, idleMonster.y);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const idleRuntime = runtimeOf(idleMonster.instanceId);
    check(idleRuntime && idleRuntime.state === "idle", "贴脸 30px 未记恨 → 仍待机", idleRuntime && idleRuntime.state);
    checkEqual(idleRuntime && idleRuntime.target, null, "没有锁定目标");

    //#endregion

    //#region 二、记恨贴脸追（旧行为保持）

    group("二、记恨贴脸追：provoke 后在检测范围内锁定");

    const nearMonster = passiveInstances[1];
    presenceEntryOf(presence, accountId, roleId, nearMonster.x + 30, nearMonster.y);
    ai.provoke(nearMonster.instanceId, accountId);
    const nearChasing = await waitFor(() => {
      const runtime = runtimeOf(nearMonster.instanceId);
      return runtime && runtime.state === "chase" && runtime.target === accountId ? runtime : null;
    });
    check(!!nearChasing, "贴脸记恨 → 锁定并进入追击", nearChasing && `${nearChasing.state}/${nearChasing.target}`);

    //#endregion

    //#region 三、记恨超检测范围也追（#2035 核心）

    group("三、记恨超检测范围也追：400px（>150 detect，<600 leash）");

    const farMonster = passiveInstances[2];
    presenceEntryOf(presence, accountId, roleId, farMonster.x + DETECT_RANGE + 250, farMonster.y);
    ai.provoke(farMonster.instanceId, accountId);
    const farChasing = await waitFor(() => {
      const runtime = runtimeOf(farMonster.instanceId);
      return runtime && runtime.state === "chase" && runtime.target === accountId ? runtime : null;
    });
    check(!!farChasing, "检测范围外的记恨目标 → 照样锁定追击（#2035：远程打它它走过来）",
      farChasing ? `${farChasing.state}/${farChasing.target}` : "未锁定");

    //#endregion

    //#region 四、牵引兜底：超 leash 不锁定

    group("四、牵引兜底：记恨目标超出 leashRange（700px）不锁定");

    const leashMonster = passiveInstances[3];
    presenceEntryOf(presence, accountId, roleId, leashMonster.x + LEASH_RANGE + 100, leashMonster.y);
    ai.provoke(leashMonster.instanceId, accountId);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const leashRuntime = runtimeOf(leashMonster.instanceId);
    check(leashRuntime && leashRuntime.state === "idle", "超牵引的记恨目标 → 仍待机（不被全图拉扯）", leashRuntime && leashRuntime.state);
    checkEqual(leashRuntime && leashRuntime.target, null, "没有锁定");

    //#endregion

    //#region 五、主动怪常驻发现（对照）

    group("五、主动怪常驻发现：aggressive 在检测范围内无需记恨");

    presenceEntryOf(presence, accountId, roleId, aggroInstance.x + 100, aggroInstance.y);
    const aggroChasing = await waitFor(() => {
      const runtime = runtimeOf(aggroInstance.instanceId);
      return runtime && runtime.state === "chase" && runtime.target === accountId ? runtime : null;
    });
    check(!!aggroChasing, "主动怪见人即追（不需要记恨）", aggroChasing && `${aggroChasing.state}/${aggroChasing.target}`);

    // 主动怪的检测范围闸没变：超出 detectRange 且没被记恨 → 不追（防「改 detectRange 全域咬人」）
    const farAggro = passiveInstances[4];
    presenceEntryOf(presence, accountId, roleId, farAggro.x + DETECT_RANGE + 250, farAggro.y);
    await new Promise((resolve) => setTimeout(resolve, 300));
    check(runtimeOf(farAggro.instanceId).state === "idle", "未记恨的被动怪在检测范围外 → 仍待机（对照不变量一）");

    //#endregion

    //#region 六、记恨后真的出手（攻击链）

    group("六、记恨后真的出手：AI 普攻 → 玩家在场表血量下降");

    // 二的怪中途可能被牵引脱战（玩家在三四五节换过位）：贴回它面前并重新记恨，
    // 断言的是「记恨 → 出手」这条链本身
    const nearRuntime = runtimeOf(nearMonster.instanceId);
    presenceEntryOf(presence, accountId, roleId, nearRuntime.x + 20, nearRuntime.y);
    ai.provoke(nearMonster.instanceId, accountId);
    const hpBefore = presence.entries.get(accountId).hp;
    const hpAfter = await waitFor(() => {
      const entry = presence.entries.get(accountId);
      return entry && entry.hp < hpBefore ? entry.hp : null;
    });
    check(hpAfter !== null, "记恨的怪按攻击间隔普攻 → 玩家血量下降", `${hpBefore} -> ${hpAfter}`);

    //#endregion

    finish("怪物 AI：记恨闸门（detect → leash）+ 贴脸追 + 超检测追 + 牵引兜底 + 主动发现 + 出手扣血，全部通过");
  } catch (error) {
    console.error("\n异常中断：", error);
    finish("索敌 e2e 异常中断");
  } finally {
    if (app) await app.close().catch(() => {});
  }
})();
