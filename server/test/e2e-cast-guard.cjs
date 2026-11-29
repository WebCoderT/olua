#!/usr/bin/env node
/**
 * 服务端 e2e：出手判定链（#813 / docs/37 A1~A3）
 *
 * 这一套专盯「改了包的客户端能做什么」，逐道闸造一次：
 *
 * - **dead**：角色血量 0（库里落账值）→ 出手被拒，目标血量不变
 * - **cross_map**：在自己服务端记下的图（`data.mapAt`）之外出手 → 被拒；同区不同图也算跨图
 * - **cooldown**：同一技能连发 → 第二次被拒并带 `remainMs`（有效冷却 = cooldown ÷ speedRate）
 * - **mp**：蓝不够（这里把技能蓝耗临时调到 999）→ 被拒，且**不扣血、不记冷却**
 * - **rate**：令牌桶耗尽（容量 3）→ 第 4 发被拒；**重新进图不清桶**（A2：换图刷桶堵死）
 * - **range**（#1030）：同图隔 2000px 出手 → `enforce` 档被拒、`log` 档放行、`off` 档不判；
 *   贴到靶子身上放行；`skills.distance = 0`（不限距离）不走这道闸
 *
 * 一条重要口径：**被拒的出手一份副作用都不该留** —— 不扣血、不扣蓝、不记冷却、不扣令牌。
 * 所以每条拒绝用例都顺带比一次目标血量，并且用「拒完之后立刻能正常打」验证没留冷却。
 *
 * 用临时文件库（要直接改角色的 hp 落账值造死亡态），跑 `dist/`，前置 `npm run build`。
 * 用法：npm run test:e2e:cast-guard
 */
const { spawn } = require("node:child_process");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { placeRolesAt } = require("./lib/place-role.cjs");
const WebSocket = require("ws");
const { paceCast } = require("./lib/cast-pace.cjs");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");

const ADMIN_CODE = "cast-guard-admin";
/**
 * 这一套在**图 3（雪域高原）**上跑：#1084 后出厂快照不再给图 3 配刷怪区，
 * 准备段起服后播种靶子 —— 一只 60 级 boss（27 万血）当血牛（连打二十几发也打不死，
 * 靶子不会在中途变成 `target_dead`），五只 1 级赤焰斗鸡（65 血）当「打得动」的脆皮。
 * 跨图用例的陪跑图是图 1（卧龙城）。
 */
const TEST_MAP = "3";
const OTHER_MAP = "1";
/**
 * 距离闸用例期间用的落账血量（#1030）
 *
 * 那几步会把角色贴到怪身上（验「同技能同目标、只是距离合法时必须放行」），怪会还手。
 * 血量垫高才不会在中途变成 `dead` —— 那会让后面的用例全部撞在存活闸上，测的就不是距离了。
 * （死亡态是用 `setRoleHp(dbPath, roleId, 0)` 直接改库造的，不靠这个常量。）
 */
const RANGE_TEST_HP = 5000;

//#region 断言小工具

const failures = [];
let passed = 0;
let failed = 0;

function check(ok, label, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`  [OK] ${label}${detail ? " —— " + detail : ""}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`  [!!] ${label}${detail ? " —— " + detail : ""}`);
  }
}

const checkEqual = (actual, expected, label) => check(actual === expected, `${label}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`);

function group(label) {
  console.log(`\n▶ ${label}`);
}

//#endregion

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const waitFor = async (label, predicate, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await predicate();
    if (last) return last;
    await sleep(20);
  }
  check(false, `${label}（等待超时）`);
  return last;
};

/** 直接改库里的 hp 落账值（造死亡态 / 还原；服务端读角色时不缓存，改完立刻生效） */
function setRoleHp(dbPath, roleId, hp) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(dbPath);
  db.prepare("UPDATE roles SET data = json_set(data, '$.hp', ?) WHERE id = ?").run(hp, roleId);
  db.close();
}

/**
 * 读 `runtime_params` 某一列的原文（#1030）
 *
 * 这一行的写入是**整行 UPDATE**：改一组参数时漏写别的列，那一列就会被静默清成 `{}`。
 * 原文比对是这条纪律唯一靠谱的断言方式（比字段值更严，也比看接口回读更早发现问题）。
 */
function runtimeColumn(dbPath, column) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(dbPath);
  const row = db.prepare(`SELECT ${column} AS v FROM runtime_params WHERE id = 1`).get();
  db.close();
  return row ? String(row.v) : null;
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
      JWT_SECRET: "e2e-cast-guard-secret",
      JWT_EXPIRES_IN: "1h",
      LOG_REQUESTS: "false",
      ADMIN_REGISTER_CODE: ADMIN_CODE,
      WORLD_RESPAWN_MS: "5000",
      // 怪物 AI 不打人：这一套只看「玩家的出手」，被怪打死会把死亡用例搞脏
      MONSTER_AI_TICK_MS: "1000",
      // 配置重装在管理端写后是进程内即时、但按拆进程形态也留了周期兜底 —— e2e 把间隔压到
      // 300ms，让「改冷却 → 下一发放按新值判」不依赖 10s 的出厂周期
      REALTIME_CONFIG_REFRESH_MS: "300",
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

/** 管理端请求所在的区（#960）：一个 e2e 进程只在一个区里干活，管理端请求统一带它 */
const ADMIN_ZONE = 1;

async function api(baseUrl, method, route, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  // 管理端单区上下文（#960）：控制台前端在请求拦截器里统一带 X-Zone-Id，测试里对等模拟
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}/api/${route}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** 一条会话化 WS 连接（cast 不 await settle：判定链用例要的是「同一拍连发」） */
function connect(url) {
  const socket = new WebSocket(url);
  const session = {
    socket,
    opened: false,
    settles: [],
    worlds: [],
    /** roleUpdate 权威快照（#1137 批次 2：冷却表断言用） */
    roleUpdates: [],
    seq: 0,
    /** 发一发，返回它的 castId（不等待） */
    fire(body) {
      session.seq += 1;
      const castId = session.seq;
      socket.send(JSON.stringify({ type: "cast", data: { castId, ...body } }));
      return castId;
    },
    /** 等某一发的结果 */
    async settleOf(castId) {
      return waitFor(`castId=${castId} 的 settle`, async () => session.settles.find((frame) => frame.castId === castId) || null);
    },
    async joinWorld(mapId, timeoutMs = 5_000) {
      const before = session.worlds.length;
      socket.send(JSON.stringify({ type: "worldJoin", data: { mapId } }));
      return waitFor(
        `mapId=${mapId} 的 world 帧`,
        async () => {
          const hits = session.worlds.slice(before).filter((frame) => frame.mapId === mapId);
          return hits.length > 0 ? hits[hits.length - 1] : null;
        },
        timeoutMs,
      );
    },
  };
  socket.on("open", () => {
    session.opened = true;
  });
  socket.on("message", (raw) => {
    try {
      const frame = JSON.parse(raw.toString());
      if (frame.type === "settle") session.settles.push(frame.data);
      if (frame.type === "world") session.worlds.push(frame.data);
      if (frame.type === "roleUpdate") session.roleUpdates.push(frame.data);
    } catch {
      /* 非 JSON 帧不记 */
    }
  });
  socket.on("error", () => {});
  return session;
}

(async () => {
  const dbPath = path.join(os.tmpdir(), `olua-e2e-cast-guard-${Date.now()}.db`);
  const server = await startServer(dbPath);
  const { baseUrl } = server;
  try {
    //#region 准备
    group("准备：玩家、角色、实时连接、图 1 的靶子");

    const reg = await api(baseUrl, "POST", "auth/register", { body: { username: "guard_player", password: "pass1234" } });
    const token = reg.data && reg.data.token;
    const created = await api(baseUrl, "POST", "roles", { token, body: { name: "闸门测试", occupation: "1", sex: "1" } });
    const roleId = created.data && created.data.id;
    check(!!(token && roleId), "账号与角色已建好", String(roleId));

    const adminReg = await api(baseUrl, "POST", "admin/auth/register", {
      body: { username: "guard_admin", password: "super-pass-1", registerCode: ADMIN_CODE },
    });
    const adminToken = adminReg.data && adminReg.data.token;
    checkEqual(adminReg.data && adminReg.data.admin.role, "super_admin", "准备：超级管理员已注册");
    // #859 起服务端不再对「还没有位置记录」的角色一律放行（只准进新手村），
    // 这里的角色都是 1 级、要进的图又高于新手村 —— 先按运营摆位把位置写进去
    // （等价管理端 PATCH /admin/roles/:id { onMap }，见 lib/place-role.cjs）
    placeRolesAt(dbPath, TEST_MAP);

    // #1084 适配：重排后图 3 不再有出厂刷怪区 —— 起服后直接给图 3 播种靶子（必须在
    // 玩家进图、房间创建之前灌进去，房才会在播种时读到）：一只 60 级 boss（27 万血，
    // 打不死）当血牛靶，五只 1 级赤焰斗鸡（65 血，1 级角色打得动）当脆皮靶；
    // 顺手把这两个 key 压成被动 —— 贴脸用例不能赌怪不抬手
    {
      const { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(dbPath);
      db.exec("UPDATE monster_presentation SET aggressive = 0 WHERE id IN ('1', '220')");
      const insertArea = db.prepare(
        `INSERT INTO map_spawn_areas (map_id, name, monster_key, min, max, cx, cy, w, h, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const now = Date.now();
      // 图 3 坐标域 x∈[0,8192] / y∈[-8192,0]：脆皮群放复活点旁，血牛离 2000px 备距离闸用例
      insertArea.run("3", "闸门脆皮", "1", 5, 5, 4096, -3900, 400, 400, now);
      insertArea.run("3", "闸门血牛", "220", 1, 1, 4000, -2000, 200, 200, now);
      // 跨图用例的陪跑图是图 1（卧龙城）：也要有一只活怪当「别图的目标」
      insertArea.run("1", "跨图靶子", "1", 1, 1, 100, 200, 200, 200, now);
      db.close();
    }

    const ticket = await api(baseUrl, "POST", "realtime/ticket", { token });
    const a = connect(`${baseUrl.replace("http", "ws")}/api/realtime?ticket=${encodeURIComponent(ticket.data.ticket)}`);
    await waitFor("实时连接握手", async () => (a.opened ? true : null));

    const world1 = await a.joinWorld(TEST_MAP);
    const alives = ((world1 && world1.monsters) || []).filter((mob) => mob.alive);
    // #1084 起图 3 的靶子是准备段播种的（1 血牛 + 5 脆皮），断「至少 3 只 + 实例 id 形态」，
    // 不断具体只数
    check(
      alives.length >= 3 && alives.every((item) => /^m3_z1_c0_\d+$/.test(item.instanceId)),
      `图 ${TEST_MAP} 播出了靶子（实例 id 由服务端发牌，带区段）`,
      JSON.stringify(alives.map((m) => m.instanceId).slice(0, 6)),
    );
    /** 这一套所有「连打」用例的靶子：血最多的那只（27 万血，打不死） */
    const mob = alives.slice().sort((left, right) => right.maxHp - left.maxHp)[0];

    /**
     * 现拉一只活着的靶子
     *
     * 每段都换一只：图 1 的怪只有几十点血，一个人连测六七段就把一只打死了 ——
     * 后面的用例会先撞上 `target_dead`（那是既有判定，不是闸的行为），测的就不再是闸。
     */
    const freshTarget = async () => {
      const snap = await a.joinWorld(TEST_MAP);
      const list = ((snap && snap.monsters) || []).filter((item) => item.alive);
      // 血最多的优先（图 3 上的高阶怪有 2394 血）：连打二十几发也不会变成 `target_dead`
      const sorted = list.slice().sort((left, right) => right.maxHp - left.maxHp);
      return sorted.find((item) => item.hp === item.maxHp) || sorted[0] || null;
    };

    /**
     * 一只「打得动」的脆皮靶子（图 3 上也混着几十血的低阶怪）
     *
     * 血牛那只有 2394 血、防御也高，1 级角色打上去伤害恰好是 0（公式下限夹 0）——
     * 拿它验「扣血 / 不扣血」等于什么都没验。要验血量变化就换这只。
     */
    const weakTarget = async () => {
      const snap = await a.joinWorld(TEST_MAP);
      const list = ((snap && snap.monsters) || []).filter((item) => item.alive && item.hp === item.maxHp && item.maxHp <= 100);
      return list[0] || null;
    };

    /** 目标当前血量（现拉一次快照；快照里的 hp 就是世界实例的权威血量） */
    const hpOf = async (instanceId) => {
      const snap = await a.joinWorld(TEST_MAP);
      const found = ((snap && snap.monsters) || []).find((item) => item.instanceId === instanceId);
      return found ? found.hp : null;
    };

    //#endregion

    //#region 一、正常出手（回归基线）
    group("一、正常出手照常结算（五道闸不误伤）");

    const weak = await weakTarget();
    check(!!weak, "准备：取到一只打得动的脆皮靶子", weak && `${weak.instanceId}/${weak.maxHp}血`);
    const first = await (async () => {
      const id = a.fire({ skillId: "1000", targetId: weak.instanceId, monsterKey: weak.monsterKey });
      return a.settleOf(id);
    })();
    check(!!(first && first.ok) && first.damage > 0 && first.hp < weak.hp, "基础剑术照常打进（ok + 扣血）", JSON.stringify(first && { damage: first.damage, hp: first.hp }));
    check(!first || first.rejected === undefined, "放行的结算不带 rejected（只有被拒才有）");

    //#endregion

    //#region 二、dead：血量 0 不能出手
    group("二、存活闸：角色的血量为 0 → 出手被拒（目标血量不变）");

    const deadTarget = await weakTarget();
    check(!!deadTarget, "存活闸：取到一只活着的靶子", deadTarget && deadTarget.instanceId);
    setRoleHp(dbPath, roleId, 0);
    const beforeDead = await hpOf(deadTarget.instanceId);
    const deadId = a.fire({ skillId: "1000", targetId: deadTarget.instanceId, monsterKey: deadTarget.monsterKey });
    const deadFrame = await a.settleOf(deadId);
    checkEqual(deadFrame && deadFrame.rejected, "dead", "死亡态出手被拒（rejected = dead）");
    checkEqual(deadFrame && deadFrame.code, "dead", "老字段 code 同值（兼容既有客户端日志）");
    checkEqual(await hpOf(deadTarget.instanceId), beforeDead, "被拒的出手一点血都没扣");

    // 还原：走 revive（死亡态下的合法路径，服务端补满）
    const revived = await api(baseUrl, "POST", `roles/${roleId}/revive`, { token });
    checkEqual(revived.code, 0, "复活接口把血蓝补满（还原死亡态）", revived.message);

    //#endregion

    //#region 三、cross_map：同区不同图
    group("三、跨图闸：目标在别的图上 → 被拒（同区但不同 mapId）");

    // 另一条连接进另一张图把它的世界播出来（图只有被 join 过才有实例）
    const regB = await api(baseUrl, "POST", "auth/register", { body: { username: "guard_other", password: "pass1234" } });
    const tokenB = regB.data && regB.data.token;
    await api(baseUrl, "POST", "roles", { token: tokenB, body: { name: "跨图陪跑", occupation: "1", sex: "1" } });
    // #859 起服务端不再对「还没有位置记录」的角色一律放行（只准进新手村），
    // 这里的角色都是 1 级、要进的图又高于新手村 —— 先按运营摆位把位置写进去
    // （等价管理端 PATCH /admin/roles/:id { onMap }，见 lib/place-role.cjs）
    placeRolesAt(dbPath, OTHER_MAP, ["跨图陪跑"]);
    const ticketB = await api(baseUrl, "POST", "realtime/ticket", { token: tokenB });
    const b = connect(`${baseUrl.replace("http", "ws")}/api/realtime?ticket=${encodeURIComponent(ticketB.data.ticket)}`);
    await waitFor("第二条连接握手", async () => (b.opened ? true : null));
    const world3 = await b.joinWorld(OTHER_MAP);
    const mob3 = ((world3 && world3.monsters) || []).find((item) => item.alive);
    check(!!mob3, `图 ${OTHER_MAP} 也播出了一只靶子（另一条连接 join 触发的）`, mob3 && mob3.instanceId);

    // A 停在 TEST_MAP（mapAt=3），却去打 OTHER_MAP 的实例：同区闸过得去，跨图闸必须拦住
    await paceCast();
    const crossId = a.fire({ skillId: "1000", targetId: mob3.instanceId, monsterKey: mob3.monsterKey });
    const crossFrame = await a.settleOf(crossId);
    checkEqual(crossFrame && crossFrame.rejected, "cross_map", "跨图出手被拒（rejected = cross_map）");
    check(/卧龙城|1 图/.test(String(crossFrame && crossFrame.message)) || String(crossFrame && crossFrame.message).includes("你在"), "拒绝文案说清了「目标在哪、你在哪」", crossFrame && crossFrame.message);

    //#endregion

    //#region 四、cooldown：同一技能连发
    group("四、冷却闸：同一技能连发 → 第二发被拒并带 remainMs");

    await sleep(400); // 让上一段落的冷却过掉
    const cdFiredAt = Date.now();
    const cdTarget = await freshTarget();
    const c1 = a.fire({ skillId: "1000", targetId: cdTarget.instanceId, monsterKey: cdTarget.monsterKey });
    const c2 = a.fire({ skillId: "1000", targetId: cdTarget.instanceId, monsterKey: cdTarget.monsterKey });
    const [r1, r2] = [await a.settleOf(c1), await a.settleOf(c2)];
    check(!!(r1 && r1.ok), "第一发照常结算", JSON.stringify(r1 && r1.damage));
    checkEqual(r2 && r2.rejected, "cooldown", "同一拍的第二发被冷却闸拒掉（rejected = cooldown）");
    // 只判「带剩余冷却且为正」（形状 + 方向）。上界是 cooldown ÷ speedRate 算出来的配置值，不判（#966）
    check(!!(r2 && r2.remainMs > 0), "remainMs 带出剩余冷却（客户端据此画灰条）", String(r2 && r2.remainMs));
    // 放行帧带回权威冷却结束时刻（#1137 批次 2）：服务端毫秒轴、取回时必然还在未来
    // （测试进程与实时进程同机，Date.now() 可直接比）
    check(
      !!(r1 && typeof r1.cooldownUntilMs === "number" && r1.cooldownUntilMs > cdFiredAt),
      "放行帧带回权威冷却结束时刻 cooldownUntilMs（客户端冷却显示的唯一起点，#1137）",
      JSON.stringify(r1 && r1.cooldownUntilMs),
    );

    // 冷却记的是「被接受的那一发」：拒掉的那发不该把冷却往后推
    await sleep(260);
    const c3 = a.fire({ skillId: "1000", targetId: cdTarget.instanceId, monsterKey: cdTarget.monsterKey });
    const r3 = await a.settleOf(c3);
    check(!!(r3 && r3.ok), "等过一个有效冷却后立刻能再打（拒掉的那发没有把冷却往后推）", JSON.stringify(r3 && r3.rejected));

    // roleUpdate 快照带冷却表（#1137 批次 2）：把冷却临时拉长到 20 秒配置 ——
    // 运行时按「当前配置 ÷ speedRate − 距上次放行」动态算剩余，本套件前面段给玩家加过
    // 4 倍攻速 → 有效 5 秒。原来 3 秒配置（有效 750ms）熬不过「放行 → PUT → 收帧」的
    // 固定开销，机器一忙就过期必红（#1456）；5 秒窗口是它 6 倍多，且放行前先等 6 秒
    // 让上一段的旧冷却（同样按当前配置动态算）清零
    const skillList = await api(baseUrl, "GET", "admin/skills", { token: adminToken, zoneId: ADMIN_ZONE });
    const skillRow = (skillList.data && (Array.isArray(skillList.data) ? skillList.data : skillList.data.list) || []).find((row) => row && row.id === "1000");
    const originCooldown = skillRow && skillRow.cooldown;
    check(skillRow && Number.isFinite(originCooldown), "准备：从管理端读到基础剑术的出厂冷却", JSON.stringify(originCooldown));
    await api(baseUrl, "PATCH", "admin/skills/1000", { token: adminToken, zoneId: ADMIN_ZONE, body: { cooldown: 20 } });
    await sleep(6000); // 让上一段的旧冷却按新配置动态算清零（20÷4=5 秒），顺带等配置重装兜底（300ms 间隔）装完
    const snapTarget = await freshTarget();
    const snapId = a.fire({ skillId: "1000", targetId: snapTarget.instanceId, monsterKey: snapTarget.monsterKey });
    const snapOk = await a.settleOf(snapId);
    check(!!(snapOk && snapOk.ok), "准备：拉长冷却后放行一发", JSON.stringify(snapOk && snapOk.rejected));
    // 触发一次 roleUpdate（轮询比较 revision:updated_at，得真推进修订号）：拉详情再原样 PUT 回去
    const roleDetail = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    const detailData = roleDetail.data && roleDetail.data.data;
    await api(baseUrl, "PUT", `roles/${roleId}`, { token, body: { data: detailData, revision: roleDetail.data && roleDetail.data.revision } });
    const cdFrame = await waitFor("带冷却表的 roleUpdate", async () => {
      const frame = a.roleUpdates.find((f) => f && f.cooldowns && f.cooldowns["1000"] > 0);
      return frame || null;
    });
    check(
      !!(cdFrame && cdFrame.cooldowns["1000"] > 0 && cdFrame.cooldowns["1000"] <= 20_000),
      "roleUpdate 快照带冷却表（1000 → 剩余毫秒，且在配置上限内；进图/重连靠它拿存量冷却）",
      JSON.stringify(cdFrame && cdFrame.cooldowns),
    );
    await api(baseUrl, "PATCH", "admin/skills/1000", { token: adminToken, zoneId: ADMIN_ZONE, body: { cooldown: originCooldown } });
    const skillRestored = await api(baseUrl, "GET", "admin/skills", { token: adminToken, zoneId: ADMIN_ZONE });
    const restoredRow = (skillRestored.data && (Array.isArray(skillRestored.data) ? skillRestored.data : skillRestored.data.list) || []).find((row) => row && row.id === "1000");
    check(restoredRow && restoredRow.cooldown === originCooldown, "还原：基础剑术冷却回到出厂口径", JSON.stringify(restoredRow && restoredRow.cooldown));

    //#endregion

    //#region 五、mp：蓝不够
    group("五、耗蓝闸：蓝不够 → 被拒，且不扣血 / 不留冷却");

    // 把基础剑术的蓝耗临时调到 999（新角色 mp 远不够），比「烧光法力」更确定
    const patched = await api(baseUrl, "PATCH", "admin/skills/1000", { token: adminToken, zoneId: ADMIN_ZONE, body: { mpCost: 999 } });
    checkEqual(patched.code, 0, "准备：把基础剑术蓝耗临时改成 999", patched.message);
    await sleep(300); // 上一段最后一发刚放出去：等冷却过掉，这一发才会被「蓝不足」拦住而不是「冷却」
    const mpTarget = await weakTarget();
    const beforeMp = await hpOf(mpTarget.instanceId);
    const mpId = a.fire({ skillId: "1000", targetId: mpTarget.instanceId, monsterKey: mpTarget.monsterKey });
    const mpFrame = await a.settleOf(mpId);
    checkEqual(mpFrame && mpFrame.rejected, "mp", "蓝不足被拒（rejected = mp）");
    checkEqual(await hpOf(mpTarget.instanceId), beforeMp, "蓝不足的出手没有扣血");
    const restoreMp = await api(baseUrl, "PATCH", "admin/skills/1000", { token: adminToken, zoneId: ADMIN_ZONE, body: { mpCost: 0 } });
    checkEqual(restoreMp.code, 0, "还原：基础剑术蓝耗回到 0");

    //#region 六、rate：令牌桶
    group("六、频率闸：令牌桶（容量 3）耗尽 → 第 4 发被拒；换图不重置桶");

    await sleep(1200); // 让桶补满（容量 3，补速 4/s）
    const rateTarget = await freshTarget();
    // 四个不同技能在同一拍连发：冷却闸各自独立（不会先拦），能把桶打空的就是频率闸
    const burst = ["1002", "1003", "1005", "1006"].map((skillId) =>
      a.fire({ skillId, targetId: rateTarget.instanceId, monsterKey: rateTarget.monsterKey }),
    );
    const burstFrames = [];
    for (const id of burst) burstFrames.push(await a.settleOf(id));
    const oks = burstFrames.filter((frame) => frame && frame.ok);
    const rateRejected = burstFrames.filter((frame) => frame && frame.rejected === "rate");
    /** 四发各自的结果（失败时一眼看出是「桶没打空」还是「被别的闸先拦了」） */
    const burstDetail = JSON.stringify(
      burstFrames.map((frame) => (frame ? (frame.rejected ? frame.rejected : frame.ok ? "ok" : `code=${frame.code}`) : "无应答")),
    );
    checkEqual(oks.length, 3, `同一拍连发 4 发：前 3 发（桶容量）放行 —— ${burstDetail}`);
    checkEqual(rateRejected.length, 1, "第 4 发被频率闸拒掉（rejected = rate）", burstDetail);

    // A2：换图不重置桶 —— 重新进图（同一张图，幂等）之后桶还是空的
    await a.joinWorld(TEST_MAP);
    const afterJoin = a.fire({ skillId: "1007", targetId: rateTarget.instanceId, monsterKey: rateTarget.monsterKey });
    const afterJoinFrame = await a.settleOf(afterJoin);
    checkEqual(afterJoinFrame && afterJoinFrame.rejected, "rate", "重新进图（worldJoin）不清桶（换图刷桶被堵死）");

    // 反过来验一次「桶会补」：等 1 秒再打，能过
    await sleep(1200);
    const recovered = a.fire({ skillId: "1007", targetId: rateTarget.instanceId, monsterKey: rateTarget.monsterKey });
    const recoveredFrame = await a.settleOf(recovered);
    check(!!(recoveredFrame && recoveredFrame.ok), "等一秒令牌补回来之后照常出手（不是把人永久锁死）", JSON.stringify(recoveredFrame && recoveredFrame.rejected));

    //#endregion

    //#region 七、range：距离闸（#1030）
    group("七、距离闸：同图隔远出手被拒（客户端改包打不到远处的怪）");

    /** 上报一次位置（服务端据此更新在场坐标；移动校验出厂 log 档，大跳变也照接受） */
    const sendPos = async (session, mapId, x, y) => {
      session.socket.send(JSON.stringify({ type: "pos", data: { mapId, x, y, hp: RANGE_TEST_HP } }));
      await sleep(60);
    };
    // 贴脸那一步会被怪打：先把落账血量垫高，免得中途变成 dead（那会把后面的距离用例全带偏）
    setRoleHp(dbPath, roleId, RANGE_TEST_HP);
    /** 改距离闸档位（管理端接口；没提交的字段保持原值） */
    const setCastRange = (body) => api(baseUrl, "PATCH", "admin/runtime-params/cast-range", { token: adminToken, zoneId: ADMIN_ZONE, body });

    // #1084 适配：新快照的 cast_range 列是 '{}'（用户库漂移，出厂值是配置数据）——
    // 先写回出厂基准（log / 24px）再验，别把「快照漂移」当成被测行为
    const castRangeBaseline = await setCastRange({ mode: "log", jitterPx: 24 });
    checkEqual(castRangeBaseline.data && castRangeBaseline.data.mode, "log", "准备：距离闸写回出厂基准（log / 24px）");

    const rangeInit = await api(baseUrl, "GET", "admin/runtime-params/cast-range", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(rangeInit.code, 0, "距离闸参数可读（GET /admin/runtime-params/cast-range）");
    check(
      ["off", "log", "enforce"].includes(rangeInit.data && rangeInit.data.mode),
      "档位是三档之一（off / log / enforce）",
      JSON.stringify(rangeInit.data),
    );
    check(typeof (rangeInit.data && rangeInit.data.jitterPx) === "number", "抖动余量是数值（客户端判距离的盒半径口径）");

    const enforced = await setCastRange({ mode: "enforce" });
    checkEqual(enforced.data && enforced.data.mode, "enforce", "准备：切到 enforce 档（下一次出手即生效）");

    // 整行 UPDATE 的纪律：改一组参数不能顺手把别的列写空（那是最难查的一类「保存成功但没生效」）
    const movementBefore = runtimeColumn(dbPath, "movement");
    const monsterAiBefore = runtimeColumn(dbPath, "monster_ai");
    await setCastRange({ mode: "enforce" });
    checkEqual(runtimeColumn(dbPath, "movement"), movementBefore, "改距离闸没有动 movement 列（原文一致）");
    checkEqual(runtimeColumn(dbPath, "monster_ai"), monsterAiBefore, "改距离闸没有动 monster_ai 列（原文一致）");
    const castRangeBefore = runtimeColumn(dbPath, "cast_range");
    const movementPatched = await api(baseUrl, "PATCH", "admin/runtime-params/movement", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { mode: "log" },
    });
    checkEqual(movementPatched.code, 0, "准备：写一次移动校验参数（验证反向不清空 cast_range）");
    checkEqual(runtimeColumn(dbPath, "cast_range"), castRangeBefore, "改移动校验没有动 cast_range 列（原文一致）");

    // 站到离靶子很远的地方（同图，2000px 外；最宽的怪半宽 590，一定超出任何技能的 edge gap）
    const farTarget = await freshTarget();
    const farHpBefore = await hpOf(farTarget.instanceId);
    await sendPos(a, TEST_MAP, farTarget.x + 2000, farTarget.y);
    await sleep(400); // 让上一段的冷却过掉，这一发才会被距离闸拦而不是冷却闸
    const farId = a.fire({ skillId: "1000", targetId: farTarget.instanceId, monsterKey: farTarget.monsterKey });
    const farFrame = await a.settleOf(farId);
    checkEqual(farFrame && farFrame.rejected, "range", "隔 2000px 出手被拒（rejected = range）");
    check(/距离|走近/.test(String(farFrame && farFrame.message)), "拒绝文案说清了距离（客户端据此提示「走近再打」）", farFrame && farFrame.message);
    checkEqual(await hpOf(farTarget.instanceId), farHpBefore, "被距离闸拒掉的出手一点血都没扣");

    // 贴到靶子身上再打一次：同一个技能、同一个目标，必须放行（证明拦的是距离不是别的）
    //
    // **一定要挑低阶怪做这一步**：贴脸站住就等于站进它的攻击范围，图 3 的血牛一击能把
    // 1 级角色打死 —— 一旦变成 dead，后面每一条出手都会被存活闸拦成 `dead`，
    // 测的就不再是距离闸了（2026-11-15 全量跑挂在这里，单跑却不挂：纯粹赌怪有没有抬手）。
    // 顺带再垫一次血：贴脸那几百毫秒里被打一两下也不至于死。
    const nearTarget = (await weakTarget()) ?? farTarget;
    setRoleHp(dbPath, roleId, RANGE_TEST_HP);
    await sendPos(a, TEST_MAP, nearTarget.x, nearTarget.y);
    await sleep(400);
    const nearId = a.fire({ skillId: "1000", targetId: nearTarget.instanceId, monsterKey: nearTarget.monsterKey });
    const nearFrame = await a.settleOf(nearId);
    check(!!(nearFrame && nearFrame.ok), "贴到靶子身上照常结算（距离闸不误伤）", JSON.stringify(nearFrame && (nearFrame.rejected || nearFrame.damage)));

    // log 档：照判照记但**放行**（观察期不改行为）
    await setCastRange({ mode: "log" });
    const logTarget = await freshTarget();
    await sendPos(a, TEST_MAP, logTarget.x + 2000, logTarget.y);
    await sleep(400);
    const logId = a.fire({ skillId: "1000", targetId: logTarget.instanceId, monsterKey: logTarget.monsterKey });
    const logFrame = await a.settleOf(logId);
    check(!!(logFrame && logFrame.ok), "log 档：同样隔 2000px 出手**放行**（只记账不拦人）", JSON.stringify(logFrame && logFrame.rejected));

    // off 档：完全不判
    await setCastRange({ mode: "off" });
    const offTarget = await freshTarget();
    await sendPos(a, TEST_MAP, offTarget.x + 2000, offTarget.y);
    await sleep(400);
    const offId = a.fire({ skillId: "1000", targetId: offTarget.instanceId, monsterKey: offTarget.monsterKey });
    const offFrame = await a.settleOf(offId);
    check(!!(offFrame && offFrame.ok), "off 档：不判距离，远处出手照常结算", JSON.stringify(offFrame && offFrame.rejected));

    // 不限距离的技能分支（skills.distance = 0）：远到 2000px 也不该被距离闸拦
    await setCastRange({ mode: "enforce" });
    const noDistance = await api(baseUrl, "PATCH", "admin/skills/1000", { token: adminToken, zoneId: ADMIN_ZONE, body: { distance: 0 } });
    checkEqual(noDistance.code, 0, "准备：把基础剑术的 distance 临时改成 0（不限距离）");
    const unlimitedTarget = await freshTarget();
    await sendPos(a, TEST_MAP, unlimitedTarget.x + 2000, unlimitedTarget.y);
    await sleep(400);
    const unlimitedId = a.fire({ skillId: "1000", targetId: unlimitedTarget.instanceId, monsterKey: unlimitedTarget.monsterKey });
    const unlimitedFrame = await a.settleOf(unlimitedId);
    check(unlimitedFrame && unlimitedFrame.rejected !== "range", "distance = 0 的技能不走距离闸（不限距离的语义保留）", JSON.stringify(unlimitedFrame && (unlimitedFrame.rejected || unlimitedFrame.ok)));

    // 还原：技能距离与档位都回到出厂口径
    const restoreDistance = await api(baseUrl, "PATCH", "admin/skills/1000", { token: adminToken, zoneId: ADMIN_ZONE, body: { distance: 10 } });
    checkEqual(restoreDistance.code, 0, "还原：基础剑术距离回到 10");
    const restoreMode = await setCastRange({ mode: rangeInit.data && rangeInit.data.mode === "enforce" ? "enforce" : "log" });
    checkEqual(restoreMode.code, 0, "还原：距离闸档位回到初始值");

    //#endregion

    //#region 八、被拒的出手不产生任何世界副作用
    group("八、拒绝的代价为零：被拒的出手不写日志、不升级、不触发击杀");

    const killsBefore = a.settles.filter((frame) => frame && frame.ok && frame.killed).length;
    const burstTarget = await freshTarget();
    const rejectBurst = [];
    // 同一技能连发 10 次：至少 9 次被冷却闸拒掉
    for (let i = 0; i < 10; i += 1) {
      rejectBurst.push(a.fire({ skillId: "1009", targetId: burstTarget.instanceId, monsterKey: burstTarget.monsterKey }));
    }
    const rejectFrames = [];
    for (const id of rejectBurst) rejectFrames.push(await a.settleOf(id));
    const rejectedCount = rejectFrames.filter((frame) => frame && frame.rejected).length;
    const acceptedCount = rejectFrames.filter((frame) => frame && frame.ok).length;
    // 判「被拒的比成功的多」这个相对关系：闸若失效就是 10 发全过（0 > 10 不成立）。
    // 不写「≥ 9」—— 那是把「只有第一发能过」翻译成具体的数，出手间隔一调就红（#966）
    check(rejectedCount > acceptedCount, "同一拍连发 10 发：被冷却闸拒掉的比放行的多（只有第一发可能过）", `拒 ${rejectedCount} / 过 ${acceptedCount}`);
    checkEqual(a.settles.filter((frame) => frame && frame.ok && frame.killed).length, killsBefore, "被拒的出手没有触发任何击杀结算");

    //#endregion
  } finally {
    server.child.kill("SIGTERM");
    try {
      require("node:fs").rmSync(dbPath, { force: true });
      require("node:fs").rmSync(`${dbPath}-wal`, { force: true });
      require("node:fs").rmSync(`${dbPath}-shm`, { force: true });
    } catch {
      /* 临时文件清不掉不影响结论 */
    }
  }

  console.log(`\n${failed === 0 ? "✅" : "FAIL："} 出手判定链（#813）：${passed} 条通过 / ${failed} 条失败`);
  if (failed > 0) {
    console.log("失败项：");
    for (const item of failures) console.log(`- ${item}`);
    process.exit(1);
  }
})();
