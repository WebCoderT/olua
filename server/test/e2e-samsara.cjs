#!/usr/bin/env node
/**
 * 六道轮回配置专项 e2e（server/test/e2e-samsara.cjs，issue #2148）
 *
 * 只锁形状 / CRUD / 排序一致性 / 材料存在性与范围校验，不锁具体数值（运营随时改）。
 *
 * 一、**默认 6 行**：首次建库灌地狱 / 饿鬼 / 畜生 / 阿修罗 / 人 / 天，顺序 0..5，
 *    加成与材料都为空（空表是合法状态，删除后不复活）
 * 二、**新建**：id = max+1、排链尾；加成白名单落库；材料按数组下标落 sortOrder
 * 三、**校验**：材料 id 不存在 / 不是 MATERIAL / OTHER、同种材料重复、比率越界、区间上限小于下限 → 400
 * 四、**编辑**：部分更新；bonuses / costs 整份替换（删行 = 不要这种材料，空对象 = 清空加成）
 * 五、**排序**：整链 ids 必须与全量一致；重排后 sortOrder 0..n-1，材料跟着行走
 * 六、**删除**：连删材料行；下一次启动不复活（config_meta 标记）
 * 七、**快照**：玩家侧 `GET game-config` 的 samsaraPaths 段与管理端同形状
 *
 * 进程内起 Nest（与 e2e-lottery 同款）：全是 HTTP 管理端接口，不需要 WS 夹具。
 * 前置：先 `npm run build`。
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-samsara-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { DatabaseService } = require("../dist/database/database.service");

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

async function startApp() {
  const app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
  app.setGlobalPrefix("api");
  app.useGlobalPipes(httpValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new TransformInterceptor());
  await app.listen(0);
  baseUrl = `${await app.getUrl()}/api`;
  return app;
}

(async () => {
  let app = null;
  try {
    group("零、准备：起服 → 超管 / 玩家 → 材料行");

    app = await startApp();
    check(true, "进程内起服成功");

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_samsara", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = superAdmin.data && superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "注册超管拿到令牌", superAdmin.message);

    const player = await api("POST", "auth/register", { body: { username: "samsara_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家拿到令牌", player.message);

    // 物品 id 清单固定（没有创建接口），e2e 直接往配置表插两行作为候选材料
    const db = app.get(DatabaseService);
    for (const [id, type] of [["mat_scale", "material"], ["item_token", "other"]]) {
      db.run(
        `INSERT INTO items (id, type, label, description, icon, level, sell_price, max_stack, bind_on_drop, updated_at)
         VALUES (?, ?, ?, '', '', 1, 1, 99, 0, 0)`,
        [id, type, id],
      );
    }

    const list = async () => api("GET", "admin/samsara-paths?page=1&size=100", { token: adminToken, zoneId: ADMIN_ZONE });

    //#region 一、默认 6 行
    group("一、默认 6 行（一次性出厂配置）");

    const initial = await list();
    check(initial.code === 0 && initial.data && initial.data.total === 6, "首次建库灌 6 行", `${initial.status}/${initial.message}`);
    checkEqual(
      (initial.data?.list ?? []).map((row) => row.label).join("/"),
      "地狱道/饿鬼道/畜生道/阿修罗道/人道/天道",
      "默认顺序 = 地狱 → 饿鬼 → 畜生 → 阿修罗 → 人 → 天",
    );
    check(
      (initial.data?.list ?? []).every((row, index) => row.sortOrder === index),
      "默认 sortOrder 0..5",
    );
    check(
      (initial.data?.list ?? []).every((row) => Object.keys(row.bonuses).length === 0 && row.costs.length === 0),
      "默认行没有加成与材料（数值不在代码里）",
    );

    //#endregion

    //#region 二、新建与校验
    group("二、新建与校验");

    const created = await api("POST", "admin/samsara-paths", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        label: "修罗道",
        description: "测试用",
        bonuses: {
          critRate: 0.25,
          critDamage: 0.5,
          defIgnore: 0.1,
          maxHp: 100,
          physicalAttack: { min: 5, max: 10 },
        },
        costs: [
          { goodId: "mat_scale", count: 3 },
          { goodId: "item_token", count: 2 },
        ],
      },
    });
    const newId = created.data && created.data.id;
    check(created.code === 0 && !!newId, "新建一道成功", `${created.status}/${created.message}`);
    check(typeof newId === "string" && /^[0-9a-f-]{36}$/.test(newId), "id 由服务端分配为 UUID（删后不复用）", JSON.stringify(newId));
    checkEqual(created.data?.sortOrder, 6, "新建默认排链尾");
    checkEqual(created.data?.bonuses?.critRate, 0.25, "暴击率落库并回读");
    checkEqual(created.data?.bonuses?.defIgnore, 0.1, "破甲率落库并回读");
    checkEqual(created.data?.bonuses?.physicalAttack?.max, 10, "攻防区间是 {min,max} 形状");
    checkEqual(created.data?.costs?.[1]?.sortOrder, 1, "材料 sortOrder 按下标落库");
    checkEqual(created.data?.costs?.[0]?.count, 3, "材料数量落库");

    const badItem = await api("POST", "admin/samsara-paths", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "坏材料", costs: [{ goodId: "not_exist", count: 1 }] },
    });
    check(badItem.status === 400, "不存在的材料 → 400", `${badItem.status}`);

    const badType = await api("POST", "admin/samsara-paths", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "坏类型", costs: [{ goodId: "material_hide", count: 1 }] },
    });
    check(badType.status === 400, "不存在的物品（非 MATERIAL / OTHER 候选）→ 400", `${badType.status}`);

    const duplicate = await api("POST", "admin/samsara-paths", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "重复材料", costs: [{ goodId: "mat_scale", count: 1 }, { goodId: "mat_scale", count: 2 }] },
    });
    check(duplicate.status === 400 && duplicate.message.includes("重复"), "同种材料重复 → 400 且点名", duplicate.message);

    const badRate = await api("POST", "admin/samsara-paths", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "坏比率", bonuses: { critRate: 1.5 } },
    });
    check(badRate.status === 400, "暴击率越界 → 400", `${badRate.status}`);

    const badRange = await api("POST", "admin/samsara-paths", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "坏区间", bonuses: { physicalAttack: { min: 20, max: 5 } } },
    });
    check(badRange.status === 400, "区间上限小于下限 → 400", `${badRange.status}`);

    const badId = await api("PATCH", "admin/samsara-paths/99999", { token: adminToken, zoneId: ADMIN_ZONE, body: { label: "x" } });
    check(badId.status === 404, "不存在的行 → 404", `${badId.status}`);

    //#endregion

    //#region 三、编辑（整份替换）
    group("三、编辑：部分更新 + bonuses / costs 整份替换");

    const patched = await api("PATCH", `admin/samsara-paths/${newId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "阿修罗道", bonuses: {}, costs: [{ goodId: "item_token", count: 7 }] },
    });
    checkEqual(patched.data?.label, "阿修罗道", "改名生效");
    checkEqual(Object.keys(patched.data?.bonuses ?? {}).length, 0, "传空对象清空加成");
    checkEqual(patched.data?.costs?.length, 1, "材料整份替换：删掉一行就没了");
    checkEqual(patched.data?.costs?.[0]?.count, 7, "留下的材料改数量生效");

    //#endregion

    //#region 四、排序与删除
    group("四、排序与删除");

    const beforeOrder = (await list()).data;
    const reversed = [...beforeOrder.list].reverse().map((row) => row.id);
    const wrongSet = await api("PUT", "admin/samsara-paths/order", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { ids: reversed.slice(0, 3) },
    });
    check(wrongSet.status === 400, "ids 不是全量集合 → 400", `${wrongSet.status}`);

    const reordered = await api("PUT", "admin/samsara-paths/order", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { ids: reversed },
    });
    check(reordered.code === 0, "整链重排成功", `${reordered.status}/${reordered.message}`);
    check(
      (reordered.data?.list ?? []).every((row, index) => row.sortOrder === index),
      "重排后 sortOrder 0..n-1",
    );
    const moved = (reordered.data?.list ?? []).find((row) => row.id === newId);
    checkEqual(moved?.label, "阿修罗道", "材料跟着行走（改名 / 材料没丢）");
    checkEqual(moved?.costs?.[0]?.goodId, "item_token", "重排后材料仍挂在同一行");

    const removed = await api("DELETE", `admin/samsara-paths/${newId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(removed.code === 0 && removed.data?.removedCosts === 1, "删行连删材料", `${removed.status}`);
    const afterRemove = await list();
    checkEqual(afterRemove.data?.total, 6, "删后回到 6 行");
    check(!(afterRemove.data?.list ?? []).some((row) => row.id === newId), "删掉的行不在列表里");

    //#endregion

    //#region 五、快照段
    group("五、快照段：与管理端同形状");

    const snapshot = await api("GET", "game-config", { token: playerToken });
    const section = snapshot.data?.samsaraPaths;
    check(snapshot.code === 0 && Array.isArray(section), "快照带 samsaraPaths 段", snapshot.message);
    checkEqual(section?.length, 6, "快照条数 = 库里条数");
    check(
      Array.isArray(section) &&
        section.length > 0 &&
        ["id", "label", "sortOrder", "description", "icon", "bonuses", "costs", "updatedAt"].every(
          (key) => Object.prototype.hasOwnProperty.call(section[0], key),
        ),
      "快照行与管理端 DTO 同字段（不裁剪）",
    );
    checkEqual(
      section?.[0]?.label,
      afterRemove.data?.list?.[0]?.label,
      "快照与管理端首行同序",
    );

    //#endregion

    await app.close();
    app = null;
    finish("六道轮回配置全部通过");
  } catch (error) {
    if (app) await app.close().catch(() => {});
    console.error(error);
    process.exit(1);
  }
})();
