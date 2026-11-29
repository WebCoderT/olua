#!/usr/bin/env node
/**
 * 服务端 e2e：世界地图编辑器（#1470）
 *
 * 世界地图 = 节点（库里哪张图摆在画布哪）+ 连线（图对之间的一条线，无向，实/虚两种线型）。
 * 连线只是**传送关系的占位**（触发逻辑归地图模块，后续接），这一套钉住的是「运营能把世界地图画出来」：
 *
 * 1. **出厂为空**：快照两段都是 0 行（画布是运营画出来的，出厂没有预置摆位）；
 *    客户端快照 `GET /game-config` 里 `worldMapNodes` / `worldMapEdges` 两段存在；
 * 2. **能摆**：PUT 节点（upsert，id = mapId）→ 入库、可挪位、全量 GET 跟着变；
 * 3. **校验是真的**：图不存在 → 404 `50032`；坐标不是数字 / 越出画布 → 400；
 * 4. **能连线**：POST 边（两端必须已摆上画布）→ 无向归一化（A→B 与 B→A 是同一条）；
 *    自连 / 重复连线 / 端点没摆 → 400；线型只能是 solid / dashed；
 * 5. **能改能删**：PATCH 改线型；删边后边列表少一条；删节点**级联删它的连线**；
 *    不存在的连线 → 404 `50053`；
 * 6. **权限与契约**：观察员能读、写 403；无令牌 401；六个 operation 在 openapi.json 里。
 *
 * 用法：npm run test:e2e:world-map（前置 npm run build）
 */
const { spawn } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "world-map-code";

//#region 断言小工具（与其余几套同一骨架）

let passed = 0;
let failed = 0;
const failures = [];

function group(title) {
  console.log(`\n▶ ${title}`);
}

function check(condition, label, detail) {
  if (condition) {
    passed += 1;
    return true;
  }
  failed += 1;
  failures.push(label);
  console.log(`  ✗ ${label}${detail !== undefined ? `（${detail}）` : ""}`);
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

/** 起一台服务并等它就绪（内存库：每次跑都是出厂形态，maps 段来自 config-sync.sql） */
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
      JWT_SECRET: "e2e-world-map-secret",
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

/** 出厂快照期望（不锁死具体行 —— 锁的是「接口返回的就是库里那几行」） */
const configSnapshot = require("./lib/config-snapshot.cjs");

async function main() {
  const server = await startServer({});
  try {
    const base = server.baseUrl;
    const token = await registerAdmin(base, "worldmaproot", "WorldMap#1");
    check(Boolean(token), "超管注册并登录成功");

    //#region 一、出厂状态

    group("一、出厂状态：画布为空，快照两段存在");

    const seedNodes = configSnapshot.optionalRows("world_map_nodes");
    const seedEdges = configSnapshot.optionalRows("world_map_edges");
    checkEqual(seedNodes.length, 0, "出厂快照 world_map_nodes 段为空（画布是运营画出来的）");
    checkEqual(seedEdges.length, 0, "出厂快照 world_map_edges 段为空");

    const worldMap = await api(base, "GET", "/api/admin/world-map", { token, zoneId: ADMIN_ZONE });
    checkEqual(worldMap.status, 200, "能读世界地图全量");
    checkEqual((worldMap.body?.data?.nodes ?? null)?.length, 0, "出厂节点数 = 0");
    checkEqual((worldMap.body?.data?.edges ?? null)?.length, 0, "出厂连线数 = 0");

    // 客户端快照要玩家令牌：注册一个号只为了读这一份
    const player = await api(base, "POST", "/api/auth/register", { body: { username: "worldmap_player", password: "pass1234" } });
    const playerToken = player.body?.data?.token;
    const snapshot = await api(base, "GET", "/api/game-config", { token: playerToken });
    checkEqual(snapshot.status, 200, "客户端快照可读");
    check(Array.isArray(snapshot.body?.data?.worldMapNodes), "客户端快照带 worldMapNodes 段");
    check(Array.isArray(snapshot.body?.data?.worldMapEdges), "客户端快照带 worldMapEdges 段");

    //#endregion

    //#region 二、摆节点

    group("二、摆节点：upsert 语义，id = mapId");

    const put0 = await api(base, "PUT", "/api/admin/world-map/nodes/0", {
      token,
      zoneId: ADMIN_ZONE,
      body: { x: 120, y: 300 },
    });
    checkEqual(put0.status, 200, "能摆第一张图");
    checkEqual(put0.body?.data?.mapId, "0", "返回节点带 mapId");
    checkEqual(put0.body?.data?.x, 120, "返回节点坐标 x 原样入库");

    const put62 = await api(base, "PUT", "/api/admin/world-map/nodes/62", {
      token,
      zoneId: ADMIN_ZONE,
      body: { x: 600, y: 150 },
    });
    checkEqual(put62.status, 200, "能摆第二张图");

    const move0 = await api(base, "PUT", "/api/admin/world-map/nodes/0", {
      token,
      zoneId: ADMIN_ZONE,
      body: { x: 150, y: 280 },
    });
    checkEqual(move0.status, 200, "同图重复 PUT = 挪位（不报重复）");
    checkEqual(move0.body?.data?.x, 150, "挪位后的 x 生效");

    const afterPut = await api(base, "GET", "/api/admin/world-map", { token, zoneId: ADMIN_ZONE });
    checkEqual((afterPut.body?.data?.nodes ?? []).length, 2, "全量里恰好两个节点");
    checkEqual((afterPut.body?.data?.nodes ?? []).map((n) => n.mapId).join(","), "0,62", "节点按 mapId 排序");

    const badMap = await api(base, "PUT", "/api/admin/world-map/nodes/99999", {
      token,
      zoneId: ADMIN_ZONE,
      body: { x: 100, y: 100 },
    });
    checkEqual(badMap.status, 404, "图不存在 → 404");
    checkEqual(badMap.body?.code, 50032, "图不存在业务码 = MAP_NOT_FOUND（50032）");

    const badCoordType = await api(base, "PUT", "/api/admin/world-map/nodes/0", {
      token,
      zoneId: ADMIN_ZONE,
      body: { x: "abc", y: 100 },
    });
    checkEqual(badCoordType.status, 400, "坐标不是数字 → 400");

    const badCoordRange = await api(base, "PUT", "/api/admin/world-map/nodes/0", {
      token,
      zoneId: ADMIN_ZONE,
      body: { x: 999999, y: -5 },
    });
    checkEqual(badCoordRange.status, 400, "坐标越出画布 → 400");

    //#endregion

    //#region 三、连线

    group("三、连线：无向归一化，两端必须已摆上画布");

    const edge = await api(base, "POST", "/api/admin/world-map/edges", {
      token,
      zoneId: ADMIN_ZONE,
      body: { fromMapId: "0", toMapId: "62", style: "dashed" },
    });
    checkEqual(edge.status, 201, "能连一条虚线");
    checkEqual(edge.body?.data?.fromMapId, "0", "归一化后 from = 字典序较小端");
    checkEqual(edge.body?.data?.toMapId, "62", "归一化后 to = 字典序较大端");
    checkEqual(edge.body?.data?.style, "dashed", "线型原样入库");
    const edgeId = edge.body?.data?.id;
    check(typeof edgeId === "number", "返回连线自增 id");

    const reverse = await api(base, "POST", "/api/admin/world-map/edges", {
      token,
      zoneId: ADMIN_ZONE,
      body: { fromMapId: "62", toMapId: "0" },
    });
    checkEqual(reverse.status, 400, "反向重复连线 → 400（无向，A→B 与 B→A 是同一条）");

    const selfEdge = await api(base, "POST", "/api/admin/world-map/edges", {
      token,
      zoneId: ADMIN_ZONE,
      body: { fromMapId: "0", toMapId: "0" },
    });
    checkEqual(selfEdge.status, 400, "自连 → 400");

    const floating = await api(base, "POST", "/api/admin/world-map/edges", {
      token,
      zoneId: ADMIN_ZONE,
      body: { fromMapId: "0", toMapId: "99999" },
    });
    checkEqual(floating.status, 400, "端点没摆上画布 → 400（悬空线画不出来）");

    const badStyle = await api(base, "POST", "/api/admin/world-map/edges", {
      token,
      zoneId: ADMIN_ZONE,
      body: { fromMapId: "0", toMapId: "62", style: "dotted" },
    });
    checkEqual(badStyle.status, 400, "线型只能是 solid / dashed → 400");

    //#endregion

    //#region 四、改线型与删边

    group("四、改线型与删边");

    const patchEdge = await api(base, "PATCH", `/api/admin/world-map/edges/${edgeId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { style: "solid" },
    });
    checkEqual(patchEdge.status, 200, "能改线型");
    checkEqual(patchEdge.body?.data?.style, "solid", "改后的线型生效");

    const patchBadStyle = await api(base, "PATCH", `/api/admin/world-map/edges/${edgeId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { style: "bold" },
    });
    checkEqual(patchBadStyle.status, 400, "改线型也只能 solid / dashed → 400");

    // —— 弧度（#1495）：部分更新，style 与 curve 互不覆盖 ——

    const patchCurve = await api(base, "PATCH", `/api/admin/world-map/edges/${edgeId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { curve: 42 },
    });
    checkEqual(patchCurve.status, 200, "能改弧度（只给 curve）");
    checkEqual(patchCurve.body?.data?.curve, 42, "弧度原样入库");
    checkEqual(patchCurve.body?.data?.style, "solid", "只改弧度不动线型（部分更新）");

    const patchStyleKeepsCurve = await api(base, "PATCH", `/api/admin/world-map/edges/${edgeId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { style: "dashed" },
    });
    checkEqual(patchStyleKeepsCurve.status, 200, "只改线型");
    checkEqual(patchStyleKeepsCurve.body?.data?.curve, 42, "只改线型不动弧度（部分更新）");

    const patchCurveBack = await api(base, "PATCH", `/api/admin/world-map/edges/${edgeId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { curve: 0 },
    });
    checkEqual(patchCurveBack.body?.data?.curve, 0, "curve = 0 能存（拉回直线，不是「清空」）");

    const patchCurveTooBig = await api(base, "PATCH", `/api/admin/world-map/edges/${edgeId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { curve: 99999 },
    });
    checkEqual(patchCurveTooBig.status, 400, "弧度越界 → 400");

    const patchCurveBadType = await api(base, "PATCH", `/api/admin/world-map/edges/${edgeId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { curve: "steep" },
    });
    checkEqual(patchCurveBadType.status, 400, "弧度不是数字 → 400");

    const patchNothing = await api(base, "PATCH", `/api/admin/world-map/edges/${edgeId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: {},
    });
    checkEqual(patchNothing.status, 400, "既不给线型也不给弧度 → 400（部分更新至少给一个）");

    // 快照侧：客户端契约要带 curve（否则 UI 退回按直线画，弧度白调）
    const snapshotAfter = await api(base, "GET", "/api/game-config", { token: playerToken });
    const snapshotEdge = (snapshotAfter.body?.data?.worldMapEdges ?? [])[0];
    check(snapshotEdge !== undefined, "快照里能拿到刚建的连线");
    checkEqual(snapshotEdge?.curve, 0, "客户端快照的连线带 curve（拉直后为 0）");

    const patchMissing = await api(base, "PATCH", "/api/admin/world-map/edges/999999", {
      token,
      zoneId: ADMIN_ZONE,
      body: { style: "solid" },
    });
    checkEqual(patchMissing.status, 404, "连线不存在 → 404");
    checkEqual(patchMissing.body?.code, 50053, "连线不存在业务码 = 50053");

    const removeEdge = await api(base, "DELETE", `/api/admin/world-map/edges/${edgeId}`, { token, zoneId: ADMIN_ZONE });
    checkEqual(removeEdge.status, 200, "能删连线");
    checkEqual(removeEdge.body?.data?.removed, 1, "删掉了 1 行");

    const removeEdgeAgain = await api(base, "DELETE", `/api/admin/world-map/edges/${edgeId}`, { token, zoneId: ADMIN_ZONE });
    checkEqual(removeEdgeAgain.status, 404, "删完再删 → 404");

    //#endregion

    //#region 五、删节点级联删线

    group("五、删节点级联删线");

    // 重新建一条 0 ↔ 62 的线，然后拿掉 62 —— 线必须跟着走
    const reEdge = await api(base, "POST", "/api/admin/world-map/edges", {
      token,
      zoneId: ADMIN_ZONE,
      body: { fromMapId: "0", toMapId: "62" },
    });
    checkEqual(reEdge.status, 201, "能重新连线（默认 solid）");

    const removeNode = await api(base, "DELETE", "/api/admin/world-map/nodes/62", { token, zoneId: ADMIN_ZONE });
    checkEqual(removeNode.status, 200, "能把图从画布上拿下来");
    checkEqual(removeNode.body?.data?.removed, 1, "删掉了 1 个节点");
    checkEqual(removeNode.body?.data?.removedEdges, 1, "级联删掉了它的 1 条连线");

    const afterCascade = await api(base, "GET", "/api/admin/world-map", { token, zoneId: ADMIN_ZONE });
    checkEqual((afterCascade.body?.data?.nodes ?? []).length, 1, "画布只剩 1 个节点");
    checkEqual((afterCascade.body?.data?.edges ?? []).length, 0, "连线随节点一起消失");

    const removeNodeAgain = await api(base, "DELETE", "/api/admin/world-map/nodes/62", { token, zoneId: ADMIN_ZONE });
    checkEqual(removeNodeAgain.status, 200, "重复删节点幂等（removed = 0）");
    checkEqual(removeNodeAgain.body?.data?.removed, 0, "重复删节点 removed = 0");

    //#endregion

    //#region 六、权限与契约

    group("六、权限与契约");

    const viewerToken = await registerAdmin(base, "worldmapviewer", "WorldMap#2");
    const viewerId = (await api(base, "GET", "/api/admin/admins", { token })).body?.data?.list?.find(
      (row) => row.username === "worldmapviewer",
    )?.id;
    const demote = await api(base, "PATCH", `/api/admin/admins/${viewerId}`, { token, body: { role: "viewer" } });
    checkEqual(demote.status, 200, "把第二个管理员降为只读观察员");

    checkEqual((await api(base, "GET", "/api/admin/world-map", { token: viewerToken, zoneId: ADMIN_ZONE })).status, 200, "观察员可读");
    checkEqual(
      (await api(base, "PUT", "/api/admin/world-map/nodes/0", { token: viewerToken, zoneId: ADMIN_ZONE, body: { x: 1, y: 1 } }))
        .status,
      403,
      "观察员写 → 403",
    );
    checkEqual(
      (await api(base, "DELETE", "/api/admin/world-map/edges/1", { token: viewerToken, zoneId: ADMIN_ZONE })).status,
      403,
      "观察员删 → 403",
    );
    checkEqual((await api(base, "GET", "/api/admin/world-map")).status, 401, "无令牌 → 401");

    const docsResponse = await fetch(`${base}/api-docs-json`);
    const doc = await docsResponse.json();
    checkEqual(docsResponse.status, 200, "能取到 openapi.json");
    const paths = doc.paths ?? {};
    check(Boolean(paths["/api/admin/world-map"]?.get), "GET /admin/world-map 在文档里");
    check(Boolean(paths["/api/admin/world-map/nodes/{id}"]?.put), "PUT /admin/world-map/nodes/{id} 在文档里");
    check(Boolean(paths["/api/admin/world-map/nodes/{id}"]?.delete), "DELETE /admin/world-map/nodes/{id} 在文档里");
    check(Boolean(paths["/api/admin/world-map/edges"]?.post), "POST /admin/world-map/edges 在文档里");
    check(Boolean(paths["/api/admin/world-map/edges/{id}"]?.patch), "PATCH /admin/world-map/edges/{id} 在文档里");
    check(Boolean(paths["/api/admin/world-map/edges/{id}"]?.delete), "DELETE /admin/world-map/edges/{id} 在文档里");

    const getOp = paths["/api/admin/world-map"]?.get;
    check(
      (getOp?.responses?.["200"]?.content?.["application/json"]?.schema ?? null) !== null,
      "GET /admin/world-map 带响应模型（gen-api 据此生成 worldMapApi）",
    );

    //#endregion

    console.log(`\n通过 ${passed} / 失败 ${failed}`);
    if (failed > 0) {
      console.log("\n失败清单：");
      for (const f of failures) console.log(`  - ${f}`);
      process.exitCode = 1;
    }
  } finally {
    server.kill();
  }
}

main().catch((error) => {
  console.error(`\n[!!] e2e 抛异常：${error?.stack ?? error}`);
  process.exitCode = 1;
});
