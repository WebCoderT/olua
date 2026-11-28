#!/usr/bin/env node
/**
 * 成长线双槽位 e2e（server/test/e2e-growth-wear.cjs，issue #1406）
 *
 * 设计稿 25 称号总览 / 26 元神总览的核心语义在服务端的落点：
 * **佩戴（外显）与属性生效是两个独立槽位**，可分别指向不同档位；升级链进度
 * （`title` / `soulOfWar`）仍是唯一进度字段，佩戴切换不推进、不回退它。
 *
 * 盯的不变量：
 * 一、**老档零迁移**：档里没有 4 个槽位键时，读按回落规则兜底（title 系回落进度、
 *     soul 佩戴槽看旧外显勾选框），行为与升级前完全一致；
 * 二、**写入侧校验**：worn 允许 0（不佩戴）、effective 不允许 0；目标档必须在链上
 *     且链序 ≤ 进度链序（运营拖过 upgrade_order 后阶号大小不再等于先后）；
 * 三、**属性跟着生效槽走**：effective 切到低阶，重算后的属性不高于高阶时（配置非负）；
 * 四、**升级跟随**：从未手动切换的槽位跟着进度走到新阶；手动切过的留在手选值；
 * 五、**管理端夹取**：后台把进度改小后，越界的槽位被夹回（不会白拿高阶属性）；
 * 六、**权威收口**：客户端上报槽位值一律丢弃（进 SERVER_GROWTH_WEAR_FIELDS 清单）；
 * 七、乐观锁与参数校验语义与 role.save 一致（40000 / 20006）。
 *
 * 走的是 `dist/`，所以前置是 `npm run build`。
 * 用法：npm run test:e2e:growth-wear
 */
const { spawn } = require("node:child_process");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "growth-wear-admin-code";
const ADMIN_ZONE = 1;

//#region 断言小工具（与 e2e-role-optimistic 同款口径）

let passed = 0;
let failed = 0;
const failures = [];

function group(title) {
  console.log(`\n▶ ${title}`);
}

function check(condition, label, detail = "") {
  if (condition) {
    passed += 1;
    return true;
  }
  failed += 1;
  failures.push(label);
  console.log(`  ✗ ${label}${detail ? ` —— ${detail}` : ""}`);
  return false;
}

function checkEqual(actual, expected, label) {
  return check(actual === expected, `${label}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`);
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
      JWT_SECRET: "growth-wear-secret",
      JWT_EXPIRES_IN: "1h",
      LOG_REQUESTS: "false",
      ADMIN_REGISTER_CODE: ADMIN_CODE,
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
      if (response.ok) return { baseUrl, child, logs: () => chunks.join("") };
    } catch {
      /* 还没起来 */
    }
    await sleep(100);
  }
  throw new Error("等待服务超时");
}

async function api(baseUrl, method, route, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}/api/${route}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, code: body ? body.code : -1, message: body ? body.message : "", data: body ? body.data : null };
}

/** 直接开库核落库结果（槽位是否真写进 data，不能只看响应） */
function roleRow(dbPath, roleId) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(dbPath);
  try {
    return db.prepare("SELECT id, data, revision FROM roles WHERE id = ?").get(roleId);
  } finally {
    db.close();
  }
}

function storedData(dbPath, roleId) {
  return JSON.parse(roleRow(dbPath, roleId).data);
}

//#endregion

// 出厂值的预期来源：配置快照（与 e2e-game-config 同一口径 —— 接口行为 == 快照那一列）
const configSnapshot = require("./lib/config-snapshot.cjs");
/** 称号升级链：只有 upgrade 渠道的行在链上，按 upgrade_order 排（运营拖序的依据） */
const titleChain = configSnapshot
  .rows("titles")
  .filter((row) => row.acquireChannel === "upgrade")
  .sort((a, b) => a.upgradeOrder - b.upgradeOrder);
/** 战魂成长链：37 阶全量在链上 */
const soulChain = configSnapshot.rows("souls").sort((a, b) => a.upgradeOrder - b.upgradeOrder);

(async () => {
  const dbPath = path.join(os.tmpdir(), `olua-growth-wear-${Date.now()}.db`);
  let server = null;
  try {
    server = await startServer(dbPath);
    const { baseUrl } = server;

    //#region 准备

    group("准备：玩家 + 角色 + 管理员 + 绑定元宝管够");
    const registered = await api(baseUrl, "POST", "auth/register", {
      body: { username: "wear_player", password: "pass1234" },
    });
    const token = registered.data && registered.data.token;
    const created = await api(baseUrl, "POST", "roles", { token, body: { name: "佩一号", occupation: "1", sex: "1" } });
    const roleId = created.data && created.data.id;
    check(!!token && !!roleId, "准备：账号与角色已创建", created.message);

    await api(baseUrl, "POST", "admin/auth/register", {
      body: { username: "wear_admin", password: "pass1234", registerCode: ADMIN_CODE },
    });
    const adminLogin = await api(baseUrl, "POST", "admin/auth/login", {
      body: { zoneId: ADMIN_ZONE, username: "wear_admin", password: "pass1234" },
    });
    const adminToken = adminLogin.data && adminLogin.data.token;
    check(!!adminToken, "准备：管理员已登录");

    const patchedGold = await api(baseUrl, "PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bindGold: 999_999_999 },
    });
    checkEqual(patchedGold.code, 0, "准备：绑定元宝管够（升级链测试不卡钱）", patchedGold.message);

    /** 角色详情（data 与 revision 一起拿） */
    const detail = async () => {
      const res = await api(baseUrl, "GET", `roles/${roleId}`, { token });
      return res.data;
    };
    /** 管理端改一个数值字段（顺带推进 revision） */
    const adminPatch = (body) => api(baseUrl, "PATCH", `admin/roles/${roleId}`, { token: adminToken, zoneId: ADMIN_ZONE, body });
    /** 成长线佩戴请求 */
    const wear = (body, rev) => api(baseUrl, "POST", `roles/${roleId}/growth-wear`, { token, body: { ...body, revision: rev } });

    //#endregion

    //#region 一、老档零迁移：缺键回落

    group("一、老档零迁移：新建档没有槽位键，读按回落规则兜底");
    const fresh = await detail();
    check(
      ["titleWorn", "titleEffective", "soulWorn", "soulEffective"].every((key) => !(key in fresh.data)),
      "新建档不带 4 个槽位键（老档形态）",
    );
    // 回落值不用断言在档里 —— 属性计算 / 外显渲染读的是「生效槽 ?? 进度」，行为等价于现状

    //#endregion

    //#region 二、升级跟随：从未手动切换的槽位跟着进度走

    group("二、升级跟随：升级两次，佩戴与生效都跟着进度走到新阶");
    const L1 = titleChain[0].level;
    const L2 = titleChain[1] ? titleChain[1].level : null;
    check(!!L2, "准备：出厂称号链至少两档", JSON.stringify(titleChain.slice(0, 2).map((row) => row.level)));

    const up1 = await api(baseUrl, "POST", `roles/${roleId}/growth-upgrade`, {
      token,
      body: { kind: "title", targetLevel: L1, revision: (await detail()).revision },
    });
    checkEqual(up1.code, 0, `升到链首第 1 档（level=${L1}）成功`, up1.message);
    checkEqual(storedData(dbPath, roleId).titleWorn, L1, "升级后佩戴槽跟随到链首");
    checkEqual(storedData(dbPath, roleId).titleEffective, L1, "升级后生效槽跟随到链首");

    const up2 = await api(baseUrl, "POST", `roles/${roleId}/growth-upgrade`, {
      token,
      body: { kind: "title", targetLevel: L2, revision: (await detail()).revision },
    });
    checkEqual(up2.code, 0, `升到链上第 2 档（level=${L2}）成功`, up2.message);
    checkEqual(storedData(dbPath, roleId).titleWorn, L2, "第二次升级佩戴槽继续跟随");
    checkEqual(storedData(dbPath, roleId).titleEffective, L2, "第二次升级生效槽继续跟随");

    //#endregion

    //#region 三、双槽位各切各的：回穿低阶生效，佩戴不动

    group("三、双槽位各切各的：生效切回第 1 档，佩戴留在第 2 档");
    const beforeLow = (await detail()).data;
    const wearLow = await wear({ kind: "title", slot: "effective", level: L1 }, (await detail()).revision);
    checkEqual(wearLow.code, 0, "生效槽切回第 1 档成功", wearLow.message);
    const afterLow = storedData(dbPath, roleId);
    checkEqual(afterLow.titleEffective, L1, "生效槽已是第 1 档");
    checkEqual(afterLow.titleWorn, L2, "佩戴槽没有被连带（各管各的）");
    checkEqual(roleRow(dbPath, roleId).revision, wearLow.data.revision, "落库 revision 与响应一致（+1）");
    check(
      Array.isArray(afterLow.physicalAttack) && Number.isFinite(afterLow.combat),
      "生效档变化后八项属性与战斗力已重算落库",
    );
    // 配置非负 → 生效档降档后面板只可能持平或更低（配置数值不进断言，只比相对关系）
    check(beforeLow.maxHp >= afterLow.maxHp, `生效降档后生命上限不高于降档前（${beforeLow.maxHp} → ${afterLow.maxHp}）`);

    //#endregion

    //#region 四、worn 允许 0（不佩戴）、effective 不允许 0

    group("四、0 值规则：佩戴可隐藏外显，生效档不能为空");
    const hideWorn = await wear({ kind: "title", slot: "worn", level: 0 }, (await detail()).revision);
    checkEqual(hideWorn.code, 0, "佩戴槽切 0（隐藏名牌）成功", hideWorn.message);
    checkEqual(storedData(dbPath, roleId).titleWorn, 0, "落库佩戴槽 = 0");
    checkEqual(storedData(dbPath, roleId).titleEffective, L1, "生效槽不受影响");

    const emptyEffective = await wear({ kind: "title", slot: "effective", level: 0 }, (await detail()).revision);
    checkEqual(emptyEffective.status, 409, "生效槽切 0 → HTTP 409");
    checkEqual(emptyEffective.code, 20042, "生效槽切 0 → 20042");
    check(/属性生效档/.test(emptyEffective.message), `拒绝消息说清原因（${emptyEffective.message}）`);

    //#endregion

    //#region 五、链序校验：尚未获得的档与链外档都进不来

    group("五、链序校验：进度改小后越界槽位被夹回、越权请求被拒");
    // 手动把生效切到链上第 2 档，再把进度压回第 1 档 —— 管理端 PATCH 必须把生效槽夹回
    const wearHigh = await wear({ kind: "title", slot: "effective", level: L2 }, (await detail()).revision);
    checkEqual(wearHigh.code, 0, "准备：生效槽切到第 2 档", wearHigh.message);
    const shrink = await adminPatch({ title: L1 });
    checkEqual(shrink.code, 0, "管理端把称号进度压回第 1 档");
    checkEqual(storedData(dbPath, roleId).titleEffective, L1, "生效槽被夹回进度（不会白拿第 2 档属性）");
    checkEqual(storedData(dbPath, roleId).titleWorn, 0, "夹取不碰佩戴槽的手选值");

    const notOwned = await wear({ kind: "title", slot: "effective", level: L2 }, (await detail()).revision);
    checkEqual(notOwned.code, 20042, "生效槽指向尚未获得的档 → 20042");
    check(/尚未获得/.test(notOwned.message), `拒绝消息说清原因（${notOwned.message}）`);

    const offChain = await wear({ kind: "title", slot: "worn", level: 9999 }, (await detail()).revision);
    checkEqual(offChain.code, 20042, "链外的档位（9999）→ 20042");

    //#endregion

    //#region 六、战魂线同构 + 旧外显勾选框的回落

    group("六、战魂线同构：升级跟随 / worn=0 / 越权拒绝");
    const S1 = soulChain[0].level;
    const soulUp = await api(baseUrl, "POST", `roles/${roleId}/growth-upgrade`, {
      token,
      body: { kind: "soul", targetLevel: S1, revision: (await detail()).revision },
    });
    checkEqual(soulUp.code, 0, `战魂升到链首第 1 阶（level=${S1}）成功`, soulUp.message);
    checkEqual(storedData(dbPath, roleId).soulWorn, S1, "战魂佩戴槽跟随到链首");
    checkEqual(storedData(dbPath, roleId).soulEffective, S1, "战魂生效槽跟随到链首");

    const soulHide = await wear({ kind: "soul", slot: "worn", level: 0 }, (await detail()).revision);
    checkEqual(soulHide.code, 0, "战魂佩戴槽切 0（隐藏灵体）成功", soulHide.message);
    const soulWearLow = await wear({ kind: "soul", slot: "effective", level: S1 }, (await detail()).revision);
    checkEqual(soulWearLow.code, 0, "战魂生效槽切回链首成功", soulWearLow.message);

    const soulShrink = await adminPatch({ soulOfWar: 0 });
    checkEqual(soulShrink.code, 0, "管理端把战魂进度清零");
    const shrunk = storedData(dbPath, roleId);
    checkEqual(shrunk.soulEffective, 0, "生效槽被夹回 0 进度（夹取后 0 是进度本身的合法形态）");
    checkEqual(shrunk.soulWorn, 0, "佩戴槽夹取后同样是 0");

    //#endregion

    //#region 七、收口：客户端上报槽位值一律丢弃

    group("七、权威收口：客户端上报槽位值被丢弃，按库覆盖");
    const beforeSave = storedData(dbPath, roleId);
    const saved = await api(baseUrl, "PUT", `roles/${roleId}`, {
      token,
      body: { data: { ...beforeSave, titleWorn: 9999, soulEffective: 0, bindGold: 1 }, revision: (await detail()).revision },
    });
    checkEqual(saved.code, 0, "存档保存成功（槽位键是形状合法的数字，结构校验放行）", saved.message);
    const afterSave = storedData(dbPath, roleId);
    check(afterSave.titleWorn !== 9999, "上报的 titleWorn=9999 被覆盖（不采纳客户端那份）");
    check(afterSave.bindGold !== 1, "上报的绑定元宝同样被覆盖（账本权威不变）");

    //#endregion

    //#region 八、乐观锁与参数校验

    group("八、乐观锁与参数校验：语义与 role.save 一致");
    const stale = await api(baseUrl, "POST", `roles/${roleId}/growth-wear`, {
      token,
      body: { kind: "title", slot: "worn", level: 0, revision: 1 },
    });
    checkEqual(stale.code, 20006, "过期基线 → 20006");

    const noRev = await api(baseUrl, "POST", `roles/${roleId}/growth-wear`, {
      token,
      body: { kind: "title", slot: "worn", level: 0 },
    });
    checkEqual(noRev.status, 400, "不带 revision → HTTP 400");
    checkEqual(noRev.code, 40000, "不带 revision → 40000");

    const badSlot = await api(baseUrl, "POST", `roles/${roleId}/growth-wear`, {
      token,
      body: { kind: "rank", slot: "worn", level: 1, revision: (await detail()).revision },
    });
    checkEqual(badSlot.status, 400, "kind=rank（没有双槽位）→ 400 参数校验");

    const staleAfter = roleRow(dbPath, roleId);
    check(staleAfter.revision > 0, "收尾：角色行仍可读（服务未崩）");

    //#endregion

    console.log(`\n${passed} 过 / ${failed} 挂`);
    if (failed > 0) {
      console.log("失败项：\n - " + failures.join("\n - "));
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error);
    if (server) console.error(server.logs().slice(-4000));
    process.exitCode = 1;
  } finally {
    if (server) server.child.kill();
  }
})();
