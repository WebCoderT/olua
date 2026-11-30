#!/usr/bin/env node
/**
 * 服务端 e2e：传送点两层（#1472：模板 + 地图放置）
 *
 * 传送点拆成两层之后，「配一个传送点」是两件事，这套 e2e 按同样顺序钉住：
 *
 * 1. **模板**（`teleports`，game-config 域）：可复用的外观 = 名字 + 素材 + 光效 + 缩放偏移。
 *    出厂 1 条（`传送点`），`usageCount` 由地图放置算出来；
 * 2. **放置**（`map_teleports`，map 域）：本图入口 + 目标图 + 落点 + 显示名。出厂 2 条
 *    （新手村 ↔ 三王洞府往返），详情接口 `GET /admin/maps/{id}` 的 `teleports` 带回；
 * 3. **引用保护**：模板被放置引用时删模板 409（`50054`），先清放置再删；
 * 4. **放置的四道校验**：模板必须存在（404 `50052`）、目标图必须存在（404 `50032`）、
 *    入口在本图内 / 落点在**目标图**内（400）、拿 A 图的 id 改 B 图的放置（404 `50055`）；
 * 5. **地图删除的引用清单**带上传送点：删一张有传送点的图 → 409 且清单里点名「传送点」
 *    （两条新增查询跑得通 —— 表名写错会是 500 不是 409）；
 * 6. **动画帧文件**（#1439）：`GET animations` 扫盘出可选清单，`effect` 能建能改能置空；
 * 7. **权限与契约**：观察员能读、写 403；无令牌 401；八个 operation 在文档里，
 *    写模型不含 `id`、模板读模型带 `usageCount`、详情模型带 `teleports`；
 * 8. **客户端快照**（#1502）：`GET /game-config` 的 `maps[].teleports` 把模板外观
 *    （素材 / 光效 / 缩放偏移）摊平——客户端不读模板表；新摆一处立刻出现、删掉立刻消失。
 *
 * 用法：npm run test:e2e:teleport（前置 npm run build）
 */
const { spawn } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");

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

/** 起一台服务并等它就绪（内存库：每次跑都是出厂形态，模板 + 放置来自 config-sync.sql） */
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

/** 管理端请求所在的区（#960）：一个 e2e 进程只在一个区里干活，管理端请求统一带它 */
const ADMIN_ZONE = 1;

/** 发一次请求，返回 { status, body }（body 是唯一包裹体） */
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

/** 一条合法的模板入参（素材目录只校验形状，不要求素材真的存在） */
function templateOf(overrides = {}) {
  return { label: "洞穴入口", src: "teleport/00001", ...overrides };
}

/**
 * 一条合法的放置入参
 *
 * 图 0 = 青溪村（2304×1856），图 1 = 青芜道（1872×1344）—— 都是出厂真实存在的图。
 * 入口在图 0 里（x ∈ [0,2304]、y ∈ [-1856,0]），落点在图 1 里（y ∈ [-1344,0]）。
 */
function placementOf(teleportId, overrides = {}) {
  return { teleportId, x: 900, y: -700, toMapId: "1", toX: 800, toY: -600, ...overrides };
}

/** 出厂期望从配置快照取（不锁死具体行 —— 锁的是「接口返回的就是库里那几行」） */
const configSnapshot = require("./lib/config-snapshot.cjs");

async function main() {
  const server = await startServer({});
  try {
    const base = server.baseUrl;
    const token = await registerAdmin(base, "teleportroot", "Teleport#1");
    check(Boolean(token), "超管注册并登录成功");

    //#region 一、出厂状态

    group("一、出厂状态：模板 1 条 + 放置 2 条，详情只带回本图的放置");

    const seedTemplates = configSnapshot.rows("teleports");
    const seedPlacements = configSnapshot.rows("map_teleports");

    const list = await api(base, "GET", "/api/admin/teleports", { token, zoneId: ADMIN_ZONE });
    checkEqual(list.status, 200, "能读模板列表");
    const rows = list.body?.data?.list ?? [];
    checkEqual(list.body?.data?.total, seedTemplates.length, "模板 total = 快照行数");
    checkEqual(rows.length, seedTemplates.length, "第一页条数 = total（出厂 1 条，一页装得下）");
    check(
      rows.every((row) => typeof row.id === "number" && typeof row.label === "string" && typeof row.src === "string"),
      "每行都带 id / label / src（模板 DTO 形状完整）",
    );
    checkEqual(rows[0]?.usageCount, seedPlacements.length, "出厂模板的 usageCount = 放置行数（引用数是算出来的）");
    check(
      rows.every((row) => !("mapId" in row) && !("toMapId" in row)),
      "模板行里没有所在图 / 目标图（#1472 拆走了）",
    );

    const detail0 = await api(base, "GET", "/api/admin/maps/0", { token, zoneId: ADMIN_ZONE });
    checkEqual(detail0.status, 200, "地图详情能读");
    const seedOnMap0 = seedPlacements.filter((row) => String(row.mapId) === "0");
    checkEqual(detail0.body?.data?.teleports?.length, seedOnMap0.length, "详情里的 teleports 条数 = 快照里本图的放置数");
    check(
      (detail0.body?.data?.teleports ?? []).every(
        (row) =>
          row.mapId === "0" &&
          typeof row.teleportId === "number" &&
          typeof row.toMapId === "string" &&
          Number.isFinite(row.x) &&
          Number.isFinite(row.y) &&
          Number.isFinite(row.toX) &&
          Number.isFinite(row.toY) &&
          typeof row.inBounds === "boolean",
      ),
      "放置行字段完整（mapId / teleportId / toMapId / 两组坐标）",
    );
    check(
      (detail0.body?.data?.teleports ?? []).every((row) => row.inBounds === true),
      "每行都带 inBounds（越界结论由服务端按本图尺寸算，画布与列表都用它）",
    );
    check(
      (detail0.body?.data?.teleports ?? []).every((row) => seedOnMap0.some((seed) => seed.label === row.label)),
      "详情里的放置与快照同一个名字（同一批示例）",
    );
    const seedOtherCount = seedPlacements.filter((row) => String(row.mapId) !== "0").length;
    const detail62 = await api(base, "GET", "/api/admin/maps/62", { token, zoneId: ADMIN_ZONE });
    checkEqual(detail62.body?.data?.teleports?.length, seedOtherCount, "另一张图的放置不串到 0 号图（各自只列本图）");

    //#endregion

    //#region 二、模板：新建 / 编辑 / 校验

    group("二、模板：新建入库 + 自增 id + 缺省值，字段校验");

    const created = await api(base, "POST", "/api/admin/teleports", { token, zoneId: ADMIN_ZONE, body: templateOf() });
    checkEqual(created.status, 201, "新建模板成功（POST 默认 201）");
    const templateId = created.body?.data?.id;
    check(Number.isInteger(templateId) && templateId > 0, "自增 id 回来了", String(templateId));
    checkEqual(created.body?.data?.src, "teleport/00001", "素材目录原样入库");
    checkEqual(created.body?.data?.scaleX, 1, "不传 scaleX → 缺省 1");
    checkEqual(created.body?.data?.posY, 0, "不传 posY → 缺省 0");
    checkEqual(created.body?.data?.effect, "", "不传 effect → 缺省空串（不播动画）");
    checkEqual(created.body?.data?.usageCount, 0, "新建模板还没人引用 → usageCount 0");

    const afterCreate = await api(base, "GET", "/api/admin/teleports", { token, zoneId: ADMIN_ZONE });
    checkEqual(afterCreate.body?.data?.total, seedTemplates.length + 1, "列表 total 跟着 +1");

    const patched = await api(base, "PATCH", `/api/admin/teleports/${templateId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "改个名字", scaleX: 1.5, posY: -12 },
    });
    checkEqual(patched.status, 200, "PATCH 模板成功");
    checkEqual(patched.body?.data?.label, "改个名字", "改了的字段生效");
    checkEqual(patched.body?.data?.scaleX, 1.5, "缩放部分更新");
    checkEqual(patched.body?.data?.posY, -12, "偏移部分更新");
    checkEqual(patched.body?.data?.src, "teleport/00001", "没传的字段保持原值");

    const badLabel = await api(base, "POST", "/api/admin/teleports", { token, zoneId: ADMIN_ZONE, body: templateOf({ label: "" }) });
    checkEqual(badLabel.status, 400, "模板名字为空 → 400");
    const badSrcRoot = await api(base, "POST", "/api/admin/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: templateOf({ src: "item/potion/potion-red" }),
    });
    checkEqual(badSrcRoot.status, 400, "素材不在 teleport/ 下 → 400（形状校验，不让它静默不显示）");
    const badSrcEscape = await api(base, "POST", "/api/admin/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: templateOf({ src: "teleport/../escape" }),
    });
    checkEqual(badSrcEscape.status, 400, "素材目录带 .. 逃逸 → 400");
    const emptySrc = await api(base, "POST", "/api/admin/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: templateOf({ label: "无素材传送点", src: "" }),
    });
    checkEqual(emptySrc.status, 201, "素材空串合法（这套模板进游戏不显示图）");
    await api(base, "DELETE", `/api/admin/teleports/${emptySrc.body?.data?.id}`, { token, zoneId: ADMIN_ZONE });

    const patchMissing = await api(base, "PATCH", "/api/admin/teleports/999999", {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "x" },
    });
    checkEqual(patchMissing.status, 404, "PATCH 不存在的模板 → 404");
    checkEqual(patchMissing.body?.code, 50052, "业务码是 TELEPORT_NOT_FOUND");

    //#endregion

    //#region 三、放置：新建 / 详情回显 / 引用保护

    group("三、放置：在地图上摆一处 → 详情多一条 → 模板被引用就删不掉");

    const placed = await api(base, "POST", "/api/admin/maps/0/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: placementOf(templateId, { label: "" }),
    });
    checkEqual(placed.status, 201, "在地图上放一处传送点 → 201");
    const placedId = placed.body?.data?.id;
    check(Number.isInteger(placedId) && placedId > 0, "放置自增 id 回来了", String(placedId));
    checkEqual(placed.body?.data?.mapId, "0", "所在图取自路径");
    checkEqual(placed.body?.data?.teleportId, templateId, "引用的模板 id 原样返回");
    checkEqual(placed.body?.data?.label, "改个名字", "显示名留空 → 回落模板名（不留没有名字的放置）");
    checkEqual(placed.body?.data?.toMapId, "1", "目标图原样返回");

    const detailAfterPlace = await api(base, "GET", "/api/admin/maps/0", { token, zoneId: ADMIN_ZONE });
    const teleportsOfMap0 = detailAfterPlace.body?.data?.teleports ?? [];
    checkEqual(teleportsOfMap0.length, seedOnMap0.length + 1, "详情里的放置数 +1");
    check(
      teleportsOfMap0.some((row) => row.id === placedId && row.toMapId === "1" && row.toX === 800 && row.toY === -600),
      "刚放的那条在详情里（落点也回来了）",
    );

    const templateWithUse = await api(base, "GET", "/api/admin/teleports?keyword=改个名字", { token, zoneId: ADMIN_ZONE });
    checkEqual(templateWithUse.body?.data?.list?.[0]?.usageCount, 1, "被摆了一处之后 usageCount = 1");

    const removeUsed = await api(base, "DELETE", `/api/admin/teleports/${templateId}`, { token, zoneId: ADMIN_ZONE });
    checkEqual(removeUsed.status, 409, "删还被引用的模板 → 409");
    checkEqual(removeUsed.body?.code, 50054, "业务码是 TELEPORT_IN_USE");
    check(String(removeUsed.body?.message ?? "").includes("1"), "拒绝文案点名引用处数（先删地图上的 1 处）");

    const stillThere = await api(base, "GET", "/api/admin/teleports?keyword=改个名字", { token, zoneId: ADMIN_ZONE });
    checkEqual(stillThere.body?.data?.total, 1, "被拒之后模板还在（409 不连带删）");

    //#endregion

    //#region 四、放置：改 / 删 / 四道校验

    group("四、放置：PATCH / DELETE 与四道校验");

    const patchedPlace = await api(base, "PATCH", `/api/admin/maps/0/teleports/${placedId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "东门", toMapId: "2", toX: 100, toY: -200 },
    });
    checkEqual(patchedPlace.status, 200, "PATCH 放置成功（整份覆盖）");
    checkEqual(patchedPlace.body?.data?.label, "东门", "显示名可覆盖模板名");
    checkEqual(patchedPlace.body?.data?.toMapId, "2", "换目标图生效");
    checkEqual(patchedPlace.body?.data?.toX, 100, "落点跟着换");
    checkEqual(patchedPlace.body?.data?.x, 900, "没传的入口坐标保持原值");

    // 拿 A 图的 id 改 B 图的放置：属于「这个 id 不在这张图上」，与「行不存在」同一个码
    const wrongMap = await api(base, "PATCH", `/api/admin/maps/1/teleports/${placedId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "偷改" },
    });
    checkEqual(wrongMap.status, 404, "拿别的图的 id 改放置 → 404");
    checkEqual(wrongMap.body?.code, 50055, "业务码是 MAP_TELEPORT_NOT_FOUND");

    const badTemplate = await api(base, "POST", "/api/admin/maps/0/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: placementOf(999999),
    });
    checkEqual(badTemplate.status, 404, "引用的模板不存在 → 404");
    checkEqual(badTemplate.body?.code, 50052, "业务码是 TELEPORT_NOT_FOUND（先去建模板）");

    const badTarget = await api(base, "POST", "/api/admin/maps/0/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: placementOf(templateId, { toMapId: "99999" }),
    });
    checkEqual(badTarget.status, 404, "目标图不存在 → 404");
    checkEqual(badTarget.body?.code, 50032, "业务码是 MAP_NOT_FOUND");

    // 入口越界（本图 2304×1856）与落点越界（目标图 2784×1920）分别判
    const entryOut = await api(base, "POST", "/api/admin/maps/0/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: placementOf(templateId, { x: 999999 }),
    });
    checkEqual(entryOut.status, 400, "入口越出本图 → 400");
    checkEqual(entryOut.body?.code, 40000, "越界走参数码 40000（与 NPC 点位同口径）");
    const landingOut = await api(base, "POST", "/api/admin/maps/0/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: placementOf(templateId, { toX: 999999 }),
    });
    checkEqual(landingOut.status, 400, "落点越出目标图 → 400（判的是目标图不是本图）");
    checkEqual(landingOut.body?.code, 40000, "业务码同参数码");
    const landingMissing = await api(base, "POST", "/api/admin/maps/0/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: { teleportId: templateId, x: 900 },
    });
    checkEqual(landingMissing.status, 400, "落点缺字段 → 400（DTO 必填）");

    const removedPlace = await api(base, "DELETE", `/api/admin/maps/0/teleports/${placedId}`, { token, zoneId: ADMIN_ZONE });
    checkEqual(removedPlace.status, 200, "删放置成功");
    checkEqual(removedPlace.body?.data?.removed, 1, "删掉了 1 行");
    const removePlaceAgain = await api(base, "DELETE", `/api/admin/maps/0/teleports/${placedId}`, { token, zoneId: ADMIN_ZONE });
    checkEqual(removePlaceAgain.status, 404, "再删同一条 → 404");
    checkEqual(removePlaceAgain.body?.code, 50055, "业务码同 MAP_TELEPORT_NOT_FOUND");

    const afterUnplace = await api(base, "GET", "/api/admin/teleports?keyword=改个名字", { token, zoneId: ADMIN_ZONE });
    checkEqual(afterUnplace.body?.data?.list?.[0]?.usageCount, 0, "放置删掉后 usageCount 回到 0");
    const removeTemplate = await api(base, "DELETE", `/api/admin/teleports/${templateId}`, { token, zoneId: ADMIN_ZONE });
    checkEqual(removeTemplate.status, 200, "没人引用了 → 模板能删了");
    checkEqual(removeTemplate.body?.data?.removed, 1, "删掉 1 行");
    const removeTemplateAgain = await api(base, "DELETE", `/api/admin/teleports/${templateId}`, { token, zoneId: ADMIN_ZONE });
    checkEqual(removeTemplateAgain.status, 404, "再删同一个模板 → 404（50052）");
    checkEqual(removeTemplateAgain.body?.code, 50052, "业务码同 TELEPORT_NOT_FOUND");

    //#endregion

    //#region 五、地图删除的引用清单

    group("五、地图删除：引用清单里点名传送点（两条新查询跑得通）");

    // 62 号图既是回程那条放置的所在图，也是 0 号图那条的落点图 —— 两个标签都该进清单
    const deleteMap = await api(base, "DELETE", "/api/admin/maps/62", { token, zoneId: ADMIN_ZONE });
    checkEqual(deleteMap.status, 409, "删有传送点的图 → 409（不是 500：新查询没写错表名）");
    checkEqual(deleteMap.body?.code, 50051, "业务码是 MAP_IN_USE");
    check(String(deleteMap.body?.message ?? "").includes("传送点"), "拒绝文案里点名传送点引用");

    //#endregion

    //#region 六、筛选

    group("六、筛选：keyword 模糊匹配名字");

    const byKeyword = await api(base, "GET", "/api/admin/teleports?keyword=传送点", { token, zoneId: ADMIN_ZONE });
    checkEqual(byKeyword.status, 200, "keyword 查询 → 200");
    check(
      (byKeyword.body?.data?.list ?? []).every((row) => row.label.includes("传送点")),
      "keyword 只回名字含这个词的模板",
    );
    checkEqual(byKeyword.body?.data?.total, seedTemplates.length, "过滤后条数 = 出厂条数（临时行都清干净了）");

    //#endregion

    //#region 七、effect 字段（#1439）

    group("七、effect 字段：建改读与格式校验");

    // `GET /admin/teleports/animations` 递归扫 `client/assets/resources/effect/`，而 resources 有 2.3G、
    // 按设计不入库（见 .gitignore）—— 干净 clone（CI）上目录不存在，服务端按设计抛 400（提示用
    // EQUIPMENT_APPEARANCE_RES_DIR 指目录）。所以「清单能读 / 清单非空 / 扫描目录指向 effect/」这几条
    // 只有在有素材的机器上才成立，留在 e2e 里等于让远程 CI 永远红，已删（#1497）。
    // effect 本身服务端只校验形状、不校验素材存在，用固定 key 就能覆盖建改读：
    const EFFECT_KEY = "effect/light/light-1";

    const withAnim = await api(base, "POST", "/api/admin/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: templateOf({ label: "带动画的传送点", effect: EFFECT_KEY }),
    });
    checkEqual(withAnim.status, 201, "带 effect 新建模板成功");
    checkEqual(withAnim.body?.data?.effect, EFFECT_KEY, "effect 原样入库返回");
    const animTemplateId = withAnim.body?.data?.id;

    const patchNoAnim = await api(base, "PATCH", `/api/admin/teleports/${animTemplateId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { effect: "" },
    });
    checkEqual(patchNoAnim.status, 200, "effect 空串合法（= 不播动画）");
    checkEqual(patchNoAnim.body?.data?.effect, "", "置空生效");

    const badEffect = await api(base, "POST", "/api/admin/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: templateOf({ effect: "../escape" }),
    });
    checkEqual(badEffect.status, 400, "光效路径逃逸形状 → 400（只校验格式不校验素材存在）");

    // 只验行为，验完删掉，别污染后面「回到出厂条数」的对账
    await api(base, "DELETE", `/api/admin/teleports/${animTemplateId}`, { token, zoneId: ADMIN_ZONE });

    const finalList = await api(base, "GET", "/api/admin/teleports", { token, zoneId: ADMIN_ZONE });
    checkEqual(finalList.body?.data?.total, seedTemplates.length, "模板列表回到出厂条数");
    const finalDetail = await api(base, "GET", "/api/admin/maps/0", { token, zoneId: ADMIN_ZONE });
    checkEqual(finalDetail.body?.data?.teleports?.length, seedOnMap0.length, "0 号图的放置回到出厂条数");

    //#endregion

    //#region 八、权限

    group("八、权限：观察员能读，写 403；无令牌 401");

    const viewerToken = await registerAdmin(base, "teleportviewer", "Teleport#2");
    const viewerId = (await api(base, "GET", "/api/admin/admins", { token })).body?.data?.list?.find(
      (row) => row.username === "teleportviewer",
    )?.id;
    const demote = await api(base, "PATCH", `/api/admin/admins/${viewerId}`, { token, body: { role: "viewer" } });
    checkEqual(demote.status, 200, "把第二个管理员降为只读观察员");

    checkEqual(
      (await api(base, "GET", "/api/admin/teleports", { token: viewerToken, zoneId: ADMIN_ZONE })).status,
      200,
      "观察员可读模板列表",
    );
    checkEqual(
      (await api(base, "GET", "/api/admin/maps/0", { token: viewerToken, zoneId: ADMIN_ZONE })).status,
      200,
      "观察员可读地图详情（含传送点）",
    );
    checkEqual(
      (await api(base, "POST", "/api/admin/teleports", { token: viewerToken, zoneId: ADMIN_ZONE, body: templateOf() })).status,
      403,
      "观察员新建模板 → 403（他没有 gameConfig:write）",
    );
    checkEqual(
      (await api(base, "POST", "/api/admin/maps/0/teleports", { token: viewerToken, zoneId: ADMIN_ZONE, body: placementOf(1) }))
        .status,
      403,
      "观察员放置传送点 → 403",
    );
    checkEqual(
      (await api(base, "DELETE", "/api/admin/maps/0/teleports/1", { token: viewerToken, zoneId: ADMIN_ZONE })).status,
      403,
      "观察员删放置 → 403",
    );
    checkEqual((await api(base, "POST", "/api/admin/teleports", { body: templateOf() })).status, 401, "无令牌 → 401");
    checkEqual(
      (await api(base, "POST", "/api/admin/maps/0/teleports", { body: placementOf(1) })).status,
      401,
      "放置接口无令牌 → 401",
    );

    //#endregion

    //#region 九、文档契约

    group("九、文档契约：八个 operation + 读写模型字段");

    const docsResponse = await fetch(`${base}/api-docs-json`);
    const doc = await docsResponse.json();
    checkEqual(docsResponse.status, 200, "能取到 openapi.json");

    const listOp = doc.paths?.["/api/admin/teleports"]?.get;
    const animsOp = doc.paths?.["/api/admin/teleports/animations"]?.get;
    const createOp = doc.paths?.["/api/admin/teleports"]?.post;
    const updateOp = doc.paths?.["/api/admin/teleports/{id}"]?.patch;
    const deleteOp = doc.paths?.["/api/admin/teleports/{id}"]?.delete;
    const placeOp = doc.paths?.["/api/admin/maps/{id}/teleports"]?.post;
    const moveOp = doc.paths?.["/api/admin/maps/{id}/teleports/{teleportRowId}"]?.patch;
    const unplaceOp = doc.paths?.["/api/admin/maps/{id}/teleports/{teleportRowId}"]?.delete;
    check(Boolean(listOp), "GET /admin/teleports 在文档里");
    check(Boolean(animsOp), "GET /admin/teleports/animations 在文档里（#1439）");
    check(Boolean(createOp), "POST /admin/teleports 在文档里");
    check(Boolean(updateOp), "PATCH /admin/teleports/{id} 在文档里");
    check(Boolean(deleteOp), "DELETE /admin/teleports/{id} 在文档里");
    check(Boolean(placeOp), "POST /admin/maps/{id}/teleports 在文档里（#1472 放置）");
    check(Boolean(moveOp), "PATCH /admin/maps/{id}/teleports/{teleportRowId} 在文档里");
    check(Boolean(unplaceOp), "DELETE /admin/maps/{id}/teleports/{teleportRowId} 在文档里");
    checkEqual(listOp?.operationId, "adminTeleport.list", "模板列表的 operationId 稳定（生成物按它建方法名）");
    checkEqual(animsOp?.operationId, "adminTeleport.animations", "动画清单的 operationId");
    checkEqual(createOp?.operationId, "adminTeleport.create", "新建模板的 operationId");
    checkEqual(updateOp?.operationId, "adminTeleport.update", "编辑模板的 operationId");
    checkEqual(deleteOp?.operationId, "adminTeleport.delete", "删除模板的 operationId");
    checkEqual(placeOp?.operationId, "adminMap.createTeleport", "放置的 operationId（挂在地图模块下）");
    checkEqual(moveOp?.operationId, "adminMap.updateTeleport", "改放置的 operationId");
    checkEqual(unplaceOp?.operationId, "adminMap.deleteTeleport", "删放置的 operationId");
    checkEqual(listOp?.["x-olua-permissions"]?.join(","), "gameConfig:read", "读模板要 gameConfig:read");
    checkEqual(animsOp?.["x-olua-permissions"]?.join(","), "gameConfig:read", "动画清单也是读权限");
    checkEqual(createOp?.["x-olua-permissions"]?.join(","), "gameConfig:write", "写模板要 gameConfig:write");
    checkEqual(deleteOp?.["x-olua-permissions"]?.join(","), "gameConfig:write", "删模板也要写权限");
    checkEqual(placeOp?.["x-olua-permissions"]?.join(","), "gameConfig:write", "放置也要写权限");

    const schemas = doc.components?.schemas ?? {};
    checkEqual(
      Object.keys(schemas.CreateTeleportDto?.properties ?? {}).sort().join(","),
      "effect,label,posX,posY,scaleX,scaleY,src",
      "模板写模型七个字段：**没有 id**（自增主键），也**没有所在图 / 目标图**（拆到放置里）",
    );
    checkEqual(
      Object.keys(schemas.TeleportDto?.properties ?? {}).sort().join(","),
      "effect,id,label,posX,posY,scaleX,scaleY,src,updatedAt,usageCount",
      "模板读模型十个字段（含 usageCount 引用数）",
    );
    checkEqual(
      Object.keys(schemas.CreateMapTeleportDto?.properties ?? {}).sort().join(","),
      "label,teleportId,toMapId,toX,toY,x,y",
      "放置写模型七个字段（模板 + 入口 + 目标图 + 落点）",
    );
    checkEqual(
      Object.keys(schemas.MapTeleportDto?.properties ?? {}).sort().join(","),
      "id,inBounds,label,mapId,teleportId,toMapId,toX,toY,updatedAt,x,y",
      "放置读模型十一个字段（含所在图、自增 id 与越界结论）",
    );
    const detailTeleportsProp = schemas.MapDetailDto?.properties?.teleports ?? {};
    check(
      detailTeleportsProp.type === "array" && String(detailTeleportsProp.items?.$ref ?? "").endsWith("/MapTeleportDto"),
      `地图详情模型带 teleports 数组，元素是 MapTeleportDto（实际 ${JSON.stringify(detailTeleportsProp)}）`,
    );

    //#endregion

    //#region 十、客户端快照（#1502：传送点要真的进游戏）

    group("十、客户端快照：maps[].teleports 摊平模板外观（客户端不读模板表）");

    const player = await api(base, "POST", "/api/auth/register", {
      body: { username: "teleportplayer", password: "Teleport#3" },
    });
    const playerToken = player.body?.data?.token;
    check(Boolean(playerToken), "注册玩家拿到令牌（快照要玩家身份）");
    await api(base, "POST", "/api/roles", { token: playerToken, body: { name: "传送点体验官", occupation: "1", sex: "1" } });

    const snapshot = await api(base, "GET", "/api/game-config", { token: playerToken });
    checkEqual(snapshot.status, 200, "配置快照能读");
    const snapshotMaps = snapshot.body?.data?.maps ?? [];
    check(snapshotMaps.length > 0, "快照带 maps 段");
    check(
      snapshotMaps.every((row) => Array.isArray(row.teleports)),
      "每张图都带 teleports 数组（没有放置的图是空数组，不是缺字段）",
    );
    const snapMap0 = snapshotMaps.find((row) => row.id === "0");
    checkEqual(snapMap0?.teleports?.length, seedOnMap0.length, "0 号图的条数 = 快照里的放置数");
    const snapSeed = (snapMap0?.teleports ?? [])[0] ?? {};
    checkEqual(snapSeed.label, seedOnMap0[0]?.label, "显示名跟着放置行下发");
    checkEqual(snapSeed.toMapId, seedOnMap0[0]?.toMapId, "目标图跟着放置行下发");
    check(
      Number.isFinite(snapSeed.x) && Number.isFinite(snapSeed.y) && Number.isFinite(snapSeed.toX) && Number.isFinite(snapSeed.toY),
      "两组坐标都是数字（世界坐标，客户端直接摆）",
    );
    check(
      !("mapId" in snapSeed) && !("updatedAt" in snapSeed) && !("inBounds" in snapSeed),
      "不带客户端用不到的管理端字段（mapId / updatedAt / inBounds）",
    );

    // 建一个带素材 / 光效 / 缩放偏移的模板，摆到 62 号图，看快照里是否把外观摊平
    const snapTemplate = await api(base, "POST", "/api/admin/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: templateOf({ label: "快照验证模板", src: "teleport/00003", effect: "effect/light/light-1", scaleX: 1.5, posY: -12 }),
    });
    checkEqual(snapTemplate.status, 201, "新建带完整外观的模板");
    const snapTemplateId = snapTemplate.body?.data?.id;

    const livePlacement = await api(base, "POST", "/api/admin/maps/62/teleports", {
      token,
      zoneId: ADMIN_ZONE,
      body: placementOf(snapTemplateId, { label: "快照验证门", x: 780, y: -520, toMapId: "0", toX: 1300, toY: -900 }),
    });
    checkEqual(livePlacement.status, 201, "在 62 号图新摆一处传送点");
    const livePlacementId = livePlacement.body?.data?.id;

    const afterSnapshot = await api(base, "GET", "/api/game-config", { token: playerToken });
    const map62 = (afterSnapshot.body?.data?.maps ?? []).find((row) => row.id === "62");
    const liveRow = (map62?.teleports ?? []).find((row) => row.id === livePlacementId) ?? {};
    check(Boolean(liveRow.id), "快照立刻带上新摆的传送点（不用重启、不用重打客户端包）");
    checkEqual(liveRow.label, "快照验证门", "显示名进了快照");
    checkEqual(liveRow.src, "teleport/00003", "素材目录来自模板（外观摊平）");
    checkEqual(liveRow.effect, "effect/light/light-1", "光效来自模板");
    checkEqual(liveRow.scaleX, 1.5, "缩放来自模板");
    checkEqual(liveRow.posY, -12, "偏移来自模板");
    checkEqual(liveRow.toMapId, "0", "目标图跟着放置走（与模板无关）");

    await api(base, "DELETE", `/api/admin/maps/62/teleports/${livePlacementId}`, { token, zoneId: ADMIN_ZONE });
    await api(base, "DELETE", `/api/admin/teleports/${snapTemplateId}`, { token, zoneId: ADMIN_ZONE });
    const afterDelete = await api(base, "GET", "/api/game-config", { token: playerToken });
    const map62After = (afterDelete.body?.data?.maps ?? []).find((row) => row.id === "62");
    checkEqual(
      (map62After?.teleports ?? []).some((row) => row.id === livePlacementId),
      false,
      "删掉后快照里也没有了（不留悬空门）",
    );

    //#endregion

    console.log(`\n${failed === 0 ? "✅" : "❌"} 传送点两层 e2e：${passed} 条通过 / ${failed} 条失败`);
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
