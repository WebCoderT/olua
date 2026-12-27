#!/usr/bin/env node
/**
 * 传送点成对派生落点专项 e2e（server/test/e2e-map-teleport-pair.cjs，issue #1587）
 *
 * 盯的不变量（改 `map_teleports` / 传送点写接口后必须全绿）：
 * 一、单边先建：目标图还没有回程门时，落点退图心（`landingFrom = "center"`、`backTeleportId = null`）
 * 二、成对之后：A→B 的 `toX / toY` **等于** B 图那扇回程门的 `landX / landY`（不是另存一份）
 * 三、联动：只改 B 图那扇门的进门站位，A 的落点立刻跟着变 —— 快照同源
 * 四、唯一配对：一对图之间放第二扇门 → 400，文案能指认跟哪一行冲突
 * 五、默认站位：不传 `landX / landY` 时与门同 x、略低于门（避开门的挡位盒），且在本图内
 * 六、越界：进门站位落在图外 → 400
 * 七、删回程门：落点退到目标图复活点（`landingFrom = "revive"`），`backTeleportId` 变 null
 *
 * 为什么用临时 TMX 目录：地图行只能由 `POST /admin/maps` 从 `map/<id>/<id>.tmx` 解析后建出来
 * （#1446），e2e 不能依赖仓库里的真实资源（不同机器上的 map 目录不一样）。
 *
 * 用法：先 `npm run build`，再 `node test/e2e-map-teleport-pair.cjs`
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "test-secret";
process.env.LOG_REQUESTS = "false";
process.env.CORS_ORIGINS = "*";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

//#region 临时 TMX fixture（必须在 AppModule 之前定好目录）

/**
 * 两张 TMX 目录：
 * - `910`：20 × 15 格 × 128 = 2560 × 1920（A / B 两张服务端地图共用）；
 * - `911`：10 × 8 格 × 128 = 1280 × 1024（C，尺寸不同 —— 落点越界与图心都靠它区分）。
 */
const RES_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "olua-teleport-e2e-"));

function writeTmx(id, cols, rows) {
  const dir = path.join(RES_ROOT, "map", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, `${id}.tmx`),
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<map version="1.10" tiledversion="1.11.0" orientation="orthogonal" renderorder="right-down" ` +
      `width="${cols}" height="${rows}" tilewidth="128" tileheight="128" infinite="0" nextlayerid="2" nextobjectid="1">\n` +
      ` <layer id="1" name="ground" width="${cols}" height="${rows}">\n` +
      `  <data encoding="csv">0</data>\n` +
      ` </layer>\n` +
      `</map>\n`,
    "utf8",
  );
}

writeTmx("910", 20, 15);
writeTmx("911", 10, 8);
process.env.MAP_RESOURCES_DIR = RES_ROOT;

//#endregion

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { setupSwagger } = require("../dist/swagger/setup");

//#region 断言小工具（与其余 e2e 同款口径）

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

//#endregion

let baseUrl = "";

/** 管理端请求所在的区（#960）：一个 e2e 进程只在一个区里干活，管理端请求统一带它 */
const ADMIN_ZONE = 1;

async function api(method, path, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}/${path}`, {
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

/** 详情里那条「本图去哪张图」的门（每张图在这个用例里至多一条） */
function doorTo(detail, toMapId) {
  const list = (detail && detail.teleports) || [];
  return list.find((row) => row.toMapId === toMapId) || null;
}

(async () => {
  const app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
  app.setGlobalPrefix("api");
  app.useGlobalPipes(httpValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new TransformInterceptor());
  setupSwagger(app);
  await app.listen(0);
  baseUrl = `${await app.getUrl()}/api`;

  try {
    //#region 准备

    console.log("— 准备：超管 + 三张图 + 一个传送点模板 —");

    const admin = await api("POST", "admin/auth/register", {
      body: { username: "gm_teleport", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = admin.data.token;
    check(admin.code === 0 && !!adminToken, "准备：注册超管拿到令牌", admin.message);

    const mapA = await api("POST", "admin/maps", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "甲图", type: "1", level: 0, tmxId: "910" },
    });
    const mapB = await api("POST", "admin/maps", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "乙图", type: "1", level: 0, tmxId: "910" },
    });
    const mapC = await api("POST", "admin/maps", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "丙图", type: "1", level: 0, tmxId: "911" },
    });
    const mapAId = mapA.data && mapA.data.id;
    const mapBId = mapB.data && mapB.data.id;
    const mapCId = mapC.data && mapC.data.id;
    check(typeof mapAId === "string" && /^[0-9a-f-]{36}$/.test(mapAId), "地图 id 由服务端分配 UUID", String(mapAId));
    check(
      mapA.code === 0 && mapB.code === 0 && mapC.code === 0,
      "准备：三张地图建好（A/B 共用 TMX 910，C 用 911）",
      `${mapA.message}|${mapB.message}|${mapC.message}`,
    );
    check(
      mapA.data && mapA.data.width === 2560 && mapC.data && mapC.data.width === 1280,
      "准备：几何从 TMX 解析（A 2560 宽、C 1280 宽）",
      `${mapA.data && mapA.data.width}|${mapC.data && mapC.data.width}`,
    );

    const template = await api("POST", "admin/teleports", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "传送门" },
    });
    const teleportId = template.data && template.data.id;
    check(template.code === 0 && !!teleportId, "准备：传送点模板建好", template.message);

    //#endregion

    //#region 一、单边先建：落点退图心

    console.log("— 一、A→B 先建（B 还没有回程门）：落点退目标图图心 —");

    const ab = await api("POST", `admin/maps/${mapAId}/teleports`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { teleportId, x: 1000, y: -800, toMapId: mapBId, landX: 980, landY: -860 },
    });
    check(ab.code === 0 && ab.data, "A→B 放下（带进门站位 980/-860）", ab.message || JSON.stringify(ab.data));
    check(
      ab.data && ab.data.landX === 980 && ab.data.landY === -860,
      "写入回显本站进门站位（原样）",
      ab.data && `${ab.data.landX},${ab.data.landY}`,
    );
    check(ab.data && ab.data.landingFrom === "center", "没有回程门：落点来源标 center", ab.data && ab.data.landingFrom);
    check(ab.data && ab.data.backTeleportId === null, "没有回程门：backTeleportId 为 null", ab.data && ab.data.backTeleportId);
    check(
      ab.data && ab.data.toX === 1280 && ab.data.toY === -960,
      "没有回程门且没有复活点：落点退目标图图心（2560×1920 的一半）",
      ab.data && `${ab.data.toX},${ab.data.toY}`,
    );

    //#endregion

    //#region 二、成对之后：落点等于回程门的进门站位

    console.log("— 二、B→A 建成：A→B 的落点变成 B 那扇门的进门站位 —");

    const ba = await api("POST", `admin/maps/${mapBId}/teleports`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { teleportId, x: 1200, y: -700, toMapId: mapAId, landX: 600, landY: -700 },
    });
    check(ba.code === 0 && ba.data, "B→A 放下", ba.message || JSON.stringify(ba.data));

    const detailA = await api("GET", `admin/maps/${mapAId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const doorAB = doorTo(detailA.data, mapBId);
    check(!!doorAB, "A 图详情里能读到 A→B 那扇门", detailA.message);
    check(doorAB && doorAB.landingFrom === "pair", "落点来源变成 pair（目标图有回程门了）", doorAB && doorAB.landingFrom);
    check(
      doorAB && doorAB.backTeleportId === ba.data.id,
      "backTeleportId 指到 B 图那扇门",
      doorAB && `${doorAB.backTeleportId} vs ${ba.data.id}`,
    );
    check(
      doorAB && doorAB.toX === ba.data.landX && doorAB.toY === ba.data.landY,
      "A→B 的落点 = B 那扇门的进门站位（不是另存一份坐标）",
      doorAB && `${doorAB.toX},${doorAB.toY} vs ${ba.data.landX},${ba.data.landY}`,
    );

    const detailB = await api("GET", `admin/maps/${mapBId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const doorBA = doorTo(detailB.data, mapAId);
    check(
      doorBA && doorBA.toX === ab.data.landX && doorBA.toY === ab.data.landY,
      "反方向同理：B→A 的落点 = A 那扇门的进门站位（A 建门时给的 980/-860）",
      doorBA && `${doorBA.toX},${doorBA.toY} vs ${ab.data.landX},${ab.data.landY}`,
    );

    //#endregion

    //#region 三、联动：改一边，另一边跟着变（详情 + 快照同源）

    console.log("— 三、只改 B 那扇门的进门站位：A→B 的落点跟着变 —");

    const moved = await api("PATCH", `admin/maps/${mapBId}/teleports/${ba.data.id}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { landX: 650, landY: -730 },
    });
    check(moved.code === 0 && moved.data && moved.data.landX === 650, "B 那扇门的站位改到 650/-730", moved.message);

    const detailA2 = await api("GET", `admin/maps/${mapAId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const doorAB2 = doorTo(detailA2.data, mapBId);
    check(
      doorAB2 && doorAB2.toX === 650 && doorAB2.toY === -730,
      "A→B 的落点自动跟着变成 650/-730（没有被单独存下来）",
      doorAB2 && `${doorAB2.toX},${doorAB2.toY}`,
    );

    const player = await api("POST", "auth/register", { body: { username: "teleport_player", password: "pass1234" } });
    const snapshot = await api("GET", "game-config", { token: player.data.token });
    const snapshotA = snapshot.data && snapshot.data.maps.find((row) => row.id === mapAId);
    const snapshotDoor = snapshotA && snapshotA.teleports.find((row) => row.toMapId === mapBId);
    check(!!snapshotDoor, "快照里能读到 A 图的传送点", snapshot.message);
    check(
      snapshotDoor && snapshotDoor.toX === 650 && snapshotDoor.toY === -730,
      "客户端快照的 toX/toY 与服务端派生值同源（字段名不变，客户端零改动）",
      snapshotDoor && `${snapshotDoor.toX},${snapshotDoor.toY}`,
    );

    //#endregion

    //#region 四、一对图只允许一扇门

    console.log("— 四、一对图之间放第二扇门：400，文案指认冲突行 —");

    const duplicate = await api("POST", `admin/maps/${mapAId}/teleports`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { teleportId, x: 200, y: -200, toMapId: mapBId },
    });
    check(duplicate.status === 400, "第二扇门被拒（400）", `${duplicate.status}/${duplicate.code}`);
    check(
      duplicate.message.includes("#") && duplicate.message.includes("只放一扇"),
      "文案说清了跟哪一行冲突、以及「一对图只放一扇」",
      duplicate.message,
    );

    //#endregion

    //#region 五、默认进门站位

    console.log("— 五、不传 land 时：与门同 x、略低于门，且在本图内 —");

    const ca = await api("POST", `admin/maps/${mapCId}/teleports`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { teleportId, x: 300, y: -200, toMapId: mapAId },
    });
    check(ca.code === 0 && ca.data, "C→A 放下（不传进门站位）", ca.message || JSON.stringify(ca.data));
    check(ca.data && ca.data.landX === 300, "默认站位与门同 x", ca.data && ca.data.landX);
    check(ca.data && ca.data.landY < -200, "默认站位在门脚下方（避开门的挡位盒）", ca.data && ca.data.landY);
    check(ca.data && ca.data.standInBounds === true, "默认站位在本图内", ca.data && ca.data.standInBounds);
    check(
      ca.data && ca.data.toX === 1280 && ca.data.toY === -960,
      "C→A 的落点退到 A 图图心（A 还没有通向 C 的门，也没有复活点）",
      ca.data && `${ca.data.toX},${ca.data.toY}`,
    );

    //#endregion

    //#region 六、站位越界

    console.log("— 六、进门站位落在图外：400 —");

    const outside = await api("POST", `admin/maps/${mapCId}/teleports`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { teleportId, x: 300, y: -200, toMapId: mapBId, landX: 5000, landY: -100 },
    });
    check(outside.status === 400, "站位越界被拒（400，C 图只有 1280 宽）", `${outside.status}/${outside.code}`);
    check(outside.message.includes("进门站位"), "文案点名是进门站位越界", outside.message);

    //#endregion

    //#region 七、删回程门：落点退复活点

    console.log("— 七、删掉 B→A：A→B 的落点退到 B 图复活点 —");

    const revive = await api("PUT", `admin/maps/${mapBId}/revive-point`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { cx: 320, cy: -640 },
    });
    check(revive.code === 0, "B 图设了复活点", revive.message);

    const removed = await api("DELETE", `admin/maps/${mapBId}/teleports/${ba.data.id}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(removed.code === 0 && removed.data && removed.data.removed === 1, "B→A 已删除", removed.message);

    const detailA3 = await api("GET", `admin/maps/${mapAId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const doorAB3 = doorTo(detailA3.data, mapBId);
    check(doorAB3 && doorAB3.landingFrom === "revive", "落点来源降级为 revive（目标图没有回程门了）", doorAB3 && doorAB3.landingFrom);
    check(doorAB3 && doorAB3.backTeleportId === null, "backTeleportId 回到 null（回程门没了）", doorAB3 && doorAB3.backTeleportId);
    check(
      doorAB3 && doorAB3.toX === 320 && doorAB3.toY === -640,
      "落点退到 B 图复活点（320/-640）",
      doorAB3 && `${doorAB3.toX},${doorAB3.toY}`,
    );

    //#endregion

    finish("传送点成对派生落点：全部通过");
  } catch (error) {
    console.error(error);
    finish("传送点成对派生落点：异常中止");
  } finally {
    await app.close();
  }
})();
