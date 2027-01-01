#!/usr/bin/env node
/**
 * 客户端活动入口专项 e2e（server/test/e2e-activity-entries.cjs）
 *
 * 用户口径：管理端维护「名称 + 固定 key + 启停」的活动入口，客户端按钮脚本烘着
 * 同一个 key，读开启活动列表决定入口显隐；抽奖奖池通过 activityKey 挂到活动上。
 *
 * 盯的不变量：
 * 一、**建 / 改 / 查**：id 由服务端分配 UUID；key 格式（小写字母开头 + [a-z0-9_]）与
 *     名称长度校验；重复 key 409（50188）；keyword 模糊匹配 id / 名称 / key；404（50186）
 * 二、**奖池关联**：poolCount 现算；奖池挂不存在的活动 key → 404（50186）；
 *     改活动 key 时关联奖池同步迁移，不留悬空引用
 * 三、**删除闸门**：仍被奖池引用时拒绝删除 409（50189）；解绑后可删
 * 四、**玩家侧只读**：`GET roles/:id/activities` 只下发 enabled=1 的活动，按展示顺序；
 *     关联启用且有奖品的奖池才带 `lotteryPoolId`，停用 / 空池为空串
 *
 * 进程内起 Nest（与 e2e-lottery 同款），不占外部端口。
 *
 * 用法：先 `npm run build`，再 `node test/e2e-activity-entries.cjs`
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-activity-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");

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

function checkEqual(actual, expected, label) {
  return check(actual === expected, label, `${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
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

const ADMIN_ZONE = 1;
let baseUrl = "";

async function api(method, route, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}/${route}`, {
    method,
    headers,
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

(async () => {
  let app = null;
  try {
    group("零、准备：起服 → 超管 / 玩家 / 角色");

    app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
    app.setGlobalPrefix("api");
    app.useGlobalPipes(httpValidationPipe());
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.listen(0);
    baseUrl = `${await app.getUrl()}/api`;
    check(true, "进程内起服（realtime 入口）成功");

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_activity", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = superAdmin.data && superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "注册超管拿到令牌", superAdmin.message);

    const player = await api("POST", "auth/register", { body: { username: "activity_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家拿到令牌", player.message);

    const role = await api("POST", "roles", {
      token: playerToken,
      body: { name: "活动哥", occupation: "1", sex: "1" },
    });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号成功", role.message);

    group("一、建活动：UUID / key 格式与唯一 / 名称长度 / sortOrder");

    const created = await api("POST", "admin/activities", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "魔龙宝藏", key: "mo_long_bao_zang" },
    });
    checkEqual(created.code, 0, "建「魔龙宝藏」成功", created.message);
    const activityId = created.data && created.data.id;
    check(typeof activityId === "string" && /^[0-9a-f-]{36}$/.test(activityId), "id 由服务端分配 UUID", String(activityId));
    checkEqual(created.data && created.data.name, "魔龙宝藏", "名称落库");
    checkEqual(created.data && created.data.key, "mo_long_bao_zang", "固定 key 落库");
    checkEqual(created.data && created.data.enabled, true, "缺省启用");
    checkEqual(created.data && created.data.sortOrder, 0, "缺省 sortOrder = 0");
    checkEqual(created.data && created.data.poolCount, 0, "初始 poolCount = 0");

    const duplicate = await api("POST", "admin/activities", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "重名不同", key: "mo_long_bao_zang" },
    });
    checkEqual(duplicate.status, 409, "重复固定 key → 409");
    checkEqual(duplicate.code, 50188, "码是 50188（活动 key 重复）");
    checkEqual(duplicate.data, null, "失败回执 data 恒 null");

    for (const badKey of ["MoLong", "1abc", "a-b", "a b", "魔龙"]) {
      const rejected = await api("POST", "admin/activities", {
        token: adminToken,
        zoneId: ADMIN_ZONE,
        body: { name: "非法 key", key: badKey },
      });
      checkEqual(rejected.status, 400, `非法 key「${badKey}」→ 400`);
      checkEqual(rejected.code, 40000, `非法 key「${badKey}」码是 40000（DTO 校验）`);
    }

    const emptyName = await api("POST", "admin/activities", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "   ", key: "blank_name" },
    });
    checkEqual(emptyName.status, 400, "空名称 → 400");

    const longName = await api("POST", "admin/activities", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "名".repeat(41), key: "long_name" },
    });
    checkEqual(longName.status, 400, "超长名称 → 400");

    const second = await api("POST", "admin/activities", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "备胎活动", key: "backup_event", enabled: false, sortOrder: 5 },
    });
    checkEqual(second.code, 0, "建停用活动成功", second.message);
    checkEqual(second.data && second.data.enabled, false, "停用态落库");
    checkEqual(second.data && second.data.sortOrder, 5, "指定 sortOrder 落库");

    const list = await api("GET", "admin/activities?page=1&size=50", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(list.code, 0, "活动列表查询成功", list.message);
    checkEqual(list.data && list.data.total, 2, "列表总数 = 2");
    checkEqual((list.data && list.data.list || []).map((row) => row.key).join(","), "mo_long_bao_zang,backup_event", "按 sortOrder 升序");

    const byKeyword = await api("GET", "admin/activities?page=1&size=50&keyword=backup", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(byKeyword.data && byKeyword.data.total, 1, "keyword 模糊匹配 key");
    checkEqual(byKeyword.data && byKeyword.data.list[0].key, "backup_event", "匹配到备胎活动");

    const missing = await api("GET", "admin/activities/00000000-0000-4000-8000-000000000000", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(missing.status, 404, "详情 id 不存在 → 404");
    checkEqual(missing.code, 50186, "码是 50186（活动不存在）");

    group("二、玩家侧开启活动：只下发 enabled=1 的活动与有效奖池");

    const playerActivities1 = await api("GET", `roles/${roleId}/activities`, { token: playerToken });
    checkEqual(playerActivities1.code, 0, "玩家侧拉开启活动成功", playerActivities1.message);
    checkEqual((playerActivities1.data && playerActivities1.data.activities || []).length, 1, "停用活动不下发");
    checkEqual(playerActivities1.data.activities[0].key, "mo_long_bao_zang", "下发的固定 key 与后台一致");
    checkEqual(playerActivities1.data.activities[0].name, "魔龙宝藏", "下发的名称与后台一致");
    checkEqual(playerActivities1.data.activities[0].lotteryPoolId, "", "还没有奖池时 lotteryPoolId 为空串");

    group("三、奖池关联：poolCount / 不存在 key 拒绝 / key 改名同步迁移");

    const badPool = await api("POST", "admin/lottery/pools", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "悬空奖池", costBindGold: 1, activityKey: "no_such_activity" },
    });
    checkEqual(badPool.status, 404, "奖池挂不存在的活动 key → 404");
    checkEqual(badPool.code, 50186, "码是 50186（活动不存在）");

    const packet = await api("POST", "admin/red-packets", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { amountYuan: 6, label: "6 元红包" },
    });
    checkEqual(packet.code, 0, "建红包做奖品成功", packet.message);
    const goodId = packet.data && packet.data.id;

    const pool = await api("POST", "admin/lottery/pools", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "魔龙宝藏奖池", costBindGold: 1, activityKey: "mo_long_bao_zang" },
    });
    checkEqual(pool.code, 0, "建挂活动的奖池成功", pool.message);
    const poolId = pool.data && pool.data.id;

    const withPool = await api("GET", `admin/activities/${activityId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(withPool.data && withPool.data.poolCount, 1, "poolCount 现算 = 1");

    const emptyItems = await api("PUT", `admin/lottery/pools/${poolId}/items`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { items: [{ goodId, weight: 1, count: 1, isGrand: true }] },
    });
    checkEqual(emptyItems.code, 0, "奖池配奖品成功", emptyItems.message);

    const playerActivities2 = await api("GET", `roles/${roleId}/activities`, { token: playerToken });
    checkEqual(playerActivities2.data.activities[0].lotteryPoolId, poolId, "启用且有奖品的奖池 id 下发到活动入口");

    const poolOff = await api("PATCH", `admin/lottery/pools/${poolId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { enabled: false },
    });
    checkEqual(poolOff.code, 0, "停用奖池成功", poolOff.message);
    const playerActivities3 = await api("GET", `roles/${roleId}/activities`, { token: playerToken });
    checkEqual(playerActivities3.data.activities[0].lotteryPoolId, "", "奖池停用后 lotteryPoolId 回到空串");
    const poolOn = await api("PATCH", `admin/lottery/pools/${poolId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { enabled: true },
    });
    checkEqual(poolOn.code, 0, "重新启用奖池成功", poolOn.message);

    const rename = await api("PATCH", `admin/activities/${activityId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { key: "mo_long_bao_zang_v2", name: "魔龙宝藏·新版" },
    });
    checkEqual(rename.code, 0, "改活动 key 与名称成功", rename.message);
    checkEqual(rename.data && rename.data.key, "mo_long_bao_zang_v2", "新 key 落库");
    checkEqual(rename.data && rename.data.poolCount, 1, "改名后 poolCount 仍是 1（奖池引用跟着迁）");

    const poolDetail = await api("GET", `admin/lottery/pools/${poolId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(poolDetail.data && poolDetail.data.activityKey, "mo_long_bao_zang_v2", "关联奖池的 activityKey 同步迁移");
    const afterRename = await api("GET", `roles/${roleId}/activities`, { token: playerToken });
    checkEqual(afterRename.data.activities[0].key, "mo_long_bao_zang_v2", "玩家侧下发的是新 key");
    checkEqual(afterRename.data.activities[0].lotteryPoolId, poolId, "迁移后奖池 id 仍能对上");

    const renameConflict = await api("PATCH", `admin/activities/${activityId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { key: "backup_event" },
    });
    checkEqual(renameConflict.status, 409, "改成已有 key → 409");
    checkEqual(renameConflict.code, 50188, "码是 50188");

    group("四、删除闸门：有奖池引用拒绝，解绑后可删");

    const blocked = await api("DELETE", `admin/activities/${activityId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(blocked.status, 409, "仍被奖池引用时删除 → 409");
    checkEqual(blocked.code, 50189, "码是 50189（活动仍被引用）");
    checkEqual(blocked.data, null, "失败回执 data 恒 null");

    const unbind = await api("PATCH", `admin/lottery/pools/${poolId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { activityKey: "" },
    });
    checkEqual(unbind.code, 0, "奖池解绑活动成功", unbind.message);

    const removed = await api("DELETE", `admin/activities/${activityId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(removed.code, 0, "解绑后删除活动成功", removed.message);
    checkEqual(removed.data && removed.data.removed, 1, "删除行数 = 1");
    const afterRemove = await api("GET", `admin/activities/${activityId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(afterRemove.status, 404, "删后详情 → 404");
    const playerActivities4 = await api("GET", `roles/${roleId}/activities`, { token: playerToken });
    checkEqual((playerActivities4.data && playerActivities4.data.activities || []).length, 0, "玩家侧开启活动已清空");

    finish("活动入口：管理端 CRUD / key 迁移 / 奖池闸门 / 玩家侧显隐全链路通过");
  } catch (error) {
    console.error(error);
    finish("活动入口 e2e 异常终止");
  } finally {
    if (app) await app.close();
  }
})();
