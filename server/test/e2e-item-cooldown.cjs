#!/usr/bin/env node
/**
 * 物品冷却**按类型分组**专项 e2e（#2062，接 #2055 改口径）
 *
 * #2055 做成了「全背包共用一道闸」，用户纠正：应该同类互斥、跨类不干扰。
 * 本套盯七条口径：
 * 一、配置项住在 `runtime_params.item_use` 的八类字段：PATCH 单项只改那一项、快照同值、
 *    reset 八类全部回 1000；
 * 二、旧的按物品 id 冷却已退场：两瓶 `cooldown=10` 秒的不同药，该类关闸时连着用都成功；
 * 三、**同类互斥**：开药品闸 → 用红药成功 → 紧接着用蓝药 20048（`details.kind = drug`）；
 * 四、**跨类不干扰**：药品闸占着的同时，穿装备 / 丢弃 / 用红包全部成功；
 * 五、装备闸同理：第二件装备在同一闸内被 20048 挡，同刻丢东西仍成功；
 * 六、失败请求不吃冷却：空格 20020 之后紧接着同类真操作仍然成功；
 * 七、把某一类改成 0 = 该类立刻放行（旧占位即时释放），其它类的配置不受影响；
 *    拒绝回执 `data` 恒 null、`details` 带 `kind` / `remainingMs` / `cooldownMs`。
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
const bagOf = (row) => row.data && row.data.data && row.data.data.bag;

(async () => {
  let app = null;
  try {
    group("零、准备：起服 / 超管 / 玩家 / 配置行 / 两瓶药 / 两件装备 / 一张红包");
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
    /** 只改提交的那几类，其它类保持不动（PATCH 是部分更新） */
    const setItemUse = (partial) => adminCall("PATCH", "admin/runtime-params", { itemUse: partial, note: "e2e-item-cooldown" });
    /** 八类全关（后续用例逐类打开） */
    const allOff = () =>
      setItemUse({
        drugMs: 0,
        moneyMs: 0,
        scrollMs: 0,
        returnStoneMs: 0,
        redPacketMs: 0,
        equipmentMs: 0,
        fashionMs: 0,
        bagOpMs: 0,
      });

    // 两瓶药各自配 10 秒单品冷却：若旧引擎还在，第二瓶会被旧冷却挡住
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
    // 装备（走管理端建，运行时缓存随之重装）；两件同槽不同名，用来验「同类互斥」
    const slot = await adminCall("POST", "admin/equipment-slots", { key: "cloth", position: "bottom" });
    check(slot.code === 0, "建 cloth 槽位", slot.message);
    await adminCall("PATCH", "admin/equipment-meta", {
      prefixLabels: ["普通"],
      prefixRates: [1],
      suffixLabels: ["人级"],
      suffixRates: [1],
    });
    const eqA = await adminCall("POST", "admin/equipments", { slot: "cloth", label: "测试衣服甲" });
    const equipmentA = eqA.data && eqA.data.equipment && eqA.data.equipment.id;
    check(eqA.code === 0 && !!equipmentA, "建第一件可穿装备", `${eqA.status}/${eqA.message}`);
    const eqB = await adminCall("POST", "admin/equipments", { slot: "cloth", label: "测试衣服乙" });
    const equipmentB = eqB.data && eqB.data.equipment && eqB.data.equipment.id;
    check(eqB.code === 0 && !!equipmentB, "建第二件可穿装备", `${eqB.status}/${eqB.message}`);
    // 一张红包（比例先配好，否则用它是 20044 而不是冷却）
    const rate = await adminCall("PUT", "admin/exchange-rate", { bindGoldPerYuan: 100 });
    check(rate.code === 0, "配红包兑换比例", rate.message);
    const packet = await adminCall("POST", "admin/red-packets", { amountYuan: 6 });
    const packetId = packet.data && packet.data.id;
    check(packet.code === 0 && !!packetId, "建一张 6 元红包", `${packet.status}/${packet.message}`);

    const seeded = await adminCall("PATCH", `admin/roles/${roleId}`, {
      bag: [
        { row: 0, col: 0, id: "cd_drug_a", count: 3 },
        { row: 0, col: 1, id: "cd_drug_a", count: 3 },
        { row: 1, col: 0, id: "cd_drug_b", count: 3 },
        { row: 1, col: 1, id: "cd_drug_b", count: 2 },
        { row: 2, col: 0, id: equipmentA, count: 1 },
        { row: 3, col: 0, id: packetId, count: 1 },
        { row: 4, col: 0, id: equipmentB, count: 1 },
      ],
    });
    check(seeded.code === 0, "角色背包备好两瓶药 / 两件装备 / 一张红包", seeded.message);

    // 用药要「血蓝没满」才放行：把存档里的血蓝压回 0（仅测试夹具直改）
    const putVitalsToZero = () => {
      const roleRow = db.get("SELECT data FROM roles WHERE id = ?", [roleId]);
      const roleData = JSON.parse(roleRow.data);
      roleData.hp = 0;
      roleData.mp = 0;
      db.run("UPDATE roles SET data = ? WHERE id = ?", [JSON.stringify(roleData), roleId]);
    };
    putVitalsToZero();

    const fresh = async () => await api("GET", `roles/${roleId}`, { token: playerToken });
    const revisionOf = (row) => Number(row.data && row.data.revision);
    const useDrugAt = async (row, col) => {
      const before = await fresh();
      return api("POST", `roles/${roleId}/drug-use`, { token: playerToken, body: { row, col, revision: revisionOf(before) } });
    };
    const bagOp = async (body) => {
      const before = await fresh();
      return api("POST", `roles/${roleId}/bag-op`, { token: playerToken, body: { ...body, revision: revisionOf(before) } });
    };

    //#region 一、配置项：八类字段 / 单项 PATCH / 快照同值 / reset 全回 1000
    group("一、配置项住在运行时参数，八类各自可配；快照与 reset 同口径");
    const patchedOne = await setItemUse({ drugMs: 1500 });
    check(patchedOne.code === 0 && patchedOne.data.itemUse.drugMs === 1500, "PATCH 回执带新值", patchedOne.message);
    checkEqual(patchedOne.data.itemUse.equipmentMs, 1000, "只改药品，装备仍是原值 1000（部分更新）");
    const rowInDb = db.get("SELECT item_use FROM runtime_params WHERE id = 1");
    const parsedDb = JSON.parse(rowInDb.item_use);
    checkEqual(parsedDb.drugMs, 1500, "库里 item_use 的 drugMs 真的写了 1500");
    checkEqual(parsedDb.bagOpMs, 1000, "库里其它类没被顺手改成 1500");
    const snapshot = await api("GET", "game-config", { token: playerToken });
    checkEqual(snapshot.data && snapshot.data.runtimeParams.itemUse.drugMs, 1500, "配置快照下发同一份值");
    const reset = await adminCall("POST", "admin/runtime-params/item-use/reset");
    checkEqual(reset.data && reset.data.drugMs, 1000, "一键还原：药品回 1000");
    checkEqual(reset.data && reset.data.bagOpMs, 1000, "一键还原：背包操作也回 1000");
    const off = await allOff();
    checkEqual(off.data && off.data.itemUse.drugMs, 0, "八类全关（后续用例逐类打开）");
    //#endregion

    //#region 二、旧单品冷却退场
    group("二、旧的单品冷却不生效（两瓶各配 10 秒，药品闸关时连着用）");
    const useA = await useDrugAt(0, 0);
    checkEqual(useA.code, 0, "第一瓶药成功", useA.message);
    putVitalsToZero();
    const useB = await useDrugAt(1, 0);
    checkEqual(useB.code, 0, "不同 id 的第二瓶药也成功（drugs.cooldown=10 不再生效）", useB.message);
    //#endregion

    //#region 三、同类互斥
    group("三、同类互斥：开药品闸 → 用红药成功 → 紧接着蓝药 20048（kind=drug）");
    const armed = await setItemUse({ drugMs: 5000, equipmentMs: 5000 });
    checkEqual(armed.data && armed.data.itemUse.drugMs, 5000, "开 5 秒药品闸（装备闸也一起开，第四段要用）");
    putVitalsToZero();
    const drugOk = await useDrugAt(0, 0);
    checkEqual(drugOk.code, 0, "红药成功（占住药品闸）", drugOk.message);
    putVitalsToZero();
    const sameKind = await useDrugAt(1, 0);
    checkEqual(sameKind.code, 20048, "紧接着用蓝药 → 20048（同类互斥）", sameKind.message);
    checkEqual(sameKind.status, 400, "同类拒绝 → HTTP 400");
    checkEqual(sameKind.data, null, "同类拒绝 data 恒 null");
    checkEqual(sameKind.details && sameKind.details.kind, "drug", "details.kind 点名是药品这一类");
    check(
      typeof sameKind.details?.remainingMs === "number" &&
        sameKind.details.remainingMs > 0 &&
        sameKind.details.cooldownMs === 5000,
      "details 带 remainingMs / cooldownMs",
      JSON.stringify(sameKind.details),
    );
    //#endregion

    //#region 四、跨类不干扰
    group("四、跨类不干扰：药品闸占着的同时，穿装备 / 丢弃 / 用红包全部成功");
    const equipOk = await bagOp({ action: "equip", row: 2, col: 0 });
    checkEqual(equipOk.code, 0, "药品冷却中穿装备仍成功（equipment 是另一道闸）", equipOk.message);
    const discardOk = await bagOp({ action: "discard", row: 1, col: 0 });
    checkEqual(discardOk.code, 0, "药品冷却中丢东西仍成功（bagOp 是另一道闸）", discardOk.message);
    checkEqual(cellText(bagOf(discardOk), 1, 0), "空", "丢弃真的生效（不是假成功）");
    const packetBefore = await fresh();
    const packetOk = await api("POST", `roles/${roleId}/red-packet-use`, {
      token: playerToken,
      body: { row: 3, col: 0, revision: revisionOf(packetBefore) },
    });
    checkEqual(packetOk.code, 0, "药品冷却中用红包仍成功（redPacket 是另一道闸）", packetOk.message);
    //#endregion

    //#region 五、装备闸的同类互斥 + 与背包操作互不干扰
    group("五、装备闸同理：第二件装备被挡，同刻丢东西仍成功");
    const equipB = await bagOp({ action: "equip", row: 4, col: 0 });
    checkEqual(equipB.code, 20048, "刚穿完一件再穿第二件 → 20048（装备闸同类互斥）", equipB.message);
    checkEqual(equipB.details && equipB.details.kind, "equipment", "details.kind = equipment");
    const dropWhileEquipLocked = await bagOp({ action: "discard", row: 0, col: 1 });
    checkEqual(dropWhileEquipLocked.code, 0, "装备闸锁着时丢东西仍成功（bagOp 不受影响）", dropWhileEquipLocked.message);
    //#endregion

    //#region 六、失败请求不吃冷却
    group("六、失败请求不占闸：空格 20020 之后紧接着同类真操作仍然成功");
    await allOff();
    const armedBagOp = await setItemUse({ bagOpMs: 5000 });
    checkEqual(armedBagOp.data && armedBagOp.data.itemUse.bagOpMs, 5000, "开 5 秒背包操作闸");
    const miss = await bagOp({ action: "discard", row: 5, col: 10 });
    checkEqual(miss.code, 20020, "空格子按目标不合法拒（不是冷却）", miss.message);
    const hit = await bagOp({ action: "discard", row: 1, col: 1 });
    checkEqual(hit.code, 0, "失败请求之后紧接着丢真物品仍成功（占位没被白吃）", hit.message);
    //#endregion

    //#region 七、单类关闸即时释放，且不牵动其它类
    group("七、某一类改成 0 → 该类立刻放行，其它类的配置不受影响");
    const stillCooling = await bagOp({ action: "discard", row: 0, col: 0 });
    checkEqual(stillCooling.code, 20048, "背包操作闸仍在冷却（对照组）", stillCooling.message);
    const offBagOp = await setItemUse({ bagOpMs: 0 });
    checkEqual(offBagOp.data && offBagOp.data.itemUse.bagOpMs, 0, "只把背包操作改成 0");
    checkEqual(offBagOp.data && offBagOp.data.itemUse.equipmentMs, 0, "装备类没被顺手改动（第六段 allOff 后仍是 0）");
    const afterOff = await bagOp({ action: "discard", row: 0, col: 0 });
    checkEqual(afterOff.code, 0, "关闸后旧占位释放，立刻能再操作", afterOff.message);
    checkEqual(cellText(bagOf(afterOff), 0, 0), "空", "关闸后的丢弃真的生效");
    //#endregion

    finish("物品冷却按类型：八类配置 / 旧冷却退场 / 同类互斥 / 跨类不干扰 / 失败不占闸 / 单类关闸，全部通过");
  } catch (error) {
    console.error("\n异常中断：", error);
    finish("物品冷却按类型 e2e 异常中断");
  } finally {
    if (app) await app.close();
  }
})();
