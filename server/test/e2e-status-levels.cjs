#!/usr/bin/env node
/**
 * 状态「按等级属性调整」专项 e2e（server/test/e2e-status-levels.cjs，issue #1674 / #1713）
 *
 * 盯的不变量（改状态数值 / 属性汇总 / 技能等级上限时必须全绿）：
 *
 * 一、**配置口径**：管理端 PATCH 的 `levels` 是「行 = 等级、整份替换」；值本身就是倍率
 *    （1.1 = ×1.1，100 血 → 110），越界（<0 或 >10）与超长（>50 档）一律 400，且**每次都不改库**；
 *    清成 `[]` 就是没有等级曲线
 * 二、**等级上限**：状态技能没有伤害系数，上限由 `statuses.levels` 的档数决定 ——
 *    #1674 之前这里恒为 0，状态技能在服务端**根本升不了级**
 * 三、**按等级取档**：同一状态挂 1 级 / 2 级 / 3 级，面板血量上限按对应那一档乘倍率；
 *    等级超出档数时取**最后一档**（升级与挂状态是两条时序，不能按「没配」处理）
 * 四、**不进存档**：上限的调整是「在线一层」，存档里的 `data.maxHp` 仍是基数 ——
 *    否则挂一分钟盾就把血上限永久写高了，掉状态之后也降不回来
 * 五、**无状态 = 旧行为**：`levels` 空的状态、以及根本没有状态时，上限与 #1674 之前逐值一致
 *
 * 观测点是 `POST /roles/:id/revive` 的回执：它返回**服务端重算**的 `maxHp` / `maxMp`
 * （`resolveResourceLimits` 的唯一玩家侧出口），比读存档里的派生值可信。
 *
 * 测试的**输入**（状态行、`role_status` 行、存档里的 `skills` / `skillPoints` / `hp`）直改库：
 * 这几处都没有「玩家能调」的接口（学技能没有接口、技能点只能靠升级产出、打死自己要走怪物击杀），
 * 而 `role_status` 本来就是服务端自己写的表。WAL 模式下与运行中的服务端并发写是安全的。
 *
 * 走的是 `dist/`，前置是 `npm run build`。用法：npm run test:e2e:status-levels
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { seedGrowthFixture } = require("./lib/config-fixtures.cjs");
const { saveRole } = require("./lib/role-save.cjs");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");

//#region 断言小工具（与 e2e-effect 同款口径）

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
  console.log("");
  if (failures.length === 0) {
    console.log(`${message}（共 ${passed} 条断言）`);
    process.exit(0);
  }
  console.log(`FAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
  failures.forEach((item, index) => console.log(`  ${index + 1}. ${item}`));
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

//#endregion

//#region 起服 / 停服（这一套要重启一次：表结构由首启建，状态行在停机时灌进去）

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function startServer(dbPath) {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", ENTRY], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(port),
      API_PREFIX: "api",
      DB_PATH: dbPath,
      ADMIN_REGISTER_CODE: "test-admin-code",
      JWT_SECRET: "e2e-status-levels-secret",
      JWT_EXPIRES_IN: "1h",
      LOG_REQUESTS: "false",
      // 轮询与重装都关掉：这一套不验实时帧，别让定时器把库搅乱
      REALTIME_ROLE_SYNC_MS: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const chunks = [];
  child.stdout.on("data", (chunk) => chunks.push(String(chunk)));
  child.stderr.on("data", (chunk) => chunks.push(String(chunk)));

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`服务端启动即退出：\n${chunks.join("")}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return { child, baseUrl };
    } catch {
      // 还没起来
    }
    await sleep(120);
  }
  child.kill("SIGKILL");
  throw new Error(`服务端 30s 内没起来：\n${chunks.join("")}`);
}

async function stopServer(server) {
  if (!server) return;
  server.child.kill("SIGTERM");
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline && server.child.exitCode === null && !server.child.signalCode) await sleep(50);
  if (server.child.exitCode === null && !server.child.signalCode) server.child.kill("SIGKILL");
}

/** 打开临时库做一件事（WAL + busy_timeout：与运行中的服务端并发写不打架） */
function withDb(dbPath, run) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 10000");
    return run(db);
  } finally {
    db.close();
  }
}

//#endregion

/** 管理端请求所在的区（#960）：一个 e2e 进程只在一个区里干活 */
const ADMIN_ZONE = 1;

/** 两个状态：一个有 3 档曲线，一个没有曲线（对照「旧行为」） */
const SHIELD = "9901";
const PLAIN = "9902";
/** 状态技能 id（怪物段，可从接口建 / 删） */
let SKILL_ID = "";

let baseUrl = "";
let adminToken = "";
let playerToken = "";
let roleId = "";

async function api(method, route, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}/api/${route}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  const envelope = payload ?? {};
  return {
    status: response.status,
    code: envelope.code,
    message: typeof envelope.message === "string" ? envelope.message : "",
    data: envelope.data,
  };
}

/** 读存档文档（`GET roles/:id` 的 `data.data` 那一层） */
async function roleDoc() {
  const detail = await api("GET", `roles/${roleId}`, { token: playerToken });
  return detail.data && detail.data.data;
}

/**
 * 把角色挂上某个状态并置死（死亡 + `vitalsSettledAt` 直改库）
 *
 * 为什么要改库：`PUT /roles/:id` 的血蓝是**服务端结算覆盖**（`settleVitalsAuthority` 以库里
 * 上次落账值为基线），客户端上报的 `hp: 0` 一定会被丢弃；而「被打死」在正常流程里是怪物
 * 的击杀，测试里没有那条路。所以这里直接造出「已死 + 挂着某级状态」这个前提。
 *
 * @param {string|null} statusId 要挂的状态（null = 摘干净）
 * @param {number} skillLevel 挂上时的技能等级（写进 `role_status.skill_level`）
 */
function makeDeadWithStatus(dbPath, statusId, skillLevel) {
  withDb(dbPath, (db) => {
    db.prepare("DELETE FROM role_status WHERE role_id = ?").run(roleId);
    if (statusId) {
      db.prepare(
        "INSERT INTO role_status (role_id, status_id, stacks, expire_at, source_skill, ticked_at, skill_level)" +
          " VALUES (?, ?, 1, ?, ?, ?, ?)",
      ).run(roleId, statusId, Date.now() + 60_000, SKILL_ID, Date.now(), skillLevel);
    }
    const row = db.prepare("SELECT data FROM roles WHERE id = ?").get(roleId);
    const doc = JSON.parse(row.data);
    doc.hp = 0;
    doc.vitalsSettledAt = Date.now();
    db.prepare("UPDATE roles SET data = ? WHERE id = ?").run(JSON.stringify(doc), roleId);
  });
}

(async () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "olua-status-levels-"));
  const dbPath = path.join(dbDir, "test.db");
  let server = null;

  try {
    //#region 零、首启建表 → 停机灌两条状态行 → 再启

    group("零、准备：建表 → 灌状态行 → 再启");

    server = await startServer(dbPath);
    await stopServer(server);
    server = null;
    // 等级曲线必须先有：服务端启动一行数据都不写，曲线空着时 `summarizeRoleAttributes`
    // 返回 null，上限会走「兜底 1 点」——那时 ×1.1 也还是 1，整节断言会假绿（实测踩过）
    seedGrowthFixture(dbPath, { maxLevel: 200 });
    withDb(dbPath, (db) => {
      // 状态行没有「新建」接口（配置表由导入 / 运营录入进来），这里直插 —— 这是**测试的输入**
      const insert = db.prepare(
        "INSERT INTO statuses (id, owner, label, duration, source, levels, updated_at) VALUES (?, 'role', ?, 10, 'skill', '[]', ?)",
      );
      insert.run(SHIELD, "测试护盾", Date.now());
      insert.run(PLAIN, "无曲线状态", Date.now());
    });

    server = await startServer(dbPath);
    baseUrl = server.baseUrl;
    check(true, "重启完成（两条状态行已在库里）");

    //#endregion

    //#region 一、配置：按等级表整份替换 + 越界挡住

    group("一、配置：PATCH levels 整份替换，越界 / 超长一律 400 且不改库");

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_status_levels", password: "pass1234", registerCode: "test-admin-code" },
    });
    adminToken = superAdmin.data && superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "注册超管拿到令牌", superAdmin.message);

    const saved = await api("PATCH", `admin/statuses/${SHIELD}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { levels: [{ maxHp: 1.1 }, { maxHp: 1.2, physicalAttack: 1.05 }, { maxHp: 1.3 }] },
    });
    check(saved.code === 0, "写入 3 档曲线成功", `${saved.status}/${saved.message}`);
    check(
      Array.isArray(saved.data && saved.data.levels) && saved.data.levels.length === 3,
      "回执里 levels 是 3 档",
      JSON.stringify(saved.data && saved.data.levels),
    );
    check(
      saved.data && saved.data.levels[1].maxHp === 1.2 && saved.data.levels[1].physicalAttack === 1.05,
      "第 2 档的两项原样回来（整份替换不丢项）",
      JSON.stringify(saved.data && saved.data.levels && saved.data.levels[1]),
    );

    const tooBig = await api("PATCH", `admin/statuses/${SHIELD}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { levels: [{ maxHp: 10.5 }] },
    });
    check(tooBig.status === 400, "单项倍率超过 10 → 400", `${tooBig.status}`);

    const negative = await api("PATCH", `admin/statuses/${SHIELD}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { levels: [{ maxHp: -1 }] },
    });
    check(negative.status === 400, "负倍率 → 400（降低填 0~1，不用负数）", `${negative.status}`);

    const tooLong = await api("PATCH", `admin/statuses/${SHIELD}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { levels: Array.from({ length: 51 }, () => ({ maxHp: 1.01 })) },
    });
    check(tooLong.status === 400, "档数超过 50 → 400", `${tooLong.status}`);

    const afterRejects = await api("GET", `admin/statuses?keyword=${SHIELD}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const keptRow = ((afterRejects.data && afterRejects.data.list) || []).find((row) => row.id === SHIELD);
    check(
      !!keptRow && keptRow.levels.length === 3 && keptRow.levels[2].maxHp === 1.3,
      "三次非法请求都没动库（仍是那 3 档）",
      JSON.stringify(keptRow && keptRow.levels),
    );

    //#endregion

    //#region 二、等级上限：状态技能靠状态表的档数升级

    group("二、等级上限：状态技能没有伤害系数，上限 = 状态等级档数");

    const skillCreated = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        label: "按等级护盾",
        category: "2",
        behavior: "status",
        statusId: SHIELD,
        targetType: "1",
        damageCoefficients: [],
      },
    });
    check(skillCreated.code === 0, "新建状态技能成功（伤害系数为空）", skillCreated.message);
    SKILL_ID = (skillCreated.data && skillCreated.data.id) || "";
    check(/^[0-9a-f-]{36}$/.test(SKILL_ID), "技能 id 由服务端分配为 UUID", SKILL_ID);

    const player = await api("POST", "auth/register", { body: { username: "status_levels_player", password: "pass1234" } });
    playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家拿到令牌", player.message);

    const created = await api("POST", "roles", { token: playerToken, body: { name: "护盾哥", occupation: "1", sex: "1" } });
    roleId = created.data && created.data.id;
    check(created.code === 0 && !!roleId, "建号成功", created.message);
    const selected = await api("POST", `roles/${roleId}/select`, { token: playerToken });
    check(selected.code === 0, "选中角色（复活接口要求在线）", selected.message);

    // 学会技能 + 备足技能点：两者都是服务端独占字段（`SERVER_INVENTORY_FIELDS`），
    // PUT 存档写不进去；而「学技能」还没有接口、技能点只能靠升级产出 —— 直改库造前提
    withDb(dbPath, (db) => {
      const row = db.prepare("SELECT data FROM roles WHERE id = ?").get(roleId);
      const doc = JSON.parse(row.data);
      doc.skills = { ...(doc.skills || {}), [SKILL_ID]: 1 };
      doc.skillPoints = 10;
      db.prepare("UPDATE roles SET data = ? WHERE id = ?").run(JSON.stringify(doc), roleId);
    });
    const seeded = await api("GET", `roles/${roleId}`, { token: playerToken });
    check(
      !!seeded.data && !!seeded.data.data && seeded.data.data.skills[SKILL_ID] === 1 && seeded.data.data.skillPoints === 10,
      "存档里已是「学会 1 级 + 10 点」",
      JSON.stringify(seeded.data && seeded.data.data && { skills: seeded.data.data.skills, points: seeded.data.data.skillPoints }),
    );

    const toLevel2 = await api("POST", `roles/${roleId}/skill-upgrade`, {
      token: playerToken,
      body: { skillId: SKILL_ID, revision: seeded.data && seeded.data.revision },
    });
    check(toLevel2.code === 0, "升到 2 级成功（#1674 之前这里报 20034）", `${toLevel2.status}/${toLevel2.code}/${toLevel2.message}`);
    check(
      toLevel2.data && toLevel2.data.maxLevel === 3,
      "回执的 maxLevel = 状态档数 3（不是系数档数 0）",
      JSON.stringify(toLevel2.data && toLevel2.data.maxLevel),
    );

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

    //#region 三、按等级取档：面板上限随 skill_level 变，超出取最后一档

    group("三、按等级取档：同状态挂 1 / 2 / 3 级，血量上限按对应档涨；越档取最后一档");

    /** 挂上某级状态 → 置死 → 复活，回执里的 maxHp 就是「服务端算出来的上限」 */
    const maxHpWithStatus = async (statusId, skillLevel) => {
      makeDeadWithStatus(dbPath, statusId, skillLevel);
      const revived = await api("POST", `roles/${roleId}/revive`, { token: playerToken });
      return {
        maxHp: revived.data && revived.data.maxHp,
        error: revived.code === 0 ? null : `${revived.status}/${revived.code}/${revived.message}`,
      };
    };

    const baseline = await maxHpWithStatus(null, 0);
    check(!baseline.error && typeof baseline.maxHp === "number" && baseline.maxHp > 0, "无状态时能拿到基线上限", JSON.stringify(baseline));
    const base = baseline.maxHp;
    // 防假绿：等级曲线没塞进去时上限会兜底成 1，`round(1 × 1.1)` 还是 1 —— 下面几条
    // 「按档涨」会全绿却什么都没验。基线必须大到 +10% 在整数位上有差别
    check(base >= 50, "基线够大（+10% 在整数位上看得出差别）", base);

    const level1 = await maxHpWithStatus(SHIELD, 1);
    check(!level1.error, "挂 1 级状态后复活成功", level1.error);
    check(level1.maxHp === Math.round(base * 1.1), "1 级取第 1 档（×1.1 血上限）", `${base} → ${level1.maxHp}`);

    const level2 = await maxHpWithStatus(SHIELD, 2);
    check(level2.maxHp === Math.round(base * 1.2), "2 级取第 2 档（×1.2）", `${base} → ${level2.maxHp}`);

    const level3 = await maxHpWithStatus(SHIELD, 3);
    check(level3.maxHp === Math.round(base * 1.3), "3 级取第 3 档（×1.3）", `${base} → ${level3.maxHp}`);

    const overLevel = await maxHpWithStatus(SHIELD, 99);
    check(
      overLevel.maxHp === level3.maxHp,
      "等级超出档数取最后一档（不是按「没配」回到基线）",
      `${overLevel.maxHp} vs ${level3.maxHp}`,
    );

    const zeroLevel = await maxHpWithStatus(SHIELD, 0);
    check(
      zeroLevel.maxHp === level1.maxHp,
      "skill_level = 0（老行 / 怪物顺手挂的）按第 1 档",
      `${zeroLevel.maxHp} vs ${level1.maxHp}`,
    );

    const cleared = await maxHpWithStatus(null, 0);
    check(cleared.maxHp === base, "清掉状态后回到基线（调整是实时的，不掉链子）", `${cleared.maxHp} vs ${base}`);

    //#endregion

    //#region 四、不进存档：调整只存在于「在线那一层」

    group("四、不进存档：回执里的上限变了，存档里的 data.maxHp 仍是基数");

    const withStatus = await maxHpWithStatus(SHIELD, 3);
    check(withStatus.maxHp === Math.round(base * 1.3), "挂着 3 级状态时上限是 ×1.3", withStatus.maxHp);
    const doc = await roleDoc();
    check(
      !!doc && doc.maxHp === base,
      "存档里的 maxHp 仍是基数（否则挂一分钟盾就永久写高了上限）",
      JSON.stringify(doc && doc.maxHp),
    );
    check(
      !!doc && doc.hp === Math.round(base * 1.3),
      "但当前血量可以到调整后的上限（复活补的就是调整后的值）",
      JSON.stringify(doc && doc.hp),
    );

    // 最容易被漏掉的一段：存档路径自己也要按**在线上限**夹血（`save` 里的 settle 用临时对象
    // 带上在线上限）。不这么做的话，玩家挂着「+30% 血」的盾存一次档，血条就从 1300 掉回 1000 ——
    // 看起来像存档偷偷扣血，而日志里什么都没有
    const savedWithStatus = await saveRole(api, playerToken, roleId, doc);
    check(savedWithStatus.code === 0, "挂着状态存档成功", `${savedWithStatus.status}/${savedWithStatus.message}`);
    const docAfterSave = await roleDoc();
    check(
      !!docAfterSave && docAfterSave.hp === Math.round(base * 1.3),
      "存档不会把血夹回基数上限（走的是同一条在线上限）",
      JSON.stringify(docAfterSave && docAfterSave.hp),
    );
    check(
      !!docAfterSave && docAfterSave.maxHp === base,
      "存完档 maxHp 仍是基数（调整不进文档，永远不会沉淀）",
      JSON.stringify(docAfterSave && docAfterSave.maxHp),
    );

    //#endregion

    //#region 五、没有等级曲线 = 旧行为

    group("五、没有等级曲线：levels 为空的状态一点不改上限");

    const plain = await maxHpWithStatus(PLAIN, 5);
    check(
      !plain.error && plain.maxHp === base,
      "没有任何档位的状态不影响上限（= #1674 之前逐值一致）",
      `${plain.error || plain.maxHp} vs ${base}`,
    );

    //#endregion

    //#region 六、写操作应答带在线上限，存档仍存基数（#2163）

    group("六、写操作应答带在线上限（#2163：升级时血上限先降后升的根因）");

    /**
     * #2163：roleUpdate 帧带状态倍率（在线值），但写操作应答此前直接 decode 存档基数 ——
     * 客户端照搬应答的 maxHp 就把上限压回基数，下一帧又弹回来，表现为「升一级血上限抖一下」。
     * 修法后：应答里的三项上限与帧同口径（含状态倍率），存档里仍是基数。
     *
     * 观测点选 bagOp(tidy)：它返回整份角色 DTO，且客户端在换装 / 整理应答里照搬 maxHp；
     * 空背包 + cells:[] 满足守恒，无需额外物品配置。
     */
    const tidyWithStatus = async (statusId, skillLevel) => {
      // 只挂状态、不置死（bagOp 对死亡角色也放行，但保持存活更贴近真实写操作场景）
      withDb(dbPath, (db) => {
        db.prepare("DELETE FROM role_status WHERE role_id = ?").run(roleId);
        if (statusId) {
          db.prepare(
            "INSERT INTO role_status (role_id, status_id, stacks, expire_at, source_skill, ticked_at, skill_level)" +
              " VALUES (?, ?, 1, ?, ?, ?, ?)",
          ).run(roleId, statusId, Date.now() + 60_000, SKILL_ID, Date.now(), skillLevel);
        }
        const row = db.prepare("SELECT data FROM roles WHERE id = ?").get(roleId);
        const doc = JSON.parse(row.data);
        doc.hp = Math.max(1, Math.floor(Number(doc.hp) || base));
        doc.vitalsSettledAt = Date.now();
        db.prepare("UPDATE roles SET data = ? WHERE id = ?").run(JSON.stringify(doc), roleId);
      });
      const detail = await api("GET", `roles/${roleId}`, { token: playerToken });
      const resp = await api("POST", `roles/${roleId}/bag-op`, {
        token: playerToken,
        body: { action: "tidy", cells: [], revision: detail.data && detail.data.revision },
      });
      return { resp, stored: await roleDoc() };
    };

    const neutral = await tidyWithStatus(null, 0);
    check(neutral.resp.code === 0, "无状态：bagOp 整理成功", `${neutral.resp.status}/${neutral.resp.message}`);
    check(
      neutral.resp.data && neutral.resp.data.data && neutral.resp.data.data.maxHp === base,
      "无状态：应答 maxHp == 基数（online == base，天然 no-op）",
      JSON.stringify(neutral.resp.data && neutral.resp.data.data && neutral.resp.data.data.maxHp),
    );

    const shielded = await tidyWithStatus(SHIELD, 3);
    check(shielded.resp.code === 0, "挂 3 级 ×1.3 状态：bagOp 整理成功", `${shielded.resp.status}/${shielded.resp.message}`);
    check(
      shielded.resp.data && shielded.resp.data.data && shielded.resp.data.data.maxHp === Math.round(base * 1.3),
      "应答 maxHp == 在线值（带 ×1.3 状态倍率，与 roleUpdate 帧同源）",
      `${shielded.resp.data && shielded.resp.data.data && shielded.resp.data.data.maxHp} vs ${Math.round(base * 1.3)}`,
    );
    check(
      !!shielded.stored && shielded.stored.maxHp === base,
      "存档 maxHp 仍是基数（应答带倍率不污染落库，掉状态后能降回来）",
      JSON.stringify(shielded.stored && shielded.stored.maxHp),
    );

    // 清掉状态，确认下一次写操作应答也跟着回到基数（调整是实时的，不留残影）
    const tidyCleared = await tidyWithStatus(null, 0);
    check(
      tidyCleared.resp.data && tidyCleared.resp.data.data && tidyCleared.resp.data.data.maxHp === base,
      "摘掉状态后应答 maxHp 回到基数（无残影）",
      JSON.stringify(tidyCleared.resp.data && tidyCleared.resp.data.data && tidyCleared.resp.data.data.maxHp),
    );

    //#endregion
  } finally {
    await stopServer(server);
    fs.rmSync(dbDir, { recursive: true, force: true });
  }

  finish("状态按等级调整 e2e 全绿");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
