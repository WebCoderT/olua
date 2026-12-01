#!/usr/bin/env node
/**
 * 特效挂点专项 e2e（server/test/e2e-effect-placement.cjs，issue #1652）
 *
 * 盯的不变量（改技能 / 状态的特效字段、快照下发后必须全绿）：
 * 一、技能：PATCH `effectOffsetX / effectOffsetY / effectScale` 真的落库（GET 回来是同值）
 *    —— 这是本项目最熟悉的坑：仓储列清单漏登记时接口回 200、库没变、快照还是老位置
 * 二、越界：偏移 ±2000、缩放 [0.1, 10] 之外一律 400，而且**越界那次不能顺带改库**
 * 三、默认值：新建的技能不传三列 → 0 / 0 / 1（与 #1652 之前逐像素一致，存量零迁移）
 * 四、状态：同一套三列在 statuses 上同样往返（角色 / 怪物身上特效都吃这一份）
 * 五、快照：`GET /game-config` 的 skills / statuses 段带保存后的值（客户端读的就是它）
 *
 * 用法：先 `npm run build`，再 `node test/e2e-effect-placement.cjs`
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "test-secret";
process.env.LOG_REQUESTS = "false";
process.env.CORS_ORIGINS = "*";

const { NestFactory } = require("@nestjs/core");
const { ValidationPipe } = require("@nestjs/common");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { setupSwagger } = require("../dist/swagger/setup");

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
const SKILL_ID = "9010";
const STATUS_ID = "9101";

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

    console.log("— 准备：超管 + 一个玩家令牌（快照要玩家身份）—");

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_placement", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = superAdmin.data && superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "准备：注册超管拿到令牌", superAdmin.message);

    const player = await api("POST", "auth/register", { body: { username: "placement_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "准备：注册玩家拿到令牌", player.message);

    // 状态行没法从接口建（状态只由配置导入 / 运营录入产生）：直接经仓储写一行带特效的状态，
    // 这是**测试自己的输入**，不是抄出厂表
    const { StatusRepository } = require("../dist/database/repositories/status.repository");
    const statusesRepo = app.get(StatusRepository);
    const now = Date.now();
    statusesRepo.seedRow({
      id: STATUS_ID,
      owner: "all",
      label: "特效挂点测试状态",
      icon: "",
      duration: 10,
      source: "",
      description: "",
      effect: "effect/status/2004@0",
      effect_hold_last: 1,
      combat: "{}",
      kind: "buff",
      max_stacks: 1,
      tick_ms: 0,
      tick_effect: "{}",
      control_flags: "{}",
      effect_offset_x: 0,
      effect_offset_y: 0,
      effect_scale: 1,
      // 按等级的属性加成（#1674）：空数组 = 没有等级曲线。`StatusRow` 的每一列都要给 ——
      // `seedRow` 是位置参数绑定，漏一个就是「参数 19 不能绑定」
      levels: "[]",
      updated_at: now,
    });
    const seeded = await api("GET", `admin/statuses?keyword=${STATUS_ID}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(
      seeded.code === 0 && (seeded.data.list || []).some((row) => row.id === STATUS_ID),
      "准备：状态行已就位",
      JSON.stringify(seeded.data && seeded.data.total),
    );

    // 怪物技能可以从接口新建（角色技能段 1xxx 不开放创建）
    const created = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: SKILL_ID, label: "特效挂点测试技能", occupation: "1", category: "0", targetType: "1", damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }] },
    });
    check(created.code === 0, "准备：新建怪物技能", created.message);

    //#endregion

    //#region 一、技能三列往返

    console.log("— 一、技能：偏移 / 缩放落库并回读 —");

    const skillSave = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectOffsetX: 12.34, effectOffsetY: -56.78, effectScale: 1.5 },
    });
    check(skillSave.code === 0, "保存技能挂点成功", `${skillSave.status}/${skillSave.message}`);

    const skillList = await api("GET", `admin/skills?keyword=${SKILL_ID}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const skillRow = (skillList.data.list || []).find((row) => row.id === SKILL_ID);
    check(
      !!skillRow && skillRow.effectOffsetX === 12.34 && skillRow.effectOffsetY === -56.78 && skillRow.effectScale === 1.5,
      "技能三列回读与保存值一致（漏登记仓储列清单的话这里会是 0 / 0 / 1）",
      JSON.stringify(skillRow && {
        x: skillRow.effectOffsetX,
        y: skillRow.effectOffsetY,
        scale: skillRow.effectScale,
      }),
    );

    //#endregion

    //#region 二、越界与「越界不改库」

    console.log("— 二、越界：偏移 ±2000、缩放 0.1~10 之外一律 400，且不改库 —");

    const tooFarX = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectOffsetX: 2001 },
    });
    check(tooFarX.status === 400 && tooFarX.code === 40000, "偏移 x 超过 2000 → 400 / 40000", `${tooFarX.status}/${tooFarX.code}`);

    const tooFarY = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectOffsetY: -2001 },
    });
    check(tooFarY.status === 400 && tooFarY.code === 40000, "偏移 y 低于 -2000 → 400 / 40000", `${tooFarY.status}/${tooFarY.code}`);

    const zeroScale = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectScale: 0 },
    });
    check(zeroScale.status === 400, "缩放 0 → 400（缩成 0 等于隐形）", `${zeroScale.status}`);

    const hugeScale = await api("PATCH", `admin/skills/${SKILL_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectScale: 10.1 },
    });
    check(hugeScale.status === 400, "缩放 10.1 → 400（最大 10）", `${hugeScale.status}`);

    const afterRejects = await api("GET", `admin/skills?keyword=${SKILL_ID}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const afterRow = (afterRejects.data.list || []).find((row) => row.id === SKILL_ID);
    check(
      !!afterRow && afterRow.effectOffsetX === 12.34 && afterRow.effectScale === 1.5,
      "四次越界请求都没动库（仍是 12.34 / 1.5）",
      JSON.stringify(afterRow && { x: afterRow.effectOffsetX, scale: afterRow.effectScale }),
    );

    //#endregion

    //#region 三、默认值

    console.log("— 三、默认值：新建行不传三列 = 0 / 0 / 1 —");

    const freshId = "9011";
    const fresh = await api("POST", "admin/skills", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: freshId, label: "默认挂点技能", occupation: "1", category: "0", targetType: "1", damageCoefficients: [{ baseType: "physicalAttack", baseTypeRate: 1 }] },
    });
    check(fresh.code === 0, "新建第二行成功", fresh.message);
    const freshList = await api("GET", `admin/skills?keyword=${freshId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const freshRow = (freshList.data.list || []).find((row) => row.id === freshId);
    check(
      !!freshRow && freshRow.effectOffsetX === 0 && freshRow.effectOffsetY === 0 && freshRow.effectScale === 1,
      "新建行的三列是 0 / 0 / 1（与 #1652 之前逐像素一致，存量不需要迁移）",
      JSON.stringify(freshRow && {
        x: freshRow.effectOffsetX,
        y: freshRow.effectOffsetY,
        scale: freshRow.effectScale,
      }),
    );

    //#endregion

    //#region 四、状态三列往返

    console.log("— 四、状态：同一套三列在 statuses 上同样往返 —");

    const statusSave = await api("PATCH", `admin/statuses/${STATUS_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectOffsetX: -8, effectOffsetY: 120.5, effectScale: 0.75 },
    });
    check(statusSave.code === 0, "保存状态挂点成功", `${statusSave.status}/${statusSave.message}`);

    const statusList = await api("GET", `admin/statuses?keyword=${STATUS_ID}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const statusRow = (statusList.data.list || []).find((row) => row.id === STATUS_ID);
    check(
      !!statusRow && statusRow.effectOffsetX === -8 && statusRow.effectOffsetY === 120.5 && statusRow.effectScale === 0.75,
      "状态三列回读与保存值一致",
      JSON.stringify(statusRow && {
        x: statusRow.effectOffsetX,
        y: statusRow.effectOffsetY,
        scale: statusRow.effectScale,
      }),
    );

    const statusTooFar = await api("PATCH", `admin/statuses/${STATUS_ID}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectScale: 20 },
    });
    check(statusTooFar.status === 400, "状态缩放 20 → 400（两个域同一套限界）", `${statusTooFar.status}`);

    //#endregion

    //#region 五、快照下发

    console.log("— 五、快照：客户端读到的就是保存后的值 —");

    const snapshot = await api("GET", "game-config", { token: playerToken });
    check(snapshot.code === 0, "玩家能拉到配置快照", `${snapshot.status}/${snapshot.message}`);

    const snapshotSkill = ((snapshot.data && snapshot.data.skills) || []).find((row) => row.id === SKILL_ID);
    check(
      !!snapshotSkill && snapshotSkill.effectOffsetX === 12.34 && snapshotSkill.effectOffsetY === -56.78 && snapshotSkill.effectScale === 1.5,
      "快照 skills 段带保存后的挂点（客户端 EffectManager 读的就是它）",
      JSON.stringify(snapshotSkill && {
        x: snapshotSkill.effectOffsetX,
        y: snapshotSkill.effectOffsetY,
        scale: snapshotSkill.effectScale,
      }),
    );

    const snapshotStatus = ((snapshot.data && snapshot.data.statuses) || []).find((row) => row.id === STATUS_ID);
    check(
      !!snapshotStatus && snapshotStatus.effectOffsetX === -8 && snapshotStatus.effectOffsetY === 120.5 && snapshotStatus.effectScale === 0.75,
      "快照 statuses 段带保存后的挂点（客户端 StatusManager / MonsterManager 读的就是它）",
      JSON.stringify(snapshotStatus && {
        x: snapshotStatus.effectOffsetX,
        y: snapshotStatus.effectOffsetY,
        scale: snapshotStatus.effectScale,
      }),
    );

    //#endregion
  } finally {
    await app.close();
  }

  finish("特效挂点 e2e 全绿");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
