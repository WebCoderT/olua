#!/usr/bin/env node
/**
 * 批量粘贴碰撞多边形专项 e2e（server/test/e2e-map-collision.cjs，issue #1560）
 *
 * 盯的不变量（改 `POST /admin/maps/:id/collisions/batch` / 粘贴链路后必须全绿）：
 * 一、鉴权：观察员 403 / 玩家令牌 401 —— 粘贴是写配置，不是看数据
 * 二、批量新建：一次写 N 块，返回的行与提交的顶点逐块同构（派生图之间搬同一套墙）
 * 三、两个写入模式：`append` 追加在后（已有块保留）、`replace` 先清空再写（重贴不产生重复块）
 * 四、原子性：一批里第 k 块不合法 → 400 且**一块都不落库**（文案能指认第几块）
 * 五、入参：空数组 400、超过 500 块 400、不存在的图 404
 * 六、文档：新接口落在「管理端」分组、POST 标 gameConfig:write
 *
 * 为什么用临时 TMX 目录：地图行只能由 `POST /admin/maps` 从 `map/<id>/<id>.tmx` 解析后建出来
 * （#1446），e2e 不能依赖仓库里的真实资源（不同机器上的 map 目录不一样）。
 *
 * 用法：先 `npm run build`，再 `node test/e2e-map-collision.cjs`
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
 * - `900`：20 × 15 格 × 128 = 2560 × 1920，被 A / B 两张服务端地图**复用**（#1401 的场景）；
 * - `901`：10 × 8 格 × 128 = 1280 × 1024，尺寸不同（验证接口不按尺寸拦，尺寸只是管理端的提示）。
 */
const RES_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "olua-map-e2e-"));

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

writeTmx("900", 20, 15);
writeTmx("901", 10, 8);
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

/** 三块固定多边形（世界坐标 y 向上故为负）：两块图内、一块整块在图外（四面围墙的写法） */
const POLY_A = [[10, -10], [110, -10], [110, -110], [10, -110]];
const POLY_B = [[200, -20], [260, -20], [230, -80]];
const POLY_OUTSIDE = [[3000, -10], [3100, -10], [3100, -110], [3000, -110]];
/** 蝴蝶形 = 自交（不合法），摆在批量的第 2 位用来验证「文案指认第 k 块 + 整批回滚」 */
const POLY_SELF_INTERSECT = [[0, 0], [100, -100], [100, 0], [0, -100]];

/** 顶点逐块比较：接口是「原样搬运」，所以这里比的是相等（不是近似） */
function samePolygons(actual, expected) {
  if (!Array.isArray(actual) || actual.length !== expected.length) return false;
  return expected.every((poly, i) => {
    const got = actual[i];
    if (!Array.isArray(got) || got.length !== poly.length) return false;
    return poly.every(([x, y], j) => got[j][0] === x && got[j][1] === y);
  });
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

    console.log("— 准备：超管 + 观察员 + 玩家 + 三张地图（两张复用同一份 TMX）—");

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_collision", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "准备：注册超管拿到令牌", superAdmin.message);

    const viewer = await api("POST", "admin/auth/register", { body: { username: "gm_collision_view", password: "pass1234", registerCode: "test-admin-code" } });
    const viewerToken = viewer.data.token;
    await api("PATCH", `admin/admins/${viewer.data.admin.id}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { role: "viewer" } });
    const viewerMe = await api("GET", "admin/auth/me", { token: viewerToken, zoneId: ADMIN_ZONE });
    check(viewerMe.data.role === "viewer", "准备：只读观察员已就位", viewerMe.data && viewerMe.data.role);

    const player = await api("POST", "auth/register", { body: { username: "collision_player", password: "pass1234" } });
    const playerToken = player.data.token;
    check(!!playerToken, "准备：玩家令牌到手", player.message);

    // 三张图：A / B 复用 tmx 900（=#1401 的派生图场景），C 是另一份地图（尺寸不同）
    const mapA = await api("POST", "admin/maps", { token: adminToken, zoneId: ADMIN_ZONE, body: { label: "复用图 A", type: "1", level: 0, tmxId: "900" } });
    const mapB = await api("POST", "admin/maps", { token: adminToken, zoneId: ADMIN_ZONE, body: { label: "复用图 B", type: "1", level: 0, tmxId: "900" } });
    const mapC = await api("POST", "admin/maps", { token: adminToken, zoneId: ADMIN_ZONE, body: { label: "另一份地图", type: "1", level: 0, tmxId: "901" } });
    const mapAId = mapA.data && mapA.data.id;
    const mapBId = mapB.data && mapB.data.id;
    const mapCId = mapC.data && mapC.data.id;
    check(typeof mapAId === "string" && /^[0-9a-f-]{36}$/.test(mapAId), "地图 id 由服务端分配 UUID", String(mapAId));
    check(mapA.code === 0 && mapB.code === 0 && mapC.code === 0, "准备：三张地图建好（A/B 共用 TMX 900，C 用 901）", `${mapA.message}|${mapB.message}|${mapC.message}`);
    check(
      mapA.data && mapA.data.width === 2560 && mapB.data && mapB.data.width === 2560 && mapC.data && mapC.data.width === 1280,
      "准备：几何从 TMX 解析（A/B 2560×1920、C 1280×1024）",
      `${mapA.data && mapA.data.width}|${mapB.data && mapB.data.width}|${mapC.data && mapC.data.width}`,
    );

    // A 图先有 3 块（走既有的单块新建接口：粘贴的入参与它同源）
    for (const points of [POLY_A, POLY_B, POLY_OUTSIDE]) {
      await api("POST", `admin/maps/${mapAId}/collisions`, { token: adminToken, zoneId: ADMIN_ZONE, body: { points } });
    }
    const beforeA = await api("GET", `admin/maps/${mapAId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(beforeA.data && beforeA.data.collisions.length === 3, "准备：A 图有 3 块（图内 2 + 图外 1）", beforeA.data && beforeA.data.collisions.length);

    //#endregion

    //#region 一、鉴权

    console.log("— 一、鉴权：观察员 403、玩家令牌 401 —");

    const viewerPaste = await api("POST", `admin/maps/${mapBId}/collisions/batch`, { token: viewerToken, zoneId: ADMIN_ZONE, body: { polygons: [POLY_A] } });
    check(viewerPaste.status === 403 && viewerPaste.code === 30006, "观察员粘贴被拒（403 / 30006：没有 gameConfig:write）", `${viewerPaste.status}/${viewerPaste.code}`);
    const playerPaste = await api("POST", `admin/maps/${mapBId}/collisions/batch`, { token: playerToken, body: { polygons: [POLY_A] } });
    check(playerPaste.status === 401, "玩家令牌调粘贴接口被拒（401：audience 不符）", `${playerPaste.status}`);

    //#endregion

    //#region 二、批量新建（append）

    console.log("— 二、批量新建：3 块一次写入，顶点逐块同构 —");

    const pasted = await api("POST", `admin/maps/${mapBId}/collisions/batch`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { polygons: [POLY_A, POLY_B, POLY_OUTSIDE] },
    });
    check(pasted.code === 0 && pasted.data && pasted.data.created.length === 3, "一次写入 3 块（返回 3 行）", pasted.message || JSON.stringify(pasted.data));
    check(pasted.data && pasted.data.replaced === 0, "append 模式不删任何旧行（replaced = 0）", pasted.data && pasted.data.replaced);
    check(pasted.data && samePolygons(pasted.data.created.map((row) => row.points), [POLY_A, POLY_B, POLY_OUTSIDE]), "返回的顶点与提交逐点一致（原样搬运，不做换算）", JSON.stringify(pasted.data && pasted.data.created.map((row) => row.points)));

    const afterB = await api("GET", `admin/maps/${mapBId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(afterB.data && afterB.data.collisions.length === 3, "B 图落库 3 块", afterB.data && afterB.data.collisions.length);
    check(
      afterB.data && samePolygons(afterB.data.collisions.map((row) => row.points), [POLY_A, POLY_B, POLY_OUTSIDE]),
      "B 图读回来的顶点与 A 图那三块一致（同一份 TMX 的派生图共用同一套墙）",
      JSON.stringify(afterB.data && afterB.data.collisions.map((row) => row.points)),
    );
    check(
      afterB.data && afterB.data.collisions.map((row) => row.fullyOutside).join(",") === "false,false,true",
      "fullyOutside 由服务端按目标图尺寸判（第 3 块整块在图外）",
      afterB.data && afterB.data.collisions.map((row) => row.fullyOutside).join(","),
    );

    //#endregion

    //#region 三、两个写入模式

    console.log("— 三、写入模式：append 追加 / replace 先清空 —");

    const appended = await api("POST", `admin/maps/${mapBId}/collisions/batch`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { polygons: [POLY_B], mode: "append" },
    });
    const afterAppend = await api("GET", `admin/maps/${mapBId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(appended.code === 0 && appended.data.replaced === 0, "append 再贴 1 块：不删旧行", appended.message || JSON.stringify(appended.data));
    check(afterAppend.data && afterAppend.data.collisions.length === 4, "append 之后共 4 块（3 + 1）", afterAppend.data && afterAppend.data.collisions.length);

    const replaced = await api("POST", `admin/maps/${mapBId}/collisions/batch`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { polygons: [POLY_A, POLY_B], mode: "replace" },
    });
    const afterReplace = await api("GET", `admin/maps/${mapBId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(replaced.code === 0 && replaced.data.replaced === 4, "replace 报出被清掉的旧行数（4）", replaced.message || JSON.stringify(replaced.data));
    check(afterReplace.data && afterReplace.data.collisions.length === 2, "replace 之后只剩 2 块（重贴不产生重复块）", afterReplace.data && afterReplace.data.collisions.length);
    check(
      afterReplace.data && samePolygons(afterReplace.data.collisions.map((row) => row.points), [POLY_A, POLY_B]),
      "replace 之后的内容就是提交的那两份",
      JSON.stringify(afterReplace.data && afterReplace.data.collisions.map((row) => row.points)),
    );

    //#endregion

    //#region 四、原子性

    console.log("— 四、原子性：第 2 块不合法 → 400 且一块都不落库 —");

    const partial = await api("POST", `admin/maps/${mapAId}/collisions/batch`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { polygons: [POLY_B, POLY_SELF_INTERSECT] },
    });
    check(partial.status === 400 && partial.code === 40000, "含自交块 → 400 / 40000", `${partial.status}/${partial.code}`);
    check(partial.message.includes("第 2 块"), "错误文案指认是第 2 块（几百块里能直接定位）", partial.message);
    const afterPartial = await api("GET", `admin/maps/${mapAId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(afterPartial.data && afterPartial.data.collisions.length === 3, "A 图仍是 3 块（合法的那块没有偷偷落库）", afterPartial.data && afterPartial.data.collisions.length);

    const replaceFails = await api("POST", `admin/maps/${mapAId}/collisions/batch`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { polygons: [POLY_B, POLY_SELF_INTERSECT], mode: "replace" },
    });
    const afterReplaceFails = await api("GET", `admin/maps/${mapAId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(replaceFails.status === 400, "replace 里有一块不合法 → 400", `${replaceFails.status}`);
    check(afterReplaceFails.data && afterReplaceFails.data.collisions.length === 3, "replace 失败时旧碰撞一块没少（清空与插入在同一事务）", afterReplaceFails.data && afterReplaceFails.data.collisions.length);

    //#endregion

    //#region 五、入参

    console.log("— 五、入参：空数组 / 超上限 / 图不存在 —");

    const empty = await api("POST", `admin/maps/${mapCId}/collisions/batch`, { token: adminToken, zoneId: ADMIN_ZONE, body: { polygons: [] } });
    check(empty.status === 400 && empty.message.includes("至少要有一块"), "空数组 → 400（文案说清「至少要有一块」）", `${empty.status} ${empty.message}`);

    const tooMany = await api("POST", `admin/maps/${mapCId}/collisions/batch`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { polygons: Array.from({ length: 501 }, () => POLY_A) },
    });
    check(tooMany.status === 400 && tooMany.message.includes("500"), "超过 500 块 → 400（上限护栏，不是玩法）", `${tooMany.status} ${tooMany.message}`);

    const unknownMap = await api("POST", "admin/maps/9999/collisions/batch", { token: adminToken, zoneId: ADMIN_ZONE, body: { polygons: [POLY_A] } });
    check(unknownMap.status === 404 && unknownMap.code === 50032, "图不存在 → 404 / 50032", `${unknownMap.status}/${unknownMap.code}`);

    const badMode = await api("POST", `admin/maps/${mapCId}/collisions/batch`, { token: adminToken, zoneId: ADMIN_ZONE, body: { polygons: [POLY_A], mode: "merge" } });
    check(badMode.status === 400, "mode 只认 append / replace（乱传 → 400）", `${badMode.status}`);

    const afterC = await api("GET", `admin/maps/${mapCId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(afterC.data && afterC.data.collisions.length === 0, "被拒的请求都没有在 C 图留下数据", afterC.data && afterC.data.collisions.length);

    //#endregion

    //#region 六、文档

    console.log("— 六、文档：分组与权限点标注 —");

    const docResponse = await fetch(`${baseUrl.replace(/\/api$/, "")}/api-docs-json`);
    const docs = await docResponse.json();
    const pasteOp = ((docs.paths["/api/admin/maps/{id}/collisions/batch"] || {}).post);
    check(!!pasteOp, "api-docs-json 里有批量新建碰撞接口", "paths 缺 /api/admin/maps/{id}/collisions/batch");
    check(
      !!pasteOp && (pasteOp.tags || []).includes("管理端") && JSON.stringify(pasteOp["x-olua-permissions"] || []).includes("gameConfig:write"),
      "分组落「管理端」且标 gameConfig:write",
      JSON.stringify(pasteOp && { tags: pasteOp.tags, permit: pasteOp["x-olua-permissions"] }),
    );

    //#endregion
  } catch (error) {
    console.error("e2e 异常：", error);
    process.exit(1);
  } finally {
    await app.close();
    fs.rmSync(RES_ROOT, { recursive: true, force: true });
  }

  finish("批量粘贴碰撞（鉴权 / 批量新建 / append / replace / 原子性 / 入参 / 文档）全部通过");
})();
