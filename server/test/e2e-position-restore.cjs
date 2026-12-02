#!/usr/bin/env node
/**
 * 跨会话落点恢复专项 e2e（server/test/e2e-position-restore.cjs，issue #1812）
 *
 * 盯的不变量：
 * 一、**只认仲裁通过的坐标**：首帧无基线只建在场条目，不写持久落点；第二帧被
 *     `MovementGuardService` 接受后才算数，断线收尾强制补写；
 * 二、**服务端独占**：客户端 PUT 带伪造 `lastPosition` 会被按库覆盖，不写进去；
 * 三、**管理端摆位清空**：PATCH `onMap` 重置落点，避免「摆位没生效」；
 * 四、**老档缺键不恢复**：新号读档没有 `lastPosition`，客户端回落复活点。
 *
 * 进程内起 Nest（与 `e2e-skill-cooldowns` 同款）：位置帧只有 WS 入口，仓库没有
 * WS 客户端夹具，所以直接 `app.get(PlayerPresenceService)` 喂真实 `updatePosition`，
 * 判的仍是生产代码的仲裁与落库链路。断言只看形状 / 状态，不锁配置数值。
 *
 * 用法：先 `npm run build`，再 `npm run test:e2e:position-restore`
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ensureSchema, seedGrowthFixture } = require("./lib/config-fixtures.cjs");

const DB_PATH_FILE = path.join(os.tmpdir(), `olua-e2e-position-${Date.now()}.db`);
process.env.DB_PATH = DB_PATH_FILE;
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-position-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";
ensureSchema(DB_PATH_FILE);
seedGrowthFixture(DB_PATH_FILE, { maxLevel: 200 });

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { RolesService } = require("../dist/modules/roles/roles.service");
const { PlayerPresenceService } = require("../dist/modules/realtime/player-presence.service");

const ADMIN_ZONE = 1;
const MAP_ID = "920";
const SPOT = { x: 128, y: -64 };
const FORGED = { mapId: "9", x: 1, y: 2 };

let baseUrl = "";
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

function group(title) {
  console.log(`\n— ${title} —`);
}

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
    data: envelope ? envelope.data : null,
    message: envelope && typeof envelope.message === "string" ? envelope.message : "",
  };
}

function withDb(run) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(DB_PATH_FILE);
  try {
    db.exec("PRAGMA busy_timeout = 10000");
    return run(db);
  } finally {
    db.close();
  }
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

(async () => {
  let app = null;
  try {
    group("零、准备：起服 → 超管 / 玩家 / 角色 / 在线标记");
    app = await startApp();
    check(true, "进程内起服成功");

    const admin = await api("POST", "admin/auth/register", {
      body: { username: "gm_position", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = admin.data && admin.data.token;
    check(admin.code === 0 && !!adminToken, "注册超管", admin.message);

    const player = await api("POST", "auth/register", { body: { username: "pos_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    const accountId = player.data && player.data.account && player.data.account.id;
    check(player.code === 0 && !!playerToken && !!accountId, "注册玩家拿到账号 id", player.message);

    const created = await api("POST", "roles", {
      token: playerToken,
      body: { name: "落点哥", occupation: "1", sex: "1" },
    });
    const roleId = created.data && created.data.id;
    check(created.code === 0 && !!roleId, "建号成功", created.message);

    const selected = await api("POST", `roles/${roleId}/select`, { token: playerToken });
    check(selected.code === 0, "选中角色（置在线标记）", selected.message);

    const zoneId = withDb((db) => Number(db.prepare("SELECT active_zone_id FROM accounts WHERE id = ?").get(accountId).active_zone_id));
    check(Number.isInteger(zoneId) && zoneId > 0, "账号有所属区", zoneId);

    group("一、老档缺键不恢复 + 首帧无基线不写持久落点");
    const fresh = await api("GET", `roles/${roleId}`, { token: playerToken });
    check(fresh.code === 0 && !fresh.data.data.lastPosition, "新号读档没有 lastPosition（回落复活点）");

    const roles = app.get(RolesService);
    const presence = app.get(PlayerPresenceService);
    roles.setMapAt(accountId, MAP_ID);
    presence.updatePosition(accountId, "pos_player", zoneId, MAP_ID, SPOT.x, SPOT.y, 100, false);
    const afterFirst = await api("GET", `roles/${roleId}`, { token: playerToken });
    check(!afterFirst.data.data.lastPosition, "首帧无仲裁基线，不写持久落点");

    group("二、仲裁通过的坐标在断线前落库");
    presence.updatePosition(accountId, "pos_player", zoneId, MAP_ID, SPOT.x, SPOT.y, 100, false);
    presence.dropAccount(accountId);
    const afterDrop = await api("GET", `roles/${roleId}`, { token: playerToken });
    const saved = afterDrop.data.data.lastPosition;
    check(!!saved, "断线收尾写下持久落点");
    check(saved && saved.mapId === MAP_ID, "落点记的是服务端承认的图");
    check(saved && Number.isFinite(saved.x) && Number.isFinite(saved.y), "落点坐标形状合法");

    group("三、客户端 PUT 伪造落点被按库覆盖");
    const before = await api("GET", `roles/${roleId}`, { token: playerToken });
    const forged = await api("PUT", `roles/${roleId}`, {
      token: playerToken,
      body: { data: { ...before.data.data, lastPosition: FORGED }, revision: before.data.revision },
    });
    check(forged.code === 0, "伪造存档本身能提交（按库纠偏而不是拒收）", forged.message);
    const afterForged = await api("GET", `roles/${roleId}`, { token: playerToken });
    check(
      afterForged.data.data.lastPosition && afterForged.data.data.lastPosition.mapId === saved.mapId,
      "库里的落点没被改包覆盖",
      JSON.stringify(afterForged.data.data.lastPosition),
    );

    group("四、管理端摆位清空旧落点");
    const patch = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { onMap: MAP_ID },
    });
    check(patch.code === 0, "管理端 PATCH onMap 成功", patch.message);
    const afterPatch = await api("GET", `roles/${roleId}`, { token: playerToken });
    check(!afterPatch.data.data.lastPosition, "摆位后不残留旧落点（客户端回落复活点）");

    group("五、权威边界的源码守点");
    const src = fs.readFileSync(path.join(__dirname, "..", "src", "modules", "roles", "role-authority.ts"), "utf8");
    check(src.includes('"lastPosition"'), "lastPosition 在 SERVER_EXCLUSIVE_FIELDS 里");
    check(src.includes('field !== "lastPosition"'), "纠偏静默，不刷无自愈路径的 warn");
  } catch (error) {
    failures.push(`异常：${error && error.stack ? error.stack : String(error)}`);
  } finally {
    if (app) await app.close();
    fs.rmSync(DB_PATH_FILE, { force: true });
    console.log("");
    if (failures.length === 0) {
      console.log(`✅ 跨会话落点恢复：${passed} 条断言全部通过`);
      process.exit(0);
    }
    console.log(`FAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
    failures.forEach((item, index) => console.log(`  ${index + 1}. ${item}`));
    process.exit(1);
  }
})();
