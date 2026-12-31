#!/usr/bin/env node
/**
 * 成就「累计等级 / 转生次数」判定专项 e2e
 *
 * 盯的不变量：
 * 一、`level` 成就按**累计等级**（totalLevel）现算，不是当前等级 ——
 *     转生后当前等级回到 1，但累计等级只涨不跌，60 级成就不会倒退成未达成；
 * 二、新增 `rebirth` 状态型条件类型，按角色转生次数（reborn）现算，1~10 转各一条；
 * 三、两套成就互不混用：转生次数不够时等级成就仍可达成，等级回 1 时转生成就仍按次数达成；
 * 四、领奖走同一发奖入口，绑定元宝按配置逐条发放。
 *
 * 走 `dist/`，前置 `npm run build`。用法：npm run test:e2e:achievement-level-rebirth
 */
const { spawn } = require("node:child_process");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const SERVER_DIR = path.join(__dirname, "..");
const { seedGrowthFixture } = require("./lib/config-fixtures.cjs");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "level-rebirth-admin";

let passed = 0;
const failures = [];
function check(ok, label, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`  [OK] ${label}${detail ? " —— " + detail : ""}`);
    return true;
  }
  failures.push(label);
  console.log(`  [!!] ${label}${detail ? " —— " + detail : ""}`);
  return false;
}
function checkEqual(actual, expected, label) {
  return check(actual === expected, `${label}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`);
}
function group(title) {
  console.log(`\n▶ ${title}`);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
      JWT_SECRET: "e2e-achievement-level-rebirth-secret",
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
  throw new Error("等待服务启动超时");
}

async function stopServer(server) {
  if (server.child.exitCode === null && !server.child.signalCode) {
    server.child.kill("SIGTERM");
    await sleep(300);
    if (server.child.exitCode === null && !server.child.signalCode) server.child.kill("SIGKILL");
  }
}

const ADMIN_ZONE = 1;
const CODE = { ok: 0, paramInvalid: 40000, rebirthLevelNotEnough: 50157 };

async function api(baseUrl, method, route, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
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

(async () => {
  const dbPath = path.join(os.tmpdir(), `olua-e2e-achievement-level-rebirth-${Date.now()}.db`);
  // #1604：启动一行都不写 —— 先起一次建表，停服后由夹具写曲线，再起
  let server = await startServer(dbPath);
  await stopServer(server);
  seedGrowthFixture(dbPath, { maxLevel: 60 });
  server = await startServer(dbPath);
  const { baseUrl } = server;
  try {
    group("零、准备：管理员、玩家、在线角色");
    const adminReg = await api(baseUrl, "POST", "admin/auth/register", {
      body: { username: "ach_lr_admin", password: "pass1234", registerCode: ADMIN_CODE },
    });
    const adminToken = adminReg.data && adminReg.data.token;
    checkEqual(adminReg.data && adminReg.data.admin.role, "super_admin", "超管已注册");
    const reg = await api(baseUrl, "POST", "auth/register", {
      body: { username: "ach_lr_player", password: "pass1234" },
    });
    const token = reg.data && reg.data.token;
    const created = await api(baseUrl, "POST", "roles", {
      token, body: { name: "转生成就侠", occupation: "1", sex: "1" },
    });
    const roleId = created.data && created.data.id;
    check(!!(adminToken && token && roleId), "玩家角色已建好", String(roleId));
    await api(baseUrl, "POST", `roles/${roleId}/select`, { token });

    const patchRole = (body) => api(baseUrl, "PATCH", `admin/roles/${roleId}`, {
      token: adminToken, zoneId: ADMIN_ZONE, body,
    });
    const makeAchievement = (label, type, count, bindGold) =>
      api(baseUrl, "POST", "admin/achievements", {
        token: adminToken, zoneId: ADMIN_ZONE,
        body: {
          category: type === "rebirth" ? "rebirth" : "level", label, description: `${label} 说明`,
          condition: { type, target: "", count },
          rewards: { bindGold, exp: 0, items: [] },
        },
      });
    const mine = async () => {
      const result = await api(baseUrl, "GET", "achievements/me", { token });
      return (result.data && result.data.achievements) || [];
    };
    const viewOf = (rows, label) => rows.find((item) => item.label === label);
    const claim = (id) => api(baseUrl, "POST", "achievements/claim", { token, body: { achievementId: id } });
    const rebirth = async () => {
      const role = (await api(baseUrl, "GET", `roles/${roleId}`, { token })).data;
      return api(baseUrl, "POST", `roles/${roleId}/rebirth`, { token, body: { revision: role.revision } });
    };

    group("一、配置 60 级 + 1 转 + 2 转三条成就（rebirth 类型须被服务端接受）");
    const aLevel = await makeAchievement("六十而顺", "level", 60, 1000);
    const aRebirth1 = await makeAchievement("一转新生", "rebirth", 1, 5000);
    const aRebirth2 = await makeAchievement("二转蜕变", "rebirth", 2, 9000);
    check(aLevel.code === CODE.ok && aRebirth1.code === CODE.ok && aRebirth2.code === CODE.ok,
      "level / rebirth 成就均被接受", `${aLevel.message} / ${aRebirth1.message} / ${aRebirth2.message}`);
    const badType = await makeAchievement("非法类型", "rebirth_times", 1, 100);
    checkEqual(badType.code, CODE.paramInvalid, "未知条件类型被拒绝（40000）");

    group("二、1 级未转：三条成就均未达成");
    let rows = await mine();
    checkEqual(rows.length, 3, "快照返回三条成就");
    checkEqual(viewOf(rows, "六十而顺").progress, 1, "等级成就进度 = 当前累计等级 1");
    checkEqual(viewOf(rows, "六十而顺").achieved, false, "等级成就未达成");
    checkEqual(viewOf(rows, "一转新生").progress, 0, "1 转成就进度 0");
    checkEqual(viewOf(rows, "二转蜕变").progress, 0, "2 转成就进度 0/2（尚未转生）");
    checkEqual(viewOf(rows, "二转蜕变").achieved, false, "2 转成就未达成");

    group("三、升到 60 级：等级成就达成，转生成就仍锁");
    checkEqual((await patchRole({ level: 60 })).code, CODE.ok, "管理端把角色等级改成 60");
    rows = await mine();
    checkEqual(viewOf(rows, "六十而顺").progress, 60, "等级成就进度 60/60");
    checkEqual(viewOf(rows, "六十而顺").achieved, true, "60 级成就达成");
    checkEqual(viewOf(rows, "一转新生").achieved, false, "未转生，1 转成就仍未达成");
    const lvClaim = await claim(viewOf(rows, "六十而顺").id);
    checkEqual(lvClaim.code, CODE.ok, "领取 60 级成就");
    checkEqual(lvClaim.data && lvClaim.data.bindGold, 1000, "发放 60 级成就绑定元宝 1000");

    group("四、完成第 1 转：当前等级回 1，累计等级 61 —— 等级成就不倒退，1 转成就达成");
    checkEqual((await api(baseUrl, "POST", "admin/rebirths", {
      token: adminToken, zoneId: ADMIN_ZONE, body: { levelNeed: 60 },
    })).code, CODE.ok, "配置第 1 转（累计等级 60）");
    const rb1 = await rebirth();
    checkEqual(rb1.code, CODE.ok, "发起第 1 转", rb1.message);
    const role1 = (await api(baseUrl, "GET", `roles/${roleId}`, { token })).data;
    checkEqual(role1.level, 1, "转生后当前等级回到 1");
    checkEqual(role1.reborn, 1, "转生次数 = 1");
    checkEqual(role1.totalLevel, 61, "累计等级 = 61");
    rows = await mine();
    checkEqual(viewOf(rows, "六十而顺").achieved, true, "累计等级 61 ≥ 60，60 级成就仍达成（不按当前等级倒退）");
    checkEqual(viewOf(rows, "一转新生").progress, 1, "1 转成就进度 1/1");
    checkEqual(viewOf(rows, "一转新生").achieved, true, "1 转成就达成");
    checkEqual(viewOf(rows, "二转蜕变").achieved, false, "2 转成就未达成");
    const rbClaim1 = await claim(viewOf(rows, "一转新生").id);
    checkEqual(rbClaim1.code, CODE.ok, "领取 1 转成就");
    checkEqual(rbClaim1.data && rbClaim1.data.bindGold, 5000, "发放 1 转成就绑定元宝 5000");

    group("五、完成第 2 转：2 转成就达成，1 转成就保持已领");
    checkEqual((await api(baseUrl, "POST", "admin/rebirths", {
      token: adminToken, zoneId: ADMIN_ZONE, body: { levelNeed: 120 },
    })).code, CODE.ok, "配置第 2 转（累计等级 120）");
    const early = await rebirth();
    checkEqual(early.code, CODE.rebirthLevelNotEnough, "累计等级 61 不够 120，不能提前转生（50157）");
    checkEqual((await patchRole({ level: 60 })).code, CODE.ok, "练回当前等级 60（累计 120）");
    const rb2 = await rebirth();
    checkEqual(rb2.code, CODE.ok, "发起第 2 转", rb2.message);
    const role2 = (await api(baseUrl, "GET", `roles/${roleId}`, { token })).data;
    checkEqual(role2.reborn, 2, "转生次数 = 2");
    checkEqual(role2.totalLevel, 121, "累计等级 = 121");
    rows = await mine();
    checkEqual(viewOf(rows, "二转蜕变").progress, 2, "2 转成就进度 2/2");
    checkEqual(viewOf(rows, "二转蜕变").achieved, true, "2 转成就达成");
    checkEqual(viewOf(rows, "一转新生").claimed, true, "1 转成就保持已领");
    const rbClaim2 = await claim(viewOf(rows, "二转蜕变").id);
    checkEqual(rbClaim2.code, CODE.ok, "领取 2 转成就");
    checkEqual(rbClaim2.data && rbClaim2.data.bindGold, 9000, "发放 2 转成就绑定元宝 9000");
  } finally {
    await stopServer(server);
  }
  if (failures.length === 0) {
    console.log(`\n成就等级/转生判定 e2e 全通过（共 ${passed} 条断言）`);
    process.exit(0);
  }
  console.log(`\nFAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
  failures.forEach((item, i) => console.log(`  ${i + 1}. ${item}`));
  process.exit(1);
})().catch((error) => {
  console.error("e2e 执行异常：", error);
  process.exit(1);
});
