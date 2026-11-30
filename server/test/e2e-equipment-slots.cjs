#!/usr/bin/env node
/**
 * 装备槽位专项 e2e（server/test/e2e-equipment-slots.cjs，issue #1588）
 *
 * 盯的不变量（改槽位表 / 启动 seed / 新建装备接口后必须全绿）：
 * 一、空库启动就有 13 行：键集与顺序 = `EQUIPMENT_SLOT_KEYS`（客户端 `EQUIPMENT_TYPE` 的镜像）、
 *     `order` 0..12 连续、字段是出厂值、`updatedAt = 0`（从没改过）
 * 二、出厂值与常量一致：`EQUIPMENT_SLOT_DEFAULTS` 的键集 = `EQUIPMENT_SLOT_KEYS`
 *     （加了枚举忘了加出厂值 → 那一行不会被补，这里必须红）
 * 三、快照同源：`GET /game-config` 的 `equipmentSlots` 与 admin 列表同键序同值
 *    （客户端角色弹窗的装备栏就是按它建的）
 * 四、**能建出第一件装备**：空表时这是建不了的（部位下拉空 + `requireSlot` 400），
 *     这一段的 POST 就是原始故障的回归断言
 * 五、补行只补缺、不覆盖：PATCH 改名后再跑一次启动 seed，行数与新名字都不变
 *
 * 为什么用 `:memory:`：这套盯的正是「空库」这一个形态 —— 用文件库会把上一轮的 13 行当成前提，
 * 空库才复现「槽位表 0 行 → 装备域瘫痪」。启动 seed 在建表之后、接口可用之前跑完。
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
const { EQUIPMENT_SLOT_DEFAULTS, EQUIPMENT_SLOT_KEYS } = require("../dist/common/constants/game-enums");
const { EQUIPMENT_META_DEFAULTS } = require("../dist/common/constants/equipment-appearance");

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

  try {
    //#region 准备

    console.log("— 准备：超管 —");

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

    //#region 一、空库启动就补出 13 行

    console.log("— 一、空库（:memory:）启动即补出 13 行 —");

    const list = await api("GET", "admin/equipment-slots", { token: adminToken, zoneId: ADMIN_ZONE });
    const rows = Array.isArray(list.data) ? list.data : [];
    check(list.code === 0 && rows.length === 13, "槽位表 13 行（空库启动 seed 补出）", `${list.status}/${rows.length}`);

    // 键集与**顺序**都要对：order 同时是角色弹窗排列与背包「一键整理」的部位序，
    // 顺序漂了整理序就漂，而两边都不会报错
    check(
      rows.map((row) => row.key).join(",") === EQUIPMENT_SLOT_KEYS.join(","),
      "键集与顺序 = EQUIPMENT_SLOT_KEYS（客户端 EQUIPMENT_TYPE 的镜像）",
      rows.map((row) => row.key).join(","),
    );
    check(
      rows.every((row, index) => row.order === index),
      "order 从 0 连续到 12（角色弹窗排列与一键整理序的唯一来源）",
      rows.map((row) => row.order).join(","),
    );

    const shapeOk = rows.every(
      (row) =>
        typeof row.label === "string" &&
        row.label.length > 0 &&
        typeof row.imageSrc === "string" &&
        row.imageSrc.startsWith("ui/slot/") &&
        ["left", "right", "bottom", "custom"].includes(row.position) &&
        row.updatedAt === 0,
    );
    check(shapeOk, "每行都是出厂值（名字非空 / 底图 ui/slot/* / 位置分组合法 / updatedAt = 0 = 从没改过）", JSON.stringify(rows[0] || null));

    const defaultOk = rows.every((row) => {
      const preset = EQUIPMENT_SLOT_DEFAULTS[row.key];
      return !!preset && preset.label === row.label && preset.imageSrc === row.imageSrc && preset.position === row.position;
    });
    check(defaultOk, "落库值逐字段等于 EQUIPMENT_SLOT_DEFAULTS（首启不该出现第二种来源）", JSON.stringify(rows[0] || null));

    // 纯常量断言：加了枚举没加出厂值 → 那一行不会被补，这条必须先红（不然只有 12 行的红更难定位）
    check(
      EQUIPMENT_SLOT_KEYS.every((key) => !!EQUIPMENT_SLOT_DEFAULTS[key]) &&
        Object.keys(EQUIPMENT_SLOT_DEFAULTS).length === EQUIPMENT_SLOT_KEYS.length,
      "EQUIPMENT_SLOT_DEFAULTS 的键集 = EQUIPMENT_SLOT_KEYS（不多不少）",
      `keys=${EQUIPMENT_SLOT_KEYS.length} defaults=${Object.keys(EQUIPMENT_SLOT_DEFAULTS).length}`,
    );

    //#endregion

    //#region 二、快照同源

    console.log("— 二、快照：/game-config 的 equipmentSlots 与 admin 同源 —");

    const snap = await api("GET", "game-config", { token: playerToken });
    const snapSlots = (snap.data && snap.data.equipmentSlots) || [];
    check(snapSlots.length === 13, "客户端快照的 equipmentSlots 也是 13 行（空表时角色弹窗一个装备栏都没有）", snapSlots.length);
    check(
      snapSlots.map((row) => row.key).join(",") === rows.map((row) => row.key).join(","),
      "快照与 admin 列表同键序（客户端 equipmentSlotOrder 就是它）",
      snapSlots.map((row) => row.key).join(","),
    );

    //#endregion

    //#region 三、能建出第一件装备（原始故障回归）

    console.log("— 三、新建装备：部位下拉有值 → 第一件装备建得出来 —");

    const summary = await api("GET", "admin/equipments/summary", { token: adminToken, zoneId: ADMIN_ZONE });
    const summarySlots = (summary.data && summary.data.slots) || [];
    check(
      summarySlots.length === 13 && summarySlots.every((row) => row.count === 0),
      "部位盘点 13 项、计数全 0（空库刚补完槽位，还没有任何装备）",
      JSON.stringify(summarySlots.slice(0, 2)),
    );

    const created = await api("POST", "admin/equipments", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { slot: "cloth", label: "第一件衣服" },
    });
    const createdEquipment = created.data && created.data.equipment;
    check(
      created.code === 0 && !!createdEquipment && createdEquipment.slot === "cloth",
      "空库能建出第一件装备（POST /admin/equipments 不再以「部位不在槽位表里」拒掉）",
      `${created.status}/${created.message}`,
    );
    check(
      !!createdEquipment && typeof createdEquipment.id === "string" && createdEquipment.id.startsWith("cloth_"),
      "缺省 id 按「部位_序号」生成（cloth_1）",
      createdEquipment && createdEquipment.id,
    );
    // 档数取决于 `equipment_meta` 的前后缀档数（#1600 起空库也有出厂 5 × 3 档）——
    // 断言与出厂常量对齐而不是写死 15：档数是配置数据，常量才是这段代码的行为
    const expectedCombos = EQUIPMENT_META_DEFAULTS.prefixLabels.length * EQUIPMENT_META_DEFAULTS.suffixLabels.length;
    check(
      created.data && created.data.variants === expectedCombos,
      "连带展开变体行（空库按出厂档数展开，不再退化成 1 档）",
      `${created.data && created.data.variants} / 期望 ${expectedCombos}`,
    );

    const afterCreate = await api("GET", "admin/equipments/summary", { token: adminToken, zoneId: ADMIN_ZONE });
    const clothCount = ((afterCreate.data && afterCreate.data.slots) || []).find((row) => row.slot === "cloth");
    check(!!clothCount && clothCount.count === 1, "建完之后 cloth 计数 1（部位归组按槽位表）", JSON.stringify(clothCount || null));

    //#endregion

    //#region 四、改文案立刻生效

    console.log("— 四、改槽位文案：PATCH 立刻生效、快照同步 —");

    const renamed = await api("PATCH", "admin/equipment-slots/cloth", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "布衣" },
    });
    check(renamed.code === 0 && renamed.data && renamed.data.label === "布衣", "PATCH 改槽位名成功", `${renamed.status}/${renamed.message}`);

    const snapAfter = await api("GET", "game-config", { token: playerToken });
    const clothSnap = ((snapAfter.data && snapAfter.data.equipmentSlots) || []).find((row) => row.key === "cloth");
    check(!!clothSnap && clothSnap.label === "布衣", "快照即最新（客户端下次进游戏看到新名字）", clothSnap && clothSnap.label);

    const ghost = await api("PATCH", "admin/equipment-slots/ghost", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "幽灵" },
    });
    check(ghost.status === 404, "PATCH 不存在的 key → 404（key 集封闭，不能凭空造部位）", `${ghost.status}`);

    //#endregion

    //#region 五、补行只补缺、不覆盖

    console.log("— 五、启动 seed 幂等：再跑一次不覆盖运营改过的值 —");

    // 启动 seed 每次进程启动都会跑，这里在同一个进程里再调一次（方法本身与启动时完全同一条代码路径）
    const db = app.get(DatabaseService);
    db.seedEquipmentSlots();

    const afterReseed = await api("GET", "admin/equipment-slots", { token: adminToken, zoneId: ADMIN_ZONE });
    const reseedRows = Array.isArray(afterReseed.data) ? afterReseed.data : [];
    const clothReseed = reseedRows.find((row) => row.key === "cloth");
    check(reseedRows.length === 13, "再跑一次 seed 行数仍是 13（INSERT OR IGNORE 幂等，没有重复行）", reseedRows.length);
    check(
      !!clothReseed && clothReseed.label === "布衣",
      "运营改过的名字不被重启覆盖（只补缺行，不是「每次重启回出厂」）",
      clothReseed && clothReseed.label,
    );
    check(!!clothReseed && clothReseed.updatedAt > 0, "改过的行有 updatedAt 追账（0 = 从没改过）", clothReseed && clothReseed.updatedAt);

    //#endregion

    //#region 六、装备规则（equipment_meta）：空库补行 + 保存不再静默（#1600）

    console.log("— 六、前后缀规则：空库补行 / 保存落库 / 清空后仍能保存 —");

    const meta0 = await api("GET", "admin/equipment-meta", { token: adminToken, zoneId: ADMIN_ZONE });
    check(
      meta0.code === 0 &&
        ((meta0.data && meta0.data.prefixLabels) || []).join(",") === EQUIPMENT_META_DEFAULTS.prefixLabels.join(",") &&
        ((meta0.data && meta0.data.suffixLabels) || []).join(",") === EQUIPMENT_META_DEFAULTS.suffixLabels.join(","),
      "空库启动就有出厂前后缀档位（以前返回 1 档空文案 → 页面校验不过、保存按钮永远是灰的）",
      JSON.stringify(meta0.data && { prefix: meta0.data.prefixLabels, suffix: meta0.data.suffixLabels }),
    );
    check(
      db.get("SELECT COUNT(*) AS n FROM equipment_meta").n === 1,
      "equipment_meta 有且只有 1 行（单行表，启动 seed 补的就是它）",
      db.get("SELECT COUNT(*) AS n FROM equipment_meta").n,
    );
    check(
      JSON.stringify(meta0.data && meta0.data.prefixRates) === JSON.stringify(EQUIPMENT_META_DEFAULTS.prefixRates),
      "补出来的倍率 = 出厂常量（变体属性按它算，补错等于全服装备数值错）",
      JSON.stringify(meta0.data && meta0.data.prefixRates),
    );

    // 改文案：以前这里接口回 200、toast 说成功，表里却还是 0 行（纯 UPDATE 影响 0 行）
    const patchedMeta = await api("PATCH", "admin/equipment-meta", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { prefixLabels: ["普通", "精良", "稀有", "史诗", "传说"] },
    });
    check(patchedMeta.code === 0, "PATCH 前后缀档位成功", `${patchedMeta.status}/${patchedMeta.message}`);

    const metaAfter = await api("GET", "admin/equipment-meta", { token: adminToken, zoneId: ADMIN_ZONE });
    check(
      ((metaAfter.data && metaAfter.data.prefixLabels) || []).join(",") === "普通,精良,稀有,史诗,传说",
      "回读就是新文案（保存真的落库，不是「200 但没写」）",
      JSON.stringify(metaAfter.data && metaAfter.data.prefixLabels),
    );

    // 运行中被清空（配置导入 / 手改库）：不重启也要能存 —— updateMeta 是 upsert
    db.execute("DELETE FROM equipment_meta");
    const patchedAgain = await api("PATCH", "admin/equipment-meta", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { suffixLabels: ["人级", "天级", "神级"] },
    });
    check(patchedAgain.code === 0, "表被清空后 PATCH 仍成功（upsert，不依赖重启补行）", `${patchedAgain.status}/${patchedAgain.message}`);
    check(
      db.get("SELECT COUNT(*) AS n FROM equipment_meta").n === 1,
      "清空后再保存 → 行又回来了（不是静默丢弃）",
      db.get("SELECT COUNT(*) AS n FROM equipment_meta").n,
    );

    // 启动补行只补缺、不覆盖：再跑一次 seed，运营刚改的文案必须还在
    db.seedEquipmentMeta();
    const metaFinal = await api("GET", "admin/equipment-meta", { token: adminToken, zoneId: ADMIN_ZONE });
    check(
      ((metaFinal.data && metaFinal.data.suffixLabels) || []).join(",") === "人级,天级,神级" &&
        db.get("SELECT COUNT(*) AS n FROM equipment_meta").n === 1,
      "再跑一次启动补行：不覆盖运营改过的值、不产生第二行（INSERT OR IGNORE 幂等）",
      JSON.stringify(metaFinal.data && metaFinal.data.suffixLabels),
    );

    //#endregion
  } catch (error) {
    console.error("e2e 异常：", error);
    process.exit(1);
  } finally {
    await app.close();
  }

  finish("装备槽位与规则（空库 seed 13 行槽位 / 键集与顺序 / 快照同源 / 建装备 / 改名 / 幂等不覆盖 / 前后缀档位补行与保存）全部通过");
})();
