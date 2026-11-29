#!/usr/bin/env node
/**
 * 服务端 e2e：传送点配置（#1434）
 *
 * 传送点是**表演配置**：一张表就是「哪张图的哪个位置、传去哪张图哪个落点、叫什么名字」，
 * 玩家踩上去触发换图的判定归地图模块（后续接）—— 这一套钉住的是「运营能把传送点配出来」：
 *
 * 1. **出厂就有**：快照里 2 行示例（新手村 ↔ 三王洞府往返），列表能读、计数对；
 * 2. **能建**：POST 一行 → 入库、自增 id、列表跟着变；
 * 3. **校验是真的**：所在图 / 目标图不存在 → 404 `50032`（与地图详情同一个业务码）；
 *    名字空 / 坐标不是数字 → 400；**不判坐标越界**（表演配置，口径与踩点判定一起归地图模块）；
 * 4. **能改能删**：PATCH 部分更新（改图也过图存在校验）；删完再删 404（`50052`）；
 * 5. **动画帧文件**（#1439）：`GET animations` 扫盘出可选清单（keys 非空、格式对、已排序），
 *    `effect` 能建 / 能改 / 能置空（空 = 不播）；路径逃逸形状 → 400（只校验格式不校验素材存在）；
 * 6. **权限与契约**：观察员能读、写 403；无令牌 401；五个 operation 在 openapi.json 里，
 *    写模型不含 `id`（路径里已经有了），读权限 `gameConfig:read`、写 `gameConfig:write`。
 *
 * 用法：npm run test:e2e:teleport（前置 npm run build）
 */
const { spawn } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");
const os = require("node:os");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "teleport-code";

//#region 断言小工具（与其余几套同一骨架）

let passed = 0;
let failed = 0;
const failures = [];

function group(title) {
  console.log(`\n▶ ${title}`);
}

function check(condition, label) {
  if (condition) {
    passed += 1;
    return true;
  }
  failed += 1;
  failures.push(label);
  console.log(`  ✗ ${label}`);
  return false;
}

function checkEqual(actual, expected, label) {
  return check(actual === expected, `${label}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`);
}

//#endregion

/** 取一个空闲端口 */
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

/** 起一台服务并等它就绪（内存库：每次跑都是出厂形态，2 行示例传送点来自 config-sync.sql） */
async function startServer(env) {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", ENTRY], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(port),
      API_PREFIX: "api",
      DB_PATH: ":memory:",
      JWT_SECRET: "e2e-teleport-secret",
      JWT_EXPIRES_IN: "1h",
      ADMIN_REGISTER_CODE: ADMIN_CODE,
      LOG_REQUESTS: "false",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const serverErrors = [];
  child.stderr.on("data", (chunk) => serverErrors.push(String(chunk)));

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`服务进程提前退出（code=${child.exitCode}）\n${serverErrors.join("")}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return { baseUrl, kill: () => child.kill("SIGTERM") };
    } catch {
      /* 还没起来 */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("等待服务启动超时");
}

/** 发一次请求，返回 { status, body }（body 是唯一包裹体） */
/** 管理端请求所在的区（#960）：一个 e2e 进程只在一个区里干活，管理端请求统一带它 */
const ADMIN_ZONE = 1;

async function api(baseUrl, method, route, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}${route}`, {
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
  return { status: response.status, body };
}

/** 注册并登录一个管理员，返回 token（第一个注册者自动是超级管理员） */
async function registerAdmin(baseUrl, username, password) {
  const login = await api(baseUrl, "POST", "/api/admin/auth/login", { body: { zoneId: ADMIN_ZONE, username, password } });
  if (login.body?.data?.token) return login.body.data.token;
  await api(baseUrl, "POST", "/api/admin/auth/register", { body: { username, password, registerCode: ADMIN_CODE } });
  const retry = await api(baseUrl, "POST", "/api/admin/auth/login", { body: { zoneId: ADMIN_ZONE, username, password } });
  return retry.body?.data?.token;
}

/** 一条合法的传送点入参（图 0 → 图 62 都是出厂真实存在的图） */
function teleportOf(overrides = {}) {
  return { mapId: "0", label: "前往三王洞府", x: 1000, y: -800, toMapId: "62", toX: 480, toY: -320, ...overrides };
}

/** 出厂期望从配置快照取（不锁死具体行 —— 锁的是「列表返回的就是库里那几行」） */
const configSnapshot = require("./lib/config-snapshot.cjs");

async function main() {
  const server = await startServer({});
  try {
    const base = server.baseUrl;
    const token = await registerAdmin(base, "teleportroot", "Teleport#1");
    check(Boolean(token), "超管注册并登录成功");

    //#region 一、出厂状态

    group("一、出厂状态：快照里的示例行原样可读");

    const seedRows = configSnapshot.rows("teleports");
    check(Array.isArray(seedRows) && seedRows.length > 0, "出厂快照的 teleports 段非空", String(seedRows?.length));

    const list = await api(base, "GET", "/api/admin/teleports", { token, zoneId: ADMIN_ZONE });
    checkEqual(list.status, 200, "能读传送点列表");
    const rows = list.body?.data?.list ?? [];
    checkEqual(list.body?.data?.total, seedRows.length, "列表 total = 快照行数（出厂就是快照里那几行）");
    checkEqual(rows.length, seedRows.length, "第一页条数 = total（出厂 2 行，一页装得下）");
    check(
      rows.every((row) => typeof row.id === "number" && typeof row.mapId === "string" && typeof row.toMapId === "string"),
      "每行都带 id / mapId / toMapId（DTO 形状完整）",
    );
    check(
      rows.every((row) => seedRows.some((seed) => String(seed.mapId) === row.mapId && String(seed.toMapId) === row.toMapId)),
      "列表行与快照行一一对应（同一批示例）",
    );

    //#endregion

    //#region 二、新建

    group("二、新建：POST 一行 → 入库、自增 id、列表跟着变");

    const created = await api(base, "POST", "/api/admin/teleports", { token, zoneId: ADMIN_ZONE, body: teleportOf() });
    checkEqual(created.status, 201, "新建成功（POST 默认 201）");
    const createdId = created.body?.data?.id;
    check(Number.isInteger(createdId) && createdId > 0, "自增 id 回来了", String(createdId));
    checkEqual(created.body?.data?.mapId, "0", "所在图原样返回");
    checkEqual(created.body?.data?.toMapId, "62", "目标图原样返回");
    checkEqual(created.body?.data?.effect, "", "不传 effect → 缺省空串（不播动画）");

    const afterCreate = await api(base, "GET", "/api/admin/teleports", { token, zoneId: ADMIN_ZONE });
    checkEqual(afterCreate.body?.data?.total, seedRows.length + 1, "列表 total 跟着 +1");

    //#endregion

    //#region 三、校验

    group("三、校验：图不存在 / 字段非法，各自的码");

    const badMap = await api(base, "POST", "/api/admin/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: teleportOf({ mapId: "99999" }),
    });
    checkEqual(badMap.status, 404, "所在图不存在 → 404");
    checkEqual(badMap.body?.code, 50032, "业务码是 MAP_NOT_FOUND（与地图详情同一个码）");

    const badToMap = await api(base, "POST", "/api/admin/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: teleportOf({ toMapId: "99999" }),
    });
    checkEqual(badToMap.status, 404, "目标图不存在 → 404（同一个 50032）");

    const badLabel = await api(base, "POST", "/api/admin/teleports", { token, zoneId: ADMIN_ZONE, body: teleportOf({ label: "" }) });
    checkEqual(badLabel.status, 400, "名字为空 → 400");
    const badCoord = await api(base, "POST", "/api/admin/teleports", { token, zoneId: ADMIN_ZONE, body: teleportOf({ x: "abc" }) });
    checkEqual(badCoord.status, 400, "坐标不是数字 → 400");

    // 表演配置刻意不做坐标越界判定：图外坐标也放行（口径与踩点判定一起归地图模块）
    const outOfBounds = await api(base, "POST", "/api/admin/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: teleportOf({ x: 999999, y: 999999 }),
    });
    checkEqual(outOfBounds.status, 201, "图外坐标也放行（不判越界 —— 表演配置，口径归地图模块）");
    // 这行只是验「不判越界」，验完就删，别污染后面「回到出厂行数」的对账
    await api(base, "DELETE", `/api/admin/teleports/${outOfBounds.body?.data?.id}`, { token, zoneId: ADMIN_ZONE });

    //#endregion

    //#region 四、编辑与删除

    group("四、编辑与删除：PATCH 部分更新，删完再删 404");

    const patched = await api(base, "PATCH", `/api/admin/teleports/${createdId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "改个名字", toX: 500.5 },
    });
    checkEqual(patched.status, 200, "PATCH 成功");
    checkEqual(patched.body?.data?.label, "改个名字", "改了的字段生效");
    checkEqual(patched.body?.data?.toX, 500.5, "落点 x 部分更新");
    checkEqual(patched.body?.data?.x, 1000, "没传的字段保持原值");

    const patchBadMap = await api(base, "PATCH", `/api/admin/teleports/${createdId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { toMapId: "99999" },
    });
    checkEqual(patchBadMap.status, 404, "PATCH 改到不存在的图 → 404（50032）");
    checkEqual(patchBadMap.body?.code, 50032, "业务码同 MAP_NOT_FOUND");

    const patchMissing = await api(base, "PATCH", "/api/admin/teleports/999999", {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "x" },
    });
    checkEqual(patchMissing.status, 404, "PATCH 不存在的传送点 → 404");
    checkEqual(patchMissing.body?.code, 50052, "业务码是 TELEPORT_NOT_FOUND");

    const removed = await api(base, "DELETE", `/api/admin/teleports/${createdId}`, { token, zoneId: ADMIN_ZONE });
    checkEqual(removed.status, 200, "删除成功");
    checkEqual(removed.body?.data?.removed, 1, "删掉了 1 行");
    const removeAgain = await api(base, "DELETE", `/api/admin/teleports/${createdId}`, { token, zoneId: ADMIN_ZONE });
    checkEqual(removeAgain.status, 404, "再删同一个 → 404（50052）");

    const afterRemove = await api(base, "GET", "/api/admin/teleports", { token, zoneId: ADMIN_ZONE });
    checkEqual(afterRemove.body?.data?.total, seedRows.length, "列表回到出厂行数");

    //#endregion

    //#region 五、筛选与排序

    group("五、筛选与排序：mapId 按所在图筛，keyword 模糊匹配名字");

    const byMap = await api(base, "GET", "/api/admin/teleports?mapId=0", { token, zoneId: ADMIN_ZONE });
    check(
      (byMap.body?.data?.list ?? []).every((row) => row.mapId === "0"),
      "mapId=0 只回所在图 0 的行",
      String(byMap.body?.data?.list?.length),
    );
    const byKeyword = await api(base, "GET", "/api/admin/teleports?keyword=三王洞府", { token, zoneId: ADMIN_ZONE });
    checkEqual(byKeyword.body?.data?.total, 1, "keyword 模糊匹配名字（只有「前往三王洞府」那行含这个词）");

    //#endregion

    //#region 六、动画帧文件（#1439）

    group("六、动画帧文件：扫盘清单 + effect 字段的建改读与校验");

    const anims = await api(base, "GET", "/api/admin/teleports/animations", { token, zoneId: ADMIN_ZONE });
    checkEqual(anims.status, 200, "动画清单能读");
    const animKeys = anims.body?.data?.keys ?? [];
    check(animKeys.length > 0, "清单非空（客户端 resources/effect 里有图集）", String(animKeys.length));
    check(
      animKeys.every((key) => /^effect\/[\w@][\w@/-]*$/.test(key) && !key.endsWith(".plist") && !key.endsWith(".png")),
      "每个 key 都是 effect/ 下的图集路径（去扩展名）",
    );
    check(animKeys.every((key, i) => i === 0 || key >= animKeys[i - 1]), "清单按路径排序（稳定顺序给下拉用）");
    check(String(anims.body?.data?.dir ?? "").includes("effect"), "返回的扫描目录指向 effect/（排查挂载用）");

    const firstAnim = animKeys[0];
    const withAnim = await api(base, "POST", "/api/admin/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: teleportOf({ label: "带动画的传送点", effect: firstAnim }),
    });
    checkEqual(withAnim.status, 201, "带 effect 新建成功");
    checkEqual(withAnim.body?.data?.effect, firstAnim, "effect 原样入库返回");
    const animId = withAnim.body?.data?.id;

    const patchedAnim = await api(base, "PATCH", `/api/admin/teleports/${animId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { effect: animKeys[animKeys.length - 1] },
    });
    checkEqual(patchedAnim.status, 200, "PATCH 换一个动画成功");
    checkEqual(patchedAnim.body?.data?.effect, animKeys[animKeys.length - 1], "换过去的动画生效");

    const patchNoAnim = await api(base, "PATCH", `/api/admin/teleports/${animId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { effect: "" },
    });
    checkEqual(patchNoAnim.status, 200, "effect 空串合法（= 不播动画）");
    checkEqual(patchNoAnim.body?.data?.effect, "", "置空生效");

    const badEffect = await api(base, "POST", "/api/admin/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: teleportOf({ effect: "../escape" }),
    });
    checkEqual(badEffect.status, 400, "路径逃逸形状 → 400（只校验格式不校验素材存在）");

    // 只验行为，验完删掉，别污染后面「回到出厂行数」的对账
    await api(base, "DELETE", `/api/admin/teleports/${animId}`, { token, zoneId: ADMIN_ZONE });

    //#endregion

    //#region 七、权限

    group("七、权限：观察员能读，写 403；无令牌 401");

    const viewerToken = await registerAdmin(base, "teleportviewer", "Teleport#2");
    const viewerId = (await api(base, "GET", "/api/admin/admins", { token })).body?.data?.list?.find(
      (row) => row.username === "teleportviewer",
    )?.id;
    const demote = await api(base, "PATCH", `/api/admin/admins/${viewerId}`, { token, body: { role: "viewer" } });
    checkEqual(demote.status, 200, "把第二个管理员降为只读观察员");

    checkEqual((await api(base, "GET", "/api/admin/teleports", { token: viewerToken, zoneId: ADMIN_ZONE })).status, 200, "观察员可读列表");
    checkEqual(
      (await api(base, "POST", "/api/admin/teleports", { token: viewerToken, zoneId: ADMIN_ZONE, body: teleportOf() })).status,
      403,
      "观察员新建 → 403（他没有 gameConfig:write）",
    );
    checkEqual(
      (await api(base, "DELETE", "/api/admin/teleports/1", { token: viewerToken, zoneId: ADMIN_ZONE })).status,
      403,
      "观察员删除 → 403",
    );
    checkEqual((await api(base, "POST", "/api/admin/teleports", { body: teleportOf() })).status, 401, "无令牌 → 401");

    //#endregion

    //#region 八、文档契约

    group("八、文档契约：五个 operation + 写模型不含 id");

    const docsResponse = await fetch(`${base}/api-docs-json`);
    const doc = await docsResponse.json();
    checkEqual(docsResponse.status, 200, "能取到 openapi.json");
    const listOp = doc.paths?.["/api/admin/teleports"]?.get;
    const animsOp = doc.paths?.["/api/admin/teleports/animations"]?.get;
    const createOp = doc.paths?.["/api/admin/teleports"]?.post;
    const updateOp = doc.paths?.["/api/admin/teleports/{id}"]?.patch;
    const deleteOp = doc.paths?.["/api/admin/teleports/{id}"]?.delete;
    check(Boolean(listOp), "GET /admin/teleports 在文档里");
    check(Boolean(animsOp), "GET /admin/teleports/animations 在文档里（#1439）");
    check(Boolean(createOp), "POST /admin/teleports 在文档里");
    check(Boolean(updateOp), "PATCH /admin/teleports/{id} 在文档里");
    check(Boolean(deleteOp), "DELETE /admin/teleports/{id} 在文档里");
    checkEqual(listOp?.operationId, "adminTeleport.list", "列表的 operationId 稳定（生成物按它建方法名）");
    checkEqual(animsOp?.operationId, "adminTeleport.animations", "动画清单的 operationId");
    checkEqual(createOp?.operationId, "adminTeleport.create", "新建的 operationId");
    checkEqual(updateOp?.operationId, "adminTeleport.update", "编辑的 operationId");
    checkEqual(deleteOp?.operationId, "adminTeleport.delete", "删除的 operationId");
    checkEqual(listOp?.["x-olua-permissions"]?.join(","), "gameConfig:read", "读要 gameConfig:read");
    checkEqual(animsOp?.["x-olua-permissions"]?.join(","), "gameConfig:read", "动画清单也是读权限");
    checkEqual(createOp?.["x-olua-permissions"]?.join(","), "gameConfig:write", "写要 gameConfig:write");
    checkEqual(deleteOp?.["x-olua-permissions"]?.join(","), "gameConfig:write", "删除也要写权限");

    const schemas = doc.components?.schemas ?? {};
    checkEqual(
      Object.keys(schemas.CreateTeleportDto?.properties ?? {}).sort().join(","),
      "effect,label,mapId,toMapId,toX,toY,x,y",
      "新建写模型八个字段：**没有 id**（自增主键，不让人填）",
    );
    checkEqual(
      Object.keys(schemas.TeleportDto?.properties ?? {}).sort().join(","),
      "effect,id,label,mapId,toMapId,toX,toY,updatedAt,x,y",
      "读模型十个字段（含 id 与 updatedAt 与 effect）",
    );

    //#endregion

    console.log(`\n${failed === 0 ? "✅" : "❌"} 传送点配置 e2e：${passed} 条通过 / ${failed} 条失败`);
    if (failed > 0) {
      failures.forEach((item) => console.log(`   · ${item}`));
      process.exitCode = 1;
    }
  } finally {
    server.kill();
  }
}

main().catch((error) => {
  console.error("✗ e2e 异常：", error);
  process.exitCode = 1;
});
