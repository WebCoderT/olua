#!/usr/bin/env node
/**
 * 装备槽位与规则专项 e2e（server/test/e2e-equipment-slots.cjs，issue #1588 / #1604）
 *
 * 盯的不变量（改槽位 / 装备规则 / 启动路径后必须全绿）：
 * 一、**空库启动一行数据都不写**：槽位表 / 装备规则 / 货币物品 / 升级卷轴 / 等级曲线 / 状态
 *     全为 0 行 —— #1604 起启动补行整批删除，配置只由人导入导出
 * 二、部位枚举接口：`GET /admin/equipment-slot-keys` = `EQUIPMENT_SLOT_KEYS`（客户端枚举的镜像）
 * 三、空表能建行：POST 新建槽位（名称 / 底图可以留空）、重复建 400、枚举外的 key 400
 * 四、空表能配档位：PATCH `equipment-meta` 从 0 档直接建出第一行（upsert，不依赖任何补行）
 * 五、配好档位后建装备：变体行数 = 1（#2346 起只落 p0s0 基础档）
 * 六、快照同源 + PATCH 改名立刻生效
 * 七、掉落权重为空 = 只出光板：`rollVariantOfBase` 空权重返回基础件 id，不产生幽灵变体
 * 八、5×3 档规则下配置生成与重建仍只落 p0s0，掉落权重只留最基础前后缀
 *
 * 为什么用 `:memory:`：这套盯的正是「空库」这一个形态 —— 启动路径不许往库里写任何出厂数据。
 *
 * 用法：先 `npm run build`，再 `node test/e2e-equipment-slots.cjs`
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "test-secret";
process.env.LOG_REQUESTS = "false";
process.env.CORS_ORIGINS = "*";

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { setupSwagger } = require("../dist/swagger/setup");
const { DatabaseService } = require("../dist/database/database.service");
const { EQUIPMENT_SLOT_KEYS } = require("../dist/common/constants/game-enums");
const { rollVariantOfBase } = require("../dist/common/utils/roll-equipment-variant");

//#region 断言小工具（与 e2e-ui-effect 同款口径）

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

/** 管理端请求所在的区（#960）：一个 e2e 进程只在一个区里干活 */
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

(async () => {
  const app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
  app.setGlobalPrefix("api");
  app.useGlobalPipes(httpValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new TransformInterceptor());
  setupSwagger(app);
  await app.listen(0);
  baseUrl = `${await app.getUrl()}/api`;
  const db = app.get(DatabaseService);

  try {
    //#region 准备

    console.log("— 准备：超管 + 玩家 —");

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_slots", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = superAdmin.data && superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "准备：注册超管拿到令牌", superAdmin.message);

    // 快照接口要玩家令牌（`GET /game-config` 是玩法数据，不开放给未登录请求）
    const player = await api("POST", "auth/register", { body: { username: "slot_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "准备：注册玩家拿到令牌（拉快照用）", player.message);

    //#endregion

    //#region 一、空库启动不写任何出厂数据（#1604）

    console.log("— 一、空库（:memory:）启动：配置表全 0 行 —");

    const emptyTables = ["equipment_slots", "equipment_meta", "equipment_appearance", "money_items", "level_scrolls", "role_level_curves", "statuses"];
    for (const table of emptyTables) {
      const rows = db.get(`SELECT COUNT(1) AS total FROM ${table}`).total;
      check(rows === 0, `启动后 ${table} 是 0 行（#1604：不再补任何出厂行）`, `${rows} 行`);
    }

    const list0 = await api("GET", "admin/equipment-slots", { token: adminToken, zoneId: ADMIN_ZONE });
    check(list0.code === 0 && Array.isArray(list0.data) && list0.data.length === 0, "槽位清单空数组（不报错）", `${list0.status}/${JSON.stringify(list0.data)}`);

    const meta0 = await api("GET", "admin/equipment-meta", { token: adminToken, zoneId: ADMIN_ZONE });
    check(
      meta0.code === 0 &&
        Array.isArray(meta0.data && meta0.data.prefixLabels) &&
        meta0.data.prefixLabels.length === 0 &&
        Array.isArray(meta0.data && meta0.data.suffixLabels) &&
        meta0.data.suffixLabels.length === 0,
      "装备规则读作 0 档（不返回出厂 5 × 3）",
      JSON.stringify(meta0.data && { prefix: meta0.data.prefixLabels, suffix: meta0.data.suffixLabels }),
    );

    //#endregion

    //#region 二、部位枚举接口

    console.log("— 二、部位枚举清单（建槽位时可选的 key） —");

    const keys = await api("GET", "admin/equipment-slot-keys", { token: adminToken, zoneId: ADMIN_ZONE });
    check(
      keys.code === 0 && Array.isArray(keys.data) && keys.data.join(",") === EQUIPMENT_SLOT_KEYS.join(","),
      "枚举接口 = EQUIPMENT_SLOT_KEYS（不多不少、顺序一致）",
      JSON.stringify(keys.data),
    );

    //#endregion

    //#region 三、空表能建行

    console.log("— 三、空表新建槽位：留空可建 / 重复 400 / 枚举外 400 —");

    const clothOrder = EQUIPMENT_SLOT_KEYS.indexOf("cloth");
    const createdCloth = await api("POST", "admin/equipment-slots", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { key: "cloth", position: "bottom" },
    });
    check(createdCloth.code === 0 && createdCloth.data && createdCloth.data.key === "cloth", "新建 cloth 槽位成功（名称 / 底图留空）", `${createdCloth.status}/${createdCloth.message}`);
    check(
      createdCloth.data && createdCloth.data.label === "" && createdCloth.data.imageSrc === "",
      "留空就是空串，服务端不填任何出厂名字 / 底图",
      JSON.stringify(createdCloth.data),
    );
    check(
      createdCloth.data && createdCloth.data.order === clothOrder,
      "order 缺省取枚举下标",
      createdCloth.data && createdCloth.data.order,
    );

    const duplicated = await api("POST", "admin/equipment-slots", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { key: "cloth", position: "bottom" },
    });
    check(duplicated.status === 400, "同一个部位重复新建 → 400（去编辑那一行）", `${duplicated.status}`);

    const unknownKey = await api("POST", "admin/equipment-slots", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { key: "ghost", position: "left" },
    });
    check(unknownKey.status === 400, "枚举外的 key → 400（客户端不认的部位建不出来）", `${unknownKey.status}`);

    const createdWeapon = await api("POST", "admin/equipment-slots", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { key: "weapon", position: "left", label: "武器", imageSrc: "ui/slot/weapon" },
    });
    check(createdWeapon.code === 0 && createdWeapon.data && createdWeapon.data.label === "武器", "带名称 / 底图新建 weapon 成功", `${createdWeapon.status}/${createdWeapon.message}`);

    const list2 = await api("GET", "admin/equipment-slots", { token: adminToken, zoneId: ADMIN_ZONE });
    const rows2 = Array.isArray(list2.data) ? list2.data : [];
    check(rows2.length === 2, "清单 2 行（只有人建的两行）", rows2.length);
    check(
      rows2.every((row, index) => index === 0 || rows2[index - 1].order <= row.order),
      "清单按 order 升序",
      rows2.map((row) => row.order).join(","),
    );

    //#endregion

    //#region 四、空表配档位（upsert 建出第一行）

    console.log("— 四、空表配前后缀：PATCH 直接建行 —");

    const patchedMeta = await api("PATCH", "admin/equipment-meta", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        prefixLabels: ["普通"],
        prefixRates: [1],
        suffixLabels: ["人级"],
        suffixRates: [1],
        // 权重不传 / 传空 = 这个轴不掉非 0 档（服务端不再回落出厂递减值）
      },
    });
    check(patchedMeta.code === 0, "0 档时 PATCH 成功（upsert 建出第一行）", `${patchedMeta.status}/${patchedMeta.message}`);
    check(
      db.get("SELECT COUNT(*) AS total FROM equipment_meta").total === 1,
      "表里真的多了一行（不是 200 但没写）",
      db.get("SELECT COUNT(*) AS total FROM equipment_meta").total,
    );

    const metaAfter = await api("GET", "admin/equipment-meta", { token: adminToken, zoneId: ADMIN_ZONE });
    check(
      metaAfter.data && metaAfter.data.prefixLabels.join(",") === "普通" && metaAfter.data.suffixLabels.join(",") === "人级",
      "回读就是新文案",
      JSON.stringify(metaAfter.data && { prefix: metaAfter.data.prefixLabels, suffix: metaAfter.data.suffixLabels }),
    );
    check(
      Array.isArray(metaAfter.data && metaAfter.data.prefixDropWeights) && metaAfter.data.prefixDropWeights.length === 0,
      "没填权重 → 存空数组（不写任何出厂递减值）",
      JSON.stringify(metaAfter.data && metaAfter.data.prefixDropWeights),
    );

    // 运行中被清空（配置导入 / 手改库）：不重启也要能存 —— updateMeta 是 upsert
    db.execute("DELETE FROM equipment_meta");
    const patchedAgain = await api("PATCH", "admin/equipment-meta", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { prefixLabels: ["普通"], prefixRates: [1], suffixLabels: ["人级"], suffixRates: [1] },
    });
    check(patchedAgain.code === 0, "表被清空后 PATCH 仍成功（upsert，不依赖重启补行）", `${patchedAgain.status}/${patchedAgain.message}`);
    check(
      db.get("SELECT COUNT(*) AS total FROM equipment_meta").total === 1,
      "清空后再保存 → 行又回来了（不是静默丢弃）",
      db.get("SELECT COUNT(*) AS total FROM equipment_meta").total,
    );

    //#endregion

    //#region 五、配好档位后建装备（当前只落 p0s0 基础行）

    console.log("— 五、新建装备：变体行数 = 1 × 1 —");

    const created = await api("POST", "admin/equipments", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { slot: "cloth", label: "第一件衣服" },
    });
    const createdEquipment = created.data && created.data.equipment;
    check(created.code === 0 && !!createdEquipment && createdEquipment.slot === "cloth", "建出第一件装备", `${created.status}/${created.message}`);
    check(
      !!createdEquipment && typeof createdEquipment.id === "string" && createdEquipment.id.startsWith("cloth_"),
      "缺省 id 按「部位_序号」生成（cloth_1）",
      createdEquipment && createdEquipment.id,
    );
    check(created.data && created.data.variants === 1, "变体行数 = 前缀 1 档 × 后缀 1 档 = 1", `${created.data && created.data.variants}`);

    const summary = await api("GET", "admin/equipments/summary", { token: adminToken, zoneId: ADMIN_ZONE });
    const summarySlots = (summary.data && summary.data.slots) || [];
    check(summarySlots.length === 2, "部位盘点只有建过的两个部位", JSON.stringify(summarySlots));
    const clothCount = summarySlots.find((row) => row.slot === "cloth");
    check(!!clothCount && clothCount.count === 1, "cloth 计数 1", JSON.stringify(clothCount || null));

    //#endregion

    //#region 六、快照同源 + 改名生效

    console.log("— 六、快照同源 / PATCH 改名 —");

    const snap = await api("GET", "game-config", { token: playerToken });
    const snapSlots = (snap.data && snap.data.equipmentSlots) || [];
    check(snapSlots.length === 2, "客户端快照的 equipmentSlots 与 admin 同源（2 行）", snapSlots.length);
    check(
      snapSlots.map((row) => row.key).join(",") === rows2.map((row) => row.key).join(","),
      "快照与 admin 列表同键序",
      snapSlots.map((row) => row.key).join(","),
    );

    const renamed = await api("PATCH", "admin/equipment-slots/cloth", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "布衣" },
    });
    check(renamed.code === 0 && renamed.data && renamed.data.label === "布衣", "PATCH 改槽位名成功", `${renamed.status}/${renamed.message}`);

    const snapAfter = await api("GET", "game-config", { token: playerToken });
    const clothSnap = ((snapAfter.data && snapAfter.data.equipmentSlots) || []).find((row) => row.key === "cloth");
    check(!!clothSnap && clothSnap.label === "布衣", "快照即最新", clothSnap && clothSnap.label);

    const ghost = await api("PATCH", "admin/equipment-slots/ghost", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "幽灵" },
    });
    check(ghost.status === 404, "PATCH 不存在的 key → 404（没有的行不能直接改，先新建）", `${ghost.status}`);

    //#endregion

    //#region 七、空权重 = 只出光板（运行时不再回落出厂递减值）

    console.log("— 七、掉落权重为空：抽档只出光板 —");

    check(rollVariantOfBase("cloth_1", { prefix: [], suffix: [] }) === "cloth_1", "空权重返回基础件 id（p0s0 光板，不生成幽灵变体）");
    check(
      rollVariantOfBase("cloth_1", { prefix: [0], suffix: [0] }) === "cloth_1",
      "权重全 0 同样返回光板",
    );
    check(
      rollVariantOfBase("cloth_1", { prefix: [1], suffix: [1] }) === "cloth_1_p0s0" || rollVariantOfBase("cloth_1", { prefix: [1], suffix: [1] }) === "cloth_1",
      "有非 0 权重时按权重抽（单档即该档本身）",
    );

    //#endregion

    //#region 八、多档规则下配置生成只落 p0s0（#2346）

    console.log("— 八、5×3 档规则下配置仍只生成基础件（普通的 + 人级） —");

    const multiMeta = await api("PATCH", "admin/equipment-meta", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        prefixLabels: ["普通的", "强化的", "精良的", "极品的", "超神的"],
        prefixRates: [1, 1.1, 1.2, 1.3, 1.4],
        prefixDropWeights: [100, 0, 0, 0, 0],
        suffixLabels: ["人级", "天级", "神级"],
        suffixRates: [1, 2, 3],
        suffixDropWeights: [100, 0, 0],
      },
    });
    check(multiMeta.code === 0, "配上 5×3 档规则（只保留 p0s0 掉落权重）", `${multiMeta.status}/${multiMeta.message}`);

    const baseOnly = await api("POST", "admin/equipments", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { slot: "cloth", label: "光板衣服" },
    });
    check(baseOnly.code === 0 && baseOnly.data && baseOnly.data.variants === 1, "5×3 档下新建装备只生成 1 个基础行", `${baseOnly.data && baseOnly.data.variants}`);
    const baseId = baseOnly.data && baseOnly.data.equipment && baseOnly.data.equipment.id;
    check(
      db.get("SELECT COUNT(*) AS total FROM equipment_variants WHERE id LIKE '%_p%s%_'").total === 0,
      "变体表中没有任何 _pXsY 行",
    );

    const rebuilt = await api("POST", "admin/equipment-variants/rebuild", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    check(
      rebuilt.code === 0 && rebuilt.data && rebuilt.data.combos === 1 && rebuilt.data.variants === 2,
      "重建变体后仍是每件基础件 1 行（2 件共 2 行）",
      JSON.stringify(rebuilt.data),
    );

    const metaNow = await api("GET", "admin/equipment-meta", { token: adminToken, zoneId: ADMIN_ZONE });
    const weights = metaNow.data || {};
    check(
      Array.isArray(weights.prefixDropWeights) && weights.prefixDropWeights[0] > 0 && weights.prefixDropWeights.slice(1).every((w) => w === 0)
        && Array.isArray(weights.suffixDropWeights) && weights.suffixDropWeights[0] > 0 && weights.suffixDropWeights.slice(1).every((w) => w === 0),
      "掉落权重只留 p0s0（最基础前后缀）",
      JSON.stringify({ prefix: weights.prefixDropWeights, suffix: weights.suffixDropWeights }),
    );
    check(
      rollVariantOfBase(baseId, { prefix: weights.prefixDropWeights, suffix: weights.suffixDropWeights }) === baseId,
      "掷档只出基础件（普通的 + 人级）",
      baseId,
    );

    //#endregion
  } catch (error) {
    console.error("e2e 异常：", error);
    process.exit(1);
  } finally {
    await app.close();
  }

  finish("装备槽位与规则（空库零写入 / 枚举接口 / 空表新建 / 0 档配档位 / 建装备 / 快照同源 / 空权重光板）全部通过");
})();
