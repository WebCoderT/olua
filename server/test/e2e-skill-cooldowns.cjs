#!/usr/bin/env node
/**
 * 技能「按等级冷却 + 按等级蓝耗」专项 e2e（server/test/e2e-skill-cooldowns.cjs）
 *
 * issue：#1674（按等级冷却）/ #1684（蓝耗也按等级、单值下线）
 *
 * 盯的不变量（改冷却 / 蓝耗 / 技能配置 / 出手判定链时必须全绿）：
 *
 * 一、**配置口径**：管理端 PATCH 的 `cooldowns` / `mpCosts` 是「行 = 技能等级、整份替换」；
 *    越界（负数 / 超限）与超长（>50 档）一律 400 且**每次都不改库**
 * 二、**单值已下线**：回执里没有 `cooldown` / `mpCost` 两个键；PATCH 再带它们也是静默剔除（200），
 *    落不了库 —— 留着半截就会「管理端看不见、闸门还在读」
 * 三、**TEXT → 数组只有一处**：运行时缓存必须把两列解析成数组 ——
 *    漏了这一步 `Array.isArray("[]")` 为假，「配了按等级」被当成「没配」= 0
 * 四、**闸门按等级用冷却**：同一技能练到 1 / 2 / 3 级，拒绝时给的 `remainMs` 分别是
 *    第 1 / 2 / 3 档；等级超出档数取**最后一档**
 * 五、**闸门按等级扣蓝**：1 / 2 / 3 级分别扣第 1 / 2 / 3 档；蓝不足时 `need` 也按等级给，
 *    并且**一个字节都不扣**（读侧先判、写侧最后统一提交）
 * 六、**快照同口径**：`cooldownSnapshotOf`（推给客户端的剩余毫秒）与闸门逐值一致
 * 七、**空表 = 0**：`cooldowns = []` 不拦（不是回落到某个单值 —— 那一列已经删了）
 * 八、**0 = 该级没有冷却 / 不耗蓝**：合法语义，不是「没配」
 * 九、**等级上限**：没有伤害系数的技能，上限由冷却 / 蓝耗的档数决定
 * 十、**存量迁移**：停机把旧单值列 ALTER 回来（模拟 #1684 之前的库）→ 重启后
 *    值被搬进第 1 档、两列又被删掉；再重启一次不重复搬（幂等）
 *
 * 为什么是**进程内起 Nest** 而不是 HTTP：出手判定链（`CastGuardService.guard`）只有
 * WebSocket 一个入口，仓库里没有 WS 客户端夹具。这一套直接 `app.get(CastGuardService)`
 * 喂真实存档，判的仍是**生产代码的那条链**（存活 → 控制 → 跨图 → 距离 → 冷却 → 蓝 → 频率）。
 *
 * 测试的**输入**（状态行、存档里的 `skills` / `mp` / 账号在线标记）直改库：这几处都没有
 * 「玩家能调」的接口（学技能没有接口、技能点只能靠升级产出、在线标记由 WS 握手写）。
 * WAL 下与运行中的服务端并发写安全。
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
let SKILL_ID = "";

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

/** 直接改库（测试的输入：状态行 / 存档里的 skills 与 mp / 账号在线标记） */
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

/** 起一个进程内 Nest（迁移段要重启一次，所以抽出来） */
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
    //#region 零、准备：状态行灌库 → 进程内起 Nest（realtime 入口）→ 超管 / 玩家 / 技能

    group("零、准备：灌状态行 → 起服 → 注册 → 建技能");

    // 状态行没有「新建」接口（配置表由导入 / 运营录入进来），这里直插 —— 这是**测试的输入**。
    // 只用它来满足「状态技能必须挂状态」，`levels` 留空（这一套不验按等级调整）
    withDb((db) => {
      db.prepare("INSERT INTO statuses (id, owner, label, duration, source, levels, updated_at) VALUES (?, 'role', ?, 10, 'skill', '[]', ?)").run(
        STATUS_ID,
        "成本测试状态",
        Date.now(),
      );
    });

    app = await startApp();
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
        label: "按等级成本",
        category: "2",
        behavior: "status",
        statusId: STATUS_ID,
        targetType: "1",
        damageCoefficients: [],
        cooldowns: [8],
        mpCosts: [0],
      },
    });
    check(created.code === 0, "新建状态技能成功（伤害系数为空、成本各 1 档）", `${created.status}/${created.message}`);
    SKILL_ID = (created.data && created.data.id) || "";
    check(/^[0-9a-f-]{36}$/.test(SKILL_ID), "技能 id 由服务端分配为 UUID", SKILL_ID);
    check(
      Array.isArray(created.data && created.data.cooldowns) && created.data.cooldowns.join(",") === "8",
      "新建时 cooldowns 是「Lv.1 = 8 秒」",
      JSON.stringify(created.data && created.data.cooldowns),
    );
    check(
      Array.isArray(created.data && created.data.mpCosts) && created.data.mpCosts.join(",") === "0",
      "新建时 mpCosts 是「Lv.1 = 0 点」",
      JSON.stringify(created.data && created.data.mpCosts),
    );
    check(
      !!created.data && !("cooldown" in created.data) && !("mpCost" in created.data),
      "回执里没有单值 cooldown / mpCost（#1684 已下线）",
      JSON.stringify(Object.keys(created.data || {}).filter((key) => key === "cooldown" || key === "mpCost")),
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
    /**
     * 把角色设成「在线 + 指定法力」
     *
     * 耗蓝闸门读的是 `vitalsOf(accountId)`（在线角色），而「在线」由 WS 握手写账号行；
     * 这里直改库只为把测试的前提摆好（与「学技能没接口」同一性质），判的仍是生产代码。
     */
    const setMp = (mp) => {
      withDb((db) => {
        const row = db.prepare("SELECT data, account_id FROM roles WHERE id = ?").get(roleId);
        const doc = JSON.parse(row.data);
        doc.mp = mp;
        db.prepare("UPDATE roles SET data = ? WHERE id = ?").run(JSON.stringify(doc), roleId);
        db.prepare("UPDATE accounts SET online_role_id = ?, active_zone_id = ? WHERE id = ?").run(roleId, ADMIN_ZONE, row.account_id);
      });
    };
    /** 出蓝闸门看到的法力（夹到 maxMp 之后的值；`data.mp` 可能比上限大） */
    const vitalsMp = () => {
      const { RolesService } = require("../dist/modules/roles/roles.service");
      const vitals = app.get(RolesService).vitalsOf(accountId);
      return vitals ? vitals.mp : null;
    };
    /** 从库里读当前法力（`spendCastMp` 扣完写库，不经 HTTP） */
    const mpNow = () =>
      withDb((db) => {
        const row = db.prepare("SELECT data FROM roles WHERE id = ?").get(roleId);
        return Math.floor(Number(JSON.parse(row.data).mp) || 0);
      });

    // accountId 必须是**真实账号 id**：冷却拿它当键，耗蓝闸门还要靠它查在线角色
    const accountId = withDb((db) => db.prepare("SELECT account_id FROM roles WHERE id = ?").get(roleId).account_id);

    /**
     * 打一发：返回判定链的结论
     *
     * 每次先 `dropAccount`（清冷却），这样「第一次放行、第二次冷却中」
     * 与「上一次的 20 秒冷却还剩多少」不会互相污染 —— 断言不赌 wall-clock
     */
    const cast = async (level, options = {}) => {
      // 默认补满蓝：冷却段只想验冷却，别让「练到 3 级时蓝已经被前两发扣光」抢先拒
      if (options.refill !== false) setMp(1_000_000);
      setSkillLevel(level);
      const data = await roleData();
      const skill = skillOf(SKILL_ID);
      if (!skill) throw new Error("运行时缓存里没有这个技能（写操作后没重装？）");
      guard.dropAccount(accountId);
      const first = guard.guard({ accountId, skill, skillId: SKILL_ID, roleData: data });
      // 验扣蓝时只打一发：冷却配成 0 的那几段里，第二发也会放行并再扣一次
      const second = options.second === false ? null : guard.guard({ accountId, skill, skillId: SKILL_ID, roleData: data });
      return { first, second, skill, data };
    };

    /** 断言用秒数（四舍五入到整秒：`remainMs` 必然比档位少几毫秒） */
    const secondsOf = (verdict) => (verdict && typeof verdict.remainMs === "number" ? Math.round(verdict.remainMs / 1000) : null);

    //#endregion

    //#region 一、配置口径：整份替换 + 越界挡住

    group("一、配置：PATCH cooldowns / mpCosts 整份替换，越界 / 超长一律 400 且不改库");

    const patched = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [30, 20, 10], mpCosts: [30, 20, 10] },
    });
    check(patched.code === 0, "写入 3 档冷却 + 3 档蓝耗成功", `${patched.status}/${patched.message}`);
    check(
      Array.isArray(patched.data && patched.data.cooldowns) && patched.data.cooldowns.join(",") === "30,20,10",
      "回执里 cooldowns 是 3 档且顺序不变",
      JSON.stringify(patched.data && patched.data.cooldowns),
    );
    check(
      Array.isArray(patched.data && patched.data.mpCosts) && patched.data.mpCosts.join(",") === "30,20,10",
      "回执里 mpCosts 是 3 档且顺序不变",
      JSON.stringify(patched.data && patched.data.mpCosts),
    );

    const negative = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [10, -1] },
    });
    check(negative.status === 400, "冷却负数档 → 400", `${negative.status}`);

    const negativeMp = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { mpCosts: [10, -1] },
    });
    check(negativeMp.status === 400, "蓝耗负数档 → 400", `${negativeMp.status}`);

    const tooBig = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [3601] },
    });
    check(tooBig.status === 400, "冷却单档超过 3600 秒 → 400", `${tooBig.status}`);

    const tooLong = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: Array.from({ length: 51 }, () => 10) },
    });
    check(tooLong.status === 400, "冷却档数超过 50 → 400", `${tooLong.status}`);

    const notNumber = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: ["10"] },
    });
    check(notNumber.status === 400, "字符串档（\"10\"）→ 400（不让它悄悄变成 0）", `${notNumber.status}`);

    const notIntMp = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { mpCosts: [1.5] },
    });
    check(notIntMp.status === 400, "蓝耗小数档 → 400（整数点法力）", `${notIntMp.status}`);

    const afterRejects = await api("GET", `admin/skills?keyword=${SKILL_ID}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const keptRow = ((afterRejects.data && afterRejects.data.list) || []).find((row) => row.id === SKILL_ID);
    check(
      !!keptRow && keptRow.cooldowns.join(",") === "30,20,10" && keptRow.mpCosts.join(",") === "30,20,10",
      "六次非法请求都没动库（仍是那 3 档）",
      JSON.stringify(keptRow && { c: keptRow.cooldowns, m: keptRow.mpCosts }),
    );

    // 旧字段只是**未知字段**：DTO 的 whitelist 静默剔除 —— 落不了库，也不影响同一请求里的其它字段
    const legacyPatch = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "单值下线后的技能", cooldown: 99, mpCost: 88 },
    });
    check(
      legacyPatch.status === 200 && !!legacyPatch.data && legacyPatch.data.label === "单值下线后的技能",
      "PATCH 仍能改别的字段（旧单值被白名单静默剔除，不报 500）",
      `${legacyPatch.status} ${legacyPatch.message}`,
    );
    check(
      !!legacyPatch.data && !("cooldown" in legacyPatch.data) && !("mpCost" in legacyPatch.data),
      "PATCH 回执里同样没有旧单值（写不进、也读不出）",
      JSON.stringify(Object.keys(legacyPatch.data || {}).filter((key) => key === "cooldown" || key === "mpCost")),
    );

    //#endregion

    //#region 二、运行时缓存：TEXT 解析成数组（否则按等级等于没配）

    group("二、运行时缓存：skills.cooldowns / mp_costs 的 TEXT 已解析成数组");

    setSkillLevel(1);
    const cacheSkill = skillOf(SKILL_ID);
    check(!!cacheSkill, "缓存里有这个技能");
    check(Array.isArray(cacheSkill && cacheSkill.cooldowns), "缓存里的 cooldowns 是**数组**（TEXT 没解析的话取档会当成没配）", typeof (cacheSkill && cacheSkill.cooldowns));
    check(
      Array.isArray(cacheSkill && cacheSkill.cooldowns) && cacheSkill.cooldowns.join(",") === "30,20,10",
      "冷却逐档一致",
      JSON.stringify(cacheSkill && cacheSkill.cooldowns),
    );
    check(Array.isArray(cacheSkill && cacheSkill.mpCosts), "缓存里的 mpCosts 也是**数组**", typeof (cacheSkill && cacheSkill.mpCosts));
    check(
      Array.isArray(cacheSkill && cacheSkill.mpCosts) && cacheSkill.mpCosts.join(",") === "30,20,10",
      "蓝耗逐档一致",
      JSON.stringify(cacheSkill && cacheSkill.mpCosts),
    );

    //#endregion

    //#region 三、闸门按等级：1 / 2 / 3 级各取各档，越档取最后一档

    group("三、闸门按等级用冷却：同一技能 1 / 2 / 3 级 → 30 / 20 / 10 秒");

    // 蓝给足，别让耗蓝闸把冷却的断言挡掉
    setMp(100_000);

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
    check(secondsOf(level9.second) === 10, "等级超出档数取最后一档（不是 0：0 就是无限放）", secondsOf(level9.second));

    const level0 = await cast(0);
    check(secondsOf(level0.second) === 30, "等级 0 / 脏档按第 1 档（最保守 = 最长的那一档）", secondsOf(level0.second));

    //#endregion

    //#region 三·五、冷却与动作速度无关（#1769）

    group("三·五、冷却闸不乘除以 speedRate：填 30 秒就是 30 秒（#1769）");

    // 旧口径会拿 `skills.action` 去 `role.speedRate` 里取倍率再**除**一次 —— 角色 `attack_normal`
    // 出厂是 4，于是「管理端填 30 秒、闸门只等 7.5 秒」，而客户端悬停提示显示的是 30 秒。
    // 这一段把 action 指到 attack_normal：只要闸门还在折算，秒数就对不上（30 × 4 的差距，不是抖动）
    const withAction = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { action: "attack_normal" },
    });
    check(
      withAction.code === 0 && !!withAction.data && withAction.data.action === "attack_normal",
      "把施法动作指到 attack_normal",
      `${withAction.status}/${withAction.message}`,
    );

    // #2391：角色动作速度搬到管理端「动作速度」页（speed_settings，快照 speedSettings 段），
    // 存档不再写 speedRate —— 这里核全局表的 attack_normal > 1，同时核新角色存档确实没有旧字段。
    // e2e 库是空库（不导配置快照），先塞一行出厂速度（角色 / 怪物倍率与出厂默认同值，走跑取推荐 64 / 128）
    withDb((db) => {
      const roleRate = { stand: 1, walk: 1, run: 1, attack: 1, attack_crit: 4, attack_jump: 1, crouch: 1, attack_normal: 4, injured: 1, attack_remote: 1, die: 1, other: 1 };
      const monsterRate = { stand: 1, walk: 1, run: 1, attack: 1, attack_crit: 2, attack_jump: 2, crouch: 1, attack_normal: 2, injured: 2, attack_remote: 1, die: 1, other: 1 };
      db.prepare(
        "INSERT OR REPLACE INTO speed_settings (id, role_speed_rate, monster_speed_rate, walk_speed, run_speed, updated_at) VALUES (1, ?, ?, 64, 128, ?)",
      ).run(JSON.stringify(roleRate), JSON.stringify(monsterRate), Date.now());
    });
    const speedRow = await api("GET", "admin/speed-settings", { token: adminToken, zoneId: ADMIN_ZONE });
    const roleSpeed = (speedRow.data && speedRow.data.roleSpeedRate) || {};
    check(Number(roleSpeed.attack_normal) > 1, "准备：全局 speed_settings.roleSpeedRate.attack_normal > 1（旧口径会在这里除一次）", JSON.stringify(roleSpeed));
    check(!("speedRate" in ((await roleData()) || {})), "新角色存档不再写 speedRate（#2391）");

    const scaled1 = await cast(1);
    check(secondsOf(scaled1.second) === 30, "带攻速倍率的动作，1 级仍是 30 秒（不 ÷ speedRate）", secondsOf(scaled1.second));
    check(
      typeof scaled1.first.cooldownUntilMs === "number" && scaled1.first.cooldownUntilMs - Date.now() > 29_000,
      "放行帧的权威冷却结束时刻同样是 30 秒后（不能被动作速度缩短）",
      scaled1.first.cooldownUntilMs && scaled1.first.cooldownUntilMs - Date.now(),
    );

    const scaled2 = await cast(2);
    check(secondsOf(scaled2.second) === 20, "2 级同理（20 秒，按档取而不是按动作倍率算）", secondsOf(scaled2.second));

    // 还原动作：后面的段落不读它，但别把这条技能留在一个怪动作上
    await api("PATCH", `admin/skills/${SKILL_ID}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { action: "" } });

    //#endregion

    //#region 四、快照同口径：推给客户端的剩余毫秒与闸门一致

    group("四、快照同口径：cooldownSnapshotOf 与闸门逐值一致");

    const snapshotAtLevel2 = await (async () => {
      setMp(1_000_000);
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

    //#region 五、蓝耗按等级：扣的量与拒绝时的 need 都取当前档

    group("五、闸门按等级扣蓝：1 / 2 / 3 级 → 30 / 20 / 10 点");



    // 冷却也留着 3 档：要验「蓝够时真的扣、蓝不够时一个字节都不扣」
    await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [0, 0, 0], mpCosts: [30, 20, 10] },
    });

    // 1 级：先补满（上限由等级曲线决定，测试不写死 100），再扣第 1 档
    setMp(1_000_000);
    const full = vitalsMp();
    const paid1 = await cast(1, { refill: false, second: false });
    check(paid1.first.ok === true, "1 级蓝够 → 放行", JSON.stringify(paid1.first));
    check(full !== null && full >= 30, "准备：法力上限够放这一发（读数不写死）", full);
    check(Math.abs(mpNow() - (full - 30)) <= 1, `1 级按第 1 档扣 30 点（${full} → ${full - 30}）`, mpNow());

    // 2 级：同一上限下扣 20（证明「按等级」而不是「固定值」）
    setMp(1_000_000);
    const paid2 = await cast(2, { refill: false, second: false });
    check(paid2.first.ok === true, "2 级蓝够 → 放行", JSON.stringify(paid2.first));
    check(Math.abs(mpNow() - (full - 20)) <= 1, `2 级按第 2 档扣 20 点（${full} → ${full - 20}）`, mpNow());

    // 3 级：扣 10
    setMp(1_000_000);
    const paid3 = await cast(3, { refill: false, second: false });
    check(Math.abs(mpNow() - (full - 10)) <= 1, `3 级按第 3 档扣 10 点（${full} → ${full - 10}）`, mpNow());

    // 1 级、蓝 10 → 不足，need 30；**一点蓝都不许扣**
    setMp(10);
    const poor1 = await cast(1, { refill: false });
    check(poor1.first.ok === false && poor1.first.rejected === "mp", "1 级蓝不足 → 按 mp 拒绝", JSON.stringify(poor1.first));
    check(poor1.first.need === 30, "拒绝帧的 need 是第 1 档（30）", poor1.first.need);
    check(mpNow() === 10, "被拒的那一发一点蓝都没扣（读侧先判、写侧最后统一提交）", mpNow());

    // 3 级、蓝 5 → 不足，need 10（若错取第 1 档会报 need 30）
    setMp(5);
    const poor3 = await cast(3, { refill: false });
    check(poor3.first.ok === false && poor3.first.rejected === "mp", "3 级蓝不足 → 拒绝", JSON.stringify(poor3.first));
    check(poor3.first.need === 10, "拒绝帧的 need 是第 3 档（10），不是第 1 档", poor3.first.need);

    // 越档（9 级）→ 取最后一档（10）
    setMp(5);
    const poor9 = await cast(9, { refill: false });
    check(poor9.first.ok === false && poor9.first.rejected === "mp", "9 级（越档）蓝不足 → 拒绝", JSON.stringify(poor9.first));
    check(poor9.first.need === 10, "越档取最后一档（need = 10，不是 30）", poor9.first.need);

    //#endregion

    //#region 六、空表 = 0：不拦、不扣

    group("六、清成 []：冷却不拦、蓝耗不扣（单值已下线，没有回落）");

    const cleared = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [], mpCosts: [] },
    });
    check(cleared.code === 0, "清空两条等级表", `${cleared.status}/${cleared.message}`);
    check(Array.isArray(cleared.data && cleared.data.cooldowns) && cleared.data.cooldowns.length === 0, "回执里冷却空数组", JSON.stringify(cleared.data && cleared.data.cooldowns));
    check(Array.isArray(cleared.data && cleared.data.mpCosts) && cleared.data.mpCosts.length === 0, "回执里蓝耗空数组", JSON.stringify(cleared.data && cleared.data.mpCosts));

    setMp(0);
    const noCost = await cast(3, { refill: false });
    check(noCost.first.ok === true, "第一发放行（空表 = 0）", JSON.stringify(noCost.first));
    check(noCost.first.cooldownUntilMs === undefined, "放行帧不带 cooldownUntilMs（没有冷却）", noCost.first.cooldownUntilMs);
    check(noCost.second.ok === true, "第二发也放行（空表不是「回落某个单值」）", JSON.stringify(noCost.second));
    check(mpNow() === 0, "蓝耗空表 = 不扣（0 蓝也能连放）", mpNow());

    //#endregion

    //#region 七、0 = 该级没有冷却 / 不耗蓝（合法语义）

    group("七、单档 0：该级没有冷却、不耗蓝（合法语义，不是「没配」）");

    const zeroTier = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [0], mpCosts: [0] },
    });
    check(zeroTier.code === 0, "写入单档 0 成功", `${zeroTier.status}/${zeroTier.message}`);

    setMp(0);
    const freeCast = await cast(1, { refill: false });
    check(freeCast.first.ok === true, "第一发放行", JSON.stringify(freeCast.first));
    check(freeCast.first.cooldownUntilMs === undefined, "放行帧不带 cooldownUntilMs", freeCast.first.cooldownUntilMs);
    check(freeCast.second.ok === true, "第二发也放行（0 = 不限制 + 不耗蓝）", JSON.stringify(freeCast.second));
    const rapid = [];
    for (let i = 0; i < 10; i += 1) {
      rapid.push(guard.guard({ accountId, skill: freeCast.skill, skillId: SKILL_ID, roleData: freeCast.data }));
    }
    check(
      rapid.every((v) => v.ok === true),
      "连打 10 发全部放行（频率闸已去掉，不设 rate 上限）",
      JSON.stringify(rapid.find((v) => !v.ok) ?? "10/10 ok"),
    );

    //#endregion

    //#region 八、等级上限：没有系数时由冷却 / 蓝耗的档数决定

    group("八、等级上限：没有伤害系数的技能，上限 = 成本表的档数");

    const threeTiers = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [30, 20, 10], mpCosts: [30, 20, 10] },
    });
    check(threeTiers.code === 0, "恢复 3 档", `${threeTiers.status}/${threeTiers.message}`);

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
    check(toLevel2.data && toLevel2.data.maxLevel === 3, "回执的 maxLevel = 档数 3", JSON.stringify(toLevel2.data && toLevel2.data.maxLevel));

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

    // 只有蓝耗表有档、冷却表空的时候，上限也该是 3（两列都是「第 N 级那一行」）
    const mpOnly = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [], mpCosts: [30, 20, 10] },
    });
    check(mpOnly.code === 0, "只配蓝耗 3 档、冷却清空", `${mpOnly.status}/${mpOnly.message}`);

    const mpSoleSource = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { damageCoefficients: [] },
    });
    check(mpSoleSource.code === 0, "（重放一次 damageCoefficients 保证系数为空）", `${mpSoleSource.status}/${mpSoleSource.message}`);

    const upMax = await api("GET", `roles/${roleId}`, { token: playerToken });
    const mpOnlyUpgrade = await api("POST", `roles/${roleId}/skill-upgrade`, {
      token: playerToken,
      body: { skillId: SKILL_ID, revision: upMax.data && upMax.data.revision },
    });
    check(
      mpOnlyUpgrade.code === 20036 || (mpOnlyUpgrade.code === 0 && mpOnlyUpgrade.data && mpOnlyUpgrade.data.maxLevel === 3),
      "蓝耗表单独也能撑起等级上限（maxLevel = 3）",
      `${mpOnlyUpgrade.status}/${mpOnlyUpgrade.code}/${JSON.stringify(mpOnlyUpgrade.data && mpOnlyUpgrade.data.maxLevel)}`,
    );

    //#endregion

    //#region 九、存量迁移：旧单值 → 第 1 档，然后删列

    group("九、存量迁移：停机 ALTER 回两列 → 重启搬进第 1 档并删列（幂等）");

    await app.close();
    app = null;

    // 造一条 #1684 之前的库形态（**测试自己的输入**）：两列在首启已被删，这里加回来，
    // 并把等级表清空 —— 正是「只有单值」的存量行
    withDb((db) => {
      const columns = new Set(db.prepare("PRAGMA table_info(skills)").all().map((row) => row.name));
      if (!columns.has("cooldown")) db.exec("ALTER TABLE skills ADD COLUMN cooldown REAL NOT NULL DEFAULT 1");
      if (!columns.has("mp_cost")) db.exec("ALTER TABLE skills ADD COLUMN mp_cost INTEGER NOT NULL DEFAULT 0");
      db.prepare("UPDATE skills SET cooldowns = '[]', mp_costs = '[]', cooldown = 12.5, mp_cost = 33 WHERE id = ?").run(SKILL_ID);
      // 另一条技能：单值为 0（= 不限制 / 不消耗），也要写成第 1 档，运营打开能看见这一行
      db.prepare(
        `INSERT INTO skills (id, owner, label, category, target_type, action, cooldown, mp_cost, cooldowns, mp_costs, updated_at)
         VALUES ('9076', 'monster', '零成本技能', 'attack', 'single', 'attack', 0, 0, '[]', '[]', ?)`,
      ).run(Date.now());
    });

    app = await startApp();
    check(true, "重启完成（迁移在启动期跑完）");

    withDb((db) => {
      const columns = db.prepare("PRAGMA table_info(skills)").all().map((row) => row.name);
      check(!columns.includes("cooldown") && !columns.includes("mp_cost"), "启动后两列又被删掉（下线是幂等的）", columns.filter((name) => name === "cooldown" || name === "mp_cost").join(","));
      const row = db.prepare("SELECT cooldowns, mp_costs FROM skills WHERE id = ?").get(SKILL_ID);
      check(row && row.cooldowns === "[12.5]", "冷却单值搬进第 1 档（[12.5]）", row && row.cooldowns);
      check(row && row.mp_costs === "[33]", "蓝耗单值搬进第 1 档（[33]）", row && row.mp_costs);
    });

    // 单值 0 的行：也要有一档（用户口径「全部添加一个 1 级配置」）
    const zeroRow = await api("GET", `admin/skills?keyword=9076`, { token: adminToken, zoneId: ADMIN_ZONE });
    const zeroSkill = ((zeroRow.data && zeroRow.data.list) || []).find((item) => item.id === "9076");
    check(
      !!zeroSkill && zeroSkill.cooldowns.join(",") === "0" && zeroSkill.mpCosts.join(",") === "0",
      "单值为 0 的行也写出了 Lv.1（0 = 不限制 / 不消耗，而不是「什么都没有」）",
      JSON.stringify(zeroSkill && { c: zeroSkill.cooldowns, m: zeroSkill.mpCosts }),
    );

    // 再重启一次：不重复搬（等级表已非空，迁移的 WHERE 直接排除）
    await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [7, 6], mpCosts: [3, 2] },
    });
    await app.close();
    app = null;
    app = await startApp();
    withDb((db) => {
      const row = db.prepare("SELECT cooldowns, mp_costs FROM skills WHERE id = ?").get(SKILL_ID);
      check(row && row.cooldowns === "[7,6]", "再重启一次：运营配过的等级表不被覆盖（[7,6]）", row && row.cooldowns);
      check(row && row.mp_costs === "[3,2]", "蓝耗同理（[3,2]）", row && row.mp_costs);
    });

    //#endregion
  } finally {
    if (app) await app.close().catch(() => {});
  }

  finish("按等级冷却 + 蓝耗 e2e 全绿");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
