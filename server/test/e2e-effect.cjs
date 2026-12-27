#!/usr/bin/env node
/**
 * 技能特效库专项 e2e（server/test/e2e-effect.cjs，issue #1656）
 *
 * 盯的不变量（改技能特效 / 技能槽位 / 迁移逻辑时必须全绿）：
 *
 * 一、**默认值**：只给 名称 / 资源 就能建行 —— playMode = once、duration = 0（跟施法动作）、
 *    layer = over（#1736 起手选）、offsets 回读定长 8 项全 0、scale = 1
 * 二、**8 方向偏移往返**：只传改动过的那几个方向，读回来是定长 8 项且位置不错位
 *    —— 存 `[]` 的约定与「补定长」的约定必须同时成立，否则客户端整体错位
 * 三、**校验**：类别 / 资源 / 偏移 / 时长 / 缩放越界一律 400，且**每次都不改库**
 * 四、**一个伴随特效**（#1742）：任意记录都能挂上；引用不存在的 id → 400；
 *    旧的四个 effect*Id 字段是未知字段（白名单静默剔除，不改现值）
 * 五、**引用了就删不掉**：被技能引用 → 409（50155）且消息里带技能 id；解绑后能删
 * 六、**快照展开**：`GET /game-config` 的 skills 段把 `effect` 展开成完整记录
 *    （客户端 EffectManager 直接读它，不用二次查表）
 * 七、**旧版单特效下线 + 四槽位合并**（#1680 / #1742）：停机把六列与四个槽位列 ALTER 加回来、
 *    配上一个值 → 重启后全部删列、`effect_id` 一律清空（不搬运）；回执里没有旧字段，
 *    PATCH 旧字段被白名单静默剔除。
 *    另含 #1670 的收口：启动后 `skills` 不再有 `effect_status_id` 列，
 *    状态行自己的特效不被覆盖
 * 九、**列表分页契约**（#1693）：`size=100` 合法、`size=200` 整页 400（`data` 为 null）、
 *    `page=2&size=1` 能翻页 —— 管理端「特效库读取失败」正是栽在把 size 写成 200
 *
 * 走的是 `dist/`，前置是 `npm run build`。用法：npm run test:e2e:effect
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");

//#region 断言小工具（与 e2e-status-effect 同款口径）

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
      JWT_SECRET: "e2e-effect-secret",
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
let SKILL_ID = "";
/** 第八段用的两条克隆技能（原行改成状态型，这两种行为要分开验） */
const PLAIN_SKILL_ID = randomUUID();
const KEEP_STATUS_SKILL_ID = randomUUID();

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
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "olua-effect-"));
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

    group("一、建记录：只给名称 / 资源，其余取默认（记录上没有类别，#1736）");

    const created = await api("POST", "admin/effects", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "落点圈", resource: "effect/skill/1102" },
    });
    check(created.code === 0, "新建区域类特效成功", `${created.status}/${created.message}`);
    const areaId = created.data && created.data.id;
    check(typeof areaId === "string" && /^[0-9a-f-]{36}$/.test(areaId), "返回服务端分配的 UUID", JSON.stringify(areaId));
    check(
      created.data && created.data.playMode === "once" && created.data.duration === 0,
      "默认 playMode = once / duration = 0（跟施法动作）",
      JSON.stringify(created.data && { playMode: created.data.playMode, duration: created.data.duration }),
    );
    check(
      created.data && created.data.layer === "over",
      "新建默认层级 over（#1736 之前「区域」类给 under，现在一律手选）",
      created.data && created.data.layer,
    );
    check(
      created.data && Array.isArray(created.data.offsets) && created.data.offsets.length === 8,
      "offsets 回读定长 8 项（落库是 []，读侧补定长）",
      created.data && JSON.stringify(created.data.offsets),
    );
    check(created.data && created.data.scale === 1, "默认缩放 1", created.data && created.data.scale);
    check(
      created.data && created.data.action === "",
      "默认动作分组为空 = 整包（#1726：存量行行为不变）",
      created.data && JSON.stringify(created.data.action),
    );

    // 再建一条，给下面「任何槽位都能引它」那段用（#1736：记录不再有类别）
    const attackEffect = await api("POST", "admin/effects", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "挥砍光", resource: "effect/skill/1002" },
    });
    const attackEffectId = attackEffect.data && attackEffect.data.id;
    check(attackEffect.code === 0 && typeof attackEffectId === "string" && /^[0-9a-f-]{36}$/.test(attackEffectId), "再建一条特效成功", attackEffect.message);
    check(
      attackEffect.data && attackEffect.data.layer === "over",
      "默认层级同样是 over",
      attackEffect.data && attackEffect.data.layer,
    );

    //#endregion

    //#region 二、8 方向偏移往返

    group("二、8 方向偏移：只传改过的方向，读回来定长 8 项且不错位");

    const saved = await api("PATCH", `admin/effects/${areaId}`, {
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

    const reread = await api("GET", `admin/effects?keyword=${encodeURIComponent("落点圈")}`, {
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

    //#region 二·五、动作分组（#1726）
    //
    // 多动作图集（`2004/casting/*` + `2004/loop/*`）整包播会串帧，所以记录上要能指定只播哪一组。
    // 这一段的三个守点对应三种「配错了不会报错、只会演错」的写法：空串（= 整包）、带斜杠、超长。

    group("二·五、动作分组：填了就只播那一组，清成空串回到整包");

    const withAction = await api("PATCH", `admin/effects/${areaId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { action: "  loop  " },
    });
    check(
      withAction.code === 0 && withAction.data && withAction.data.action === "loop",
      "动作分组落库（首尾空白被去掉）",
      JSON.stringify({ code: withAction.code, action: withAction.data && withAction.data.action }),
    );

    const clearedAction = await api("PATCH", `admin/effects/${areaId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { action: "" },
    });
    check(
      clearedAction.code === 0 && clearedAction.data && clearedAction.data.action === "",
      "空串是「清回整包」，不是「不改」（否则整包永远回不去）",
      JSON.stringify({ code: clearedAction.code, action: clearedAction.data && clearedAction.data.action }),
    );

    const slashAction = await api("PATCH", `admin/effects/${areaId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { action: "2004/casting" },
    });
    check(slashAction.status === 400, "动作分组带斜杠 → 400（会命中多级路径）", `${slashAction.status}`);

    const longAction = await api("PATCH", `admin/effects/${areaId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { action: "a".repeat(41) },
    });
    check(longAction.status === 400, "动作分组超过 40 字 → 400", `${longAction.status}`);

    //#endregion

    //#endregion

    //#region 三、校验（一律 400 且不改库）

    group("三、校验：越界 / 非法一律 400，且不动库");

    // #1736 从记录上删掉了 category：旧客户端 / 旧脚本再传这个键不会报错（DTO 白名单
    // 丢掉未知字段），但回执里不能再有它 —— 断言「没有」比断言「有默认值」更诚实
    const legacyCategory = await api("POST", "admin/effects", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "旧客户端载荷", resource: "effect/skill/1102", category: "area" },
    });
    check(
      legacyCategory.code === 0,
      "带 category 的旧载荷仍能建（未知字段被白名单忽略，不该 400）",
      `${legacyCategory.status}/${legacyCategory.message}`,
    );
    check(
      legacyCategory.data && !("category" in legacyCategory.data),
      "回执里不再有 category（#1736 已从记录上删掉）",
      JSON.stringify(legacyCategory.data && Object.keys(legacyCategory.data)),
    );

    const badResource = await api("POST", "admin/effects", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "坏资源", resource: "skill/1001" },
    });
    check(badResource.status === 400, "资源不在 effect/ 下 → 400（服务端放宽到 effect/ 但不放开整个 resources）", `${badResource.status}`);

    const tooManyOffsets = await api("PATCH", `admin/effects/${areaId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { offsets: Array.from({ length: 9 }, () => ({ x: 0, y: 0 })) },
    });
    check(tooManyOffsets.status === 400, "offsets 超过 8 项 → 400", `${tooManyOffsets.status}`);

    const farOffset = await api("PATCH", `admin/effects/${areaId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { offsets: [{ x: 2001, y: 0 }] },
    });
    check(farOffset.status === 400, "单项偏移超过 ±2000 → 400", `${farOffset.status}`);

    const tooLong = await api("PATCH", `admin/effects/${areaId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { duration: 3601 },
    });
    check(tooLong.status === 400, "duration 超过 3600 → 400", `${tooLong.status}`);

    const zeroScale = await api("PATCH", `admin/effects/${areaId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { scale: 0 },
    });
    check(zeroScale.status === 400, "scale = 0 → 400（缩成 0 等于隐形）", `${zeroScale.status}`);

    const missing = await api("PATCH", "admin/effects/999999", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "不存在" },
    });
    check(missing.status === 404 && missing.code === 50154, "改不存在的记录 → 404 / 50154", `${missing.status}/${missing.code}`);

    const afterRejects = await api("GET", `admin/effects?keyword=${encodeURIComponent("落点圈")}`, {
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

    //#region 四、动作伴随特效（#1742：四槽位合并成一列）

    group("四、动作伴随特效：任意记录都能挂，引用不存在要挡住");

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
    SKILL_ID = String((skillCreated.data && skillCreated.data.id) || "");
    check(/^[0-9a-f-]{36}$/.test(SKILL_ID), "新建技能 id 由服务端分配为 UUID", SKILL_ID);
    const createdEffectKeys = Object.keys(skillCreated.data || {}).filter((key) => key.startsWith("effect"));
    check(
      !!skillCreated.data && skillCreated.data.effect === null && createdEffectKeys.join(",") === "effect",
      "新建技能的动作伴随特效是 null，且回执里只有一个 effect 字段（四个槽位字段不再存在）",
      JSON.stringify(createdEffectKeys),
    );

    // #1742 之前这里是四个槽位（attack / skill / target / area 各一列）；合并后只剩一个，
    // 同一条记录既能当「攻击时亮一下」也能当「施法时亮一下」—— 没有类别 / 槽位可比对
    const bound = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectId: areaId },
    });
    check(bound.code === 0, "任意记录都能挂成动作伴随特效（不再比对类别）", `${bound.status}/${bound.message}`);
    check(
      !!bound.data && !!bound.data.effect && bound.data.effect.id === areaId
        && bound.data.effect.resource === "effect/skill/1102",
      "绑定后回执把 id 展开成整条记录（客户端不用二次查表）",
      JSON.stringify(bound.data && bound.data.effect),
    );
    check(
      !!bound.data && Array.isArray(bound.data.effect.offsets) && bound.data.effect.offsets.length === 8,
      "展开出来的 offsets 也是定长 8 项（客户端按定长取值）",
      JSON.stringify(bound.data && bound.data.effect && bound.data.effect.offsets),
    );

    const ghost = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectId: 999999 },
    });
    check(ghost.status === 400 && ghost.message.includes("999999"), "引用不存在的特效 → 400 且带 id", `${ghost.status}/${ghost.message}`);

    // 旧字段名（effectAttackId …）现在是**未知字段**：DTO 白名单静默剔除，落不了库也不改现值。
    // 断言写「回执里还是原来那条」，而不是「回 400」—— whitelist 没开 forbidNonWhitelisted
    const legacyBind = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectAttackId: attackEffectId, effectSkillId: attackEffectId },
    });
    check(
      legacyBind.status === 200 && !!legacyBind.data && !!legacyBind.data.effect
        && legacyBind.data.effect.id === areaId,
      "旧的四个 effect*Id 字段被白名单静默剔除（回执里仍是已绑的那条）",
      JSON.stringify(legacyBind.data && legacyBind.data.effect && legacyBind.data.effect.id),
    );

    const refList = await api("GET", `admin/effects?keyword=${encodeURIComponent("落点圈")}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    const refRow = ((refList.data && refList.data.list) || []).find((row) => row.id === areaId);
    check(!!refRow && refRow.refCount === 1, "列表的 refCount 变成 1", refRow && refRow.refCount);

    //#endregion

    //#region 五、引用保护

    group("五、引用了就删不掉，解绑后能删");

    const inUse = await api("DELETE", `admin/effects/${areaId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(inUse.status === 409 && inUse.code === 50155, "被技能引用 → 409 / 50155", `${inUse.status}/${inUse.code}`);
    check(inUse.message.includes(SKILL_ID), "消息里列出引用它的技能 id（运营知道去哪儿解绑）", inUse.message);

    const unbind = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectId: "" },
    });
    check(unbind.code === 0 && !!unbind.data && unbind.data.effect === null, "effectId 传空串 = 取消引用（只播动作）", unbind.message);

    const removed = await api("DELETE", `admin/effects/${areaId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(removed.code === 0 && removed.data && removed.data.deleted === true, "解绑后能删", `${removed.status}/${removed.message}`);

    const gone = await api("GET", `admin/effects?keyword=${encodeURIComponent("落点圈")}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    check(((gone.data && gone.data.list) || []).every((row) => row.id !== areaId), "删掉后列表里没有它", gone.message);

    //#endregion

    //#region 六、快照展开

    group("六、快照：客户端读到的 skills 段带展开后的动作伴随特效");

    const rebind = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectId: attackEffectId },
    });
    check(rebind.code === 0 && !!rebind.data && !!rebind.data.effect, "重新绑一条给快照段用", rebind.message);

    const snapshot = await api("GET", "game-config", { token: playerToken });
    check(snapshot.code === 0, "玩家能拉到配置快照", `${snapshot.status}/${snapshot.message}`);
    const snapshotSkill = ((snapshot.data && snapshot.data.skills) || []).find((row) => row.id === SKILL_ID);
    check(!!snapshotSkill, "快照里有这条技能", snapshot.message);
    const snapshotEffectKeys = Object.keys(snapshotSkill || {}).filter((key) => key.startsWith("effect"));
    check(
      snapshotEffectKeys.join(",") === "effect",
      "快照里只有一个 effect 键（effectStatus / 四个槽位都不再下发）",
      JSON.stringify(snapshotEffectKeys),
    );
    check(
      !!snapshotSkill && !!snapshotSkill.effect && snapshotSkill.effect.resource === "effect/skill/1002",
      "快照里的动作伴随特效是完整记录（含 resource）",
      JSON.stringify(snapshotSkill && snapshotSkill.effect),
    );
    check(
      !!snapshotSkill && !!snapshotSkill.effect && snapshotSkill.effect.offsets.length === 8,
      "快照里的 offsets 也是定长 8 项（客户端按定长取值）",
      JSON.stringify(snapshotSkill && snapshotSkill.effect && snapshotSkill.effect.offsets),
    );

    //#endregion

    //#region 七、旧版单特效下线 + 四槽位合并（#1680 / #1742）

    group("七、启动迁移：旧单特效六列与四槽位列被删，伴随特效一律清空");

    // 造一条 #1680 之前的库形态（**测试自己的输入**，不是抄出厂表）：六列在首启已被删，
    // 这里 ALTER 加回来；再把 #1742 删掉的四个槽位列也加回来并配上一个值，
    // 同时把 effect_id 也设成一个值 —— 用户口径是「四槽位一律清空、人工重配」，
    // 所以重启后 effect_id 必须回到 0（不是「保留其中一个槽位」）。
    await stopServer(server);
    server = null;
    withDb(dbPath, (db) => {
      const columns = new Set(db.prepare("PRAGMA table_info(skills)").all().map((row) => row.name));
      const legacy = [
        ["effect", "TEXT NOT NULL DEFAULT ''"],
        ["effect_on_self", "INTEGER NOT NULL DEFAULT 0"],
        ["effect_offset_x", "REAL NOT NULL DEFAULT 0"],
        ["effect_offset_y", "REAL NOT NULL DEFAULT 0"],
        ["effect_scale", "REAL NOT NULL DEFAULT 1"],
        ["effect_migrated", "INTEGER NOT NULL DEFAULT 0"],
        ["effect_attack_id", "INTEGER NOT NULL DEFAULT 0"],
        ["effect_skill_id", "INTEGER NOT NULL DEFAULT 0"],
        ["effect_target_id", "INTEGER NOT NULL DEFAULT 0"],
        ["effect_area_id", "INTEGER NOT NULL DEFAULT 0"],
      ];
      for (const [name, ddl] of legacy) {
        if (!columns.has(name)) db.exec(`ALTER TABLE skills ADD COLUMN ${name} ${ddl}`);
      }
      db.prepare(
        `UPDATE skills
            SET effect = ?, effect_on_self = 1, effect_offset_x = 12.5, effect_offset_y = -8,
                effect_scale = 1.25, effect_migrated = 0,
                effect_attack_id = ?, effect_skill_id = ?, effect_target_id = ?, effect_area_id = ?,
                effect_id = ?
          WHERE id = ?`,
      ).run(
        "effect/status/9002@0",
        areaId,
        areaId,
        areaId,
        areaId,
        areaId,
        SKILL_ID,
      );
    });

    server = await startServer(dbPath);
    baseUrl = server.baseUrl;
    check(true, "重启完成（删列 / 合并迁移在启动期跑完）");

    // 表结构收口（#1680 + #1670 + #1742）：旧单特效六列、第 5 个槽位列、四个旧槽位列都不该在表里
    withDb(dbPath, (db) => {
      const columns = db.prepare("PRAGMA table_info(skills)").all().map((row) => row.name);
      const leftover = [
        "effect", "effect_on_self", "effect_offset_x", "effect_offset_y", "effect_scale", "effect_migrated",
        "effect_status_id",
        "effect_attack_id", "effect_skill_id", "effect_target_id", "effect_area_id",
      ].filter((name) => columns.includes(name));
      check(leftover.length === 0, "启动后 skills 表里不再有旧单特效 / 旧槽位的任何一列", leftover.join(",") || "（无残留）");
      check(columns.includes("effect_id"), "只留下 effect_id 这一列（#1742）", columns.filter((name) => name.startsWith("effect")).join(","));

      const row = db.prepare("SELECT effect_id FROM skills WHERE id = ?").get(SKILL_ID);
      check(!!row && (row.effect_id === "" || row.effect_id === 0), "四个旧槽位的值一律清空（不搬运最新/任意一个）", JSON.stringify(row));
    });

    const afterDrop = await api("GET", `admin/skills?keyword=${SKILL_ID}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const droppedRow = ((afterDrop.data && afterDrop.data.list) || []).find((row) => row.id === SKILL_ID);
    // 注意别把新的 `effect` 当旧字段：这里是「旧版单特效 / 旧四槽位」的键名清单
    const legacyKeys = Object.keys(droppedRow || {}).filter((key) =>
      ["effectOnSelf", "effectOffsetX", "effectOffsetY", "effectScale",
        "effectAttack", "effectSkill", "effectTarget", "effectArea"].includes(key),
    );
    check(
      !!droppedRow && legacyKeys.length === 0,
      "技能回执里不再有旧特效 / 旧槽位字段（DTO 已删，客户端拿不到）",
      legacyKeys.join(",") || "（无残留）",
    );
    check(
      !!droppedRow && droppedRow.effect === null,
      "旧 effect 与旧四槽位都不再搬进伴随特效（#1742：存量一律清空、人工重配）",
      JSON.stringify(droppedRow && droppedRow.effect),
    );

    // 旧字段现在只是**未知字段**：DTO 的 whitelist 静默剔除 —— 落不了库，也不影响同一请求里的其它字段
    const patchLegacy = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        label: "旧特效下线后的技能",
        effect: "effect/skill/1002",
        effectOnSelf: true,
        effectOffsetX: 30,
        effectAttackId: attackEffectId,
      },
    });
    check(
      patchLegacy.status === 200 && !!patchLegacy.data && patchLegacy.data.label === "旧特效下线后的技能",
      "PATCH 仍能改别的字段（旧字段被白名单静默剔除，不报 500）",
      `${patchLegacy.status} ${patchLegacy.message}`,
    );
    check(
      !!patchLegacy.data && patchLegacy.data.effect === null
        && !("effectOnSelf" in patchLegacy.data) && !("effectAttack" in patchLegacy.data),
      "PATCH 回执里旧的 effect 是字符串也写不进去（伴随特效仍是 null）",
      JSON.stringify({ effect: patchLegacy.data && patchLegacy.data.effect, keys: Object.keys(patchLegacy.data || {}).filter((key) => key.startsWith("effect")) }),
    );

    //#endregion

    //#region 八、旧「状态」槽位的存量迁移（#1670）

    group("八、旧 status 槽位下线：状态型技能清槽位、普通技能也不再回填（#1742 清空口径）");

    // 老库形态（这是**测试自己的输入**，模拟 #1656 ~ #1670 之间运营配过的行）：
    // - 三条技能都还挂着 `effect_status_id`（列已被首启删掉，这里 ALTER 加回来）
    // - 状态型技能：一条对应「状态行还没配光」，一条对应「状态行已经配了光」
    // - 普通技能：旧 status 槽位**不再**搬进伴随特效（#1742 用户口径：一律清空）
    const STATUS_WITH_FX = randomUUID();
    const STATUS_WITHOUT_FX = randomUUID();
    await stopServer(server);
    server = null;
    withDb(dbPath, (db) => {
      // 「已经有光」的状态行要指向一条真实记录（#1685 之后状态只存 `effect_id`），先造这一条。
      // 它是**运营自己配的那份**，迁移不许覆盖
      const ownEffect = randomUUID();
      db.prepare(
        `INSERT INTO effects (id, name, resource, play_mode, duration, layer, offsets, scale, note, updated_at)
         VALUES (?, ?, ?, 'loop', 0, 'over', '[]', 1, ?, ?)`,
      ).run(ownEffect, "运营自己配的光", "effect/status/2005@0", "#1670 迁移测试", Date.now());
      // 两条状态行：一条已经有身上的光（必须原样保留），一条还没有（要保底补上）
      const insertStatus = db.prepare(
        `INSERT INTO statuses (id, label, duration, effect_id, updated_at) VALUES (?, ?, 10, ?, ?)`,
      );
      insertStatus.run(STATUS_WITH_FX, "已有身上的光", ownEffect, Date.now());
      insertStatus.run(STATUS_WITHOUT_FX, "还没配光", "", Date.now());
      // 老库的第 5 个槽位列（#1670 已经删了它，加回来才走得到那条迁移）
      db.exec("ALTER TABLE skills ADD COLUMN effect_status_id TEXT NOT NULL DEFAULT ''");
      const insertEffect = db.prepare(
        `INSERT INTO effects (id, name, resource, play_mode, duration, layer, offsets, scale, note, updated_at)
         VALUES (?, ?, ?, ?, 0, 'over', '[]', 1, ?, ?)`,
      );
      const staleOnce = randomUUID();
      insertEffect.run(staleOnce, "旧状态槽位特效", "effect/skill/1008", "once", "#1670 迁移测试", Date.now());
      const staleLoop = randomUUID();
      insertEffect.run(staleLoop, "旧状态槽位特效（循环）", "effect/status/2004", "loop", "#1670 迁移测试", Date.now());
      const stalePlain = randomUUID();
      insertEffect.run(stalePlain, "旧状态槽位特效（普通技能）", "effect/skill/1002", "once", "#1670 迁移测试", Date.now());
      // 克隆两条技能再改行为：克隆要在改原行之前（否则连 behavior / status_id 一起抄过去）
      cloneSkill(db, SKILL_ID, PLAIN_SKILL_ID);
      cloneSkill(db, SKILL_ID, KEEP_STATUS_SKILL_ID);
      // 原行 → 状态型（状态行还没配光）
      db.prepare(
        `UPDATE skills SET behavior = 'status', category = '2', status_id = ?, effect_status_id = ?,
                effect_id = 0
          WHERE id = ?`,
      ).run(STATUS_WITHOUT_FX, staleOnce, SKILL_ID);
      // 克隆一 → 普通技能（#1742：旧 status 槽位不再搬进伴随特效）
      db.prepare(
        `UPDATE skills SET behavior = 'attack', category = '0', status_id = '', effect_status_id = ?,
                effect_id = 0
          WHERE id = ?`,
      ).run(stalePlain, PLAIN_SKILL_ID);
      // 克隆二 → 状态型（状态行已经有光，迁移不许覆盖）
      db.prepare(
        `UPDATE skills SET behavior = 'status', category = '2', status_id = ?, effect_status_id = ?,
                effect_id = 0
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
      !!statusSkillRow && statusSkillRow.effect === null,
      "状态型技能：旧 status 槽位被清空，伴随特效仍是空",
      JSON.stringify(statusSkillRow && statusSkillRow.effect),
    );
    check(
      !!plainSkillRow && plainSkillRow.effect === null,
      "普通技能的旧 status 槽位也不再搬进伴随特效（#1742：存量一律清空）",
      JSON.stringify(plainSkillRow && plainSkillRow.effect),
    );
    check(
      !!keepStatusSkillRow && keepStatusSkillRow.effect === null,
      "另一条状态型技能同样只清槽位、不搬资源",
      JSON.stringify(keepStatusSkillRow && keepStatusSkillRow.effect),
    );

    const statusList = await api("GET", "admin/statuses?page=1&size=100", { token: adminToken, zoneId: ADMIN_ZONE });
    const statusById = new Map(((statusList.data && statusList.data.list) || []).map((row) => [row.id, row]));
    const filledStatus = statusById.get(STATUS_WITHOUT_FX);
    check(
      !!filledStatus && !!filledStatus.effect && filledStatus.effect.resource === "effect/skill/1008",
      "状态行没配光时，槽位那条记录被关联到 statuses.effect_id（不会「迁移后变成没光」）",
      JSON.stringify(filledStatus && filledStatus.effect),
    );
    check(
      !!filledStatus && !!filledStatus.effect && filledStatus.effect.playMode === "once",
      "关联的就是同一份记录，播放形态不改（once → 客户端按停尾帧演）",
      JSON.stringify(filledStatus && filledStatus.effect && filledStatus.effect.playMode),
    );
    const untouchedStatus = statusById.get(STATUS_WITH_FX);
    check(
      !!untouchedStatus && !!untouchedStatus.effect && untouchedStatus.effect.resource === "effect/status/2005@0",
      "状态行本来就有光的不被覆盖（运营自己配的那份优先）",
      JSON.stringify(untouchedStatus && untouchedStatus.effect),
    );

    const effectListAfter = await api("GET", "admin/effects?page=1&size=100", { token: adminToken, zoneId: ADMIN_ZONE });
    const effectRowsAfter = (effectListAfter.data && effectListAfter.data.list) || [];
    check(
      effectRowsAfter.some((row) => row.resource === "effect/status/2004"),
      "被迁移的旧状态槽位记录仍在库里（资源不变；记录没有类别可断言了）",
      effectRowsAfter.map((row) => row.resource).join(","),
    );
    check(
      effectRowsAfter.every((row) => !("category" in row)),
      "列表回执的每条记录都不再有 category（#1736 下线）",
      JSON.stringify(effectRowsAfter.map((row) => Object.keys(row))),
    );

    withDb(dbPath, (db) => {
      const columns = db.prepare("PRAGMA table_info(skills)").all().map((row) => row.name);
      check(
        !columns.includes("effect_status_id"),
        "迁移跑完又把列删掉了（下次启动是 no-op）",
        columns.filter((name) => name.startsWith("effect")).join(","),
      );
      const effectColumns = db.prepare("PRAGMA table_info(effects)").all().map((row) => row.name);
      check(
        !effectColumns.includes("category"),
        "effects 的 category 列已被启动期删掉（#1736）",
        effectColumns.join(","),
      );
    });

    //#endregion

    //#region 九、列表分页契约（#1693）

    group("九、列表分页契约：size 上限 100，写大了是整页 400");

    const fullPage = await api("GET", "admin/effects?page=1&size=100", { token: adminToken, zoneId: ADMIN_ZONE });
    check(
      fullPage.status === 200 && fullPage.code === 0,
      "size=100 是合法上限（管理端特效库正是按它拉）",
      `${fullPage.status}/${fullPage.message}`,
    );
    check(
      !!fullPage.data && Array.isArray(fullPage.data.list) && fullPage.data.size === 100,
      "回执带 size=100 与 list（前端翻页判据读这两个）",
      JSON.stringify(fullPage.data && { size: fullPage.data.size, len: fullPage.data.list && fullPage.data.list.length }),
    );

    const overPage = await api("GET", "admin/effects?page=1&size=200", { token: adminToken, zoneId: ADMIN_ZONE });
    check(
      overPage.status === 400,
      "size=200 一律 400（前端写大 = 整页读不到，页面只能报「特效库读取失败」）",
      `${overPage.status}/${overPage.message}`,
    );
    check(overPage.data === null, "越界时 data 为 null —— 不是「少给几条」，是整页失败", JSON.stringify(overPage.data));

    const secondPage = await api("GET", "admin/effects?page=2&size=1", { token: adminToken, zoneId: ADMIN_ZONE });
    check(
      secondPage.status === 200 && !!secondPage.data && Array.isArray(secondPage.data.list) && secondPage.data.list.length <= 1,
      "page=2&size=1 能翻页（加载器拼全量依赖它）",
      `${secondPage.status}/${JSON.stringify(secondPage.data && secondPage.data.list && secondPage.data.list.length)}`,
    );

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
