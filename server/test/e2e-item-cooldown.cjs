#!/usr/bin/env node
/**
 * 背包物品**全局冷却**专项 e2e（#2055）
 *
 * 盯六条口径：
 * 一、配置项住在 `runtime_params.item_use.cooldownMs`：管理端 PATCH 即写库、快照同值、reset 回 1000；
 * 二、旧的按物品 id 冷却已退场：两瓶 `cooldown=10` 秒的不同药，全局闸关时连着用都成功；
 * 三、全局闸按角色共用：一次成功后，换药 / 穿装备 / 丢弃都被 20048 挡住，且被拒请求零副作用；
 * 四、失败请求不吃冷却：空格 20020 之后紧接着整理背包仍然成功；
 * 五、拒绝回执 `data` 恒 null，`details` 带 `remainingMs` / `cooldownMs`；
 * 六、管理端把冷却改成 0 = 不限制，旧占位立刻释放（关闸即时生效）。
 *
 * 进程内起 Nest + 真 HTTP；用 `:memory:` 库，全部断言不依赖 wall-clock（闸打开后立刻打第二发）。
 * 用法：先 `npm run build`，再 `node test/e2e-item-cooldown.cjs`
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-item-cooldown-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { DatabaseService } = require("../dist/database/database.service");
const { RECOMMENDED_RUNTIME_PARAMS } = require("../dist/common/constants/runtime-params-recommended");

const ADMIN_ZONE = 1;
let baseUrl = "";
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
    message: envelope ? envelope.message : "",
    data: envelope ? envelope.data : null,
    details: envelope ? envelope.details : undefined,
  };
}

const cellText = (bag, row, col) => {
  const cell = Array.isArray(bag) && Array.isArray(bag[row]) ? bag[row][col] : null;
  return cell ? `${cell.id}×${cell.count}` : "空";
};

(async () => {
  let app = null;
  try {
    group("零、准备：起服 / 超管 / 玩家 / 配置行 / 两瓶药 / 一件装备");
    app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
    app.setGlobalPrefix("api");
    app.useGlobalPipes(httpValidationPipe());
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.listen(0);
    baseUrl = `${await app.getUrl()}/api`;
    const db = app.get(DatabaseService);
    // `:memory:` 库只有建表、没有配置快照导入的行；这里用推荐配置补单行 runtime_params，
    // 与「管理端导入快照」后的生产形态一致（启动本身仍然一行都不写）
    db.run(
      `INSERT INTO runtime_params (id, drop_params, auto_battle, guild_rules, item_use, monster_ai, movement, cast_range, aoi, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.drop),
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.autoBattle),
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.guild),
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.itemUse),
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.monsterAi),
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.movement),
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.castRange),
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.aoi),
        Date.now(),
      ],
    );

    const admin = await api("POST", "admin/auth/register", {
      body: { username: "gm_item_cd", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = admin.data && admin.data.token;
    check(admin.code === 0 && !!adminToken, "注册超管", admin.message);

    const player = await api("POST", "auth/register", { body: { username: "cd_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家", player.message);

    const role = await api("POST", "roles", {
      token: playerToken,
      body: { name: "冷却哥", occupation: "1", sex: "1" },
    });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号", role.message);

    const adminCall = (method, route, body) => api(method, route, { token: adminToken, zoneId: ADMIN_ZONE, body });
    const setCooldown = (cooldownMs) =>
      adminCall("PATCH", "admin/runtime-params", { itemUse: { cooldownMs }, note: "e2e-item-cooldown" });

    // 两瓶药各自配 10 秒单品冷却：若旧引擎还在，第二瓶会被 20030 挡住
    db.run(
      `INSERT INTO drugs (id, label, description, icon, level, sell_price, max_stack, cooldown,
                          effect_hp, effect_mp, effect_hp_percent, effect_mp_percent, bind_on_drop, updated_at)
       VALUES ('cd_drug_a', '红药', '', '', 1, 0, 99, 10, 12, 0, 0, 0, 0, ?)`,
      [Date.now()],
    );
    db.run(
      `INSERT INTO drugs (id, label, description, icon, level, sell_price, max_stack, cooldown,
                          effect_hp, effect_mp, effect_hp_percent, effect_mp_percent, bind_on_drop, updated_at)
       VALUES ('cd_drug_b', '蓝药', '', '', 1, 0, 99, 10, 0, 12, 0, 0, 0, ?)`,
      [Date.now()],
    );
    // 一件真实装备（走管理端建，运行时缓存随之重装）
    const slot = await adminCall("POST", "admin/equipment-slots", { key: "cloth", position: "bottom" });
    check(slot.code === 0, "建 cloth 槽位", slot.message);
    await adminCall("PATCH", "admin/equipment-meta", {
      prefixLabels: ["普通"],
      prefixRates: [1],
      suffixLabels: ["人级"],
      suffixRates: [1],
    });
    const eq = await adminCall("POST", "admin/equipments", { slot: "cloth", label: "测试衣服" });
    const equipmentId = eq.data && eq.data.equipment && eq.data.equipment.id;
    check(eq.code === 0 && !!equipmentId, "建一件可穿的装备", `${eq.status}/${eq.message}`);

    const seeded = await adminCall("PATCH", `admin/roles/${roleId}`, {
      bag: [
        { row: 0, col: 0, id: "cd_drug_a", count: 3 },
        { row: 1, col: 0, id: "cd_drug_b", count: 2 },
        { row: 2, col: 0, id: equipmentId, count: 1 },
      ],
    });
    check(seeded.code === 0, "角色背包备好两瓶药与一件装备", seeded.message);

    const fresh = async () => await api("GET", `roles/${roleId}`, { token: playerToken });
    const revisionOf = (row) => Number(row.data && row.data.revision);

    //#region 一、配置项：PATCH 写库 → 快照同值 → reset 回 1000
    group("一、配置项住在运行时参数，快照与 reset 同口径");
    const patched = await setCooldown(1500);
    check(patched.code === 0 && patched.data.itemUse.cooldownMs === 1500, "PATCH 回执带新值", patched.message);
    const rowInDb = db.get("SELECT item_use FROM runtime_params WHERE id = 1");
    checkEqual(JSON.parse(rowInDb.item_use).cooldownMs, 1500, "库里 item_use 列真的写了 1500");
    const snapshot = await api("GET", "game-config", { token: playerToken });
    checkEqual(snapshot.data && snapshot.data.runtimeParams.itemUse.cooldownMs, 1500, "配置快照下发同一份值");
    const reset = await adminCall("POST", "admin/runtime-params/item-use/reset");
    checkEqual(reset.data && reset.data.cooldownMs, 1000, "一键还原回 1000 毫秒");
    const off = await setCooldown(0);
    checkEqual(off.data && off.data.itemUse.cooldownMs, 0, "0 = 不限制（后续用例先关闸）");
    //#endregion

    //#region 二、旧单品冷却退场
    group("二、旧的单品冷却不生效（两瓶各配 10 秒，闸关时连着用）");
    const beforeA = await fresh();
    const useA = await api("POST", `roles/${roleId}/drug-use`, {
      token: playerToken,
      body: { row: 0, col: 0, revision: revisionOf(beforeA) },
    });
    checkEqual(useA.code, 0, "第一瓶药成功", useA.message);
    const beforeB = await fresh();
    const useB = await api("POST", `roles/${roleId}/drug-use`, {
      token: playerToken,
      body: { row: 1, col: 0, revision: revisionOf(beforeB) },
    });
    checkEqual(useB.code, 0, "不同 id 的第二瓶药也成功（drugs.cooldown=10 不再生效）", useB.message);
    //#endregion

    //#region 三、失败请求不吃冷却 + 全局闸跨动作
    group("三、失败请求不占闸；一次成功后所有背包动作共用同一道闸");
    const armed = await setCooldown(5000);
    checkEqual(armed.data && armed.data.itemUse.cooldownMs, 5000, "开 5 秒全局闸");
    const beforeMiss = await fresh();
    const miss = await api("POST", `roles/${roleId}/bag-op`, {
      token: playerToken,
      body: { action: "discard", row: 5, col: 10, revision: revisionOf(beforeMiss) },
    });
    checkEqual(miss.code, 20020, "空格子按目标不合法拒，不吃冷却", miss.message);
    const beforeHit = await fresh();
    // 用药会给血蓝封顶，第三次就 20014 了；用「整理背包」占闸，纯背包动作不碰战斗数值
    const hit = await api("POST", `roles/${roleId}/bag-op`, {
      token: playerToken,
      body: {
        action: "tidy",
        cells: [
          { row: 0, col: 0, id: "cd_drug_a", count: 2 },
          { row: 1, col: 0, id: "cd_drug_b", count: 1 },
          { row: 2, col: 0, id: equipmentId, count: 1 },
        ],
        revision: revisionOf(beforeHit),
      },
    });
    checkEqual(hit.code, 0, "失败请求之后紧接着整理背包仍成功（占位没被白吃）", hit.message);

    // 前两瓶药已经把 1 点血蓝补满；把存档里的血蓝压回 0，确保「换一瓶药」若没被闸挡住本应成功，
    // 否则 20014（资源已满）会先于 20048 抛出来，把「跨动作共闸」验成假红（仅测试夹具直改）
    const roleRow = db.get("SELECT data FROM roles WHERE id = ?", [roleId]);
    const roleData = JSON.parse(roleRow.data);
    roleData.hp = 0;
    roleData.mp = 0;
    db.run("UPDATE roles SET data = ? WHERE id = ?", [JSON.stringify(roleData), roleId]);

    /** 被闸挡住时：码 20048 / data null / details 带剩余，且存档一字未动 */
    const assertBlocked = async (label, run) => {
      const before = await fresh();
      const result = await run(revisionOf(before));
      checkEqual(result.code, 20048, `${label} → 20048`, result.message);
      checkEqual(result.status, 400, `${label} → HTTP 400`);
      checkEqual(result.data, null, `${label} 失败时 data 恒 null`);
      check(
        typeof result.details?.remainingMs === "number" &&
          result.details.remainingMs > 0 &&
          result.details.cooldownMs === 5000,
        `${label} details 带 remainingMs / cooldownMs`,
        JSON.stringify(result.details),
      );
      const after = await fresh();
      checkEqual(revisionOf(after), revisionOf(before), `${label} 被拒后 revision 不变`);
      return after;
    };

    await assertBlocked("换一瓶药", (revision) =>
      api("POST", `roles/${roleId}/drug-use`, { token: playerToken, body: { row: 1, col: 0, revision } }),
    );
    await assertBlocked("穿装备", (revision) =>
      api("POST", `roles/${roleId}/bag-op`, { token: playerToken, body: { action: "equip", row: 2, col: 0, revision } }),
    );
    const afterEquipBlock = await assertBlocked("丢弃物品", (revision) =>
      api("POST", `roles/${roleId}/bag-op`, { token: playerToken, body: { action: "discard", row: 1, col: 0, revision } }),
    );
    checkEqual(cellText(afterEquipBlock.data && afterEquipBlock.data.data && afterEquipBlock.data.data.bag, 1, 0), "cd_drug_b×1", "被拒的丢弃没有真的丢掉物品");
    const worn = afterEquipBlock.data && afterEquipBlock.data.data && afterEquipBlock.data.data.equipments;
    check(!worn || Object.keys(worn).length === 0, "被拒的穿戴没有真的穿上装备");

    // 关闸要即时生效：不能让刚才那 5 秒占位继续挡着（管理端把值改成 0 = 不限制）
    const offAgain = await setCooldown(0);
    checkEqual(offAgain.data && offAgain.data.itemUse.cooldownMs, 0, "关闸立即生效");
    const beforeOff = await fresh();
    const afterOff = await api("POST", `roles/${roleId}/bag-op`, {
      token: playerToken,
      body: { action: "discard", row: 1, col: 0, revision: revisionOf(beforeOff) },
    });
    checkEqual(afterOff.code, 0, "关闸后旧占位释放，立刻能再操作", afterOff.message);
    checkEqual(cellText(afterOff.data && afterOff.data.data && afterOff.data.data.bag, 1, 0), "空", "关闸后的丢弃真的生效");
    //#endregion

    finish("全局物品冷却：配置 / 快照 / 旧冷却退场 / 失败不占闸 / 跨动作共闸 / 关闸即时释放，全部通过");
  } catch (error) {
    console.error("\n异常中断：", error);
    finish("全局物品冷却 e2e 异常中断");
  } finally {
    if (app) await app.close();
  }
})();
