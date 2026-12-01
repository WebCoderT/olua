#!/usr/bin/env node
/**
 * 技能特效库专项 e2e（server/test/e2e-skill-effect.cjs，issue #1656）
 *
 * 盯的不变量（改技能特效 / 技能槽位 / 迁移逻辑时必须全绿）：
 *
 * 一、**默认值**：只给 名称 / 资源 / 类别 就能建行 —— playMode = once、duration = 0（跟施法动作）、
 *    区域类 layer = under（地面圈压脚下）、offsets 回读定长 8 项全 0、scale = 1
 * 二、**8 方向偏移往返**：只传改动过的那几个方向，读回来是定长 8 项且位置不错位
 *    —— 存 `[]` 的约定与「补定长」的约定必须同时成立，否则客户端整体错位
 * 三、**校验**：类别 / 资源 / 偏移 / 时长 / 缩放越界一律 400，且**每次都不改库**
 * 四、**槽位与类别必须匹配**：把「区域」类配进「攻击」槽位 → 400（消息点名两个类别）；
 *    引用不存在的 id → 400。这条挡的是「客户端按地面点摆一套本该贴人身上的特效」
 * 五、**引用了就删不掉**：被技能槽位引用 → 409（50155）且消息里带技能 id；解绑后能删
 * 六、**快照展开**：`GET /game-config` 的 skills 段把四个槽位展开成完整记录
 *    （客户端 EffectManager 直接读它，不用二次查表）
 * 七、**存量迁移**：停机往库里塞一条「旧 effect」→ 重启后记录生成、槽位回填、
 *    偏移 / 缩放原样搬过去；**再重启一次不重复生成**（幂等键 effect_migrated）。
 *    另含 #1670 的收口：启动后 `skills` 不再有 `effect_status_id` 列，
 *    旧 status 类记录改成 skill，状态行自己的特效不被覆盖
 *
 * 走的是 `dist/`，前置是 `npm run build`。用法：npm run test:e2e:skill-effect
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");

//#region 断言小工具（与 e2e-effect-placement 同款口径）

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

//#region 起服 / 停服（这一套要重启两次，验迁移与幂等）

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
      JWT_SECRET: "e2e-skill-effect-secret",
      JWT_EXPIRES_IN: "1h",
      LOG_REQUESTS: "false",
      WORLD_RESPAWN_MS: "600000",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const chunks = [];
  child.stdout.on("data", (chunk) => chunks.push(String(chunk)));
  child.stderr.on("data", (chunk) => chunks.push(String(chunk)));

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`服务进程提前退出（code=${child.exitCode}）\n${chunks.join("")}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return { baseUrl, port, child, logs: () => chunks.join("") };
    } catch {
      /* 还没起来 */
    }
    await sleep(100);
  }
  throw new Error("等待服务启动超时");
}

async function stopServer(server) {
  if (!server) return;
  if (server.child.exitCode === null && !server.child.signalCode) {
    server.child.kill("SIGTERM");
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline && server.child.exitCode === null && !server.child.signalCode) await sleep(50);
    if (server.child.exitCode === null && !server.child.signalCode) server.child.kill("SIGKILL");
  }
}

/** 打开临时库做一件事（busy_timeout 让这次读等服务端放锁，避免 CI 上偶发 locked） */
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

/**
 * 把一行技能整份复制成另一条 id（迁移测试要几条「不同行为」的老行）
 *
 * 按 `SELECT *` 的实际列逐列搬，不写死列名 —— 表以后加列（比如这次临时加回来的
 * `effect_status_id`）时这段不用跟着改。
 */
function cloneSkill(db, sourceId, nextId) {
  const row = db.prepare("SELECT * FROM skills WHERE id = ?").get(sourceId);
  if (!row) throw new Error(`克隆源技能 ${sourceId} 不存在`);
  const columns = Object.keys(row).filter((name) => name !== "id");
  const placeholders = columns.map(() => "?").join(", ");
  db.prepare(`INSERT INTO skills (id, ${columns.join(", ")}) VALUES (?, ${placeholders})`).run(
    nextId,
    ...columns.map((name) => row[name]),
  );
}

//#endregion

/** 管理端请求所在的区（#960）：一个 e2e 进程只在一个区里干活 */
const ADMIN_ZONE = 1;
/** 本套自己造的技能 id（怪物段，可从接口建 / 删） */
const SKILL_ID = "9050";
/** 第八段用的两条克隆技能（原行改成状态型，这两种行为要分开验） */
const PLAIN_SKILL_ID = "9051";
const KEEP_STATUS_SKILL_ID = "9052";

let baseUrl = "";
let adminToken = "";
let playerToken = "";

async function api(method, url, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}/api/${url}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const envelope = await response.json().catch(() => null);
  return {
    status: response.status,
    code: envelope ? envelope.code : -1,
    message: envelope ? envelope.message : "",
    data: envelope ? envelope.data : null,
  };
}

(async () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "olua-skill-effect-"));
  const dbPath = path.join(dbDir, "e2e.db");
  let server = await startServer(dbPath);

  try {
    baseUrl = server.baseUrl;

    //#region 零、准备

    group("零、准备：超管 + 玩家");

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_skill_effect", password: "pass1234", registerCode: "test-admin-code" },
    });
    adminToken = superAdmin.data && superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "注册超管拿到令牌", superAdmin.message);

    const player = await api("POST", "auth/register", { body: { username: "skill_effect_player", password: "pass1234" } });
    playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家拿到令牌", player.message);

    //#endregion

    //#region 一、建记录 + 默认值

    group("一、建记录：只给名称 / 资源 / 类别，其余按类别取默认");

    const created = await api("POST", "admin/skill-effects", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "落点圈", resource: "effect/skill/1102", category: "area" },
    });
    check(created.code === 0, "新建区域类特效成功", `${created.status}/${created.message}`);
    const areaId = created.data && created.data.id;
    check(typeof areaId === "number" && areaId > 0, "返回自增 id", JSON.stringify(areaId));
    check(
      created.data && created.data.playMode === "once" && created.data.duration === 0,
      "默认 playMode = once / duration = 0（跟施法动作）",
      JSON.stringify(created.data && { playMode: created.data.playMode, duration: created.data.duration }),
    );
    check(
      created.data && created.data.layer === "under",
      "区域类默认压在人物下方（地面圈盖住脚是可见的错）",
      created.data && created.data.layer,
    );
    check(
      created.data && Array.isArray(created.data.offsets) && created.data.offsets.length === 8,
      "offsets 回读定长 8 项（落库是 []，读侧补定长）",
      created.data && JSON.stringify(created.data.offsets),
    );
    check(created.data && created.data.scale === 1, "默认缩放 1", created.data && created.data.scale);

    // 再建一条攻击类，给「槽位与类别匹配」那段用（状态类已随 #1670 下线）
    const attackEffect = await api("POST", "admin/skill-effects", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "挥砍光", resource: "effect/skill/1002", category: "attack" },
    });
    const attackEffectId = attackEffect.data && attackEffect.data.id;
    check(attackEffect.code === 0 && typeof attackEffectId === "number", "新建攻击类特效成功", attackEffect.message);
    check(
      attackEffect.data && attackEffect.data.layer === "over",
      "非区域类默认在人物上方",
      attackEffect.data && attackEffect.data.layer,
    );

    //#endregion

    //#region 二、8 方向偏移往返

    group("二、8 方向偏移：只传改过的方向，读回来定长 8 项且不错位");

    const saved = await api("PATCH", `admin/skill-effects/${areaId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        // 上（0）/ 右（2）/ 左下（5）三个方向各一组，其余不传（按 0）
        offsets: [{ x: 10, y: -20 }, {}, { x: 30.456, y: 0 }, {}, {}, { x: -7.5, y: 12.25 }],
        duration: 2.5,
        playMode: "hold_last",
        layer: "over",
        scale: 1.5,
      },
    });
    check(saved.code === 0, "保存 8 方向偏移成功", `${saved.status}/${saved.message}`);

    const reread = await api("GET", `admin/skill-effects?keyword=${encodeURIComponent("落点圈")}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    const rereadRow = ((reread.data && reread.data.list) || []).find((row) => row.id === areaId);
    check(!!rereadRow, "列表里能查到这条记录", reread.message);
    check(
      !!rereadRow && Array.isArray(rereadRow.offsets) && rereadRow.offsets.length === 8,
      "offsets 仍是定长 8 项",
      rereadRow && JSON.stringify(rereadRow.offsets),
    );
    check(
      !!rereadRow && rereadRow.offsets[0].x === 10 && rereadRow.offsets[0].y === -20 && rereadRow.offsets[2].x === 30.46 && rereadRow.offsets[5].x === -7.5,
      "三个方向的偏移按原下标回来（错位 = 客户端所有特效一起歪）",
      rereadRow && JSON.stringify(rereadRow.offsets),
    );
    check(
      !!rereadRow && rereadRow.offsets[1].x === 0 && rereadRow.offsets[1].y === 0 && rereadRow.offsets[7].x === 0,
      "没传的方向补 0",
      rereadRow && JSON.stringify(rereadRow.offsets),
    );
    check(
      !!rereadRow && rereadRow.duration === 2.5 && rereadRow.playMode === "hold_last" && rereadRow.layer === "over" && rereadRow.scale === 1.5,
      "时长 / 播放形态 / 层级 / 缩放都落库",
      rereadRow && JSON.stringify({ d: rereadRow.duration, p: rereadRow.playMode, l: rereadRow.layer, s: rereadRow.scale }),
    );
    check(
      !!rereadRow && rereadRow.refCount === 0,
      "还没被引用：refCount = 0",
      rereadRow && rereadRow.refCount,
    );

    //#endregion

    //#region 三、校验（一律 400 且不改库）

    group("三、校验：越界 / 非法一律 400，且不动库");

    const badCategory = await api("POST", "admin/skill-effects", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "坏类别", resource: "effect/skill/1102", category: "effect" },
    });
    check(badCategory.status === 400 && badCategory.code === 40000, "category 不在四类里 → 400 / 40000", `${badCategory.status}/${badCategory.code}`);

    // #1670 下线了第 5 类（status）：状态特效只在状态行上配，槽位再收就是两处重复
    const retiredStatus = await api("POST", "admin/skill-effects", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "退休类别", resource: "effect/status/2004", category: "status" },
    });
    check(
      retiredStatus.status === 400 && retiredStatus.code === 40000,
      "category = status 已下线 → 400（存量行由启动期迁移改成 skill）",
      `${retiredStatus.status}/${retiredStatus.code}`,
    );

    const badResource = await api("POST", "admin/skill-effects", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "坏资源", resource: "skill/icon/1001", category: "attack" },
    });
    check(badResource.status === 400, "资源不在 effect/ 下 → 400（服务端放宽到 effect/ 但不放开整个 resources）", `${badResource.status}`);

    const tooManyOffsets = await api("PATCH", `admin/skill-effects/${areaId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { offsets: Array.from({ length: 9 }, () => ({ x: 0, y: 0 })) },
    });
    check(tooManyOffsets.status === 400, "offsets 超过 8 项 → 400", `${tooManyOffsets.status}`);

    const farOffset = await api("PATCH", `admin/skill-effects/${areaId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { offsets: [{ x: 2001, y: 0 }] },
    });
    check(farOffset.status === 400, "单项偏移超过 ±2000 → 400", `${farOffset.status}`);

    const tooLong = await api("PATCH", `admin/skill-effects/${areaId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { duration: 3601 },
    });
    check(tooLong.status === 400, "duration 超过 3600 → 400", `${tooLong.status}`);

    const zeroScale = await api("PATCH", `admin/skill-effects/${areaId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { scale: 0 },
    });
    check(zeroScale.status === 400, "scale = 0 → 400（缩成 0 等于隐形）", `${zeroScale.status}`);

    const missing = await api("PATCH", "admin/skill-effects/999999", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "不存在" },
    });
    check(missing.status === 404 && missing.code === 50154, "改不存在的记录 → 404 / 50154", `${missing.status}/${missing.code}`);

    const afterRejects = await api("GET", `admin/skill-effects?keyword=${encodeURIComponent("落点圈")}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    const afterRow = ((afterRejects.data && afterRejects.data.list) || []).find((row) => row.id === areaId);
    check(
      !!afterRow && afterRow.offsets[0].x === 10 && afterRow.duration === 2.5 && afterRow.scale === 1.5,
      "六次非法请求都没动库（仍是 10 / 2.5 / 1.5）",
      afterRow && JSON.stringify({ x: afterRow.offsets[0].x, d: afterRow.duration, s: afterRow.scale }),
    );

    //#endregion

    //#region 四、技能槽位（类别必须匹配）

    group("四、技能槽位：类别不匹配 / 引用不存在都要挡住");

    const skillCreated = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        id: SKILL_ID,
        label: "特效槽位测试技能",
        occupation: "1",
        category: "0",
        targetType: "1",
        damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }],
      },
    });
    check(skillCreated.code === 0, "新建怪物技能成功", skillCreated.message);
    check(
      skillCreated.data
        && !("effectStatus" in skillCreated.data)
        && !skillCreated.data.effectAttack
        && !skillCreated.data.effectSkill
        && !skillCreated.data.effectTarget
        && !skillCreated.data.effectArea,
      "新建技能的四个槽位都是空（0 展开成 null），且回执里不再有 effectStatus 字段",
      JSON.stringify(skillCreated.data && {
        a: skillCreated.data.effectAttack,
        ar: skillCreated.data.effectArea,
      }),
    );

    const mismatched = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectAttackId: areaId },
    });
    check(mismatched.status === 400, "把「区域」类记录放进「攻击」槽位 → 400", `${mismatched.status}`);
    check(
      mismatched.message.includes("区域") && mismatched.message.includes("攻击"),
      "报错消息点名「是哪一类配进哪一类」（运营照着就能改对）",
      mismatched.message,
    );

    const ghost = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectTargetId: 999999 },
    });
    check(ghost.status === 400 && ghost.message.includes("999999"), "引用不存在的特效 → 400 且带 id", `${ghost.status}/${ghost.message}`);

    const bound = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectAttackId: attackEffectId, effectAreaId: areaId },
    });
    check(bound.code === 0, "攻击 / 区域两个槽位都绑上", `${bound.status}/${bound.message}`);
    check(
      bound.data && bound.data.effectAttack && bound.data.effectAttack.id === attackEffectId,
      "回执里攻击槽位展开成整条记录（客户端不用二次查表）",
      JSON.stringify(bound.data && bound.data.effectAttack),
    );
    check(
      bound.data && bound.data.effectArea && bound.data.effectArea.id === areaId,
      "回执里区域槽位同样展开",
      JSON.stringify(bound.data && bound.data.effectArea),
    );

    const refList = await api("GET", `admin/skill-effects?keyword=${encodeURIComponent("落点圈")}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    const refRow = ((refList.data && refList.data.list) || []).find((row) => row.id === areaId);
    check(!!refRow && refRow.refCount === 1, "列表的 refCount 变成 1", refRow && refRow.refCount);

    //#endregion

    //#region 五、引用保护

    group("五、引用了就删不掉，解绑后能删");

    const inUse = await api("DELETE", `admin/skill-effects/${areaId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(inUse.status === 409 && inUse.code === 50155, "被技能引用 → 409 / 50155", `${inUse.status}/${inUse.code}`);
    check(inUse.message.includes(SKILL_ID), "消息里列出引用它的技能 id（运营知道去哪儿解绑）", inUse.message);

    const unbind = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectAreaId: 0 },
    });
    check(unbind.code === 0 && unbind.data && unbind.data.effectArea === null, "槽位传 0 = 取消引用", unbind.message);

    const removed = await api("DELETE", `admin/skill-effects/${areaId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(removed.code === 0 && removed.data && removed.data.deleted === true, "解绑后能删", `${removed.status}/${removed.message}`);

    const gone = await api("GET", `admin/skill-effects?keyword=${encodeURIComponent("落点圈")}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    check(((gone.data && gone.data.list) || []).every((row) => row.id !== areaId), "删掉后列表里没有它", gone.message);

    //#endregion

    //#region 六、快照展开

    group("六、快照：客户端读到的 skills 段带展开后的槽位");

    const snapshot = await api("GET", "game-config", { token: playerToken });
    check(snapshot.code === 0, "玩家能拉到配置快照", `${snapshot.status}/${snapshot.message}`);
    const snapshotSkill = ((snapshot.data && snapshot.data.skills) || []).find((row) => row.id === SKILL_ID);
    check(!!snapshotSkill, "快照里有这条技能", snapshot.message);
    check(
      !!snapshotSkill && !("effectStatus" in snapshotSkill),
      "快照里没有第 5 类槽位（#1670 下线，客户端不再有 effectStatus 可读）",
      JSON.stringify(snapshotSkill && Object.keys(snapshotSkill).filter((key) => key.startsWith("effect"))),
    );
    check(
      !!snapshotSkill && snapshotSkill.effectAttack && snapshotSkill.effectAttack.resource === "effect/skill/1002",
      "快照里攻击槽位是完整记录（含 resource）",
      JSON.stringify(snapshotSkill && snapshotSkill.effectAttack),
    );
    check(
      !!snapshotSkill && snapshotSkill.effectAttack.offsets.length === 8,
      "快照里的 offsets 也是定长 8 项（客户端按定长取值）",
      JSON.stringify(snapshotSkill && snapshotSkill.effectAttack.offsets),
    );
    check(
      !!snapshotSkill && snapshotSkill.effectArea === null,
      "被解绑的区域槽位在快照里是 null（客户端按「没配」处理）",
      JSON.stringify(snapshotSkill && snapshotSkill.effectArea),
    );

    //#endregion

    //#region 七、存量迁移（停机改库 → 重启 → 幂等）

    group("七、存量迁移：旧 effect 搬进技能槽位，重启两次不重复生成");

    const beforeMigrate = await api("GET", "admin/skill-effects?page=1&size=100", { token: adminToken, zoneId: ADMIN_ZONE });
    const beforeCount = (beforeMigrate.data && beforeMigrate.data.total) || 0;

    await stopServer(server);
    server = null;
    // 造一条 #1656 之前的形态：只有 skills.effect 与三列挂点，槽位全空、迁移标记归 0。
    // 这是**测试自己的输入**（不是抄出厂表），模拟老库里运营配过特效的技能行。
    // 不碰 effect_status_id —— 首启时已被 #1670 删掉（第八段会专门把它加回来再走一遍）
    withDb(dbPath, (db) => {
      db.prepare(
        `UPDATE skills
            SET effect = ?, effect_on_self = 1, effect_offset_x = ?, effect_offset_y = ?, effect_scale = ?,
                effect_attack_id = 0, effect_skill_id = 0, effect_target_id = 0,
                effect_area_id = 0, effect_migrated = 0
          WHERE id = ?`,
      ).run("effect/status/9002@0", 12.5, -8, 1.25, SKILL_ID);
    });

    server = await startServer(dbPath);
    baseUrl = server.baseUrl;
    check(true, "重启完成（迁移在启动期跑完）");

    // 重启后令牌还是有效的（同一份 JWT_SECRET），不必重新注册
    const migratedSkill = await api("GET", `admin/skills?keyword=${SKILL_ID}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const migratedRow = ((migratedSkill.data && migratedSkill.data.list) || []).find((row) => row.id === SKILL_ID);
    check(!!migratedRow, "迁移后技能行还能读到", migratedSkill.message);
    check(
      !!migratedRow && migratedRow.effectSkill && migratedRow.effectSkill.resource === "effect/status/9002@0",
      "旧 effect 搬进了技能槽位（effect_on_self = 1 → skill，#1670 起 status 槽位已不存在）",
      JSON.stringify(migratedRow && migratedRow.effectSkill),
    );
    check(
      !!migratedRow && migratedRow.effectSkill.offsets.length === 8 && migratedRow.effectSkill.offsets[3].x === 12.5 && migratedRow.effectSkill.offsets[3].y === -8,
      "旧行的单组偏移铺满了 8 个方向（否则存量特效会整体漂移）",
      JSON.stringify(migratedRow && migratedRow.effectSkill.offsets),
    );
    check(
      !!migratedRow && migratedRow.effectSkill.scale === 1.25,
      "旧行的缩放跟着搬过去（不搬就是「迁移后特效突然变大」）",
      migratedRow && migratedRow.effectSkill.scale,
    );
    check(
      !!migratedRow && migratedRow.effectSkill.playMode === "once" && migratedRow.effectSkill.duration === 0,
      "迁移出来的记录是 once / duration = 0（与 #1652 的播放行为逐帧一致）",
      JSON.stringify(migratedRow && { p: migratedRow.effectSkill.playMode, d: migratedRow.effectSkill.duration }),
    );
    check(
      !!migratedRow && migratedRow.effectAttack === null && !("effectStatus" in migratedRow) && migratedRow.effectTarget === null && migratedRow.effectArea === null,
      "其余槽位没被迁移顺手填上，回执里也没有 effectStatus 字段",
      JSON.stringify(migratedRow && { a: migratedRow.effectAttack, t: migratedRow.effectTarget }),
    );

    // 表结构收口（#1670）：第 5 个槽位列必须已经不在表里 —— 留着的话配置快照（SELECT *）
    // 会一直带着一个没人读的旋钮，下一个人以为还能配
    withDb(dbPath, (db) => {
      const columns = db.prepare("PRAGMA table_info(skills)").all().map((row) => row.name);
      const effectColumns = columns.filter((name) => name.startsWith("effect"));
      check(
        !columns.includes("effect_status_id"),
        "启动后 skills 表里不再有 effect_status_id 列（#1670 下线）",
        effectColumns.join(","),
      );
      check(
        ["effect_attack_id", "effect_skill_id", "effect_target_id", "effect_area_id"].every((name) => columns.includes(name)),
        "四个槽位列一个不少",
        effectColumns.join(","),
      );
    });

    const afterMigrate = await api("GET", "admin/skill-effects?page=1&size=100", { token: adminToken, zoneId: ADMIN_ZONE });
    check(
      ((afterMigrate.data && afterMigrate.data.total) || 0) === beforeCount + 1,
      "特效记录数 +1（只多出迁移出来的这一条）",
      `${beforeCount} → ${(afterMigrate.data && afterMigrate.data.total) || 0}`,
    );

    // 再重启一次：effect_migrated 已置 1，不该再生成第二条
    await stopServer(server);
    server = null;
    server = await startServer(dbPath);
    baseUrl = server.baseUrl;
    const afterSecondBoot = await api("GET", "admin/skill-effects?page=1&size=100", { token: adminToken, zoneId: ADMIN_ZONE });
    check(
      ((afterSecondBoot.data && afterSecondBoot.data.total) || 0) === beforeCount + 1,
      "第二次重启不再重复生成（幂等键 effect_migrated 生效）",
      `${(afterSecondBoot.data && afterSecondBoot.data.total) || 0}`,
    );

    //#endregion

    //#region 八、旧「状态」槽位的存量迁移（#1670）

    group("八、旧 status 槽位下线：状态技能清槽位、其余搬进 skill、状态行已有的光不被覆盖");

    // 老库形态（这是**测试自己的输入**，模拟 #1656 ~ #1670 之间运营配过的行）：
    // - 三条技能都还挂着 `effect_status_id`（列已被首启删掉，这里 ALTER 加回来）
    // - 状态型技能：一条对应「状态行还没配光」，一条对应「状态行已经配了光」
    // - 普通技能：槽位里的资源要归位到 effect_skill_id
    const STATUS_WITH_FX = "9901";
    const STATUS_WITHOUT_FX = "9902";
    await stopServer(server);
    server = null;
    withDb(dbPath, (db) => {
      // 两条状态行：一条已经有身上的光（必须原样保留），一条还没有（要保底抄过去）
      const insertStatus = db.prepare(
        `INSERT INTO statuses (id, label, duration, effect, effect_hold_last, updated_at) VALUES (?, ?, 10, ?, ?, ?)`,
      );
      insertStatus.run(STATUS_WITH_FX, "已有身上的光", "effect/status/2004@0", 1, Date.now());
      insertStatus.run(STATUS_WITHOUT_FX, "还没配光", "", 0, Date.now());
      // 老库的第 5 个槽位列（#1670 已经删了它，加回来才走得到那条迁移）
      db.exec("ALTER TABLE skills ADD COLUMN effect_status_id INTEGER NOT NULL DEFAULT 0");
      const insertEffect = db.prepare(
        `INSERT INTO skill_effects (name, resource, category, play_mode, duration, layer, offsets, scale, note, updated_at)
         VALUES (?, ?, 'status', ?, 0, 'over', '[]', 1, ?, ?)`,
      );
      const staleOnce = Number(
        insertEffect.run("旧状态槽位特效", "effect/skill/1008", "once", "#1670 迁移测试", Date.now()).lastInsertRowid,
      );
      const staleLoop = Number(
        insertEffect.run("旧状态槽位特效（循环）", "effect/status/2004", "loop", "#1670 迁移测试", Date.now()).lastInsertRowid,
      );
      const stalePlain = Number(
        insertEffect.run("旧状态槽位特效（普通技能）", "effect/skill/1002", "once", "#1670 迁移测试", Date.now()).lastInsertRowid,
      );
      // 克隆两条技能再改行为：克隆要在改原行之前（否则连 behavior / status_id 一起抄过去）
      cloneSkill(db, SKILL_ID, PLAIN_SKILL_ID);
      cloneSkill(db, SKILL_ID, KEEP_STATUS_SKILL_ID);
      // 原行 → 状态型（状态行还没配光）
      db.prepare(
        `UPDATE skills SET behavior = 'status', category = '2', status_id = ?, effect_status_id = ?,
                effect_attack_id = 0, effect_skill_id = 0, effect_target_id = 0, effect_area_id = 0
          WHERE id = ?`,
      ).run(STATUS_WITHOUT_FX, staleOnce, SKILL_ID);
      // 克隆一 → 普通技能（槽位里的资源要搬到 skill 槽位）
      db.prepare(
        `UPDATE skills SET behavior = 'attack', category = '0', status_id = '', effect_status_id = ?,
                effect_attack_id = 0, effect_skill_id = 0, effect_target_id = 0, effect_area_id = 0
          WHERE id = ?`,
      ).run(stalePlain, PLAIN_SKILL_ID);
      // 克隆二 → 状态型（状态行已经有光，迁移不许覆盖）
      db.prepare(
        `UPDATE skills SET behavior = 'status', category = '2', status_id = ?, effect_status_id = ?,
                effect_attack_id = 0, effect_skill_id = 0, effect_target_id = 0, effect_area_id = 0
          WHERE id = ?`,
      ).run(STATUS_WITH_FX, staleLoop, KEEP_STATUS_SKILL_ID);
    });

    server = await startServer(dbPath);
    baseUrl = server.baseUrl;
    check(true, "重启完成（#1670 的槽位迁移在启动期跑完）");

    const afterStatusSlot = await api("GET", "admin/skills?page=1&size=100", { token: adminToken, zoneId: ADMIN_ZONE });
    const skillRows = (afterStatusSlot.data && afterStatusSlot.data.list) || [];
    const byId = new Map(skillRows.map((row) => [row.id, row]));
    const statusSkillRow = byId.get(SKILL_ID);
    const plainSkillRow = byId.get(PLAIN_SKILL_ID);
    const keepStatusSkillRow = byId.get(KEEP_STATUS_SKILL_ID);

    check(
      !!statusSkillRow && statusSkillRow.effectSkill === null && statusSkillRow.effectAttack === null
        && statusSkillRow.effectTarget === null && statusSkillRow.effectArea === null,
      "状态型技能：旧 status 槽位被清空，四个槽位都是空的（不搬到 skill 槽位）",
      JSON.stringify(statusSkillRow && { s: statusSkillRow.effectSkill, a: statusSkillRow.effectAttack }),
    );
    check(
      !!plainSkillRow && plainSkillRow.effectSkill && plainSkillRow.effectSkill.resource === "effect/skill/1002",
      "普通技能的旧 status 槽位搬进了 skill 槽位（贴施法者、同时刻播，行为不变）",
      JSON.stringify(plainSkillRow && plainSkillRow.effectSkill),
    );
    check(
      !!keepStatusSkillRow && keepStatusSkillRow.effectSkill === null,
      "另一条状态型技能同样只清槽位、不搬资源",
      JSON.stringify(keepStatusSkillRow && keepStatusSkillRow.effectSkill),
    );

    const statusList = await api("GET", "admin/statuses?page=1&size=100", { token: adminToken, zoneId: ADMIN_ZONE });
    const statusById = new Map(((statusList.data && statusList.data.list) || []).map((row) => [row.id, row]));
    const filledStatus = statusById.get(STATUS_WITHOUT_FX);
    check(
      !!filledStatus && filledStatus.effect === "effect/skill/1008",
      "状态行没配光时，槽位里的资源被抄进 statuses.effect（不会「迁移后变成没光」）",
      JSON.stringify(filledStatus && filledStatus.effect),
    );
    check(
      !!filledStatus && filledStatus.effectHoldLast === true,
      "抄过去的特效按原记录的播放形态决定停不停尾帧（once → 停在尾帧）",
      JSON.stringify(filledStatus && filledStatus.effectHoldLast),
    );
    const untouchedStatus = statusById.get(STATUS_WITH_FX);
    check(
      !!untouchedStatus && untouchedStatus.effect === "effect/status/2004@0" && untouchedStatus.effectHoldLast === true,
      "状态行本来就有光的不被覆盖（运营自己配的那份优先）",
      JSON.stringify(untouchedStatus && { e: untouchedStatus.effect, h: untouchedStatus.effectHoldLast }),
    );

    const effectListAfter = await api("GET", "admin/skill-effects?page=1&size=100", { token: adminToken, zoneId: ADMIN_ZONE });
    const effectRowsAfter = (effectListAfter.data && effectListAfter.data.list) || [];
    check(
      effectRowsAfter.every((row) => row.category !== "status"),
      "库里不再有任何 status 类特效记录（存量行一律归位到 skill）",
      effectRowsAfter.filter((row) => row.category === "status").map((row) => row.id).join(","),
    );
    check(
      effectRowsAfter.some((row) => row.resource === "effect/status/2004" && row.category === "skill"),
      "被迁移的那几条旧记录现在读出来是 skill 类",
      effectRowsAfter.filter((row) => row.resource === "effect/status/2004").map((row) => row.category).join(","),
    );

    withDb(dbPath, (db) => {
      const columns = db.prepare("PRAGMA table_info(skills)").all().map((row) => row.name);
      check(
        !columns.includes("effect_status_id"),
        "迁移跑完又把列删掉了（下次启动是 no-op）",
        columns.filter((name) => name.startsWith("effect")).join(","),
      );
    });

    //#endregion
  } finally {
    await stopServer(server);
    fs.rmSync(dbDir, { recursive: true, force: true });
  }

  finish("技能特效库 e2e 全绿");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
