#!/usr/bin/env node
/**
 * 技能 / 状态配置的增删专项 e2e（server/test/e2e-config-crud.cjs，issue #1696）
 *
 * 用户口径：「技能配置和状态配置都需要可添加可删除」，三个待定点是
 * ① 角色技能也开（1000–8999）② 状态 id 按归属分段（角色 2000–8999 / 怪物 9000–9999）
 * ③ 被引用时拒删并点名。
 *
 * 盯的不变量（改技能 / 状态的新增删除、id 段位、引用闸时必须全绿）：
 *
 * 一、**角色技能能建能删**：`POST /admin/skills` 带 `owner=role` → 回执 owner / occupation 生效，
 *    列表与配置快照都能看到；删掉之后列表与快照都没有它
 * 二、**id 段位 = 归属**：1013 配 monster / 9500 配 role 一律 400 且消息点名段位；
 *    三位数 / 五位数 / 重复 id 也是 400
 * 三、**怪物技能的挂载闸还在**：被 `monster_skills` 引用时拒删并说「仍被 1 只怪挂载」，
 *    解绑后能删 —— 放开角色技能删除时最容易顺手把这道闸一起删掉
 * 四、**状态能建能删**：建行默认值（持续 10 秒 / 来源 skill / 分类 buff / 不叠层 / 无特效），
 *    列表与快照同步；删掉之后都消失
 * 五、**状态段位**：1500（1xxx 段）与 9001 配 role 都 400；9001 配 monster 能建
 * 六、**状态被技能引用拒删**：`skills.status_id` 指向它时 400，消息点名「1015 xxx」；
 *    先删技能再删状态才成功
 * 七、**技能图标目录迁移**（#1702）：启动前把 `skill/icon/` 开头的 icon 塞进 skills / statuses，
 *    起服后被收平成 `skill/`，且不留 `skill/icon/` 行
 *
 * 进程内起 Nest（与 `e2e-skill-cooldowns` 同款）：这一套全是 HTTP 管理端接口，不需要 WS 夹具，
 * 进程内起服省掉一个子进程与端口等待。走的是 `dist/`，前置是 `npm run build`。
 *
 * 用法：npm run test:e2e:config-crud
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ensureSchema, seedGrowthFixture } = require("./lib/config-fixtures.cjs");

/** 文件库（`:memory:` 跨连接看不到，直改库的夹具必须用文件） */
const DB_PATH_FILE = path.join(os.tmpdir(), `olua-e2e-config-crud-${Date.now()}.db`);
process.env.DB_PATH = DB_PATH_FILE;
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-config-crud-secret";
process.env.LOG_REQUESTS = "false";
// 轮询重装关掉：这一套不验实时帧，别让定时器插进来改库
process.env.REALTIME_ROLE_SYNC_MS = "0";

ensureSchema(DB_PATH_FILE);
// 建号要等级曲线（服务端启动一行都不写，曲线空着时建号会残）
seedGrowthFixture(DB_PATH_FILE, { maxLevel: 200 });

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");

//#region 断言小工具（与 e2e-skill-cooldowns 同款口径）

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

/** 直接改库（测试的输入：怪物挂载关系） */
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
    //#region 零、准备：起服 → 超管 / 玩家 / 角色

    group("零、准备：技能图标目录迁移探针 → 起服 → 注册超管与玩家 → 建号");

    // 技能图标目录收平（#1702）：迁移只在**启动期**跑，探针必须早于 `startApp()`。
    // 用 1301 / 2301 两个空段位（1013 / 2003 都被后面的用例占着），避免把别人的断言撞掉。
    withDb((db) => {
      db.prepare("INSERT INTO skills (id, owner, label, icon) VALUES ('1301', 'role', '旧目录探针', 'skill/icon/8888')").run();
      db.prepare("INSERT INTO statuses (id, label, icon) VALUES ('2301', '旧目录探针', 'skill/icon/8888')").run();
    });

    app = await startApp();
    check(true, "进程内起服（realtime 入口）成功");

    const migrated = withDb((db) => ({
      skill: db.prepare("SELECT icon FROM skills WHERE id = '1301'").get(),
      status: db.prepare("SELECT icon FROM statuses WHERE id = '2301'").get(),
      leftover:
        db.prepare("SELECT COUNT(1) AS total FROM skills WHERE icon LIKE 'skill/icon/%'").get()?.total ??
        -1,
    }));
    check(migrated.skill?.icon === "skill/8888", "skills.icon 的 skill/icon/ 前缀被收平", String(migrated.skill?.icon));
    check(migrated.status?.icon === "skill/8888", "statuses.icon 同样收平", String(migrated.status?.icon));
    check(Number(migrated.leftover) === 0, "迁移后没有残留 skill/icon/ 行", String(migrated.leftover));

    const cleaned = withDb((db) => {
      db.prepare("DELETE FROM skills WHERE id = '1301'").run();
      db.prepare("DELETE FROM statuses WHERE id = '2301'").run();
      return db.prepare("SELECT COUNT(1) AS total FROM skills WHERE id = '1301'").get()?.total ?? -1;
    });
    check(Number(cleaned) === 0, "探针行清掉（不影响后面的列表计数）", String(cleaned));

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_config_crud", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = superAdmin.data && superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "注册超管拿到令牌", superAdmin.message);

    const player = await api("POST", "auth/register", { body: { username: "crud_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家拿到令牌", player.message);

    const role = await api("POST", "roles", { token: playerToken, body: { name: "配置哥", occupation: "1", sex: "1" } });
    check(role.code === 0, "建号成功（快照接口要登录态）", role.message);

    /** 当前配置快照（客户端读到的那份） */
    const snapshot = async () => {
      const res = await api("GET", "game-config", { token: playerToken });
      return res;
    };

    //#endregion

    //#region 一、角色技能：能建能删，列表与快照同步

    group("一、角色技能：能建能删，列表与快照同步");

    const roleSkill = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        id: "1012",
        owner: "role",
        label: "新增的角色技能",
        occupation: "2",
        category: "0",
        targetType: "1",
        behavior: "attack",
        levelReq: 1,
        damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1.2 }],
      },
    });
    check(roleSkill.code === 0, "角色技能 1012 能新建（#1696 放开）", `${roleSkill.status}/${roleSkill.message}`);
    check(!!roleSkill.data && roleSkill.data.owner === "role", "回执的归属是角色", JSON.stringify(roleSkill.data && roleSkill.data.owner));
    check(!!roleSkill.data && roleSkill.data.occupation === "2", "回执的职业归属是「魔法师」", JSON.stringify(roleSkill.data && roleSkill.data.occupation));
    check(!!roleSkill.data && roleSkill.data.label === "新增的角色技能", "回执带技能名", JSON.stringify(roleSkill.data && roleSkill.data.label));

    const roleSkillList = await api("GET", "admin/skills?page=1&size=100&keyword=1012", { token: adminToken, zoneId: ADMIN_ZONE });
    check(roleSkillList.code === 0 && roleSkillList.data && roleSkillList.data.total === 1, "列表能按 id 搜到这条角色技能", JSON.stringify(roleSkillList.data && roleSkillList.data.total));
    check(
      !!(roleSkillList.data && roleSkillList.data.list[0]) && roleSkillList.data.list[0].owner === "role",
      "列表项归属为角色",
    );

    const snapshotAfterCreate = await snapshot();
    const snapshotSkills = (snapshotAfterCreate.data && snapshotAfterCreate.data.skills) || [];
    const snapshotRoleSkill = snapshotSkills.find((row) => row.id === "1012");
    check(!!snapshotRoleSkill, "配置快照的 skills 段里有它（客户端技能列表按快照重建）", snapshotAfterCreate.message);
    check(!!snapshotRoleSkill && snapshotRoleSkill.owner === "role", "快照里的归属是角色");

    const patched = await api("PATCH", "admin/skills/1012", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "改名后的角色技能" },
    });
    check(patched.code === 0 && patched.data && patched.data.label === "改名后的角色技能", "角色技能仍能正常编辑", `${patched.status}/${patched.message}`);

    const removed = await api("DELETE", "admin/skills/1012", { token: adminToken, zoneId: ADMIN_ZONE });
    check(removed.code === 0, "角色技能能删除（#1696）", `${removed.status}/${removed.message}`);
    check(removed.data === null, "删除回执 data 为 null");

    const afterRemove = await api("GET", "admin/skills?page=1&size=100&keyword=1012", { token: adminToken, zoneId: ADMIN_ZONE });
    check(afterRemove.code === 0 && afterRemove.data && afterRemove.data.total === 0, "删掉后列表里没有了", JSON.stringify(afterRemove.data && afterRemove.data.total));

    const snapshotAfterRemove = await snapshot();
    const skillsAfterRemove = (snapshotAfterRemove.data && snapshotAfterRemove.data.skills) || [];
    check(!skillsAfterRemove.some((row) => row.id === "1012"), "删掉后快照里也没有了（客户端下次拉配置就看不见）");

    //#endregion

    //#region 二、技能 id 段位：归属与段位必须一致

    group("二、技能 id 段位：归属与段位必须一致");

    const mismatchRoleToMonster = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: "1013", owner: "monster", label: "错归属", category: "0", damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }] },
    });
    check(mismatchRoleToMonster.status === 400, "1013 配 monster 被拒（角色段）", `${mismatchRoleToMonster.status}/${mismatchRoleToMonster.message}`);
    check(mismatchRoleToMonster.message.includes("属于角色段"), "文案点名「属于角色段」", mismatchRoleToMonster.message);

    const mismatchMonsterToRole = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: "9500", owner: "role", label: "错归属", category: "0", damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }] },
    });
    check(mismatchMonsterToRole.status === 400, "9500 配 role 被拒（怪物段）", `${mismatchMonsterToRole.status}/${mismatchMonsterToRole.message}`);
    check(mismatchMonsterToRole.message.includes("属于怪物段"), "文案点名「属于怪物段」", mismatchMonsterToRole.message);

    for (const badId of ["0999", "10000", "10a0"]) {
      const bad = await api("POST", "admin/skills", {
        token: adminToken,
        zoneId: ADMIN_ZONE,
        body: { id: badId, label: "非法 id", category: "0", damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }] },
      });
      check(bad.status === 400, `非法 id「${badId}」被拒`, `${bad.status}/${bad.message}`);
    }

    const duplicateFirst = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: "1014", label: "重复 id 用", category: "0", damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }] },
    });
    check(duplicateFirst.code === 0, "先建一条 1014 备用", `${duplicateFirst.status}/${duplicateFirst.message}`);
    const duplicateSecond = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: "1014", label: "重复 id 用", category: "0", damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }] },
    });
    check(duplicateSecond.status === 400, "重复 id 第二次被拒", `${duplicateSecond.status}/${duplicateSecond.message}`);
    check(duplicateSecond.message.includes("已存在"), "文案说「已存在」", duplicateSecond.message);
    await api("DELETE", "admin/skills/1014", { token: adminToken, zoneId: ADMIN_ZONE });

    //#endregion

    //#region 三、怪物技能：挂载引用闸还在

    group("三、怪物技能：被挂载引用时仍然拒删");

    const monsterSkill = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: "9501", label: "怪物技能", category: "0", damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }] },
    });
    check(monsterSkill.code === 0, "怪物技能 9501 能建（缺省 owner=monster）", `${monsterSkill.status}/${monsterSkill.message}`);
    check(!!monsterSkill.data && monsterSkill.data.owner === "monster", "缺省归属按 9xxx 段推断为怪物");

    withDb((db) => {
      db.prepare("INSERT INTO monster_skills (monster_key, skill_id, priority, cooldown, updated_at) VALUES (?, ?, 0, NULL, ?)").run(
        "m_config_crud",
        "9501",
        Date.now(),
      );
    });

    const blockedRemove = await api("DELETE", "admin/skills/9501", { token: adminToken, zoneId: ADMIN_ZONE });
    check(blockedRemove.status === 400, "被怪物挂载引用时拒删", `${blockedRemove.status}/${blockedRemove.message}`);
    check(blockedRemove.message.includes("仍被 1 只怪挂载"), "文案说明「仍被 1 只怪挂载」", blockedRemove.message);

    withDb((db) => {
      db.prepare("DELETE FROM monster_skills WHERE skill_id = ?").run("9501");
    });
    const unboundRemove = await api("DELETE", "admin/skills/9501", { token: adminToken, zoneId: ADMIN_ZONE });
    check(unboundRemove.code === 0, "解绑后能删", `${unboundRemove.status}/${unboundRemove.message}`);

    const monsterGone = await api("GET", "admin/skills?page=1&size=100&keyword=9501", { token: adminToken, zoneId: ADMIN_ZONE });
    check(monsterGone.code === 0 && monsterGone.data && monsterGone.data.total === 0, "删掉后列表里没有了");

    //#endregion

    //#region 四、状态：能建能删，建行默认值正确

    group("四、状态：能建能删，建行默认值正确");

    const statusCreated = await api("POST", "admin/statuses", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: "2003", owner: "role", label: "新增的状态" },
    });
    check(statusCreated.code === 0, "状态 2003 能新建（#1696）", `${statusCreated.status}/${statusCreated.message}`);
    const createdStatus = statusCreated.data || {};
    check(createdStatus.owner === "role", "回执归属是角色", JSON.stringify(createdStatus.owner));
    check(createdStatus.duration === 10, "建行默认持续 10 秒", JSON.stringify(createdStatus.duration));
    check(createdStatus.source === "skill", "建行默认来源 skill", JSON.stringify(createdStatus.source));
    // #1713 起「分类 / 层数 / 周期」整块下线：回执里连字段都不该再有
    check(
      !("kind" in createdStatus) && !("maxStacks" in createdStatus) && !("tickMs" in createdStatus) && !("tickEffect" in createdStatus) && !("combat" in createdStatus),
      "状态回执不再带 kind / maxStacks / tickMs / tickEffect / combat",
      JSON.stringify(createdStatus),
    );
    check(createdStatus.effectId === 0 && createdStatus.effect === null, "建行默认没有身上特效", JSON.stringify(createdStatus.effectId));

    const statusList = await api("GET", "admin/statuses?page=1&size=100&keyword=2003", { token: adminToken, zoneId: ADMIN_ZONE });
    check(statusList.code === 0 && statusList.data && statusList.data.total === 1, "列表能搜到这条状态", JSON.stringify(statusList.data && statusList.data.total));

    const snapshotAfterStatus = await snapshot();
    const snapshotStatuses = (snapshotAfterStatus.data && snapshotAfterStatus.data.statuses) || [];
    check(snapshotStatuses.some((row) => row.id === "2003"), "配置快照的 statuses 段里有它");

    const statusPatched = await api("PATCH", "admin/statuses/2003", { token: adminToken, zoneId: ADMIN_ZONE, body: { duration: 30 } });
    check(statusPatched.code === 0 && statusPatched.data && statusPatched.data.duration === 30, "新建的状态仍能正常编辑", `${statusPatched.status}/${statusPatched.message}`);

    const statusRemoved = await api("DELETE", "admin/statuses/2003", { token: adminToken, zoneId: ADMIN_ZONE });
    check(statusRemoved.code === 0, "状态能删除", `${statusRemoved.status}/${statusRemoved.message}`);
    check(statusRemoved.data === null, "删除回执 data 为 null");

    const statusGone = await api("GET", "admin/statuses?page=1&size=100&keyword=2003", { token: adminToken, zoneId: ADMIN_ZONE });
    check(statusGone.code === 0 && statusGone.data && statusGone.data.total === 0, "删掉后列表里没有了");

    const snapshotAfterStatusRemove = await snapshot();
    const statusesAfterRemove = (snapshotAfterStatusRemove.data && snapshotAfterStatusRemove.data.statuses) || [];
    check(!statusesAfterRemove.some((row) => row.id === "2003"), "删掉后快照里也没有了");

    //#endregion

    //#region 五、状态 id 段位

    group("五、状态 id 段位：角色从 2000 起，怪物 9000 段");

    const statusBadSegment = await api("POST", "admin/statuses", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: "1500", owner: "role", label: "1xxx 段的状态" },
    });
    check(statusBadSegment.status === 400, "1500 不是合法状态 id（1xxx 段留给技能）", `${statusBadSegment.status}/${statusBadSegment.message}`);

    const statusOwnerMismatch = await api("POST", "admin/statuses", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: "9001", owner: "role", label: "错归属" },
    });
    check(statusOwnerMismatch.status === 400, "9001 配 role 被拒（怪物段）", `${statusOwnerMismatch.status}/${statusOwnerMismatch.message}`);
    check(statusOwnerMismatch.message.includes("属于怪物段"), "文案点名「属于怪物段」", statusOwnerMismatch.message);

    const statusMonsterOk = await api("POST", "admin/statuses", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: "9001", owner: "monster", label: "怪物状态" },
    });
    check(statusMonsterOk.code === 0, "9001 配 monster 能建", `${statusMonsterOk.status}/${statusMonsterOk.message}`);
    await api("DELETE", "admin/statuses/9001", { token: adminToken, zoneId: ADMIN_ZONE });

    //#endregion

    //#region 六、状态被技能引用：拒删并点名

    group("六、状态被技能引用：拒删并点名具体技能");

    const referenced = await api("POST", "admin/statuses", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: "2004", owner: "role", label: "被引用的状态" },
    });
    check(referenced.code === 0, "先建状态 2004", `${referenced.status}/${referenced.message}`);

    const statusSkill = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        id: "1015",
        owner: "role",
        label: "引用状态的角色技能",
        category: "2",
        behavior: "status",
        targetType: "1",
        statusId: "2004",
        damageCoefficients: [],
      },
    });
    check(statusSkill.code === 0, "建一个引用 2004 的状态技能 1015", `${statusSkill.status}/${statusSkill.message}`);

    const blockedStatus = await api("DELETE", "admin/statuses/2004", { token: adminToken, zoneId: ADMIN_ZONE });
    check(blockedStatus.status === 400, "被技能引用时拒删状态", `${blockedStatus.status}/${blockedStatus.message}`);
    check(blockedStatus.message.includes("1015"), "拒删文案点名技能 1015", blockedStatus.message);
    check(blockedStatus.message.includes("仍被"), "拒删文案说明「仍被引用」", blockedStatus.message);

    const guardedList = await api("GET", "admin/statuses?page=1&size=100&keyword=2004", { token: adminToken, zoneId: ADMIN_ZONE });
    check(guardedList.code === 0 && guardedList.data && guardedList.data.total === 1, "拒删后状态还在（没有半删）");

    const dropSkill = await api("DELETE", "admin/skills/1015", { token: adminToken, zoneId: ADMIN_ZONE });
    check(dropSkill.code === 0, "先删掉引用它的技能", `${dropSkill.status}/${dropSkill.message}`);
    const dropStatus = await api("DELETE", "admin/statuses/2004", { token: adminToken, zoneId: ADMIN_ZONE });
    check(dropStatus.code === 0, "引用解除后能删状态", `${dropStatus.status}/${dropStatus.message}`);

    //#endregion

    await app.close();
    app = null;
    finish("技能 / 状态配置增删全部通过");
  } catch (error) {
    if (app) await app.close().catch(() => {});
    console.error(error);
    for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(`${DB_PATH_FILE}${suffix}`, { force: true });
    process.exit(1);
  }
})();
