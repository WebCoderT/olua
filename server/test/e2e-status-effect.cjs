#!/usr/bin/env node
/**
 * 状态「身上持续特效」= 关联一条技能特效记录 专项 e2e（server/test/e2e-status-effect.cjs）
 *
 * issue：#1685（用户口径：「状态配置中，是关联特效，不是自成一派，关联的就是技能特效中的数据」）
 *
 * 盯的不变量（改状态特效 / 技能特效库 / 状态 DTO / 客户端 StatusManager 时必须全绿）：
 *
 * 一、**关联往返**：PATCH `effectId` 真的落库，回读是同一条记录（资源 / 播放形态 / 缩放 /
 *    8 方向偏移全从记录来）。仓储列清单漏登记时接口照样回 200、库没变 —— 这是本项目
 *    最熟悉的一类坑，所以回读必须逐字段比
 * 二、**旧五列已下线**：回执与快照里都没有 `effect`（字符串）/ `effectHoldLast` /
 *    `effectOffsetX` / `effectOffsetY` / `effectScale` 五个旧键，`effect` 这个键现在是
 *    **记录对象**。留一半就是「管理端看不见、游戏里还在播另一套」
 * 三、**不限类别**：状态侧选记录时**不看类别**（attack / skill / target / area 都能关联）——
 *    状态不是一个「施法瞬间」，四类的语义在这里都不成立，硬卡类别只会让人配不出来
 * 四、**校验且不改库**：`effectId` 指向不存在的记录 → 400 / 40000；负数同样 400；
 *    而且**失败那次不能顺带改库**
 * 五、**被引用拒删**：状态引用的记录不能删 → 409 / 50155，文案点名「状态 9501 xxx」
 *    （运营要能直接看出是谁在用它）；取消关联后同一条能删掉
 * 六、**快照展开**：`GET /game-config` 的 statuses 段带 `effectId` + 完整记录对象
 *    （客户端只读快照，不再自己拼一套资源路径）
 * 七、**存量迁移**：停机把旧五列 ALTER 回来（模拟 #1685 之前的库）→ 重启后按旧值造出
 *    记录、回填 `effect_id`、五列删掉；同资源同形态的两条状态**复用同一条记录**；
 *    已经指了记录的、旧值为空的一律不动
 * 八、**迁移幂等**：再重启一次不重复造记录（判据是列是否存在，不是数行数）
 *
 * 为什么是**进程内起 Nest** + 文件库：迁移只在 `DatabaseService.onModuleInit` 里跑，
 * 要让它在同一个库上跑第二遍只能重启应用；`:memory:` 库跨应用实例看不到（新连接是另一个库）。
 * 重启用 `app.close()` + 重新 `NestFactory.create`，比 spawn 子进程轻一档（#1684 的先例）。
 *
 * 测试的**输入**（状态行、旧五列）直改库：状态没有「新建」接口（配置由导入 / 运营录入进来）。
 *
 * 走的是 `dist/`，前置是 `npm run build`。用法：npm run test:e2e:status-effect
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ensureSchema } = require("./lib/config-fixtures.cjs");

/** 文件库（`:memory:` 没法在重启前后看到同一批行） */
const DB_PATH_FILE = path.join(os.tmpdir(), `olua-e2e-status-effect-${Date.now()}.db`);
process.env.DB_PATH = DB_PATH_FILE;
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-status-effect-secret";
process.env.LOG_REQUESTS = "false";
// 轮询关掉：这一套不验实时帧，别让定时器把库搅乱
process.env.REALTIME_ROLE_SYNC_MS = "0";

ensureSchema(DB_PATH_FILE);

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

/** 主流程用的状态（关联 / 校验 / 拒删 / 快照） */
const STATUS_ID = "9501";
/** 迁移段用的状态：两条同配置（验复用）、一条不同配置、一条已经指了记录、一条旧值为空 */
const LEGACY_A = "9601";
const LEGACY_B = "9602";
const LEGACY_DIFF = "9603";
const LEGACY_KEEP = "9604";
const LEGACY_EMPTY = "9605";

/** 旧五列的原样（#1685 之前的建表形态），迁移段 ALTER 回来时用 */
const LEGACY_STATUS_EFFECT_COLUMNS = [
  ["effect", "TEXT NOT NULL DEFAULT ''"],
  ["effect_hold_last", "INTEGER NOT NULL DEFAULT 0"],
  ["effect_offset_x", "REAL NOT NULL DEFAULT 0"],
  ["effect_offset_y", "REAL NOT NULL DEFAULT 0"],
  ["effect_scale", "REAL NOT NULL DEFAULT 1"],
];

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

/** 直接改库（测试的输入：状态行 / 旧五列 / 引用关系） */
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

/** 插一行状态（effect_id 由调用方给；其余列取「纯表现状态」的缺省值） */
function insertStatusRow(db, id, label, effectId) {
  db.prepare(
    `INSERT INTO statuses
       (id, owner, label, icon, duration, source, description, effect_id, combat,
        kind, max_stacks, tick_ms, tick_effect, control_flags, levels, updated_at)
     VALUES (?, 'role', ?, '', 10, 'skill', '', ?, '{}', 'buff', 1, 0, '{}', '{}', '[]', ?)`,
  ).run(id, label, effectId, Date.now());
}

/** 起一个进程内 Nest（迁移段要重启两次，所以抽出来） */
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

/** 读一条状态（管理端视角：回执里有什么键、effect 展开成什么） */
async function fetchStatus(adminToken, id) {
  const list = await api("GET", `admin/statuses?keyword=${id}&page=1&size=50`, { token: adminToken, zoneId: ADMIN_ZONE });
  const rows = (list.data && list.data.list) || [];
  return { response: list, row: rows.find((item) => item.id === id) };
}

(async () => {
  let app = null;
  let adminToken = "";
  let playerToken = "";
  /** 三条技能特效记录（第一节造，后面反复引用） */
  let effectAttackId = 0;
  let effectAreaId = 0;
  let effectSkillId = 0;

  try {
    //#region 零、准备：状态行灌库 → 起服 → 注册 → 造三条特效记录

    group("零、准备：灌状态行 → 起服 → 注册 → 造三条技能特效记录");

    // 状态行没有「新建」接口（配置表由导入 / 运营录入进来），这里直插 —— 这是**测试的输入**。
    // 主流程只用 9501，迁移段的行在第六节（要等旧五列 ALTER 回来才能写）
    withDb((db) => {
      insertStatusRow(db, STATUS_ID, "关联特效测试状态", 0);
    });

    app = await startApp();
    check(true, "进程内起服（realtime 入口）成功");

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_status_effect", password: "pass1234", registerCode: "test-admin-code" },
    });
    adminToken = superAdmin.data && superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "注册超管拿到令牌", superAdmin.message);

    const player = await api("POST", "auth/register", { body: { username: "status_effect_player", password: "pass1234" } });
    playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家拿到令牌（快照要玩家身份）", player.message);

    // 三条不同类别的记录：第一节用 attack 那条验往返，第二节证明四类都能被状态关联
    const customOffsets = Array.from({ length: 8 }, () => ({ x: 5, y: -6 }));
    const attackEffect = await api("POST", "admin/skill-effects", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        name: "状态身上的光（攻击类）",
        resource: "effect/skill/1002",
        category: "attack",
        playMode: "hold_last",
        duration: 0,
        layer: "over",
        offsets: customOffsets,
        scale: 1.25,
        note: "e2e-status-effect",
      },
    });
    effectAttackId = (attackEffect.data && attackEffect.data.id) || 0;
    check(attackEffect.code === 0 && effectAttackId > 0, "新建 attack 类记录", `${attackEffect.status}/${attackEffect.message}`);
    check(
      !!attackEffect.data && attackEffect.data.offsets.length === 8 && attackEffect.data.scale === 1.25,
      "记录带上了自定义的 8 方向偏移与缩放（后面靠它判「状态读的是记录」）",
      JSON.stringify(attackEffect.data && { n: attackEffect.data.offsets.length, s: attackEffect.data.scale }),
    );

    const areaEffect = await api("POST", "admin/skill-effects", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "状态身上的光（区域类）", resource: "effect/status/2004", category: "area", playMode: "loop" },
    });
    effectAreaId = (areaEffect.data && areaEffect.data.id) || 0;
    check(areaEffect.code === 0 && effectAreaId > 0, "新建 area 类记录", `${areaEffect.status}/${areaEffect.message}`);

    const skillEffect = await api("POST", "admin/skill-effects", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "状态身上的光（技能类）", resource: "effect/skill/1008", category: "skill", playMode: "once" },
    });
    effectSkillId = (skillEffect.data && skillEffect.data.id) || 0;
    check(skillEffect.code === 0 && effectSkillId > 0, "新建 skill 类记录", `${skillEffect.status}/${skillEffect.message}`);

    //#endregion

    //#region 一、关联往返（PATCH effectId → 回读是同一条记录）

    group("一、关联往返：PATCH effectId 落库，回读展开成同一条记录");

    const save = await api("PATCH", `admin/statuses/${STATUS_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectId: effectAttackId },
    });
    check(save.code === 0, "保存状态身上特效成功", `${save.status}/${save.message}`);
    check(
      !!save.data && save.data.effectId === effectAttackId,
      "回执里 effectId 就是刚保存的那条",
      JSON.stringify(save.data && save.data.effectId),
    );
    check(
      !!save.data && !!save.data.effect && save.data.effect.id === effectAttackId,
      "回执里 effect 已展开成记录对象（不是字符串资源路径）",
      JSON.stringify(save.data && save.data.effect),
    );
    check(
      typeof (save.data && save.data.effect) === "object" && save.data.effect !== null,
      "effect 是对象（旧版这里是字符串 —— 类型变了就是客户端那半边要跟着改）",
      typeof (save.data && save.data.effect),
    );
    check(
      !!save.data && !("effectHoldLast" in save.data) && !("effectOffsetX" in save.data)
        && !("effectOffsetY" in save.data) && !("effectScale" in save.data) && typeof save.data.effect !== "string",
      "旧五个键一个都不在回执里（effect 现在是记录对象，不是资源路径）",
      JSON.stringify(Object.keys(save.data || {}).filter((key) => key.startsWith("effect"))),
    );

    const reread = await fetchStatus(adminToken, STATUS_ID);
    check(!!reread.row && reread.row.effectId === effectAttackId, "列表回读的 effectId 与保存值一致", JSON.stringify(reread.row && reread.row.effectId));
    check(
      !!reread.row && !!reread.row.effect && reread.row.effect.resource === "effect/skill/1002",
      "回读的记录资源与库里那条一致（漏登记仓储列清单的话这里会是 null / 0）",
      JSON.stringify(reread.row && reread.row.effect && reread.row.effect.resource),
    );
    check(
      !!reread.row && reread.row.effect.scale === 1.25
        && reread.row.effect.offsets.length === 8 && reread.row.effect.offsets[3].x === 5 && reread.row.effect.offsets[3].y === -6,
      "缩放与 8 方向偏移都来自记录（状态侧不再有自己的挂点）",
      JSON.stringify(reread.row && reread.row.effect && { s: reread.row.effect.scale, o: reread.row.effect.offsets[3] }),
    );
    check(
      !!reread.row && reread.row.effect.playMode === "hold_last" && reread.row.effect.layer === "over",
      "播放形态与层级也来自记录",
      JSON.stringify(reread.row && reread.row.effect && { p: reread.row.effect.playMode, l: reread.row.effect.layer }),
    );

    // 换一条：证明读的是当前值而不是第一次的快照
    const swap = await api("PATCH", `admin/statuses/${STATUS_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectId: effectAreaId },
    });
    const afterSwap = await fetchStatus(adminToken, STATUS_ID);
    check(
      swap.code === 0 && !!afterSwap.row && afterSwap.row.effectId === effectAreaId && afterSwap.row.effect.resource === "effect/status/2004",
      "换一条记录后回读跟着变（不是缓存了第一次的值）",
      JSON.stringify(afterSwap.row && { id: afterSwap.row.effectId, r: afterSwap.row.effect && afterSwap.row.effect.resource }),
    );

    // 0 = 取消配置（状态只在图标栏显示）
    const clear = await api("PATCH", `admin/statuses/${STATUS_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectId: 0 },
    });
    const afterClear = await fetchStatus(adminToken, STATUS_ID);
    check(
      clear.code === 0 && !!afterClear.row && afterClear.row.effectId === 0 && afterClear.row.effect === null,
      "effectId = 0 表示没配（effect 为 null，不是空壳对象）",
      JSON.stringify(afterClear.row && { id: afterClear.row.effectId, e: afterClear.row.effect }),
    );

    //#endregion

    //#region 二、不限类别（用户口径：任意选）

    group("二、不限类别：attack / skill / target / area 四类都能被状态关联");

    for (const [label, id] of [
      ["attack", effectAttackId],
      ["area", effectAreaId],
      ["skill", effectSkillId],
    ]) {
      const saved = await api("PATCH", `admin/statuses/${STATUS_ID}`, {
        token: adminToken,
        zoneId: ADMIN_ZONE,
        body: { effectId: id },
      });
      check(
        saved.code === 0 && !!saved.data && saved.data.effectId === id,
        `${label} 类记录能被状态关联（状态不是一个「施法瞬间」，类别在这里没有意义）`,
        `${saved.status}/${saved.code}/${saved.message}`,
      );
    }

    //#endregion

    //#region 三、校验：不存在的记录 400，且不改库

    group("三、校验：effectId 指向不存在的记录 → 400 / 40000，且不改库");

    const ghost = await api("PATCH", `admin/statuses/${STATUS_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectId: 999999 },
    });
    check(ghost.status === 400 && ghost.code === 40000, "不存在的记录 → 400 / 40000", `${ghost.status}/${ghost.code}`);
    check(ghost.message.includes("999999"), "报错文案点名那个 id（运营要能看出填错了哪个）", ghost.message);

    const negative = await api("PATCH", `admin/statuses/${STATUS_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectId: -1 },
    });
    check(negative.status === 400, "负数 → 400（0 才是「取消配置」）", `${negative.status}/${negative.code}`);

    const afterRejects = await fetchStatus(adminToken, STATUS_ID);
    check(
      !!afterRejects.row && afterRejects.row.effectId === effectSkillId,
      "两次失败的请求都没动库（仍是上一节最后一条）",
      JSON.stringify(afterRejects.row && afterRejects.row.effectId),
    );

    //#endregion

    //#region 四、被引用拒删（409 + 点名是谁在用它）

    group("四、被引用拒删：状态引用的记录不能删 → 409 / 50155 并点名状态");

    const blocked = await api("DELETE", `admin/skill-effects/${effectSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(blocked.status === 409 && blocked.code === 50155, "被状态引用 → 409 / 50155", `${blocked.status}/${blocked.code}`);
    check(
      blocked.message.includes(`状态 ${STATUS_ID}`),
      "拒删文案点名「状态 9501」（不是只报个总数）",
      blocked.message,
    );

    const stillThere = await api("GET", `admin/skill-effects?keyword=effect/skill/1008`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(
      ((stillThere.data && stillThere.data.list) || []).some((row) => row.id === effectSkillId),
      "拒删之后记录还在（没被删一半）",
      JSON.stringify(((stillThere.data && stillThere.data.list) || []).map((row) => row.id)),
    );

    await api("PATCH", `admin/statuses/${STATUS_ID}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { effectId: 0 } });
    const released = await api("DELETE", `admin/skill-effects/${effectSkillId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(released.code === 0 && !!released.data && released.data.deleted === true, "取消关联后同一条能删掉", `${released.status}/${released.message}`);

    // 删掉之后再把状态指回去：记录不存在 → 400（不是静默写个野 id）
    const danglers = await api("PATCH", `admin/statuses/${STATUS_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectId: effectSkillId },
    });
    check(danglers.status === 400 && danglers.code === 40000, "被删掉的记录不能再被关联", `${danglers.status}/${danglers.code}`);

    //#endregion

    //#region 五、快照展开（客户端只读快照）

    group("五、快照：statuses 段带 effectId + 完整记录对象");

    const relink = await api("PATCH", `admin/statuses/${STATUS_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectId: effectAttackId },
    });
    check(relink.code === 0, "（重新关联回 attack 那条，给快照段用）", `${relink.status}/${relink.message}`);

    const snapshot = await api("GET", "game-config", { token: playerToken });
    check(snapshot.code === 0, "玩家能拉到配置快照", `${snapshot.status}/${snapshot.message}`);

    const snapshotStatus = ((snapshot.data && snapshot.data.statuses) || []).find((row) => row.id === STATUS_ID);
    check(!!snapshotStatus && snapshotStatus.effectId === effectAttackId, "快照 statuses 段带 effectId", JSON.stringify(snapshotStatus && snapshotStatus.effectId));
    check(
      !!snapshotStatus && !!snapshotStatus.effect && snapshotStatus.effect.resource === "effect/skill/1002"
        && snapshotStatus.effect.scale === 1.25,
      "快照里 effect 是完整记录（客户端 StatusManager / MonsterManager 直接播，不用再查一遍）",
      JSON.stringify(snapshotStatus && snapshotStatus.effect),
    );
    check(
      !!snapshotStatus && !("effectHoldLast" in snapshotStatus) && !("effectOffsetX" in snapshotStatus)
        && typeof snapshotStatus.effect !== "string",
      "快照里也没有旧五列（下线是整条链一起下）",
      JSON.stringify(Object.keys(snapshotStatus || {}).filter((key) => key.startsWith("effect"))),
    );

    //#endregion

    //#region 六、存量迁移（旧五列 → 记录 → 回填 effect_id → 删列）

    group("六、存量迁移：停机 ALTER 回旧五列 → 重启折成记录并删列");

    await app.close();
    app = null;

    // 造一条 #1685 之前的库形态（**测试自己的输入**）：五列在首启已被删（新库本来就没有），
    // 这里加回来并写进「只有五列、effect_id 还是 0」的存量行
    withDb((db) => {
      const columns = new Set(db.prepare("PRAGMA table_info(statuses)").all().map((row) => row.name));
      for (const [name, type] of LEGACY_STATUS_EFFECT_COLUMNS) {
        if (!columns.has(name)) db.exec(`ALTER TABLE statuses ADD COLUMN ${name} ${type}`);
      }
      insertStatusRow(db, LEGACY_A, "旧特效 A", 0);
      insertStatusRow(db, LEGACY_B, "旧特效 B", 0);
      insertStatusRow(db, LEGACY_DIFF, "旧特效（不同配置）", 0);
      insertStatusRow(db, LEGACY_EMPTY, "旧特效（空）", 0);
      // 已经指了记录的：effect_id 非 0 → 迁移的 WHERE 直接排除，必须原样保留
      insertStatusRow(db, LEGACY_KEEP, "旧特效（已有记录）", effectAttackId);
      const legacy = db.prepare("UPDATE statuses SET effect = ?, effect_hold_last = ?, effect_offset_x = ?, effect_offset_y = ?, effect_scale = ? WHERE id = ?");
      // A / B 同资源同形态同偏移同缩放 → 迁移后必须复用同一条记录
      legacy.run("effect/status/2004@0", 1, 0, 0, 1, LEGACY_A);
      legacy.run("effect/status/2004@0", 1, 0, 0, 1, LEGACY_B);
      // 不同配置 → 另造一条
      legacy.run("effect/skill/1008", 0, -8, 120.5, 0.75, LEGACY_DIFF);
      // 空资源 = 没配过光，不该造记录
      legacy.run("", 0, 0, 0, 1, LEGACY_EMPTY);
      // 已有记录的那条：旧列也非空，但 effect_id 不是 0，迁移不许覆盖
      legacy.run("effect/skill/9999", 1, 0, 0, 1, LEGACY_KEEP);
    });

    app = await startApp();
    check(true, "重启完成（#1685 的状态特效迁移在启动期跑完）");

    const migrated = await new Promise((resolve) => {
      withDb((db) => {
        resolve(
          db
            .prepare(`SELECT id, effect_id FROM statuses WHERE id IN (?, ?, ?, ?, ?)`)
            .all(LEGACY_A, LEGACY_B, LEGACY_DIFF, LEGACY_KEEP, LEGACY_EMPTY),
        );
      });
    });
    const effectIdOf = new Map(migrated.map((row) => [row.id, Number(row.effect_id) || 0]));

    check(effectIdOf.get(LEGACY_A) > 0, "旧五列被折成记录并回填 effect_id", JSON.stringify([...effectIdOf]));
    check(
      effectIdOf.get(LEGACY_A) === effectIdOf.get(LEGACY_B),
      "同资源同形态的两条状态复用同一条记录（不给同一个资源造两个 id）",
      `${effectIdOf.get(LEGACY_A)} vs ${effectIdOf.get(LEGACY_B)}`,
    );
    check(
      effectIdOf.get(LEGACY_DIFF) > 0 && effectIdOf.get(LEGACY_DIFF) !== effectIdOf.get(LEGACY_A),
      "配置不同的状态各造一条（资源/偏移不同的不该被合并）",
      `${effectIdOf.get(LEGACY_DIFF)} vs ${effectIdOf.get(LEGACY_A)}`,
    );
    check(effectIdOf.get(LEGACY_KEEP) === effectAttackId, "已经指了记录的状态不被覆盖", JSON.stringify(effectIdOf.get(LEGACY_KEEP)));
    check(effectIdOf.get(LEGACY_EMPTY) === 0, "旧值为空的状态不造记录（effect_id 仍是 0 = 没配）", JSON.stringify(effectIdOf.get(LEGACY_EMPTY)));

    // size 上限是 100（PageQueryDto），别写 200 —— 超了整页 400，data 为 null
    const listAfter = await api("GET", "admin/statuses?page=1&size=100", { token: adminToken, zoneId: ADMIN_ZONE });
    check(listAfter.code === 0, "迁移后状态列表还能读（size 越界会让整页 400）", `${listAfter.status}/${listAfter.code}`);
    const byId = new Map(((listAfter.data && listAfter.data.list) || []).map((row) => [row.id, row]));
    const migratedA = byId.get(LEGACY_A);
    check(
      !!migratedA && !!migratedA.effect && migratedA.effect.resource === "effect/status/2004@0"
        && migratedA.effect.playMode === "hold_last",
      "折出来的记录：资源与播放形态来自旧值（effect_hold_last = 1 → hold_last）",
      JSON.stringify(migratedA && migratedA.effect),
    );
    check(
      !!migratedA && migratedA.effect.category === "skill" && migratedA.effect.layer === "over"
        && migratedA.effect.duration === 0 && migratedA.effect.scale === 1,
      "类别 skill / 层级 over / 时长 0（跟状态时长走）/ 缩放原样",
      JSON.stringify(migratedA && migratedA.effect && {
        c: migratedA.effect.category,
        l: migratedA.effect.layer,
        d: migratedA.effect.duration,
        s: migratedA.effect.scale,
      }),
    );
    check(
      !!migratedA && migratedA.effect.offsets.length === 8
        && migratedA.effect.offsets.every((offset) => offset.x === 0 && offset.y === 0),
      "旧口径本来就不分方向：一组偏移铺满 8 个方向",
      JSON.stringify(migratedA && migratedA.effect && migratedA.effect.offsets),
    );
    check(
      !!migratedA && migratedA.effect.name.includes("旧特效 A") && migratedA.effect.note.includes("#1685"),
      "记录名与备注带上来源（运营在特效库里能认出这是从状态搬来的）",
      JSON.stringify(migratedA && migratedA.effect && { n: migratedA.effect.name, note: migratedA.effect.note }),
    );

    const migratedDiff = byId.get(LEGACY_DIFF);
    check(
      !!migratedDiff && !!migratedDiff.effect && migratedDiff.effect.playMode === "loop"
        && migratedDiff.effect.scale === 0.75
        && migratedDiff.effect.offsets.every((offset) => offset.x === -8 && offset.y === 120.5),
      "另一条的播放形态 / 缩放 / 偏移逐值搬过去了（-8 / 120.5 / 0.75 / loop）",
      JSON.stringify(migratedDiff && migratedDiff.effect && {
        p: migratedDiff.effect.playMode,
        s: migratedDiff.effect.scale,
        o: migratedDiff.effect.offsets[0],
      }),
    );

    withDb((db) => {
      const columns = db.prepare("PRAGMA table_info(statuses)").all().map((row) => row.name);
      const left = LEGACY_STATUS_EFFECT_COLUMNS.map(([name]) => name).filter((name) => columns.includes(name));
      check(left.length === 0, "迁移跑完五列又被删掉（列留着 = 两套口径并存）", left.join(","));
      check(columns.includes("effect_id"), "effect_id 还在（新口径的唯一列）", columns.filter((name) => name.startsWith("effect")).join(","));
    });

    //#endregion

    //#region 七、迁移幂等（再重启不重复造记录）

    group("七、迁移幂等：再重启一次不重复造记录、不改已有引用");

    const beforeRestart = await new Promise((resolve) => {
      withDb((db) => resolve(Number(db.prepare("SELECT COUNT(1) AS total FROM skill_effects").get().total) || 0));
    });
    // 顺手改一条状态的名字，用来证明第二次启动没把记录重建一遍
    await api("PATCH", `admin/statuses/${LEGACY_A}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { label: "迁移后改过名" } });

    await app.close();
    app = null;
    app = await startApp();

    const afterRestart = await new Promise((resolve) => {
      withDb((db) => {
        resolve({
          total: Number(db.prepare("SELECT COUNT(1) AS total FROM skill_effects").get().total) || 0,
          effectId: Number(db.prepare("SELECT effect_id FROM statuses WHERE id = ?").get(LEGACY_A).effect_id) || 0,
        });
      });
    });
    check(afterRestart.total === beforeRestart, "记录总数不变（第二次启动是 no-op）", `${beforeRestart} → ${afterRestart.total}`);
    check(afterRestart.effectId === effectIdOf.get(LEGACY_A), "引用还是原来那条（没被重新指一遍）", `${effectIdOf.get(LEGACY_A)} → ${afterRestart.effectId}`);

    const againA = await fetchStatus(adminToken, LEGACY_A);
    check(
      !!againA.row && againA.row.label === "迁移后改过名" && !!againA.row.effect
        && againA.row.effect.resource === "effect/status/2004@0",
      "重启后状态仍是改过的名字，关联也还在",
      JSON.stringify(againA.row && { l: againA.row.label, r: againA.row.effect && againA.row.effect.resource }),
    );

    //#endregion
  } finally {
    if (app) await app.close().catch(() => {});
  }

  finish("状态身上特效关联 e2e 全绿");
})().catch((error) => {
  console.error(error);
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(`${DB_PATH_FILE}${suffix}`, { force: true });
  process.exit(1);
});
