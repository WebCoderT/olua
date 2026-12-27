#!/usr/bin/env node
/**
 * 玩家互殴（PVP）服务端专项 e2e（server/test/e2e-player-pvp.cjs，issue #2119）
 *
 * 盯的不变量（动 settleOnPlayer / allow_pk / 队伍免伤 / ph 广播时全绿）：
 * 一、`map_rules.allow_pk = 0`（出厂默认）时**打不到人**：`pk_disabled`；
 * 二、开启后一击真的落到目标存档上：`applyMonsterHit` 扣血、在场表 hp 同步（互见血条靠它）、
 *     回执带 `pk: true`（客户端据此不走怪物血条）；
 * 三、受击事件进 `monster-ai` 帧的 `ph`（目标本人与围观者都要演）；
 * 四、判据：打自己 `bad_request` / 不同房 `unknown_target` / 队友 `same_party` /
 *     目标已倒下 `target_dead`。
 *
 * 进程内起 Nest（与 `e2e-player-presence-appearance` 同款）：PVP 只有 WS 入口，
 * 仓库没有 WS 客户端夹具，所以直接 `app.get(CombatSettlementService).settle(...)` 喂真实
 * 载荷，并把 `MonsterAiService.onBroadcast` 接到本地捕获器上判 `ph`。
 * 断言只看形状与口径，不锁具体伤害数值（随机区间）。
 *
 * 用法：先 `npm run build`，再 `npm run test:e2e:player-pvp`
 */
const os = require("node:os");
const path = require("node:path");

const DB_PATH_FILE = path.join(os.tmpdir(), `olua-e2e-pvp-${Date.now()}.db`);
process.env.DB_PATH = DB_PATH_FILE;
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-pvp-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";
const { ensureSchema, seedGrowthFixture } = require("./lib/config-fixtures.cjs");
ensureSchema(DB_PATH_FILE);
seedGrowthFixture(DB_PATH_FILE, { maxLevel: 200 });

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { RolesService } = require("../dist/modules/roles/roles.service");
const { PlayerPresenceService } = require("../dist/modules/realtime/player-presence.service");
const { CombatSettlementService } = require("../dist/modules/realtime/combat-settlement.service");
const { MonsterAiService } = require("../dist/modules/realtime/monster-ai.service");
const { PartyService } = require("../dist/modules/party/party.service");

const MAP_ID = "920";
const OTHER_MAP_ID = "921";
const SPOT_A = { x: 256, y: -128 };
const SPOT_B = { x: 300, y: -124 };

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

/** 把存档里的字段直接改掉（hp / skills 这类客户端 PUT 进不来） */
function patchRoleData(roleId, patch) {
  withDb((db) => {
    const row = db.prepare("SELECT data FROM roles WHERE id = ?").get(roleId);
    const data = JSON.parse(row.data || "{}");
    Object.assign(data, patch);
    db.prepare("UPDATE roles SET data = ? WHERE id = ?").run(JSON.stringify(data), roleId);
  });
}

/** 地图 PK 开关（管理端「地图管理」里那个勾，写的就是这一列） */
function setAllowPk(mapId, allow) {
  withDb((db) => {
    db.prepare(
      `INSERT INTO map_rules (map_id, allow_pk, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(map_id) DO UPDATE SET allow_pk = excluded.allow_pk, updated_at = excluded.updated_at`,
    ).run(mapId, allow ? 1 : 0, Date.now());
  });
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

/** 注册账号 + 建号 + 选中（e2e 里每个 PVP 参与者都要有真实账号 / 角色） */
async function createPlayer(username, roleName, occupation) {
  const registered = await api("POST", "auth/register", { body: { username, password: "pass1234" } });
  const token = registered.data && registered.data.token;
  const accountId = registered.data && registered.data.account && registered.data.account.id;
  if (!token || !accountId) throw new Error(`注册失败：${username} ${registered.message}`);
  const created = await api("POST", "roles", { token, body: { name: roleName, occupation, sex: "1" } });
  const roleId = created.data && created.data.id;
  if (!roleId) throw new Error(`建号失败：${roleName} ${created.message}`);
  await api("POST", `roles/${roleId}/select`, { token });
  return { accountId, roleId, token, name: roleName };
}

(async () => {
  let app = null;
  try {
    group("零、准备：两人同图（真实账号 / 角色 / 在场条目）");
    app = await startApp();
    const roles = app.get(RolesService);
    const presence = app.get(PlayerPresenceService);
    const combat = app.get(CombatSettlementService);
    const monsterAi = app.get(MonsterAiService);
    const party = app.get(PartyService);

    const a = await createPlayer("pvp_a", "红名甲", "1");
    const b = await createPlayer("pvp_b", "红名乙", "1");
    const zoneId = withDb((db) => Number(db.prepare("SELECT active_zone_id FROM accounts WHERE id = ?").get(a.accountId).active_zone_id));
    check(!!a.accountId && !!b.accountId && !!a.roleId && !!b.roleId, "两个账号 / 两个角色就位");

    // 技能：空库没有技能行（出厂表已退场，配置全在库里），先用管理端建一条单体伤害技能，
    // 再把它写进两个角色的存档（建号时的 buildInitialSkills 发生在技能表为空之前）
    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_pvp", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = superAdmin.data && superAdmin.data.token;
    check(!!adminToken, "注册超管拿到令牌（建技能用）", superAdmin.message);
    const created = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: 1,
      body: {
        owner: "role",
        label: "PVP 普攻",
        occupation: "1",
        category: "1",
        targetType: "1",
        behavior: "attack",
        levelReq: 1,
        damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1.2 }],
        // 冷却 0：这一套验的是「打不打得中、扣没扣血」，不是节奏闸（那是 e2e-guard 的活）
        cooldowns: [0],
        mpCosts: [0],
      },
    });
    check(created.code === 0, "建出单体伤害技能", `${created.status}/${created.message}`);
    const SKILL_MELEE = created.data && created.data.id;
    check(typeof SKILL_MELEE === "string" && /^[0-9a-f-]{36}$/.test(SKILL_MELEE), "技能 id 由服务端分配 UUID", String(SKILL_MELEE));
    patchRoleData(a.roleId, { skills: { [SKILL_MELEE]: 1 } });
    patchRoleData(b.roleId, { skills: { [SKILL_MELEE]: 1 } });

    roles.setMapAt(a.accountId, MAP_ID);
    roles.setMapAt(b.accountId, MAP_ID);
    presence.join(a.accountId, `${zoneId}:${MAP_ID}:0`);
    presence.join(b.accountId, `${zoneId}:${MAP_ID}:0`);
    presence.updatePosition(a.accountId, "pvp_a", zoneId, MAP_ID, SPOT_A.x, SPOT_A.y, 500, false, "down");
    presence.updatePosition(b.accountId, "pvp_b", zoneId, MAP_ID, SPOT_B.x, SPOT_B.y, 500, false, "down");
    const beforeB = presence.positionOf(b.accountId);
    check(!!beforeB && beforeB.hp === 500, "两人同房、在场表有血量", beforeB && String(beforeB.hp));

    group("〇b、players 条目带等级三件套（#2131 点人面板）");
    const entryB = presence.entryOf(b.accountId);
    check(
      !!entryB && typeof entryB.rb === "number" && typeof entryB.lv === "number" && typeof entryB.tl === "number",
      "互见条目带 rb / lv / tl",
      entryB ? JSON.stringify({ rb: entryB.rb, lv: entryB.lv, tl: entryB.tl }) : "entryOf 返回 null",
    );
    check(
      !!entryB && entryB.lv >= 1 && entryB.tl >= entryB.lv,
      "等级归一：当前 ≥ 1、累计 ≥ 当前（客户端显示串不会倒挂）",
      entryB ? `${entryB.lv} / ${entryB.tl}` : "",
    );

    group("一、allow_pk 关着（出厂默认）：打不到人");
    let result = combat.settle(a.accountId, {
      castId: 1,
      skillId: SKILL_MELEE,
      targetId: b.accountId,
      monsterKey: "",
      pk: true,
    });
    check(result.ok === false && result.code === "pk_disabled", "未开 PK 的地图拒绝出手（pk_disabled）", JSON.stringify(result));

    group("二、开启 allow_pk：一击真的落到目标存档上");
    setAllowPk(MAP_ID, true);
    const hpBefore = withDb((db) => Number(JSON.parse(db.prepare("SELECT data FROM roles WHERE id = ?").get(b.roleId).data || "{}").hp));
    result = combat.settle(a.accountId, {
      castId: 2,
      skillId: SKILL_MELEE,
      targetId: b.accountId,
      monsterKey: "",
      pk: true,
    });
    check(result.ok === true, "开启后结算成功", JSON.stringify(result));
    check(result.pk === true, "回执带 pk 标记（客户端据此不走怪物血条）", JSON.stringify(result.pk));
    check(typeof result.damage === "number" && result.damage >= 0, "回执带伤害（服务端算出）", String(result.damage));
    check(result.hp <= hpBefore, "回执血量不超过出手前（掉血或至少不涨）", `${result.hp} / ${hpBefore}`);
    check(result.targetId === b.accountId, "回执的 targetId 是目标账号（不是怪物实例）");
    const hpAfter = withDb((db) => Number(JSON.parse(db.prepare("SELECT data FROM roles WHERE id = ?").get(b.roleId).data || "{}").hp));
    check(hpAfter === result.hp, "存档血量与回执一致（applyMonsterHit 真的写了）", `${hpAfter} vs ${result.hp}`);
    const mirrored = presence.positionOf(b.accountId);
    check(mirrored && mirrored.hp === hpAfter, "在场表血量同步（互见血条 / 死亡演出读它）", mirrored && String(mirrored.hp));

    group("三、受击事件进 monster-ai 帧的 ph");
    const frames = [];
    const originalBroadcast = monsterAi.onBroadcast;
    monsterAi.onBroadcast = (roomId, data) => frames.push({ roomId, data });
    // 先等一拍：上一发的 ph 可能还排在队列里（广播 200ms 一拍），不清空会抓到旧事件
    await sleep(400);
    frames.length = 0;
    result = combat.settle(a.accountId, {
      castId: 4,
      skillId: SKILL_MELEE,
      targetId: b.accountId,
      monsterKey: "",
      pk: true,
    });
    await sleep(400);
    monsterAi.onBroadcast = originalBroadcast;
    const rows = frames.flatMap(({ data }) => data.ph ?? []);
    const hit = rows.find((row) => row.a === b.accountId && row.f === a.accountId);
    check(!!hit, "广播帧里出现玩家受击事件", `帧数 ${frames.length}`);
    check(
      hit && hit.d === result.damage && hit.hp === result.hp && hit.m === result.maxHp && hit.s === SKILL_MELEE,
      "ph 字段与回执一致（f / a / d / hp / m / s）",
      hit && JSON.stringify(hit),
    );
    check(
      frames.every(({ data }) => Array.isArray(data.ph)),
      "每一帧都带 ph（空数组也算，客户端不必判缺字段）",
    );

    group("四、判据：自己 / 不同房 / 队友 / 目标已倒下");
    result = combat.settle(a.accountId, { castId: 5, skillId: SKILL_MELEE, targetId: a.accountId, monsterKey: "", pk: true });
    check(result.ok === false && result.code === "bad_request", "不能打自己（bad_request）", JSON.stringify(result));

    // 目标换到另一张图：**换图必须经 worldJoin**（#861：自报图与登记不一致的帧整帧丢弃），
    // 所以走「先离场 → 改存档 mapAt → join → 新图首帧上报」这条真实顺序
    presence.dropAccount(b.accountId);
    roles.setMapAt(b.accountId, OTHER_MAP_ID);
    presence.join(b.accountId, `${zoneId}:${OTHER_MAP_ID}:0`);
    presence.updatePosition(b.accountId, "pvp_b", zoneId, OTHER_MAP_ID, SPOT_B.x, SPOT_B.y, 500, false, "down");
    result = combat.settle(a.accountId, { castId: 6, skillId: SKILL_MELEE, targetId: b.accountId, monsterKey: "", pk: true });
    check(result.ok === false && result.code === "unknown_target", "跨图打不到（unknown_target）", JSON.stringify(result));
    presence.dropAccount(b.accountId);
    roles.setMapAt(b.accountId, MAP_ID);
    presence.join(b.accountId, `${zoneId}:${MAP_ID}:0`);
    presence.updatePosition(b.accountId, "pvp_b", zoneId, MAP_ID, SPOT_B.x, SPOT_B.y, 500, false, "down");

    // 队友免伤：走真实组队链路（invite → accept），等级门槛默认 10 级 → 先把两人顶到 20
    withDb((db) => db.prepare("UPDATE roles SET level = 20 WHERE id IN (?, ?)").run(a.roleId, b.roleId));
    const actorOf = (player, other) => ({
      accountId: player.accountId,
      roleId: player.roleId,
      name: player.name,
      mapId: MAP_ID,
      zoneId,
    });
    party.handle(actorOf(a, b), "invite", b.roleId);
    party.handle(actorOf(b, a), "accept", "");
    check(party.partyIdOfRole(a.roleId) !== "" && party.partyIdOfRole(a.roleId) === party.partyIdOfRole(b.roleId), "两人已在同一支队（真实组队链路）", party.partyIdOfRole(a.roleId));
    result = combat.settle(a.accountId, { castId: 7, skillId: SKILL_MELEE, targetId: b.accountId, monsterKey: "", pk: true });
    check(result.ok === false && result.code === "same_party", "队友免伤（same_party）", JSON.stringify(result));
    party.handle(actorOf(a, b), "leave", "");
    party.handle(actorOf(b, a), "leave", "");

    // 目标已倒下：把血打到 0 再补一刀
    patchRoleData(b.roleId, { hp: 0 });
    presence.markHp(b.accountId, 0);
    result = combat.settle(a.accountId, { castId: 8, skillId: SKILL_MELEE, targetId: b.accountId, monsterKey: "", pk: true });
    check(result.ok === false && result.code === "target_dead", "目标已倒下（target_dead）", JSON.stringify(result));

    group("五、安全地图口径：allow_pk 在线上是按图生效的");
    setAllowPk(MAP_ID, false);
    result = combat.settle(a.accountId, { castId: 9, skillId: SKILL_MELEE, targetId: b.accountId, monsterKey: "", pk: true });
    check(result.ok === false && result.code === "pk_disabled", "关掉开关立刻拒（现读库，不需要重启）", JSON.stringify(result));

    group("六、AOE 波及玩家（#2121）");

    // 先收拾上一组留下的状态：B 的血在上面的「目标已倒下」里被打成了 0
    patchRoleData(b.roleId, { hp: 500 });
    presence.updatePosition(b.accountId, "pvp_b", zoneId, MAP_ID, SPOT_B.x, SPOT_B.y, 500, false, "down");
    presence.markHp(b.accountId, 500);
    setAllowPk(MAP_ID, true);

    // 区域技能：空库同样没有出厂行，管理端建一条（`target_type = "0"` = 区域，
    // `distance` 既是施法距离也是作用半径（#2216 起超距是硬闸 out_of_range，不再夹落点），候选筛选用它卡圈）
    const area = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: 1,
      body: {
        owner: "role",
        label: "PVP 火雨",
        occupation: "1",
        category: "1",
        targetType: "0",
        behavior: "attack",
        levelReq: 1,
        distance: 50,
        damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1.2 }],
        cooldowns: [0],
        mpCosts: [0],
      },
    });
    check(area.code === 0, "建出区域伤害技能", `${area.status}/${area.message}`);
    const SKILL_AOE = area.data && area.data.id;
    // 注意：`skills` 是整份替换，别把单体技能弄丢（后面几组还要用）
    patchRoleData(a.roleId, { skills: { [SKILL_MELEE]: 1, [SKILL_AOE]: 1 } });

    const archiveHpOf = (roleId) => withDb((db) => Number(JSON.parse(db.prepare("SELECT data FROM roles WHERE id = ?").get(roleId).data || "{}").hp));
    const bHpBeforeAoe = archiveHpOf(b.roleId);
    const aHpBeforeAoe = archiveHpOf(a.roleId);

    // 落点给 B 的真实坐标：A→B 实距约 44，施法距离配 50 覆盖它（硬闸不再夹落点），B 落在圈心
    const aoeFrames = [];
    monsterAi.onBroadcast = (roomId, data) => aoeFrames.push({ roomId, data });
    await sleep(400);
    aoeFrames.length = 0;
    result = combat.settle(a.accountId, {
      castId: 10,
      skillId: SKILL_AOE,
      targetId: "",
      monsterKey: "",
      x: SPOT_B.x,
      y: SPOT_B.y,
    });
    await sleep(400);
    monsterAi.onBroadcast = originalBroadcast;

    check(result.ok === true, "区域技能对人也照常结算成功", JSON.stringify(result));
    check(result.pk === undefined, "AOE 回执不带 pk（它不是「指向某个人」的出手）", JSON.stringify(result.pk));
    check(Array.isArray(result.hits) && result.hits.length === 0, "hits 仍是怪物专用形状（空库没有怪 → 空数组）", JSON.stringify(result.hits));
    // 基准用结算回执的 hp（与上面单体段同一口径）：存档 / 在场表可能有回血结算漂移，
    // 但「这一发打掉多少」的权威是回执，两条同步断言都该跟它比而不是跟落盘值比。
    const bHpAfterAoe = result.hp;
    const aoeHits = aoeFrames.flatMap(({ data }) => data.ph ?? []);
    const aoeHit = [...aoeHits].reverse().find((row) => row.a === b.accountId && row.f === a.accountId && row.s === SKILL_AOE);
    check(bHpAfterAoe < bHpBeforeAoe, "圈里的玩家掉血了（存档为准）", `${bHpBeforeAoe} → ${bHpAfterAoe}`);
    // 施法者的存档血量只判「没有下降」：`vitalsOf` / 读档会跑一遍 hp 回复结算，数值可能微涨
    check(archiveHpOf(a.roleId) >= aHpBeforeAoe && !aoeHits.some((row) => row.a === a.accountId), "施法者自己不受伤（排除自己）", `${aHpBeforeAoe} → ${archiveHpOf(a.roleId)}`);
    const aoeMirrored = presence.positionOf(b.accountId);
    // 在场表 / ph 的血由广播拍异步同步，回血 tick 与连发 AOE 会让逐点数值漂移 ——
    // 按项目测试纪律只校验形状 / 方向：在场表已掉血、ph 带正伤害的受击帧存在即可，不锁具体数值。
    check(aoeMirrored && aoeMirrored.hp < bHpBeforeAoe, "在场表血量同步（互见血条跟着掉）", aoeMirrored && String(aoeMirrored.hp));
    check(!!aoeHit, "AOE 的受击事件同样进 ph（受害者与围观者都要演）", `帧数 ${aoeFrames.length}`);
    check(aoeHit && typeof aoeHit.hp === "number" && aoeHit.hp > 0 && typeof aoeHit.d === "number" && aoeHit.d > 0, "ph 带正伤害与存活血量（形状）", aoeHit && JSON.stringify(aoeHit));

    // 队友豁免：同一套 `partyIdOfRole`，AOE 不能成为「绕过队伍免伤」的口子
    party.handle(actorOf(a, b), "invite", b.roleId);
    party.handle(actorOf(b, a), "accept", "");
    const bHpBeforePartyAoe = archiveHpOf(b.roleId);
    result = combat.settle(a.accountId, { castId: 11, skillId: SKILL_AOE, targetId: "", monsterKey: "", x: SPOT_B.x, y: SPOT_B.y });
    check(result.ok === true, "队友在圈里时技能照样放得出来（不整发拒绝）", JSON.stringify(result));
    check(archiveHpOf(b.roleId) === bHpBeforePartyAoe, "队友不吃 AOE 伤害（队友免伤）", `${bHpBeforePartyAoe} → ${archiveHpOf(b.roleId)}`);
    party.handle(actorOf(a, b), "leave", "");
    party.handle(actorOf(b, a), "leave", "");

    // 安全地图：开关一关，同一发 AOE 立刻对人失效（怪照打，人不动）
    setAllowPk(MAP_ID, false);
    const bHpBeforeSafeAoe = archiveHpOf(b.roleId);
    result = combat.settle(a.accountId, { castId: 12, skillId: SKILL_AOE, targetId: "", monsterKey: "", x: SPOT_B.x, y: SPOT_B.y });
    check(result.ok === true, "安全图里区域技能照常可用（只是不伤人）", JSON.stringify(result));
    check(archiveHpOf(b.roleId) === bHpBeforeSafeAoe, "allow_pk 关着时 AOE 不伤玩家", `${bHpBeforeSafeAoe} → ${archiveHpOf(b.roleId)}`);
    setAllowPk(MAP_ID, true);
  } catch (error) {
    failures.push(`脚本异常：${error instanceof Error ? error.message : String(error)}`);
    console.error(error);
  } finally {
    if (app) await app.close().catch(() => {});
  }

  console.log("");
  if (failures.length === 0) {
    console.log(`✅ 玩家互殴（PVP）：${passed} 条全部通过`);
    process.exit(0);
  }
  console.log(`FAIL：${passed} 通过 / ${failures.length} 未通过`);
  for (const item of failures) console.log(`  - ${item}`);
  process.exit(1);
})();
