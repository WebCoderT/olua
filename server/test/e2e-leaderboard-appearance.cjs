#!/usr/bin/env node
/**
 * 排行榜前三名内观外观专项 e2e
 *
 * 盯的不变量：
 * 一、排行榜条目随榜下发公开内观外观 `appearance: { sex, cloth, weapon }`，
 *     与互见帧 `RealtimePlayerAppearance` 的 `sx / c / w` 同口径；
 * 二、离线角色同样带外观（不是只从实时帧取），裸 id 与 `{ id }` 两种存档形状都收；
 * 三、坏档 / 缺省回落 `{ sex: "1", cloth: "", weapon: "" }`，不把整张榜带崩；
 * 四、OpenAPI 契约含 `LeaderboardAppearanceDto` 与 `LeaderboardEntryDto.appearance`。
 *
 * 进程内起 Nest（全 HTTP，不需要 WS 夹具）。
 * 用法：先 npm run build，再 node test/e2e-leaderboard-appearance.cjs
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const DB_PATH = path.join(os.tmpdir(), `e2e-leaderboard-appearance-${process.pid}.db`);
process.env.DB_PATH = DB_PATH;
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-leaderboard-appearance-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";
process.env.LEADERBOARD_REFRESH_MS = "0";

const { ensureSchema, seedGrowthFixture } = require("./lib/config-fixtures.cjs");

let passed = 0;
const failures = [];
function check(condition, label, extra) {
  if (condition) { passed += 1; return true; }
  failures.push(extra === undefined ? label : `${label}（实际：${extra}）`);
  return false;
}
function checkEqual(actual, expected, label) {
  return check(actual === expected, label, `${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
}
function group(title) { console.log(`\n— ${title} —`); }
function finish(message) {
  console.log("");
  if (failures.length === 0) { console.log(`${message}（共 ${passed} 条断言）`); process.exit(0); }
  console.log(`FAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
  failures.forEach((item, i) => console.log(`  ${i + 1}. ${item}`));
  process.exit(1);
}

function writeRoleData(roleId, level, mutate) {
  const db = new DatabaseSync(DB_PATH);
  try {
    const row = db.prepare("SELECT data FROM roles WHERE id = ?").get(roleId);
    const data = JSON.parse(row.data);
    mutate(data);
    db.prepare("UPDATE roles SET data = ?, level = ? WHERE id = ?").run(JSON.stringify(data), level, roleId);
  } finally {
    db.close();
  }
}

(async () => {
  let app = null;
  let baseUrl = "";

  async function startApp() {
    const { NestFactory } = require("@nestjs/core");
    const { AppModule } = require("../dist/app.module");
    const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
    const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
    const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
    const instance = await NestFactory.create(AppModule.register({ realtime: false }), { logger: false });
    instance.setGlobalPrefix("api");
    instance.useGlobalPipes(httpValidationPipe());
    instance.useGlobalFilters(new AllExceptionsFilter());
    instance.useGlobalInterceptors(new TransformInterceptor());
    await instance.listen(0);
    return { instance, baseUrl: `${await instance.getUrl()}/api` };
  }

  async function api(method, route, options = {}) {
    const headers = {};
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    const response = await fetch(`${baseUrl}/${route}`, {
      method, headers,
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

  try {
    ensureSchema(DB_PATH);
    seedGrowthFixture(DB_PATH);
    const started = await startApp();
    app = started.instance;
    baseUrl = started.baseUrl;
    check(true, "进程内起服成功");

    group("零、准备：三名玩家与角色（离线态）");
    const players = [];
    for (const [username, roleName, level] of [["la_player_a", "榜首甲", 10], ["la_player_b", "榜眼乙", 8], ["la_player_c", "探花丙", 6]]) {
      const reg = await api("POST", "auth/register", { body: { username, password: "pass1234" } });
      const token = reg.data && reg.data.token;
      check(reg.code === 0 && !!token, `注册 ${username}`, reg.message);
      const created = await api("POST", "roles", { token, body: { name: roleName, occupation: "1", sex: "1" } });
      check(created.code === 0 && !!created.data && !!created.data.id, `建角 ${roleName}`, created.message);
      players.push({ token, roleId: created.data && created.data.id, name: roleName, level });
    }

    // 关服改库（避开 SQLite 写锁），再起一份新进程实例让榜单快照重算
    group("一、写入三种存档形状：{id} 槽位 / 裸 id 槽位 / 坏档");
    await app.close();
    app = null;

    writeRoleData(players[0].roleId, 10, (data) => {
      data.sex = "2";
      data.equipments = { ...(data.equipments ?? {}), cloth: { id: "cloth_a" }, weapon: { id: "weapon_a" } };
    });
    writeRoleData(players[1].roleId, 8, (data) => {
      data.sex = 1;
      data.equipments = { ...(data.equipments ?? {}), cloth: "cloth_b", weapon: "weapon_b" };
    });
    writeRoleData(players[2].roleId, 6, (data) => {
      data.sex = "x";
      data.equipments = { ...(data.equipments ?? {}), cloth: 42, weapon: null };
    });

    const restarted = await startApp();
    app = restarted.instance;
    baseUrl = restarted.baseUrl;
    check(true, "重启后榜单快照重算");

    group("二、榜单条目带公开内观外观（离线角色同样带）");
    const board = await api("GET", "leaderboards/level?size=10", { token: players[0].token });
    check(board.code === 0 && !!board.data && board.data.list.length === 3, "等级榜返回三条", board.message);
    const [first, second, third] = board.data ? board.data.list : [];
    checkEqual(first && first.name, "榜首甲", "榜首是甲（等级降序）");
    checkEqual(second && second.name, "榜眼乙", "第二名是乙");
    checkEqual(third && third.name, "探花丙", "第三名是丙");

    check(!!first && !!first.appearance && Object.keys(first.appearance).sort().join(",") === "cloth,sex,weapon",
      "每条带 appearance 且只含 sex / cloth / weapon 三个公开键", first && JSON.stringify(first.appearance));
    checkEqual(first && first.appearance && first.appearance.sex, "2", "甲：性别「2」从存档下发");
    checkEqual(first && first.appearance && first.appearance.cloth, "cloth_a", "甲：{ id } 形状的衣服槽位");
    checkEqual(first && first.appearance && first.appearance.weapon, "weapon_a", "甲：{ id } 形状的武器槽位");
    checkEqual(second && second.appearance && second.appearance.sex, "1", "乙：数字性别 1 归一成字符串「1」");
    checkEqual(second && second.appearance && second.appearance.cloth, "cloth_b", "乙：迁移前裸 id 衣服槽位");
    checkEqual(second && second.appearance && second.appearance.weapon, "weapon_b", "乙：迁移前裸 id 武器槽位");
    checkEqual(third && third.appearance && third.appearance.sex, "1", "丙：坏性别回落男号「1」");
    checkEqual(third && third.appearance && third.appearance.cloth, "", "丙：非字符串衣服槽位回落空串");
    checkEqual(third && third.appearance && third.appearance.weapon, "", "丙：空武器槽位回落空串");
    check(!JSON.stringify(board.data).includes("accountId"), "榜条目不泄露 accountId");
    check(!JSON.stringify(board.data).includes("equipments"), "榜条目不泄露整份存档 equipments");

    group("三、战力榜 / 击杀榜 / me 同样带外观");
    const combatBoard = await api("GET", "leaderboards/combat?size=10", { token: players[0].token });
    const killsBoard = await api("GET", "leaderboards/kills?size=10", { token: players[0].token });
    const me = await api("GET", "leaderboards/level/me", { token: players[0].token });
    check(combatBoard.code === 0 && combatBoard.data.list.every((e) => !!e.appearance), "战力榜每条都有 appearance");
    check(killsBoard.code === 0 && killsBoard.data.list.every((e) => !!e.appearance), "击杀榜每条都有 appearance");
    check(me.code === 0 && !!me.data.entry && !!me.data.entry.appearance && me.data.entry.appearance.cloth === "cloth_a",
      "me 返回的自己那一条同样带 appearance");

    group("四、OpenAPI 契约");
    const openapi = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "openapi.json"), "utf8"));
    const schemas = openapi.components && openapi.components.schemas;
    check(!!schemas && !!schemas.LeaderboardAppearanceDto &&
      ["cloth", "sex", "weapon"].every((k) => k in schemas.LeaderboardAppearanceDto.properties),
      "openapi 含 LeaderboardAppearanceDto（sex / cloth / weapon）");
    check(!!schemas && !!schemas.LeaderboardEntryDto && "appearance" in schemas.LeaderboardEntryDto.properties,
      "openapi LeaderboardEntryDto 含 appearance");

    finish("排行榜内观外观专项 e2e 通过");
  } catch (error) {
    console.error(error);
    finish("排行榜内观外观专项 e2e 失败");
  } finally {
    if (app) await app.close();
    for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(`${DB_PATH}${suffix}`, { force: true });
  }
})();
