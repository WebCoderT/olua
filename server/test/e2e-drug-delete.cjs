#!/usr/bin/env node
/**
 * 管理端药品配置删除（#2359）专项 e2e
 *
 * 盯的不变量：
 * 一、DELETE /admin/drugs/:id 只删配置行，列表 / 配置快照 / 商城目录同源移除；
 * 二、重复删、删不存在、编辑已删 → 404（50017）；
 * 三、背包里残留的已删药品 id 用不了（DRUG_USE_TARGET_INVALID 20013），不碰玩家存档；
 * 四、重启不回落出厂数据：删掉的药不会在启动时被 seed 回来。
 *
 * 进程内起 Nest（与 e2e-mall-money-item 同款）：全 HTTP，不需要 WS 夹具。
 * 用法：先 npm run build，再 node test/e2e-drug-delete.cjs
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "olua-e2e-drug-del-"));
process.env.DB_PATH = path.join(tmpDir, "drug.db");
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-drug-delete-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { DatabaseService } = require("../dist/database/database.service");
const { RuntimeConfigService } = require("../dist/modules/game-config/runtime-config.service");

let passed = 0;
const failures = [];
function check(condition, label, extra) {
  if (condition) { passed += 1; return true; }
  failures.push(extra === undefined ? label : `${label}（实际：${extra}）`);
  return false;
}
function checkEqual(actual, expected, label) {
  return check(actual === expected, label, `${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
}
function group(title) { console.log(`\n— ${title} —`); }
function finish(message) {
  console.log("");
  if (failures.length === 0) { console.log(`${message}（共 ${passed} 条断言）`); process.exit(0); }
  console.log(`FAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
  failures.forEach((item, i) => console.log(`  ${i + 1}. ${item}`));
  process.exit(1);
}

const ADMIN_ZONE = 1;
let baseUrl = "";
async function api(method, route, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}/${route}`, {
    method, headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const envelope = await response.json().catch(() => null);
  return {
    status: response.status,
    code: envelope ? envelope.code : -1,
    message: envelope && typeof envelope.message === "string" ? envelope.message : "",
    data: envelope ? envelope.data : null,
  };
}

async function boot() {
  const app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
  app.setGlobalPrefix("api");
  app.useGlobalPipes(httpValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new TransformInterceptor());
  await app.listen(0);
  baseUrl = `${await app.getUrl()}/api`;
  return app;
}

const { randomUUID } = require("node:crypto");
const DRUG_A = randomUUID();
const DRUG_B = randomUUID();

function insertDrug(db, id, label, effectHp, effectMp) {
  db.run(
    `INSERT INTO drugs (id, label, description, icon, level, sell_price, max_stack, cooldown,
                        effect_hp, effect_mp, effect_hp_percent, effect_mp_percent, bind_on_drop, updated_at)
     VALUES (?, ?, '', '', 1, 0, 99, 0, ?, ?, 0, 0, 0, ?)`,
    [id, label, effectHp, effectMp, Date.now()],
  );
}

(async () => {
  let app = null;
  try {
    group("零、准备：起服 → 超管 / 玩家 / 角色 / 两种药品");
    app = await boot();
    check(true, "进程内起服成功");

    const adminReg = await api("POST", "admin/auth/register", {
      body: { username: "gm_drug_del", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = adminReg.data && adminReg.data.token;
    check(adminReg.code === 0 && !!adminToken, "注册超管", adminReg.message);
    const player = await api("POST", "auth/register", { body: { username: "drug_del_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家", player.message);
    const role = await api("POST", "roles", { token: playerToken, body: { name: "药囊", occupation: "1", sex: "1" } });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号", role.message);

    const db = app.get(DatabaseService);
    insertDrug(db, DRUG_A, "试验红药", 50, 0);
    insertDrug(db, DRUG_B, "试验蓝药", 0, 50);
    app.get(RuntimeConfigService).refreshAll({ silent: true });

    const adminCall = (method, route, body) => api(method, route, { token: adminToken, zoneId: ADMIN_ZONE, body });
    const list = await adminCall("GET", "admin/drugs?keyword=%E8%AF%95%E9%AA%8C");
    check(list.code === 0 && list.data.list.length === 2, "管理端列出两种试验药品", list.message);
    const snap = await api("GET", "game-config", { token: playerToken });
    check((snap.data.drugs || []).some((x) => x.id === DRUG_A), "快照含待删药品");
    const catalog = await adminCall("GET", "admin/mall/catalog?category=drug&size=100");
    check((catalog.data.list || []).some((x) => x.id === DRUG_A), "商城药品目录含待删药品");

    group("一、删除前用药成功，删除后残留格用不了");
    const seeded = await adminCall("PATCH", `admin/roles/${roleId}`, {
      bag: [
        { row: 0, col: 0, id: DRUG_A, count: 2 },
        { row: 0, col: 1, id: DRUG_B, count: 1 },
      ],
    });
    check(seeded.code === 0, "背包备好两瓶试验药", seeded.message);
    const roleRow = db.get("SELECT data FROM roles WHERE id = ?", [roleId]);
    const roleData = JSON.parse(roleRow.data);
    roleData.hp = 0;
    roleData.mp = 0;
    db.run("UPDATE roles SET data = ? WHERE id = ?", [JSON.stringify(roleData), roleId]);
    const before = await api("GET", `roles/${roleId}`, { token: playerToken });
    const useBefore = await api("POST", `roles/${roleId}/drug-use`, {
      token: playerToken, body: { row: 0, col: 0, revision: before.data.revision },
    });
    check(useBefore.code === 0 && useBefore.data.recoveredHp > 0, "删除前用药成功并回血", useBefore.message);

    group("二、DELETE /admin/drugs/:id 与同源移除");
    const removed = await adminCall("DELETE", `admin/drugs/${DRUG_A}`);
    check(removed.code === 0 && removed.data && removed.data.removed === 1, "删除药品成功且 removed=1", removed.message);
    checkEqual(removed.data && removed.data.id, DRUG_A, "删除回执带 id");
    const afterList = await adminCall("GET", "admin/drugs?keyword=%E8%AF%95%E9%AA%8C");
    check(!afterList.data.list.some((x) => x.id === DRUG_A) && afterList.data.list.some((x) => x.id === DRUG_B), "列表只剩未删药品");
    const afterSnap = await api("GET", "game-config", { token: playerToken });
    check(!(afterSnap.data.drugs || []).some((x) => x.id === DRUG_A), "配置快照同步移除已删药品");
    const afterCatalog = await adminCall("GET", "admin/mall/catalog?category=drug&size=100");
    check(!(afterCatalog.data.list || []).some((x) => x.id === DRUG_A), "商城目录同步移除已删药品");

    group("三、二次删除 / 编辑已删 → 404（50017）；背包残留格被拒");
    const removedAgain = await adminCall("DELETE", `admin/drugs/${DRUG_A}`);
    check(removedAgain.status === 404 && removedAgain.code === 50017, "再删 → 404/50017", `${removedAgain.status}/${removedAgain.code}`);
    const patchGone = await adminCall("PATCH", `admin/drugs/${DRUG_A}`, { label: "不该成功" });
    check(patchGone.status === 404 && patchGone.code === 50017, "编辑已删药品 → 404/50017", `${patchGone.status}/${patchGone.code}`);
    const stillAlive = await api("GET", `roles/${roleId}`, { token: playerToken });
    const useAfter = await api("POST", `roles/${roleId}/drug-use`, {
      token: playerToken, body: { row: 0, col: 0, revision: stillAlive.data.revision },
    });
    check(useAfter.status === 409 && useAfter.code === 20013, "残留格用药被拒 → 409/20013（不碰存档）", `${useAfter.status}/${useAfter.code}`);
    checkEqual(useAfter.data, null, "失败回执 data 恒 null");

    group("四、重启不回落：删掉的药不会被 seed 回来");
    await app.close();
    app = await boot();
    const adminReg2 = await api("POST", "admin/auth/login", {
      body: { username: "gm_drug_del", password: "pass1234", zoneId: ADMIN_ZONE },
    });
    const adminToken2 = adminReg2.data && adminReg2.data.token;
    check(adminReg2.code === 0 && !!adminToken2, "重启后管理员重新登录", adminReg2.message);
    const afterRestart = await api("GET", "admin/drugs?keyword=%E8%AF%95%E9%AA%8C", {
      token: adminToken2, zoneId: ADMIN_ZONE,
    });
    check(!afterRestart.data.list.some((x) => x.id === DRUG_A), "重启后已删药品没有回来");
    check(afterRestart.data.list.some((x) => x.id === DRUG_B), "重启后未删药品仍在");

    finish("药品配置删除：全部通过");
  } catch (error) {
    console.error("异常中断：", error);
    finish("e2e 异常");
  } finally {
    if (app) await app.close().catch(() => {});
  }
})();
