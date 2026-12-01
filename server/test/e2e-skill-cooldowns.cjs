#!/usr/bin/env node
/**
 * 技能「按等级冷却」专项 e2e（server/test/e2e-skill-cooldowns.cjs，issue #1674 第二步）
 *
 * 盯的不变量（改冷却 / 技能配置 / 出手判定链时必须全绿）：
 *
 * 一、**配置口径**：管理端 PATCH 的 `cooldowns` 是「行 = 技能等级、整份替换」；
 *    越界（负数 / >3600）与超长（>50 档）一律 400 且**每次都不改库**；清成 `[]` 就是回到单值
 * 二、**TEXT → 数组只有一处**：运行时缓存必须把 `skills.cooldowns` 解析成数组 ——
 *    漏了这一步 `Array.isArray("[]")` 为假，「配了按等级冷却」被当成「没配」，
 *    一路回落到 `cooldown` 单值，而管理端页面上一片正常
 * 三、**闸门按等级用冷却**：同一技能练到 1 / 2 / 3 级，拒绝时给的 `remainMs` 分别是
 *    第 1 / 2 / 3 档；等级超出档数取**最后一档**（升级与施法是两条时序）
 * 四、**快照同口径**：`cooldownSnapshotOf`（推给客户端的剩余毫秒）与闸门逐值一致 ——
 *    不一致的话客户端读秒归零了、服务端还在拒
 * 五、**空表 = 旧行为**：`cooldowns = []` 时全等级用 `cooldown` 单值（存量行零迁移）
 * 六、**0 = 该级没有冷却**：单档 0 的时候闸门不拦（这是合法语义，不是"没配"）
 * 七、**等级上限**：没有伤害系数的技能，上限由 `cooldowns` 的档数决定 ——
 *    只有 3 档就练不到 4 级（第 4 次 20036）
 *
 * 为什么是**进程内起 Nest** 而不是 HTTP：出手判定链（`CastGuardService.guard`）只有
 * WebSocket 一个入口，仓库里没有 WS 客户端夹具。这一套直接 `app.get(CastGuardService)`
 * 喂真实存档，判的仍是**生产代码的那条链**（存活 → 控制 → 跨图 → 距离 → 冷却 → 蓝 → 频率）。
 *
 * 测试的**输入**（状态行、存档里的 `skills` / `skillPoints`）直改库：这几处都没有
 * 「玩家能调」的接口（学技能没有接口、技能点只能靠升级产出）。WAL 下与运行中的服务端并发写安全。
 *
 * 走的是 `dist/`，前置是 `npm run build`。用法：npm run test:e2e:skill-cooldowns
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ensureSchema, seedGrowthFixture } = require("./lib/config-fixtures.cjs");

/** 文件库（`:memory:` 没法在起服前塞夹具 —— 另一个连接看不到内存库） */
const DB_PATH_FILE = path.join(os.tmpdir(), `olua-e2e-cooldowns-${Date.now()}.db`);
process.env.DB_PATH = DB_PATH_FILE;
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-skill-cooldowns-secret";
process.env.LOG_REQUESTS = "false";
// 轮询与重装都关掉：这一套不验实时帧，别让定时器把库搅乱（缓存重装由管理端写操作触发）
process.env.REALTIME_ROLE_SYNC_MS = "0";

ensureSchema(DB_PATH_FILE);
// 等级曲线必须先有：服务端启动一行数据都不写，曲线空着时上限会兜底成 1 点（建号就残）
seedGrowthFixture(DB_PATH_FILE, { maxLevel: 200 });

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { CastGuardService } = require("../dist/modules/realtime/cast-guard.service");
const { skillOf } = require("../dist/common/runtime-config-cache");

//#region 断言小工具（与 e2e-status-levels 同款口径）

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

function finish(message) {
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(`${DB_PATH_FILE}${suffix}`, { force: true });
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

/** 管理端请求所在的区（#960）：一个 e2e 进程只在一个区里干活 */
const ADMIN_ZONE = 1;

/** 有等级曲线的状态（对照用）与技能 id */
const STATUS_ID = "9911";
const SKILL_ID = "9075";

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

/** 直接改库（测试的输入：状态行 / 存档里的 skills 与 skillPoints） */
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

(async () => {
  let app = null;
  try {
    //#region 零、准备：状态行灌库 → 进程内起 Nest（realtime 入口）→ 超管 / 玩家 / 技能

    group("零、准备：灌状态行 → 起服 → 注册 → 建技能");

    // 状态行没有「新建」接口（配置表由导入 / 运营录入进来），这里直插 —— 这是**测试的输入**。
    // 只用它来满足「状态技能必须挂状态」，`levels` 留空（这一套不验按等级加成）
    withDb((db) => {
      db.prepare("INSERT INTO statuses (id, owner, label, duration, source, combat, levels, updated_at) VALUES (?, 'role', ?, 10, 'skill', '{}', '[]', ?)").run(
        STATUS_ID,
        "冷却测试状态",
        Date.now(),
      );
    });

    app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
    app.setGlobalPrefix("api");
    app.useGlobalPipes(httpValidationPipe());
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.listen(0);
    baseUrl = `${await app.getUrl()}/api`;
    check(true, "进程内起服（realtime 入口）成功");

    const guard = app.get(CastGuardService);
    check(!!guard && typeof guard.guard === "function", "从容器拿到出手判定链");

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_cooldowns", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = superAdmin.data && superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "注册超管拿到令牌", superAdmin.message);

    const created = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        id: SKILL_ID,
        label: "按等级冷却",
        category: "2",
        behavior: "status",
        statusId: STATUS_ID,
        targetType: "1",
        damageCoefficients: [],
        cooldown: 8,
        mpCost: 0,
      },
    });
    check(created.code === 0, "新建状态技能成功（伤害系数为空、耗蓝 0）", `${created.status}/${created.message}`);
    check(
      Array.isArray(created.data && created.data.cooldowns) && created.data.cooldowns.length === 0,
      "新建时 cooldowns 是空数组（默认全等级用单值）",
      JSON.stringify(created.data && created.data.cooldowns),
    );

    const player = await api("POST", "auth/register", { body: { username: "cooldown_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家拿到令牌", player.message);

    const role = await api("POST", "roles", { token: playerToken, body: { name: "冷却哥", occupation: "1", sex: "1" } });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号成功", role.message);

    /** 角色存档（`RoleDto.data` 那一层：hp / mp / skills 都在里面） */
    const roleData = async () => {
      const detail = await api("GET", `roles/${roleId}`, { token: playerToken });
      return detail.data && detail.data.data;
    };
    /** 存档里记成"学会了第 N 级"（学技能没有接口，直改库） */
    const setSkillLevel = (level) => {
      withDb((db) => {
        const row = db.prepare("SELECT data FROM roles WHERE id = ?").get(roleId);
        const doc = JSON.parse(row.data);
        doc.skills = { ...(doc.skills || {}), [SKILL_ID]: level };
        doc.skillPoints = 10;
        db.prepare("UPDATE roles SET data = ? WHERE id = ?").run(JSON.stringify(doc), roleId);
      });
    };

    // accountId 只当「冷却 / 令牌桶的键」和 controlOf 的入参，隔离手段是 dropAccount
    const accountId = `e2e-cooldowns-${roleId}`;

    /**
     * 打一发：返回判定链的结论
     *
     * 每次先 `dropAccount`（清冷却 + 清令牌桶），这样「第一次放行、第二次冷却中」
     * 与「上一次的 20 秒冷却还剩多少」不会互相污染 —— 断言不赌 wall-clock
     */
    const cast = async (level) => {
      setSkillLevel(level);
      const data = await roleData();
      const skill = skillOf(SKILL_ID);
      if (!skill) throw new Error("运行时缓存里没有这个技能（写操作后没重装？）");
      guard.dropAccount(accountId);
      const first = guard.guard({ accountId, skill, skillId: SKILL_ID, roleData: data });
      const second = guard.guard({ accountId, skill, skillId: SKILL_ID, roleData: data });
      return { first, second, skill, data };
    };

    /** 断言用秒数（四舍五入到整秒：`remainMs` 必然比档位少几毫秒） */
    const secondsOf = (verdict) => (verdict && typeof verdict.remainMs === "number" ? Math.round(verdict.remainMs / 1000) : null);

    //#endregion

    //#region 一、配置口径：整份替换 + 越界挡住

    group("一、配置：PATCH cooldowns 整份替换，越界 / 超长一律 400 且不改库");

    const patched = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [30, 20, 10] },
    });
    check(patched.code === 0, "写入 3 档冷却成功", `${patched.status}/${patched.message}`);
    check(
      Array.isArray(patched.data && patched.data.cooldowns) && patched.data.cooldowns.join(",") === "30,20,10",
      "回执里 cooldowns 是 3 档且顺序不变",
      JSON.stringify(patched.data && patched.data.cooldowns),
    );
    check(patched.data && patched.data.cooldown === 8, "单值 cooldown 原样保留（按等级表非空时它只是兜底）", patched.data && patched.data.cooldown);

    const negative = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [10, -1] },
    });
    check(negative.status === 400, "负数档 → 400", `${negative.status}`);

    const tooBig = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [3601] },
    });
    check(tooBig.status === 400, "单档超过 3600 秒 → 400", `${tooBig.status}`);

    const tooLong = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: Array.from({ length: 51 }, () => 10) },
    });
    check(tooLong.status === 400, "档数超过 50 → 400", `${tooLong.status}`);

    const notNumber = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: ["10"] },
    });
    check(notNumber.status === 400, "字符串档（\"10\"）→ 400（不让它悄悄变成 0）", `${notNumber.status}`);

    const afterRejects = await api("GET", `admin/skills?keyword=${SKILL_ID}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const keptRow = ((afterRejects.data && afterRejects.data.list) || []).find((row) => row.id === SKILL_ID);
    check(
      !!keptRow && keptRow.cooldowns.join(",") === "30,20,10",
      "四次非法请求都没动库（仍是那 3 档）",
      JSON.stringify(keptRow && keptRow.cooldowns),
    );

    //#endregion

    //#region 二、运行时缓存：TEXT 解析成数组（否则按等级冷却等于没配）

    group("二、运行时缓存：skills.cooldowns 的 TEXT 已解析成数组");

    setSkillLevel(1);
    const cacheSkill = skillOf(SKILL_ID);
    check(!!cacheSkill, "缓存里有这个技能");
    check(Array.isArray(cacheSkill && cacheSkill.cooldowns), "缓存里的 cooldowns 是**数组**（TEXT 没解析的话是字符串，取档会一路回落单值）", typeof (cacheSkill && cacheSkill.cooldowns));
    check(
      Array.isArray(cacheSkill && cacheSkill.cooldowns) && cacheSkill.cooldowns.join(",") === "30,20,10",
      "缓存里逐档一致",
      JSON.stringify(cacheSkill && cacheSkill.cooldowns),
    );

    //#endregion

    //#region 三、闸门按等级：1 / 2 / 3 级各取各档，越档取最后一档

    group("三、闸门按等级用冷却：同一技能 1 / 2 / 3 级 → 30 / 20 / 10 秒");

    const level1 = await cast(1);
    check(level1.first.ok === true, "1 级第一发放行", JSON.stringify(level1.first));
    check(
      typeof level1.first.cooldownUntilMs === "number" && level1.first.cooldownUntilMs - Date.now() > 29_000,
      "放行帧带回权威冷却结束时刻（≈30 秒后）",
      level1.first.cooldownUntilMs && level1.first.cooldownUntilMs - Date.now(),
    );
    check(level1.second.ok === false && level1.second.rejected === "cooldown", "紧接着第二发被冷却闸拒绝", JSON.stringify(level1.second));
    check(secondsOf(level1.second) === 30, "1 级按第 1 档算（30 秒）", secondsOf(level1.second));

    const level2 = await cast(2);
    check(level2.first.ok === true, "2 级第一发放行", JSON.stringify(level2.first));
    check(secondsOf(level2.second) === 20, "2 级按第 2 档算（20 秒）—— 升级后冷却当场变短", secondsOf(level2.second));

    const level3 = await cast(3);
    check(secondsOf(level3.second) === 10, "3 级按第 3 档算（10 秒）", secondsOf(level3.second));

    const level9 = await cast(9);
    check(secondsOf(level9.second) === 10, "等级超出档数取最后一档（不是回落单值 8 秒）", secondsOf(level9.second));

    const level0 = await cast(0);
    check(secondsOf(level0.second) === 30, "等级 0 / 脏档按第 1 档（最保守 = 最长的那一档）", secondsOf(level0.second));

    //#endregion

    //#region 四、快照同口径：推给客户端的剩余毫秒与闸门一致

    group("四、快照同口径：cooldownSnapshotOf 与闸门逐值一致");

    const snapshotAtLevel2 = await (async () => {
      setSkillLevel(2);
      const data = await roleData();
      const skill = skillOf(SKILL_ID);
      guard.dropAccount(accountId);
      guard.guard({ accountId, skill, skillId: SKILL_ID, roleData: data });
      const snapshot = guard.cooldownSnapshotOf(accountId, data);
      const rejected = guard.guard({ accountId, skill, skillId: SKILL_ID, roleData: data });
      return { snapshot, rejected };
    })();
    check(
      typeof snapshotAtLevel2.snapshot[SKILL_ID] === "number",
      "快照里带上了这个技能的剩余毫秒（进图 / 重连后客户端靠它起钟）",
      JSON.stringify(snapshotAtLevel2.snapshot),
    );
    check(
      Math.round((snapshotAtLevel2.snapshot[SKILL_ID] || 0) / 1000) === 20,
      "快照按第 2 档（20 秒）算",
      snapshotAtLevel2.snapshot[SKILL_ID],
    );
    check(
      Math.abs((snapshotAtLevel2.snapshot[SKILL_ID] || 0) - (snapshotAtLevel2.rejected.remainMs || 0)) <= 50,
      "快照与下一次拒绝的 remainMs 相差不超过 50ms（两把尺必须是同一把）",
      `${snapshotAtLevel2.snapshot[SKILL_ID]} vs ${snapshotAtLevel2.rejected.remainMs}`,
    );

    //#endregion

    //#region 五、空表 = 旧行为

    group("五、清成 []：全等级回到 cooldown 单值（存量行零迁移）");

    const cleared = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [], cooldown: 12 },
    });
    check(cleared.code === 0, "清空按等级表 + 单值改 12 秒", `${cleared.status}/${cleared.message}`);
    check(Array.isArray(cleared.data && cleared.data.cooldowns) && cleared.data.cooldowns.length === 0, "回执里是空数组", JSON.stringify(cleared.data && cleared.data.cooldowns));

    const fallback = await cast(3);
    check(secondsOf(fallback.second) === 12, "空表时任何等级都用单值 12 秒（= #1674 之前的行为）", secondsOf(fallback.second));

    //#endregion

    //#region 六、0 = 该级没有冷却

    group("六、单档 0：该级没有冷却（合法语义，不是「没配」）");

    const zeroTier = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [0] },
    });
    check(zeroTier.code === 0, "写入单档 0 成功", `${zeroTier.status}/${zeroTier.message}`);

    const noCooldown = await cast(1);
    check(noCooldown.first.ok === true, "第一发放行", JSON.stringify(noCooldown.first));
    check(noCooldown.first.cooldownUntilMs === undefined, "放行帧不带 cooldownUntilMs（没有冷却就没有这个字段）", noCooldown.first.cooldownUntilMs);
    check(noCooldown.second.ok === true, "第二发也放行（0 = 不限制）", JSON.stringify(noCooldown.second));

    //#endregion

    //#region 七、等级上限：没有系数时由冷却档数决定

    group("七、等级上限：没有伤害系数的技能，上限 = 冷却档数");

    const threeTiers = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [30, 20, 10] },
    });
    check(threeTiers.code === 0, "恢复 3 档冷却", `${threeTiers.status}/${threeTiers.message}`);

    setSkillLevel(1);
    const seeded = await api("GET", `roles/${roleId}`, { token: playerToken });
    check(
      !!seeded.data && !!(seeded.data.data.skills || {})[SKILL_ID],
      "准备：存档里已是「学会 1 级」",
      JSON.stringify(seeded.data && seeded.data.data && seeded.data.data.skills),
    );

    const toLevel2 = await api("POST", `roles/${roleId}/skill-upgrade`, {
      token: playerToken,
      body: { skillId: SKILL_ID, revision: seeded.data && seeded.data.revision },
    });
    check(toLevel2.code === 0, "升到 2 级成功（#1674 之前这里报 20034「没有可升档位」）", `${toLevel2.status}/${toLevel2.code}/${toLevel2.message}`);
    check(toLevel2.data && toLevel2.data.maxLevel === 3, "回执的 maxLevel = 冷却档数 3", JSON.stringify(toLevel2.data && toLevel2.data.maxLevel));

    const toLevel3 = await api("POST", `roles/${roleId}/skill-upgrade`, {
      token: playerToken,
      body: { skillId: SKILL_ID, revision: toLevel2.data && toLevel2.data.revision },
    });
    check(toLevel3.code === 0, "升到 3 级成功", `${toLevel3.status}/${toLevel3.message}`);

    const toLevel4 = await api("POST", `roles/${roleId}/skill-upgrade`, {
      token: playerToken,
      body: { skillId: SKILL_ID, revision: toLevel3.data && toLevel3.data.revision },
    });
    check(toLevel4.code === 20036, "第 4 次 → 20036 已到顶（上限 = 3 档）", `${toLevel4.status}/${toLevel4.code}`);

    //#endregion
  } finally {
    if (app) await app.close().catch(() => {});
  }

  finish("按等级冷却 e2e 全绿");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
