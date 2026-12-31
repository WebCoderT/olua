#!/usr/bin/env node
/**
 * 玩家互见外观 / 朝向同步专项 e2e（server/test/e2e-player-presence-appearance.cjs，issue #1978）
 *
 * 盯的不变量（改互见协议字段、动 readAppearance / toEntry / sanitizeDir 时全绿）：
 * 一、**朝向是上报者声明的意图**：`pos` 帧的 `dir` 原样进广播条目 `d`；
 *     白名单外的值按空串收（坏值不变成「假朝向」）；旧客户端不带 `dir` 时 `d` 为空串（兼容）；
 * 二、**外观四件套随条目下发**：佩戴称号档 `ti` / 军衔阶 `rk` 直接从存档读；
 *     贵族常驻特效 `ne` 随充值额度现算（nobleGrantOf，#1957 与 HTTP 详情同源）；
 *     生效状态 `st` 是字符串数组（含贵族特权虚拟状态的口径由 snapshotOf 统一给）；
 * 三、**转向也要广播**：dir 变化与 moving 一样进增量判据（站着转身不必等位移）。
 *
 * 进程内起 Nest（与 `e2e-position-restore` 同款）：互见帧只有 WS 入口，仓库没有
 * WS 客户端夹具，所以直接 `app.get(PlayerPresenceService)` 喂真实 `updatePosition`，
 * 并把 `onBroadcast` 接到本地捕获器上判增量帧。断言只看形状 / 口径，不锁数值。
 *
 * 用法：先 `npm run build`，再 `npm run test:e2e:presence-appearance`
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const DB_PATH_FILE = path.join(os.tmpdir(), `olua-e2e-presence-${Date.now()}.db`);
process.env.DB_PATH = DB_PATH_FILE;
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-presence-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";
const { ensureSchema, seedGrowthFixture } = require("./lib/config-fixtures.cjs");
ensureSchema(DB_PATH_FILE);
seedGrowthFixture(DB_PATH_FILE, { maxLevel: 200 });

// 贵族档与特效夹具（threshold 100 / effect 9101）：**必须起服前插** ——
// 贵族档在启动时装进进程内缓存（runtime-config.refreshAll），起服后插表不生效
{
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(DB_PATH_FILE);
  try {
    db.prepare(
      `INSERT INTO effects (id, name, resource, action, play_mode, duration, layer, offsets, scale, updated_at)
       VALUES (9101, '贵族金光', 'effect/noble/aura', 'loop', 'loop', 0, 'over', '[]', 1, 0)`,
    ).run();
    db.prepare(
      `INSERT INTO nobles (id, label, description, icon, threshold, status_ids, discount, title_id, effect_id, updated_at)
       VALUES (1, '爵士', '', '', 100, '[]', 0, 0, 9101, 0)`,
    ).run();
    // 状态夹具（#2133）：状态集合一变就要立刻进互见帧，与 5 秒外观懒刷新无关。
    // duration 给长值（600 / 300 秒）—— 断言只关心「挂上 / 清空」，不赌到期时刻。
    db.prepare(
      `INSERT INTO statuses (id, owner, label, icon, duration, source, description, updated_at, control_flags, levels, effect_id)
       VALUES ('2002', 'role', '金刚护体', '', 600, 'skill', '', 0, '{}', '[]', 0),
              ('2003', 'role', '嗜血狂暴', '', 300, 'skill', '', 0, '{}', '[]', 0)`,
    ).run();
  } finally {
    db.close();
  }
}

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { RolesService } = require("../dist/modules/roles/roles.service");
const { RoleStatusService } = require("../dist/modules/roles/role-status.service");
const { PlayerPresenceService } = require("../dist/modules/realtime/player-presence.service");

const MAP_ID = "920";
const SPOT = { x: 256, y: -128 };

let baseUrl = "";
let passed = 0;
const failures = [];

function check(condition, label, extra) {
  if (condition) {
    passed += 1;
    console.log(`  [OK] ${label}`);
    return true;
  }
  failures.push(extra === undefined ? label : `${label}（实际：${extra}）`);
  console.log(`  [FAIL] ${label}${extra === undefined ? "" : `（实际：${extra}）`}`);
  return false;
}

function group(title) {
  console.log(`\n— ${title} —`);
}

async function api(method, route, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

/** 把存档里的成长外显字段直接改掉（titleWorn / rank 是服务端字段，客户端 PUT 进不来） */
function patchRoleData(roleId, patch) {
  withDb((db) => {
    const row = db.prepare("SELECT data FROM roles WHERE id = ?").get(roleId);
    const data = JSON.parse(row.data || "{}");
    Object.assign(data, patch);
    db.prepare("UPDATE roles SET data = ? WHERE id = ?").run(JSON.stringify(data), roleId);
  });
}

(async () => {
  let app = null;
  try {
    group("零、准备：起服 → 玩家 / 角色 / 贵族档与特效夹具");
    app = await startApp();
    check(true, "进程内起服成功");

    const player = await api("POST", "auth/register", { body: { username: "sync_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    const accountId = player.data && player.data.account && player.data.account.id;
    check(player.code === 0 && !!playerToken && !!accountId, "注册玩家拿到账号 id", player.message);

    const created = await api("POST", "roles", {
      token: playerToken,
      body: { name: "外显哥", occupation: "1", sex: "1" },
    });
    const roleId = created.data && created.data.id;
    check(created.code === 0 && !!roleId, "建号成功", created.message);
    await api("POST", `roles/${roleId}/select`, { token: playerToken });

    const roles = app.get(RolesService);
    const presence = app.get(PlayerPresenceService);
    const zoneId = withDb((db) => Number(db.prepare("SELECT active_zone_id FROM accounts WHERE id = ?").get(accountId).active_zone_id));
    roles.setMapAt(accountId, MAP_ID);

    // nobleGrantOf 读的是存档 data.rechargeTotal（与索引列同源同写点，RoleDto.from 按它现算）
    patchRoleData(roleId, { rechargeTotal: 500, speedRate: { walk: 1.5, attack_crit: 0 } });
    withDb((db) => db.prepare("UPDATE roles SET recharge_total = 500 WHERE id = ?").run(roleId));

    group("一、朝向是上报者声明的意图（dir → 广播条目 d）");
    presence.updatePosition(accountId, "sync_player", zoneId, MAP_ID, SPOT.x, SPOT.y, 100, false, "left_up");
    let entry = presence.entryOf(accountId);
    check(!!entry, "首帧上报建出在场条目");
    check(entry && entry.d === "left_up", "广播条目 d 原样转发上报朝向", entry && entry.d);
    check(entry && entry.ap && typeof entry.ap === "object", "广播条目带外观对象");

    presence.updatePosition(accountId, "sync_player", zoneId, MAP_ID, SPOT.x, SPOT.y, 100, false, "hack_dir");
    entry = presence.entryOf(accountId);
    check(entry && entry.d === "", "白名单外的朝向按空串收（不广播假朝向）", entry && entry.d);

    presence.updatePosition(accountId, "sync_player", zoneId, MAP_ID, SPOT.x, SPOT.y, 100, false);
    entry = presence.entryOf(accountId);
    check(entry && entry.d === "", "旧客户端不带 dir 时 d 为空串（兼容）", entry && entry.d);

    group("二、外观四件套：ti / rk / ne / st 随条目下发");
    patchRoleData(roleId, { titleWorn: "11111111-1111-4111-8111-111111111111", rank: 5 });
    presence.dropAccount(accountId);
    presence.updatePosition(accountId, "sync_player", zoneId, MAP_ID, SPOT.x, SPOT.y + 8, 100, false, "down");
    entry = presence.entryOf(accountId);
    check(entry && entry.ap.ti === "11111111-1111-4111-8111-111111111111", "佩戴称号 id ti 从存档读出", entry && entry.ap.ti);
    check(entry && entry.ap.rk === 5, "军衔阶 rk 从存档读出", entry && entry.ap.rk);
    check(entry && Array.isArray(entry.ap.st), "生效状态 st 是数组", entry && JSON.stringify(entry.ap.st));
    check(
      entry && entry.ap.ne && entry.ap.ne.resource === "effect/noble/aura" && entry.ap.ne.playMode === "loop",
      "贵族常驻特效 ne 随充值额度现算（nobleGrantOf 同源）",
      entry && JSON.stringify(entry.ap.ne),
    );
    // #2391：动作速度改为全局 speed_settings（快照 speedSettings 段），互见帧不再转发存档 speedRate
    check(
      entry && entry.ap && !("sr" in entry.ap),
      "互见帧不再带 sr（旧档 speedRate 忽略，速度统一走全局 speed_settings）",
      entry && JSON.stringify(entry.ap && entry.ap.sr),
    );

    const frames = [];
    group("三、转向也要广播（dir 变化进增量判据）");
    presence.onBroadcast = (roomId, data) => frames.push({ roomId, data });
    presence.updatePosition(accountId, "sync_player", zoneId, MAP_ID, SPOT.x, SPOT.y, 100, false, "down");
    await sleep(400);
    let turned = false;
    for (const { data } of frames) {
      for (const row of data.players) {
        if (row.a === accountId && row.d === "down") turned = true;
      }
    }
    check(turned, "dir 变化触发增量广播（站着转身不必等位移）", `帧数 ${frames.length}`);
    presence.onBroadcast = null;

    group("四、动作时间戳与走站去抖（#1981）");

    // 动作事件带服务端权威时间戳：recordAction 里盖钟，广播帧原样带出
    presence.onBroadcast = (roomId, data) => frames.push({ roomId, data });
    frames.length = 0;
    const stampBefore = Date.now();
    presence.recordAction(`${zoneId}:${MAP_ID}:${"0"}`, { a: accountId, s: "1000" });
    await sleep(400);
    const actionEvent = frames.flatMap(({ data }) => data.actions).find((row) => row.a === accountId);
    check(!!actionEvent, "攒下的动作事件随广播帧发出");
    check(
      actionEvent && Number.isFinite(actionEvent.ts) && actionEvent.ts >= stampBefore,
      "动作事件带服务端权威时间戳 ts（#1981 动画对齐位置插值时间轴）",
      actionEvent && String(actionEvent.ts),
    );

    // 落点透传（#2117）：动作帧带 x / y（目标伴随特效贴哪）时原样进广播 ——
    // 远端据此在目标 / 落点上播 `skills.target_effect_id`，少了这一对就只能「只有目标特效的技能全空白」
    frames.length = 0;
    presence.recordAction(`${zoneId}:${MAP_ID}:${"0"}`, { a: accountId, s: "1005", t: "m1", x: 320.5, y: -64.25 });
    await sleep(400);
    const effectEvent = frames.flatMap(({ data }) => data.actions).find((row) => row.a === accountId && row.s === "1005");
    check(
      effectEvent && effectEvent.x === 320.5 && effectEvent.y === -64.25,
      "动作事件原样带特效落点 x / y（#2117）",
      effectEvent && JSON.stringify(effectEvent),
    );

    // 走站去抖：原始值一真一假交替（永不连续两拍相同）→ 对外 mv 不翻转
    frames.length = 0;
    presence.updatePosition(accountId, "sync_player", zoneId, MAP_ID, SPOT.x + 2, SPOT.y, 100, true);
    presence.updatePosition(accountId, "sync_player", zoneId, MAP_ID, SPOT.x + 4, SPOT.y, 100, false);
    presence.updatePosition(accountId, "sync_player", zoneId, MAP_ID, SPOT.x + 6, SPOT.y, 100, true);
    presence.updatePosition(accountId, "sync_player", zoneId, MAP_ID, SPOT.x + 8, SPOT.y, 100, false);
    presence.updatePosition(accountId, "sync_player", zoneId, MAP_ID, SPOT.x + 10, SPOT.y, 100, true);
    presence.updatePosition(accountId, "sync_player", zoneId, MAP_ID, SPOT.x + 12, SPOT.y, 100, false);
    await sleep(600);
    const mvValues = new Set(
      frames.flatMap(({ data }) => data.players.filter((row) => row.a === accountId).map((row) => row.mv)),
    );
    check(mvValues.size === 1 && !mvValues.has(true), "边界抖动播不出来：交替上报下对外 mv 恒为 false（连续 2 拍才翻转）", JSON.stringify([...mvValues]));
    presence.onBroadcast = null;

    group("五、条目级上报时刻 ts（#1985）");
    // 位置快照的时间戳必须是「上报时刻」而不是「广播时刻」：坐标是对方最多一拍前上报的，
    // 拿广播时刻回放等于把旧位置当新位置——转向 / 急停沿错误时间轴走（#1983 的根因 4）。
    frames.length = 0;
    presence.onBroadcast = (roomId, data) => frames.push({ roomId, data });
    presence.updatePosition(accountId, "sync_player", zoneId, MAP_ID, SPOT.x + 20, SPOT.y, 100, true);
    await sleep(300);
    presence.updatePosition(accountId, "sync_player", zoneId, MAP_ID, SPOT.x + 22, SPOT.y, 100, true);
    await sleep(300);
    const tsRows = frames
      .flatMap(({ data }) => data.players.filter((row) => row.a === accountId).map((row) => ({ ts: row.ts, t: data.t })));
    check(tsRows.length >= 2, "移动中的两次上报都进了广播条目", `条数 ${tsRows.length}`);
    check(tsRows.every((row) => Number.isFinite(row.ts)), "条目带 ts（上报时刻，#1985）", JSON.stringify(tsRows.slice(0, 3)));
    check(tsRows[tsRows.length - 1].ts > tsRows[0].ts, "两次上报的 ts 递增（随上报前进，不是广播时刻）", JSON.stringify(tsRows.map((row) => row.ts)));
    check(tsRows.every((row) => row.ts <= row.t), "ts ≤ 帧级 t（上报先于广播）", JSON.stringify(tsRows.slice(0, 3)));
    check(tsRows.every((row) => row.t - row.ts <= 500), "ts 与广播时刻的差不超过一拍余量（戳的是上报时刻）", JSON.stringify(tsRows.slice(0, 3)));
    presence.onBroadcast = null;

    group("六、状态变化即时同步（#2133）：挂 buff / 清空都在一拍内进互见帧");

    // 这一节故意**不**在每个断言窗口里上报位置：要证明的是「状态事件自己会让互见重读外显」，
    // 而不是「下一帧 pos 顺手做了 5 秒懒刷新」。最后一个窗口离最近一次上报 < 2.5 秒
    // （位置超时 3 秒），条目不会被当成掉线清掉。
    const statusService = app.get(RoleStatusService);
    presence.updatePosition(accountId, "sync_player", zoneId, MAP_ID, SPOT.x + 22, SPOT.y, 100, false);
    entry = presence.entryOf(accountId);
    check(entry && Array.isArray(entry.ap.st) && entry.ap.st.length === 0, "基线：条目 st 为空", entry && JSON.stringify(entry.ap.st));

    frames.length = 0;
    presence.onBroadcast = (roomId, data) => frames.push({ roomId, data });
    const before = Date.now();
    roles.applyStatusToOnlineRole(accountId, "2002", "1011", 1);
    await sleep(400);
    let stRow = frames.flatMap(({ data }) => data.players).find((row) => row.a === accountId && Array.isArray(row.ap && row.ap.st) && row.ap.st.includes("2002"));
    check(
      !!stRow,
      "挂上状态后 400ms 内增量条目带 st（onChanged → 下一拍重读；5 秒懒刷新做不到）",
      `帧数 ${frames.length}，耗时 ${Date.now() - before}ms`,
    );

    // 运行时反证：把事件订阅摘掉，同样的操作在同样窗口里必须**没有**条目 ——
    // 证明上面那条断言吃的是事件，而不是别的路径碰巧刷新了外显
    statusService.onChanged = null;
    frames.length = 0;
    roles.applyStatusToOnlineRole(accountId, "2003", "1012", 1);
    await sleep(400);
    const silentRow = frames.flatMap(({ data }) => data.players).find((row) => row.a === accountId);
    check(
      !silentRow,
      "反证：摘掉 onChanged 后同样 400ms 内没有条目（确认时效来自事件）",
      silentRow && JSON.stringify(silentRow.ap && silentRow.ap.st),
    );

    // 接回事件：刷新同一个状态（st 集合不变也能证明事件生效 —— 到期时刻变了，外观该重读）
    statusService.onChanged = (roleId) => presence.invalidateAppearanceOfRole(roleId);
    frames.length = 0;
    roles.applyStatusToOnlineRole(accountId, "2003", "1012", 1);
    await sleep(400);
    stRow = frames.flatMap(({ data }) => data.players).find((row) => row.a === accountId && Array.isArray(row.ap && row.ap.st) && row.ap.st.includes("2003"));
    check(!!stRow, "接回事件后 400ms 内条目带 2003（刷新也算变化）", `帧数 ${frames.length}`);

    // 死亡 / 下线清空：别人屏幕上那几个身上特效要立刻摘，不能等 5 秒
    frames.length = 0;
    roles.clearStatusesOf(accountId);
    await sleep(400);
    const clearedRow = frames
      .flatMap(({ data }) => data.players)
      .find((row) => row.a === accountId && Array.isArray(row.ap && row.ap.st) && !row.ap.st.includes("2002"));
    check(!!clearedRow, "清空状态后 400ms 内条目 st 已不含 2002（死亡后特效立刻摘）", `帧数 ${frames.length}`);
    presence.onBroadcast = null;

    group("七、权威边界的源码守点");
    const presenceSrc = fs.readFileSync(path.join(__dirname, "..", "src", "modules", "realtime", "player-presence.service.ts"), "utf8");
    check(
      presenceSrc.includes('"right_down"') && presenceSrc.includes('"left_up"') && presenceSrc.includes("PLAYER_DIRECTIONS"),
      "朝向白名单 PLAYER_DIRECTIONS 覆盖 8 向（与客户端 DIRECTION 同形）",
    );
    check(presenceSrc.includes("ts: action.ts ?? Date.now()"), "动作时间戳在 recordAction 里盖服务端钟（#1981）");
    check(presenceSrc.includes("movingStreak >= 2"), "走站去抖：连续 2 拍才翻转对外 mv（#1981）");
    check(presenceSrc.includes("this.roleStatuses.snapshotOf"), "st 走 RoleStatusService.snapshotOf（含贵族虚拟状态口径）");
    check(presenceSrc.includes("PLAYER_DIRECTIONS.includes(dir)"), "dir 白名单校验在 sanitizeDir");
    check(presenceSrc.includes("ts: entry.updatedAt"), "广播条目带上报时刻 ts（#1985 条目级时间戳）");
    check(
      presenceSrc.includes("this.roleStatuses.onChanged = (roleId) => this.invalidateAppearanceOfRole(roleId)"),
      "状态变化事件接到外观失效（#2133，靠它把挂 buff 的时延从 5 秒压到一拍）",
    );
    check(
      presenceSrc.includes("entry.appearanceAt === Number.NEGATIVE_INFINITY"),
      "广播这一拍会为失效条目重读外显（不依赖下一帧 pos）",
    );
    // 状态层只有 apply / clearOfRole 两个写入口（全仓核对过），两个都要发事件：
    // 少一条就是「挂上看得见、死后摘不掉」这种半边修复
    const statusSrc = fs.readFileSync(path.join(__dirname, "..", "src", "modules", "roles", "role-status.service.ts"), "utf8");
    check(
      (statusSrc.split("this.onChanged?.(roleId)").length - 1) === 2,
      "状态层两个写入口（apply / clearOfRole）都发 onChanged（#2133）",
      `出现 ${statusSrc.split("this.onChanged?.(roleId)").length - 1} 次`,
    );

    // 动作事件的三条来源（#2117）：观看者看不到技能特效的另外两半 ——
    // 目标伴随特效要落点、状态型技能以前一次动作都不记
    const settlementSrc = fs.readFileSync(path.join(__dirname, "..", "src", "modules", "realtime", "combat-settlement.service.ts"), "utf8");
    check(
      settlementSrc.includes("x: targetSpot.x") && settlementSrc.includes("y: targetSpot.y"),
      "单体路径记动作时带目标实时坐标（#2117 目标倒下 / 不在视野也能贴）",
    );
    check(
      settlementSrc.includes("x: spot.x, y: spot.y"),
      "区域路径记动作时带夹取后的作用点（#2117 AOE 特效贴落点）",
    );
    check(
      settlementSrc.includes("recordAction(spot.roomId, { a: accountId, s: cast.skillId, l: skillLevel })"),
      "状态型技能结算后也广播动作（#2117 金刚护体 / 嗜血狂暴在别人屏幕上原来连抬手都没有）",
    );
    check(
      (settlementSrc.match(/l: skillLevel/g) ?? []).length === 4,
      "四条结算路径（状态 / 单体 / 区域 / PVP）广播动作都带技能等级 l（#2389 观看者按等级取动作速度）",
    );
  } catch (error) {
    failures.push(`异常：${error && error.stack ? error.stack : String(error)}`);
  } finally {
    if (app) await app.close();
    fs.rmSync(DB_PATH_FILE, { force: true });
    console.log("");
    if (failures.length === 0) {
      console.log(`✅ 互见外观 / 朝向同步：${passed} 条断言全部通过`);
      process.exit(0);
    }
    console.log(`FAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
    failures.forEach((item, index) => console.log(`  ${index + 1}. ${item}`));
    process.exit(1);
  }
})();
