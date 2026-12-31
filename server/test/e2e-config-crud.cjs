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
 * 二、**id 由服务端分配**：入参里的 id 被忽略，落库的是 UUID；同名再建也不撞 id
 * 三、**怪物技能的挂载闸还在**：被 `monster_skills` 引用时拒删并说「仍被 1 只怪挂载」，
 *    解绑后能删 —— 放开角色技能删除时最容易顺手把这道闸一起删掉
 * 四、**状态能建能删**：建行默认值（持续 10 秒 / 来源 skill / 分类 buff / 不叠层 / 无特效），
 *    列表与快照同步；删掉之后都消失
 * 五、**状态 id 同口径**：不传 id 也能建（UUID），owner 显式生效
 * 六、**状态被技能引用拒删**：`skills.status_id` 指向它时 400，消息点名「1015 xxx」；
 *    先删技能再删状态才成功
 * 七、**技能图标目录迁移**（#1702）：启动前把 `skill/icon/` 开头的 icon 塞进 skills / statuses，
 *    起服后被收平成 `skill/`，且不留 `skill/icon/` 行
 * 八、**基础攻击技能**（#1743 / #1748 / #1753 / #1755 / #2392 / 2026-12-26）：勾上标记后身份字段被**归一**（分类 / 目标 / 行为 / 等级 /
 *    自动释放 / 状态 / 特殊效果），冷却、蓝耗、动作速度、升级需角色累计等级与伤害系数按等级可配
 *    （缺省 1 秒 / 0 点 / 不限 / 物攻 ×1），可按档位升级（不再拒 20034），
 *    但升级还要过角色累计等级门槛（`upgrade_level_reqs`，不够报 20050 带 need / level），同职业第二条 400；
 *    **归属不设限**（#1753）：怪物行勾基础攻击照样落库，归属保持原样；
 *    **动作伴随特效可配**（#1755）：传了 `effectId` 就落库、传 0 能清空；
 *    启动期把存量行的 `can_auto` 补成 1（不看归属），怪物行上的标记不再清掉。
 *    动作锁已下线（#1749）：传 `castLockMs` 被 whitelist 剥掉、回执里没有这个键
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
    details: envelope ? envelope.details : undefined,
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
      // 基础攻击固定自动释放（#1748）：同样只在启动期跑 —— 标记勾上但 can_auto 还是 0 的老行
      db.prepare("INSERT INTO skills (id, owner, label, is_basic_attack, can_auto) VALUES ('1302', 'role', '自动释放探针', 1, 0)").run();
      // 归属不设限（#1753）：怪物行上的标记启动期**保留**，只补 can_auto ——
      // 归属是谁就是谁，客户端收不收是数据怎么配的问题
      db.prepare("INSERT INTO skills (id, owner, label, is_basic_attack, can_auto) VALUES ('9503', 'monster', '怪物普攻探针', 1, 0)").run();
    });

    app = await startApp();
    check(true, "进程内起服（realtime 入口）成功");

    const migrated = withDb((db) => ({
      skill: db.prepare("SELECT icon FROM skills WHERE id = '1301'").get(),
      status: db.prepare("SELECT icon FROM statuses WHERE id = '2301'").get(),
      basicAuto: db.prepare("SELECT can_auto FROM skills WHERE id = '1302'").get(),
      basicMonster: db.prepare("SELECT is_basic_attack, can_auto FROM skills WHERE id = '9503'").get(),
      leftover:
        db.prepare("SELECT COUNT(1) AS total FROM skills WHERE icon LIKE 'skill/icon/%'").get()?.total ??
        -1,
    }));
    check(migrated.skill?.icon === "skill/8888", "skills.icon 的 skill/icon/ 前缀被收平", String(migrated.skill?.icon));
    check(migrated.status?.icon === "skill/8888", "statuses.icon 同样收平", String(migrated.status?.icon));
    check(Number(migrated.leftover) === 0, "迁移后没有残留 skill/icon/ 行", String(migrated.leftover));
    check(
      migrated.basicAuto?.can_auto === 1,
      "基础攻击技能启动期补齐 can_auto = 1（#1748：老行标记勾了、自动释放还是 0）",
      String(migrated.basicAuto?.can_auto),
    );
    check(
      Number(migrated.basicMonster?.is_basic_attack) === 1,
      "怪物行上的基础攻击标记启动期保留（#1753：归属是谁就是谁，不替运营清标记）",
      String(migrated.basicMonster?.is_basic_attack),
    );
    check(
      Number(migrated.basicMonster?.can_auto) === 1,
      "怪物行勾了基础攻击，can_auto 同样补成 1（自动释放不看归属）",
      String(migrated.basicMonster?.can_auto),
    );

    const cleaned = withDb((db) => {
      db.prepare("DELETE FROM skills WHERE id IN ('1301', '1302', '9503')").run();
      db.prepare("DELETE FROM statuses WHERE id = '2301'").run();
      return db.prepare("SELECT COUNT(1) AS total FROM skills WHERE id IN ('1301', '1302', '9503')").get()?.total ?? -1;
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
    check(roleSkill.code === 0, "角色技能能新建（#1696 放开）", `${roleSkill.status}/${roleSkill.message}`);
    const roleSkillId = roleSkill.data && roleSkill.data.id;
    check(typeof roleSkillId === "string" && /^[0-9a-f-]{36}$/.test(roleSkillId), "id 由服务端分配 UUID（入参不填）", String(roleSkillId));
    check(!!roleSkill.data && roleSkill.data.owner === "role", "回执的归属是角色", JSON.stringify(roleSkill.data && roleSkill.data.owner));
    check(!!roleSkill.data && roleSkill.data.occupation === "2", "回执的职业归属是「魔法师」", JSON.stringify(roleSkill.data && roleSkill.data.occupation));
    check(!!roleSkill.data && roleSkill.data.label === "新增的角色技能", "回执带技能名", JSON.stringify(roleSkill.data && roleSkill.data.label));

    const roleSkillList = await api("GET", `admin/skills?page=1&size=100&keyword=${encodeURIComponent(roleSkillId)}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(roleSkillList.code === 0 && roleSkillList.data && roleSkillList.data.total === 1, "列表能按 id 搜到这条角色技能", JSON.stringify(roleSkillList.data && roleSkillList.data.total));
    check(
      !!(roleSkillList.data && roleSkillList.data.list[0]) && roleSkillList.data.list[0].owner === "role",
      "列表项归属为角色",
    );

    const snapshotAfterCreate = await snapshot();
    const snapshotSkills = (snapshotAfterCreate.data && snapshotAfterCreate.data.skills) || [];
    const snapshotRoleSkill = snapshotSkills.find((row) => row.id === roleSkillId);
    check(!!snapshotRoleSkill, "配置快照的 skills 段里有它（客户端技能列表按快照重建）", snapshotAfterCreate.message);
    check(!!snapshotRoleSkill && snapshotRoleSkill.owner === "role", "快照里的归属是角色");

    const patched = await api("PATCH", `admin/skills/${roleSkillId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "改名后的角色技能" },
    });
    check(patched.code === 0 && patched.data && patched.data.label === "改名后的角色技能", "角色技能仍能正常编辑", `${patched.status}/${patched.message}`);

    const removed = await api("DELETE", `admin/skills/${roleSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(removed.code === 0, "角色技能能删除（#1696）", `${removed.status}/${removed.message}`);
    check(removed.data === null, "删除回执 data 为 null");

    const afterRemove = await api("GET", `admin/skills?page=1&size=100&keyword=${encodeURIComponent(roleSkillId)}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(afterRemove.code === 0 && afterRemove.data && afterRemove.data.total === 0, "删掉后列表里没有了", JSON.stringify(afterRemove.data && afterRemove.data.total));

    const snapshotAfterRemove = await snapshot();
    const skillsAfterRemove = (snapshotAfterRemove.data && snapshotAfterRemove.data.skills) || [];
    check(!skillsAfterRemove.some((row) => row.id === roleSkillId), "删掉后快照里也没有了（客户端下次拉配置就看不见）");

    //#endregion

    //#region 一·五、基础攻击技能：身份字段归一、可按等级配多档与升级、同职业唯一（#1743 / 2026-12-26）

    group("一·五、基础攻击技能：身份字段归一、可按等级配多档与升级、同职业唯一");

    // 动作伴随特效放开（#1755）：先放一条特效记录，验证基础攻击也能引用它
    const BASIC_EFFECT_ID = "5a1f7c20-0000-4000-8000-000000000901";
    withDb((db) => {
      db.prepare("INSERT INTO effects (id, name, resource) VALUES (?, '普攻特效探针', 'effect/skill/1008')").run(BASIC_EFFECT_ID);
    });

    // 故意把所有「该被锁死」的字段都填成冲突值：服务端应当**归一**（不是逐字段报错），
    // 因为管理端本来就是靠归一保证「勾上标记就等于那一套固定值」
    const basicCreated = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        owner: "role",
        label: "基础攻击探针",
        occupation: "2",
        isBasicAttack: true,
        effectId: BASIC_EFFECT_ID,
        category: "2",
        targetType: "0",
        behavior: "status",
        levelReq: 9,
        // 动作锁已下线（#1749）：DTO 里没这个字段，whitelist 会直接剥掉 ——
        // 这里故意传，验证「绕过管理端表单也写不进去」
        castLockMs: 800,
        // 自动释放也故意传 false（#1748）：普攻就是自动战斗的默认出手技能，服务端必须归一
        canAuto: false,
        // 自动释放边框（2026-12-26）：管理端可配，双允许时客户端快捷栏显示
        autoBorderKey: "border-30135",
        statusId: "00000000-0000-4000-8000-000000000000",
        // 冷却 / 蓝耗 / 伤害系数 / 升级等级条件按等级可配且可升多级：多档合法，不再强制 1 档
        cooldowns: [5, 4],
        mpCosts: [9, 8],
        upgradeLevelReqs: [0, 10],
        distance: 88,
        action: "attack_crit",
        pushDistance: 120,
        pushChance: 1,
        critRate: 0.5,
        critDamage: 2,
        defIgnore: 0.5,
        secondHitRatio: 0.5,
        pullDistance: 60,
        damageCoefficients: [
          { baseType: "physicalAttack", baseTypeRate: 1.5 },
          { baseType: "physicalAttack", baseTypeRate: 2 },
        ],
      },
    });
    check(basicCreated.code === 0, "带冲突字段也能建（服务端归一，不逐字段打回）", `${basicCreated.status}/${basicCreated.message}`);
    const basic = basicCreated.data || {};
    const basicId = basic.id;
    check(basic.isBasicAttack === true, "回执带 isBasicAttack = true", JSON.stringify(basic.isBasicAttack));
    check(
      basic.category === "0" && basic.targetType === "1" && basic.behavior === "attack",
      "分类 / 目标 / 行为被强制成 主动 / 单体 / 单体攻击",
      `${basic.category}/${basic.targetType}/${basic.behavior}`,
    );
    check(
      basic.levelReq === 1 && !("castLockMs" in basic),
      "等级需求 = 1、回执里没有 castLockMs（动作锁已下线，传了也被 whitelist 剥掉）",
      `${basic.levelReq}/${"castLockMs" in basic ? basic.castLockMs : "无此键"}`,
    );
    check(
      basic.canAuto === true,
      "自动释放被强制为开（#1748：传 false 也不认，普攻是自动战斗的默认出手技能）",
      JSON.stringify(basic.canAuto),
    );
    check(basic.statusId === "", "挂载状态被清空（永远不挂状态）", JSON.stringify(basic.statusId));
    check(basic.autoBorderKey === "border-30135", "自动释放边框 key 可随技能创建落库并回执", JSON.stringify(basic.autoBorderKey));
    check(
      JSON.stringify(basic.cooldowns) === "[5,4]" && JSON.stringify(basic.mpCosts) === "[9,8]" && JSON.stringify(basic.upgradeLevelReqs) === "[0,10]",
      "基础攻击的冷却 [5,4] 秒、蓝耗 [9,8] 点、升级需角色等级 [0,10] 按等级多档落库（可配、可升级）",
      `${JSON.stringify(basic.cooldowns)}/${JSON.stringify(basic.mpCosts)}/${JSON.stringify(basic.upgradeLevelReqs)}`,
    );
    check(
      basic.pushDistance === 0 &&
        basic.pushChance === 0 &&
        basic.critRate === 0 &&
        basic.critDamage === 0 &&
        basic.defIgnore === 0 &&
        basic.secondHitRatio === 0 &&
        basic.pullDistance === 0,
      "六个特殊效果全 0（不允许任何特殊效果）",
      JSON.stringify([basic.pushDistance, basic.pushChance, basic.critRate, basic.critDamage, basic.defIgnore, basic.secondHitRatio, basic.pullDistance]),
    );
    check(
      Array.isArray(basic.damageCoefficients) &&
        basic.damageCoefficients.length === 2 &&
        basic.damageCoefficients[0].baseTypeRate === 1.5 &&
        basic.damageCoefficients[1].baseTypeRate === 2,
      "伤害系数可按等级配多档（1.5 / 2），倍率本身保留",
      JSON.stringify(basic.damageCoefficients),
    );
    check(basic.distance === 88 && basic.action === "attack_crit", "距离 / 动作仍可配（它们不在锁死列表里）", `${basic.distance}/${basic.action}`);
    // 动作伴随特效（#1755）：基础攻击不再被清 0 —— 配了就落库、回执也带记录
    check(
      basic.effect && basic.effect.id === BASIC_EFFECT_ID && basic.effect.name === "普攻特效探针",
      "基础攻击也能配动作伴随特效（#1755：此前 effect_id 被强制归一为 0）",
      JSON.stringify(basic.effect && [basic.effect.id, basic.effect.name]),
    );

    const basicPatched = await api("PATCH", `admin/skills/${basicId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      // castLockMs 已下线（#1749）：同样故意传，验证 PATCH 也写不进去
      // effectId 传 0（#1755）：0 仍是合法值 = 只播动作，PATCH 能把它清掉
      body: {
        category: "2",
        behavior: "status",
        levelReq: 7,
        castLockMs: 900,
        cooldowns: [0.5, 0.25],
        mpCosts: [12, 10],
        upgradeLevelReqs: [0, 5],
        damageCoefficients: [
          { baseType: "physicalAttack", baseTypeRate: 1 },
          { baseType: "physicalAttack", baseTypeRate: 1.2 },
        ],
        canAuto: false,
        autoBorderKey: "border-30136",
        effectId: "",
      },
    });
    check(basicPatched.code === 0, "PATCH 冲突值不报错（归一）", `${basicPatched.status}/${basicPatched.message}`);
    check(
      basicPatched.data && basicPatched.data.canAuto === true && basicPatched.data.autoBorderKey === "border-30136",
      "PATCH 可改自动释放边框 key，canAuto 仍归一为开",
      JSON.stringify(basicPatched.data && [basicPatched.data.canAuto, basicPatched.data.autoBorderKey]),
    );
    // 自动释放边框效果与礼包 / 物品同口径：唯一来源是「装备边框」清单自己。
    // 这套 e2e 不导入 config-sync.sql，临时库的边框清单起初是空的，先经管理端点写一条带 effect 的清单项。
    const borderList = await api("PATCH", "admin/equipment-borders", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { assignments: [], customs: [], items: [{ key: "border-30136", effect: { x: 0, y: 0, scale: 2.5 } }] },
    });
    check(borderList.code === 0, "装备边框清单可写入带 effect 的自动释放边框项", `${borderList.status}/${borderList.message}`);
    const borderSnapshot = await snapshot();
    const borderSnapshotSkill = ((borderSnapshot.data && borderSnapshot.data.skills) || []).find((row) => row.id === basicId);
    check(
      borderSnapshotSkill && borderSnapshotSkill.autoBorderKey === "border-30136",
      "配置快照的 skills 段带 autoBorderKey（客户端快捷栏据此显示边框）",
      JSON.stringify(borderSnapshotSkill && borderSnapshotSkill.autoBorderKey),
    );
    check(
      borderSnapshotSkill && borderSnapshotSkill.autoBorderEffect && borderSnapshotSkill.autoBorderEffect.scale === 2.5,
      "快照的 autoBorderEffect 跟随「装备边框」清单该 key 自己的效果",
      JSON.stringify(borderSnapshotSkill && borderSnapshotSkill.autoBorderEffect),
    );
    // 运营在边框页改一次效果，所有引用它的技能一起生效（技能表本身不动）
    const borderListChanged = await api("PATCH", "admin/equipment-borders", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { assignments: [], customs: [], items: [{ key: "border-30136", effect: { x: 1, y: -2, scale: 3.1 } }] },
    });
    check(borderListChanged.code === 0, "装备边框清单可独立调整效果", `${borderListChanged.status}/${borderListChanged.message}`);
    const borderSnapshotChanged = await snapshot();
    const changedSkill = ((borderSnapshotChanged.data && borderSnapshotChanged.data.skills) || []).find((row) => row.id === basicId);
    check(
      changedSkill && changedSkill.autoBorderEffect && changedSkill.autoBorderEffect.scale === 3.1 && changedSkill.autoBorderEffect.x === 1 && changedSkill.autoBorderEffect.y === -2,
      "边框清单改效果后，技能快照的 autoBorderEffect 同步跟随（无需改技能）",
      JSON.stringify(changedSkill && changedSkill.autoBorderEffect),
    );
    const badAutoBorder = await api("PATCH", `admin/skills/${basicId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { autoBorderKey: "not-a-border" },
    });
    check(
      badAutoBorder.code === 40000 && badAutoBorder.data === null,
      "autoBorderKey 非法形状 → 40000，data 恒 null",
      `${badAutoBorder.status}/${badAutoBorder.code}`,
    );
    check(
      basicPatched.data && !("castLockMs" in basicPatched.data),
      "PATCH 传 castLockMs 也不认（回执里没有这个键）",
      JSON.stringify(basicPatched.data && basicPatched.data.castLockMs),
    );
    check(
      basicPatched.data && basicPatched.data.category === "0" && basicPatched.data.behavior === "attack" && basicPatched.data.levelReq === 1,
      "改完还是 主动 / 单体攻击 / 1 级",
      JSON.stringify(basicPatched.data && [basicPatched.data.category, basicPatched.data.behavior, basicPatched.data.levelReq]),
    );
    check(
      basicPatched.data &&
        JSON.stringify(basicPatched.data.cooldowns) === "[0.5,0.25]" &&
        JSON.stringify(basicPatched.data.mpCosts) === "[12,10]" &&
        JSON.stringify(basicPatched.data.upgradeLevelReqs) === "[0,5]" &&
        Array.isArray(basicPatched.data.damageCoefficients) &&
        basicPatched.data.damageCoefficients.length === 2,
      "PATCH 能把基础攻击的冷却 / 蓝耗 / 升级需角色等级 / 系数改到多级（0.5/0.25 秒、12/10 点、0/5 级、2 档倍率）",
      JSON.stringify(basicPatched.data && [basicPatched.data.cooldowns, basicPatched.data.mpCosts, basicPatched.data.upgradeLevelReqs, basicPatched.data.damageCoefficients]),
    );
    const basicEmptyTiers = await api("PATCH", `admin/skills/${basicId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cooldowns: [], mpCosts: [] },
    });
    check(
      basicEmptyTiers.code === 0 &&
        JSON.stringify(basicEmptyTiers.data && basicEmptyTiers.data.cooldowns) === "[1]" &&
        JSON.stringify(basicEmptyTiers.data && basicEmptyTiers.data.mpCosts) === "[0]",
      "冷却 / 蓝耗留空时回落到出厂默认 1 秒 / 0 点",
      JSON.stringify(basicEmptyTiers.data && [basicEmptyTiers.data.cooldowns, basicEmptyTiers.data.mpCosts]),
    );
    // 把冷却 / 蓝耗 / 系数改回 2 档自定义值，供后续「可以升级」用例沿用
    const basicRestore = await api("PATCH", `admin/skills/${basicId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        cooldowns: [1.5, 1.2],
        mpCosts: [5, 3],
        damageCoefficients: [
          { baseType: "physicalAttack", baseTypeRate: 1.5 },
          { baseType: "physicalAttack", baseTypeRate: 2 },
        ],
      },
    });
    check(
      basicRestore.code === 0 &&
        JSON.stringify(basicRestore.data && basicRestore.data.cooldowns) === "[1.5,1.2]" &&
        JSON.stringify(basicRestore.data && basicRestore.data.mpCosts) === "[5,3]",
      "回落默认后仍可重新改成自定义多档冷却 / 蓝耗",
      JSON.stringify(basicRestore.data && [basicRestore.data.cooldowns, basicRestore.data.mpCosts]),
    );
    check(
      basicPatched.data && basicPatched.data.canAuto === true,
      "PATCH canAuto: false 后仍是 true（#1748：自动释放不是可选项）",
      JSON.stringify(basicPatched.data && basicPatched.data.canAuto),
    );
    check(
      basicPatched.data && basicPatched.data.effect === null,
      "PATCH effectId 传空串能清空动作伴随特效（空 = 只播动作，仍然合法）",
      JSON.stringify(basicPatched.data && basicPatched.data.effect),
    );

    // 唯一会被「拒」的是系数为空：主动技能至少要有一条伤害系数，库里保持原值
    const basicEmptyCoeff = await api("PATCH", `admin/skills/${basicId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { damageCoefficients: [] },
    });
    check(basicEmptyCoeff.status === 400, "空倍率被拒（不静默补默认）", `${basicEmptyCoeff.status}/${basicEmptyCoeff.message}`);
    check(basicEmptyCoeff.message.includes("必须配 1 级伤害系数"), "文案点名缺少伤害系数", basicEmptyCoeff.message);
    const basicAfterReject = await api("GET", `admin/skills?page=1&size=100&keyword=${encodeURIComponent(basicId)}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(
      basicAfterReject.data && basicAfterReject.data.list[0] && basicAfterReject.data.list[0].damageCoefficients.length === 2,
      "被拒的那次一个字节都没写进库",
      JSON.stringify(basicAfterReject.data && basicAfterReject.data.list[0] && basicAfterReject.data.list[0].damageCoefficients),
    );

    const basicDuplicate = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        owner: "role",
        label: "第二个法师普攻",
        occupation: "2",
        isBasicAttack: true,
        damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }],
      },
    });
    check(basicDuplicate.status === 400, "同职业第二条被拒（不知道该用哪条）", `${basicDuplicate.status}/${basicDuplicate.message}`);
    check(basicDuplicate.message.includes("已经有基础攻击技能"), "文案点名已有的那一条", basicDuplicate.message);

    const basicOtherOccupation = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        owner: "role",
        label: "道士普攻",
        occupation: "3",
        isBasicAttack: true,
        damageCoefficients: [{ baseType: "taoistAttack", baseTypeRate: 1 }],
      },
    });
    check(basicOtherOccupation.code === 0, "换个职业（道士）能建第二条", `${basicOtherOccupation.status}/${basicOtherOccupation.message}`);
    const basicOtherId = basicOtherOccupation.data && basicOtherOccupation.data.id;

    // 归属不设限（#1753）：勾在怪物行上照样落库 —— 归属是谁就是谁。
    // 客户端 `rebuildBasicAttacks` 跳过 monster 是**数据怎么配**的问题，代码不替运营拦。
    const basicOnMonster = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        owner: "monster",
        label: "怪物普攻探针",
        occupation: "4",
        isBasicAttack: true,
        damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }],
      },
    });
    check(basicOnMonster.code === 0, "怪物技能也能勾基础攻击（#1753 已撤掉归属限制）", `${basicOnMonster.status}/${basicOnMonster.message}`);
    const basicMonsterId = basicOnMonster.data && basicOnMonster.data.id;
    check(
      basicOnMonster.data && basicOnMonster.data.owner === "monster" && basicOnMonster.data.canAuto === true,
      "回执：归属按配置保持怪物，自动释放已归一为开",
      JSON.stringify([basicOnMonster.data && basicOnMonster.data.owner, basicOnMonster.data && basicOnMonster.data.canAuto]),
    );

    const basicMonsterOff = await api("PATCH", `admin/skills/${basicMonsterId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { isBasicAttack: false } });
    check(
      basicMonsterOff.code === 0 && basicMonsterOff.data && basicMonsterOff.data.isBasicAttack === false,
      "取消怪物行的基础攻击标记",
      `${basicMonsterOff.status}/${basicMonsterOff.message}`,
    );
    const basicMonsterPatch = await api("PATCH", `admin/skills/${basicMonsterId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { isBasicAttack: true } });
    check(
      basicMonsterPatch.code === 0 && basicMonsterPatch.data && basicMonsterPatch.data.canAuto === true,
      "PATCH 把怪物技能改成基础攻击同样放行（自动释放归一为开）",
      `${basicMonsterPatch.status}/${basicMonsterPatch.message}`,
    );
    await api("DELETE", `admin/skills/${basicMonsterId}`, { token: adminToken, zoneId: ADMIN_ZONE });

    // 升级：基础攻击已放开（2026-12-26），2 档配置允许从 1 级升到 2 级，再升返回 20036 已到顶
    const roleId = role.data && role.data.id;
    withDb((db) => {
      const row = db.prepare("SELECT data, account_id FROM roles WHERE id = ?").get(roleId);
      const doc = JSON.parse(row.data);
      doc.skills = { ...(doc.skills || {}), [basicId]: 1 };
      doc.skillPoints = 10;
      db.prepare("UPDATE roles SET data = ? WHERE id = ?").run(JSON.stringify(doc), roleId);
      db.prepare("UPDATE accounts SET online_role_id = ?, active_zone_id = ? WHERE id = ?").run(roleId, ADMIN_ZONE, row.account_id);
    });
    const basicRoleDetail = await api("GET", `roles/${roleId}`, { token: playerToken });
    check(
      !!(basicRoleDetail.data && basicRoleDetail.data.data && basicRoleDetail.data.data.skills[basicId]),
      "准备：存档里已学会基础攻击（学技能没有接口，直改库）",
    );
    // 升级等级条件（2026-12-26）：升到 Lv.2 需角色累计 999 级 → 20050 且 details 带 need / level
    const basicReqHigh = await api("PATCH", `admin/skills/${basicId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { upgradeLevelReqs: [0, 999] },
    });
    check(
      basicReqHigh.code === 0 && JSON.stringify(basicReqHigh.data && basicReqHigh.data.upgradeLevelReqs) === "[0,999]",
      "PATCH 配置升级需角色累计等级 [0,999]",
      JSON.stringify(basicReqHigh.data && basicReqHigh.data.upgradeLevelReqs),
    );
    const basicGate = await api("POST", `roles/${roleId}/skill-upgrade`, {
      token: playerToken,
      body: { skillId: basicId, revision: basicRoleDetail.data && basicRoleDetail.data.revision },
    });
    check(
      basicGate.code === 20050 &&
        basicGate.data === null &&
        basicGate.details &&
        basicGate.details.need === 999 &&
        typeof basicGate.details.level === "number" &&
        basicGate.details.level < 999,
      "角色累计等级不够 → 20050，data 恒 null，details 带 need / level",
      `${basicGate.code}/${JSON.stringify(basicGate.details)}`,
    );
    const basicGateAfter = await api("GET", `roles/${roleId}`, { token: playerToken });
    check(
      basicGateAfter.data && basicGateAfter.data.data && basicGateAfter.data.data.skills[basicId] === 1,
      "被等级门槛拒掉后技能等级与点数都没动",
      JSON.stringify(basicGateAfter.data && basicGateAfter.data.data && basicGateAfter.data.data.skills),
    );
    const basicReqClear = await api("PATCH", `admin/skills/${basicId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { upgradeLevelReqs: [0, 0] },
    });
    check(basicReqClear.code === 0, "把等级条件改回不限，供后续升级用例沿用", `${basicReqClear.status}/${basicReqClear.message}`);

    const basicUpgrade = await api("POST", `roles/${roleId}/skill-upgrade`, {
      token: playerToken,
      body: { skillId: basicId, revision: basicRoleDetail.data && basicRoleDetail.data.revision },
    });
    check(basicUpgrade.code === 0 && basicUpgrade.data && basicUpgrade.data.toLevel === 2, "基础攻击可升级到 2 级", `${basicUpgrade.status}/${basicUpgrade.code}/${JSON.stringify(basicUpgrade.data && basicUpgrade.data.toLevel)}`);
    const basicLevelAfter = await api("GET", `roles/${roleId}`, { token: playerToken });
    check(
      basicLevelAfter.data && basicLevelAfter.data.data && basicLevelAfter.data.data.skills[basicId] === 2,
      "存档里等级已到 2 级、技能点已扣",
      JSON.stringify(basicLevelAfter.data && basicLevelAfter.data.data && basicLevelAfter.data.data.skills),
    );
    const basicUpgradeTop = await api("POST", `roles/${roleId}/skill-upgrade`, {
      token: playerToken,
      body: { skillId: basicId, revision: basicLevelAfter.data && basicLevelAfter.data.revision },
    });
    check(basicUpgradeTop.code === 20036, "到第 2 档后再升返 20036（已到顶）", `${basicUpgradeTop.status}/${basicUpgradeTop.code}/${basicUpgradeTop.message}`);

    // 累计等级口径（含转生）：角色当前 level=1、reborn_offset=49 → 累计 50，满足「升到 Lv.3 需累计 50 级」
    const basicThreeTiers = await api("PATCH", `admin/skills/${basicId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        cooldowns: [1.5, 1.2, 1],
        mpCosts: [5, 3, 2],
        upgradeLevelReqs: [0, 0, 50],
        damageCoefficients: [
          { baseType: "physicalAttack", baseTypeRate: 1.5 },
          { baseType: "physicalAttack", baseTypeRate: 2 },
          { baseType: "physicalAttack", baseTypeRate: 2.5 },
        ],
      },
    });
    check(basicThreeTiers.code === 0, "扩到 3 档并配置 Lv.3 需累计 50 级", `${basicThreeTiers.status}/${basicThreeTiers.message}`);
    withDb((db) => {
      db.prepare("UPDATE roles SET level = 1, reborn_offset = 49 WHERE id = ?").run(roleId);
    });
    const basicTotalLevel = await api("GET", `roles/${roleId}`, { token: playerToken });
    const basicTotalUpgrade = await api("POST", `roles/${roleId}/skill-upgrade`, {
      token: playerToken,
      body: { skillId: basicId, revision: basicTotalLevel.data && basicTotalLevel.data.revision },
    });
    check(
      basicTotalUpgrade.code === 0 && basicTotalUpgrade.data && basicTotalUpgrade.data.toLevel === 3,
      "当前等级只有 1 但累计等级 50（转生口径）→ 升级放行到 3 级",
      `${basicTotalUpgrade.status}/${basicTotalUpgrade.code}/${JSON.stringify(basicTotalUpgrade.data && basicTotalUpgrade.data.toLevel)}`,
    );

    // 取消标记后就能正常升级 / 又能被别的技能占用同职业（标记是开关，不是单向门）
    const basicUnmarked = await api("PATCH", `admin/skills/${basicId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { isBasicAttack: false } });
    check(basicUnmarked.code === 0 && basicUnmarked.data && basicUnmarked.data.isBasicAttack === false, "取消标记成功", `${basicUnmarked.status}/${basicUnmarked.message}`);
    // 归一跟着标记走，不是无条件写死：取消标记后 canAuto 又能关
    const basicAutoOff = await api("PATCH", `admin/skills/${basicId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { canAuto: false } });
    check(
      basicAutoOff.code === 0 && basicAutoOff.data && basicAutoOff.data.canAuto === false,
      "取消基础攻击标记后 canAuto 可以关（归一只对基础攻击生效）",
      JSON.stringify(basicAutoOff.data && basicAutoOff.data.canAuto),
    );

    await api("DELETE", `admin/skills/${basicId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    await api("DELETE", `admin/skills/${basicOtherId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    withDb((db) => {
      db.prepare("DELETE FROM effects WHERE id = ?").run(BASIC_EFFECT_ID);
    });

    //#endregion

    //#region 一·六、目标伴随特效（#1752）

    group("一·六、目标伴随特效：单体贴目标、区域贴落点，自身与怪物技能配不上");

    // 两条记录分开放：拒删那一段要验「点名的是哪一栏」，同一条被两栏引用时最容易含糊
    const actionEffect = await api("POST", "admin/effects", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "动作伴随探针", resource: "effect/skill/1201" },
    });
    const targetEffectRecord = await api("POST", "admin/effects", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "目标伴随探针", resource: "effect/skill/1202" },
    });
    check(
      actionEffect.code === 0 && targetEffectRecord.code === 0,
      "准备：建两条特效记录（动作 / 目标各一条）",
      `${actionEffect.status}/${actionEffect.message} · ${targetEffectRecord.status}/${targetEffectRecord.message}`,
    );
    const actionEffectId = actionEffect.data && actionEffect.data.id;
    const targetEffectId = targetEffectRecord.data && targetEffectRecord.data.id;

    // 角色单体技能：两栏同配 —— 这一行是「贴施法者 + 贴目标」都在的样子
    const targetSkillCreated = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        owner: "role",
        label: "目标伴随探针",
        occupation: "1",
        category: "0",
        targetType: "1",
        behavior: "attack",
        levelReq: 1,
        effectId: actionEffectId,
        targetEffectId,
        damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1.1 }],
      },
    });
    check(targetSkillCreated.code === 0, "角色单体技能能带目标伴随特效建出来", `${targetSkillCreated.status}/${targetSkillCreated.message}`);
    const targetSkill = targetSkillCreated.data || {};
    const targetSkillId = targetSkill.id;
    check(
      !!targetSkill.targetEffect && targetSkill.targetEffect.id === targetEffectId,
      "回执把 targetEffectId 展开成完整记录（客户端读快照要用）",
      JSON.stringify(targetSkill.targetEffect),
    );
    check(
      !!targetSkill.effect && targetSkill.effect.id === actionEffectId,
      "动作伴随那条不受影响（两栏各自独立，不是二选一）",
      JSON.stringify(targetSkill.effect),
    );

    // 快照是客户端唯一的输入：这里没有就等于「管理端配好、游戏里不播」
    const targetSnapshot = await snapshot();
    const snapshotTargetSkill = ((targetSnapshot.data && targetSnapshot.data.skills) || []).find((row) => row.id === targetSkillId);
    check(
      !!snapshotTargetSkill && !!snapshotTargetSkill.targetEffect && snapshotTargetSkill.targetEffect.id === targetEffectId,
      "配置快照的 skills 段里带 targetEffect（客户端特效播放只认这一条）",
      JSON.stringify(snapshotTargetSkill && snapshotTargetSkill.targetEffect),
    );

    // 只改这一栏：不传别的字段也要生效（历史行「倍率空」不该挡住换一个特效）
    const clearedTargetEffect = await api("PATCH", `admin/skills/${targetSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { targetEffectId: "" } });
    check(
      clearedTargetEffect.code === 0 && !!clearedTargetEffect.data && clearedTargetEffect.data.targetEffect === null,
      "targetEffectId 传空串 = 取消（回执里是 null，不是「不改」）",
      `${clearedTargetEffect.status}/${clearedTargetEffect.message}`,
    );
    const restoredTargetEffect = await api("PATCH", `admin/skills/${targetSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { targetEffectId } });
    check(
      restoredTargetEffect.code === 0 && !!restoredTargetEffect.data && !!restoredTargetEffect.data.targetEffect,
      "只改这一栏也能配回去（单独那条校验没把整条一致性带上）",
      `${restoredTargetEffect.status}/${restoredTargetEffect.message}`,
    );

    // 引用不存在的记录：与动作伴随同一道存在性校验
    const ghostEffect = await api("PATCH", `admin/skills/${targetSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { targetEffectId: "00000000-0000-4000-8000-000000000000" } });
    check(ghostEffect.code !== 0, "引用不存在的特效记录 → 400（不是静默存下再播放时找不到）", `${ghostEffect.status}/${ghostEffect.code}`);

    // 自身技能（目标类型 3）：没有「目标」可贴 —— 配了必须被打回，而不是配了不播
    const selfSkill = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        owner: "role",
        label: "自身技能探针",
        occupation: "1",
        category: "0",
        targetType: "3",
        behavior: "attack",
        levelReq: 1,
        damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }],
      },
    });
    check(selfSkill.code === 0, "准备：自身技能建出来", `${selfSkill.status}/${selfSkill.message}`);
    const selfSkillId = selfSkill.data && selfSkill.data.id;
    const selfTargetEffect = await api("PATCH", `admin/skills/${selfSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { targetEffectId } });
    check(selfTargetEffect.code !== 0, "自身技能配目标伴随特效 → 拒绝", `${selfTargetEffect.status}/${selfTargetEffect.code}`);
    check(selfTargetEffect.message.includes("自身技能"), "文案点名「自身技能」（说清是哪一类配不上）", selfTargetEffect.message);
    check(selfTargetEffect.message.includes("动作伴随特效"), "文案给出出路：改用动作伴随特效", selfTargetEffect.message);

    // 怪物技能：施法广播里只有「怪 + 技能 id」，客户端算不出贴谁 —— 同样不许配
    const monsterTargetProbe = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { owner: "monster", label: "怪物目标特效探针", category: "0", targetType: "1", behavior: "attack", damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }] },
    });
    check(monsterTargetProbe.code === 0, "准备：怪物技能建出来", `${monsterTargetProbe.status}/${monsterTargetProbe.message}`);
    const monsterTargetProbeId = monsterTargetProbe.data && monsterTargetProbe.data.id;
    const monsterTargetEffect = await api("PATCH", `admin/skills/${monsterTargetProbeId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { targetEffectId } });
    check(monsterTargetEffect.code !== 0, "怪物技能配目标伴随特效 → 拒绝", `${monsterTargetEffect.status}/${monsterTargetEffect.code}`);
    check(
      monsterTargetEffect.message.includes("怪物技能") && monsterTargetEffect.message.includes("动作伴随特效"),
      "文案点名「怪物技能」并指向动作伴随特效",
      monsterTargetEffect.message,
    );

    // 基础攻击（#1743）会整份归一，但**两条特效都不清**（#1755 起动作伴随可配，#1752 的目标伴随
    // 同一取向）：普攻也是主动技，配不配特效是表现选择，不是安全边界。这里钉住「勾上标记不会
    // 顺手把已配的特效抹掉」—— 抹掉的话运营会以为「标记是单向门」，勾一次就永久丢配置
    const basicWithTarget = await api("PATCH", `admin/skills/${targetSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { isBasicAttack: true } });
    check(
      basicWithTarget.code === 0 && !!basicWithTarget.data && !!basicWithTarget.data.targetEffect,
      "勾上基础攻击标记后目标伴随特效保留（与动作伴随同一取向，不静默清配置）",
      JSON.stringify(basicWithTarget.data && basicWithTarget.data.targetEffect),
    );
    check(
      !!basicWithTarget.data && !!basicWithTarget.data.effect,
      "动作伴随那栏同样保留",
      JSON.stringify(basicWithTarget.data && basicWithTarget.data.effect),
    );
    check(
      !!basicWithTarget.data && basicWithTarget.data.isBasicAttack === true,
      "标记真的生效了（不是被 400 拦掉后什么都看着像「保留」）",
      JSON.stringify(basicWithTarget.data && basicWithTarget.data.isBasicAttack),
    );
    const basicUnmarkTarget = await api("PATCH", `admin/skills/${targetSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { isBasicAttack: false } });
    check(basicUnmarkTarget.code === 0, "取消标记（归一只对基础攻击生效）", basicUnmarkTarget.message);
    // 取消标记后两栏都还在：说明上面「保留」不是靠标记期间的特例存下来的
    const rearmTarget = await api("PATCH", `admin/skills/${targetSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { targetEffectId } });
    check(rearmTarget.code === 0 && !!rearmTarget.data && !!rearmTarget.data.targetEffect, "取消标记后目标那栏仍在", rearmTarget.message);
    // 动作那栏显式配回来（上面可能已被归一过）：下面拒删那段要验「两栏说法不一样」
    await api("PATCH", `admin/skills/${targetSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { effectId: actionEffectId } });

    // 拒删：两栏各引用一条，点名必须说清是哪一栏
    const targetInUse = await api("DELETE", `admin/effects/${targetEffectId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(targetInUse.status === 409 && targetInUse.code === 50155, "目标伴随特效被引用 → 409 / 50155", `${targetInUse.status}/${targetInUse.code}`);
    check(targetInUse.message.includes(targetSkillId) && targetInUse.message.includes("目标伴随"), "消息点名该技能（目标伴随）", targetInUse.message);
    const actionInUse = await api("DELETE", `admin/effects/${actionEffectId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(actionInUse.status === 409 && actionInUse.message.includes("动作伴随"), "消息点名该技能（动作伴随）—— 两栏说法不一样", actionInUse.message);

    // 解绑后能删：证明 409 判的是真引用，不是「有人用过就永久锁死」
    await api("PATCH", `admin/skills/${targetSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { targetEffectId: "" } });
    const targetRemoved = await api("DELETE", `admin/effects/${targetEffectId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(targetRemoved.code === 0 && !!targetRemoved.data && targetRemoved.data.deleted === true, "取消引用后能删", `${targetRemoved.status}/${targetRemoved.message}`);

    await api("DELETE", `admin/skills/${targetSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    await api("DELETE", `admin/skills/${selfSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    await api("DELETE", `admin/skills/${monsterTargetProbeId}`, { token: adminToken, zoneId: ADMIN_ZONE });

    //#endregion

    //#region 一·七、释放音效：路径随技能行走、校验与音效配置同一条（#1767）

    group("一·七、释放音效：路径随技能行走、校验与音效配置同一条");

    const audioSkill = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        owner: "role",
        label: "音效探针",
        occupation: "4",
        category: "0",
        targetType: "1",
        behavior: "attack",
        action: "attack_crit",
        distance: 80,
        castAudio: "audio/skill-1019.wav",
        damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }],
      },
    });
    check(audioSkill.code === 0, "新建技能时可以带释放音效", `${audioSkill.status}/${audioSkill.message}`);
    check(
      !!audioSkill.data && audioSkill.data.castAudio === "audio/skill-1019.wav",
      "回执原样带回 castAudio",
      JSON.stringify(audioSkill.data && audioSkill.data.castAudio),
    );

    const audioSnapshot = await snapshot();
    const audioSkillId = audioSkill.data && audioSkill.data.id;
    const audioInSnapshot = ((audioSnapshot.data && audioSnapshot.data.skills) || []).find((row) => row.id === audioSkillId);
    check(
      !!audioInSnapshot && audioInSnapshot.castAudio === "audio/skill-1019.wav",
      "配置快照带 castAudio（客户端释放时读它）",
      JSON.stringify(audioInSnapshot && audioInSnapshot.castAudio),
    );

    // 校验与「音效配置」共用 `audioPathProblem`：不是 audio/ 下的、中文文件名都过不去
    const wrongRoot = await api("PATCH", `admin/skills/${audioSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { castAudio: "img/skill.png" } });
    check(wrongRoot.status === 400 && wrongRoot.message.includes("audio/"), "非 audio/ 路径被拒（与音效配置同一条判据）", `${wrongRoot.status}/${wrongRoot.message}`);
    const chineseName = await api("PATCH", `admin/skills/${audioSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { castAudio: "audio/技能音.wav" } });
    check(chineseName.status === 400 && chineseName.message.includes("英文"), "中文文件名被拒（资源包不认）", `${chineseName.status}/${chineseName.message}`);

    // 基础攻击会整份归一，但**不清释放音效** —— 原「战士普通攻击音」已下线，普攻音就配在这里
    const basicWithAudio = await api("PATCH", `admin/skills/${audioSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { isBasicAttack: true } });
    check(
      !!basicWithAudio.data && basicWithAudio.data.isBasicAttack === true && basicWithAudio.data.castAudio === "audio/skill-1019.wav",
      "基础攻击归一不清释放音效（普攻音从 warrior_attack 迁到技能行）",
      JSON.stringify(basicWithAudio.data && [basicWithAudio.data.isBasicAttack, basicWithAudio.data.castAudio]),
    );

    const clearedAudio = await api("PATCH", `admin/skills/${audioSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { castAudio: "" } });
    check(
      clearedAudio.code === 0 && !!clearedAudio.data && clearedAudio.data.castAudio === "",
      "空串 = 清空（不播），不是「不改」",
      JSON.stringify(clearedAudio.data && clearedAudio.data.castAudio),
    );

    await api("DELETE", `admin/skills/${audioSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE });

    //#endregion

    //#region 二、技能 id：服务端分配 UUID，入参里的 id 被忽略

    group("二、技能 id 由服务端分配 UUID（入参 id 不生效）");

    const idIgnoredFirst = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: "1014", label: "同 id 两次用", category: "0", damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }] },
    });
    check(idIgnoredFirst.code === 0, "先建一条备用", `${idIgnoredFirst.status}/${idIgnoredFirst.message}`);
    const idIgnoredFirstId = idIgnoredFirst.data && idIgnoredFirst.data.id;
    check(
      typeof idIgnoredFirstId === "string" && /^[0-9a-f-]{36}$/.test(idIgnoredFirstId) && idIgnoredFirstId !== "1014",
      "入参 id 被忽略：落库的是服务端分配的 UUID",
      String(idIgnoredFirstId),
    );
    const idIgnoredSecond = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: "1014", label: "同 id 两次用", category: "0", damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }] },
    });
    check(idIgnoredSecond.code === 0, "同一个入参 id 再建一条也放行（不再有「重复 id」）", `${idIgnoredSecond.status}/${idIgnoredSecond.message}`);
    check(
      idIgnoredSecond.data && idIgnoredSecond.data.id !== idIgnoredFirstId,
      "两条拿到各自的 UUID（不会撞）",
      String(idIgnoredSecond.data && idIgnoredSecond.data.id),
    );
    await api("DELETE", `admin/skills/${idIgnoredFirstId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    await api("DELETE", `admin/skills/${idIgnoredSecond.data && idIgnoredSecond.data.id}`, { token: adminToken, zoneId: ADMIN_ZONE });

    //#endregion

    //#region 三、怪物技能：挂载引用闸还在

    group("三、怪物技能：被挂载引用时仍然拒删");

    const monsterSkill = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { owner: "monster", label: "怪物技能", category: "0", damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }] },
    });
    const monsterSkillId = monsterSkill.data && monsterSkill.data.id;
    check(monsterSkill.code === 0, "怪物技能能建", `${monsterSkill.status}/${monsterSkill.message}`);
    check(!!monsterSkill.data && monsterSkill.data.owner === "monster", "显式 owner=monster 落成怪物技能");

    withDb((db) => {
      db.prepare("INSERT INTO monster_skills (monster_key, skill_id, priority, cooldown, updated_at) VALUES (?, ?, 0, NULL, ?)").run(
        "m_config_crud",
        monsterSkillId,
        Date.now(),
      );
    });

    const blockedRemove = await api("DELETE", `admin/skills/${monsterSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(blockedRemove.status === 400, "被怪物挂载引用时拒删", `${blockedRemove.status}/${blockedRemove.message}`);
    check(blockedRemove.message.includes("仍被 1 只怪挂载"), "文案说明「仍被 1 只怪挂载」", blockedRemove.message);

    withDb((db) => {
      db.prepare("DELETE FROM monster_skills WHERE skill_id = ?").run(monsterSkillId);
    });
    const unboundRemove = await api("DELETE", `admin/skills/${monsterSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(unboundRemove.code === 0, "解绑后能删", `${unboundRemove.status}/${unboundRemove.message}`);

    const monsterGone = await api("GET", `admin/skills?page=1&size=100&keyword=${encodeURIComponent(monsterSkillId)}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(monsterGone.code === 0 && monsterGone.data && monsterGone.data.total === 0, "删掉后列表里没有了");

    //#endregion

    //#region 四、状态：能建能删，建行默认值正确

    group("四、状态：能建能删，建行默认值正确");

    const statusCreated = await api("POST", "admin/statuses", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { owner: "role", label: "新增的状态" },
    });
    check(statusCreated.code === 0, "状态 2003 能新建（#1696）", `${statusCreated.status}/${statusCreated.message}`);
    const createdStatus = statusCreated.data || {};
    const createdStatusId = createdStatus.id;
    check(createdStatus.owner === "role", "回执归属是角色", JSON.stringify(createdStatus.owner));
    check(createdStatus.duration === 10, "建行默认持续 10 秒", JSON.stringify(createdStatus.duration));
    check(createdStatus.source === "skill", "建行默认来源 skill", JSON.stringify(createdStatus.source));
    // #1713 起「分类 / 层数 / 周期」整块下线：回执里连字段都不该再有
    check(
      !("kind" in createdStatus) && !("maxStacks" in createdStatus) && !("tickMs" in createdStatus) && !("tickEffect" in createdStatus) && !("combat" in createdStatus),
      "状态回执不再带 kind / maxStacks / tickMs / tickEffect / combat",
      JSON.stringify(createdStatus),
    );
    check(createdStatus.effectId === "" && createdStatus.effect === null, "建行默认没有身上特效（空串）", JSON.stringify(createdStatus.effectId));

    const statusList = await api("GET", `admin/statuses?page=1&size=100&keyword=${encodeURIComponent(createdStatusId)}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(statusList.code === 0 && statusList.data && statusList.data.total === 1, "列表能搜到这条状态", JSON.stringify(statusList.data && statusList.data.total));

    const snapshotAfterStatus = await snapshot();
    const snapshotStatuses = (snapshotAfterStatus.data && snapshotAfterStatus.data.statuses) || [];
    check(snapshotStatuses.some((row) => row.id === createdStatusId), "配置快照的 statuses 段里有它");

    const statusPatched = await api("PATCH", `admin/statuses/${createdStatusId}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { duration: 30 } });
    check(statusPatched.code === 0 && statusPatched.data && statusPatched.data.duration === 30, "新建的状态仍能正常编辑", `${statusPatched.status}/${statusPatched.message}`);

    const statusRemoved = await api("DELETE", `admin/statuses/${createdStatusId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(statusRemoved.code === 0, "状态能删除", `${statusRemoved.status}/${statusRemoved.message}`);
    check(statusRemoved.data === null, "删除回执 data 为 null");

    const statusGone = await api("GET", `admin/statuses?page=1&size=100&keyword=${encodeURIComponent(createdStatusId)}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(statusGone.code === 0 && statusGone.data && statusGone.data.total === 0, "删掉后列表里没有了");

    const snapshotAfterStatusRemove = await snapshot();
    const statusesAfterRemove = (snapshotAfterStatusRemove.data && snapshotAfterStatusRemove.data.statuses) || [];
    check(!statusesAfterRemove.some((row) => row.id === createdStatusId), "删掉后快照里也没有了");

    //#endregion

    //#region 五、状态 id：同样由服务端分配 UUID，owner 显式生效

    group("五、状态 id 由服务端分配 UUID，owner 显式生效");

    const statusNoId = await api("POST", "admin/statuses", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "没传 id 的状态" },
    });
    check(statusNoId.code === 0, "不传 id 也能建状态", `${statusNoId.status}/${statusNoId.message}`);
    check(
      statusNoId.data && /^[0-9a-f-]{36}$/.test(statusNoId.data.id) && statusNoId.data.owner === "role",
      "拿到 UUID，缺省归属角色",
      JSON.stringify([statusNoId.data && statusNoId.data.id, statusNoId.data && statusNoId.data.owner]),
    );
    await api("DELETE", `admin/statuses/${statusNoId.data && statusNoId.data.id}`, { token: adminToken, zoneId: ADMIN_ZONE });

    const statusMonsterOk = await api("POST", "admin/statuses", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { owner: "monster", label: "怪物状态" },
    });
    check(statusMonsterOk.code === 0, "显式 owner=monster 能建", `${statusMonsterOk.status}/${statusMonsterOk.message}`);
    const monsterStatusId = statusMonsterOk.data && statusMonsterOk.data.id;
    check(
      statusMonsterOk.data && statusMonsterOk.data.owner === "monster",
      "回执归属是怪物",
      JSON.stringify(statusMonsterOk.data && statusMonsterOk.data.owner),
    );
    await api("DELETE", `admin/statuses/${monsterStatusId}`, { token: adminToken, zoneId: ADMIN_ZONE });

    //#endregion

    //#region 六、状态被技能引用：拒删并点名

    group("六、状态被技能引用：拒删并点名具体技能");

    const referenced = await api("POST", "admin/statuses", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { owner: "role", label: "被引用的状态" },
    });
    check(referenced.code === 0, "先建被引用的状态", `${referenced.status}/${referenced.message}`);
    const referencedStatusId = referenced.data && referenced.data.id;

    const statusSkill = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        owner: "role",
        label: "引用状态的角色技能",
        category: "2",
        behavior: "status",
        targetType: "1",
        statusId: referencedStatusId,
        damageCoefficients: [],
      },
    });
    check(statusSkill.code === 0, "建一个引用该状态的角色技能", `${statusSkill.status}/${statusSkill.message}`);
    const statusSkillId = statusSkill.data && statusSkill.data.id;

    const blockedStatus = await api("DELETE", `admin/statuses/${referencedStatusId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(blockedStatus.status === 400, "被技能引用时拒删状态", `${blockedStatus.status}/${blockedStatus.message}`);
    check(blockedStatus.message.includes(statusSkillId), "拒删文案点名该技能", blockedStatus.message);
    check(blockedStatus.message.includes("仍被"), "拒删文案说明「仍被引用」", blockedStatus.message);

    const guardedList = await api("GET", `admin/statuses?page=1&size=100&keyword=${encodeURIComponent(referencedStatusId)}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(guardedList.code === 0 && guardedList.data && guardedList.data.total === 1, "拒删后状态还在（没有半删）");

    const dropSkill = await api("DELETE", `admin/skills/${statusSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(dropSkill.code === 0, "先删掉引用它的技能", `${dropSkill.status}/${dropSkill.message}`);
    const dropStatus = await api("DELETE", `admin/statuses/${referencedStatusId}`, { token: adminToken, zoneId: ADMIN_ZONE });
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
