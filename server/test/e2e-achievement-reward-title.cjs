#!/usr/bin/env node
/**
 * 成就奖励称号专项 e2e
 *
 * 盯的不变量：
 * 一、成就 rewards.titleId 真关联 titles.id，且只能选获取途径已手动设为「通过成就领取」（achievement）的称号；
 *     保存成就不会替运营改称号渠道，非 achievement 渠道一律 400 拒绝；
 * 二、领取成就（单条 / 一键领取）把称号写入角色存档 achievementTitles，回执带 titleIds；
 * 三、该称号进入链外已获得合法域：可佩戴（worn）与生效（effective），属性按生效槽重算；
 * 四、守卫：不存在的称号 400、贵族渠道称号 400 且不写入半截成就；
 * 五、OpenAPI 契约含 rewardTitleId / titleIds / achievement 渠道。
 *
 * 进程内起 Nest（与 e2e-achievement-claim-all 同款）：全 HTTP，不需要 WS 夹具。
 * 用法：先 npm run build，再 node test/e2e-achievement-reward-title.cjs
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const DB_PATH = path.join(os.tmpdir(), `e2e-achievement-reward-title-${process.pid}.db`);
process.env.DB_PATH = DB_PATH;
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-achievement-reward-title-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";

const { ensureSchema, seedGrowthFixture } = require("./lib/config-fixtures.cjs");
ensureSchema(DB_PATH);
seedGrowthFixture(DB_PATH);
const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");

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
    check(true, "进程内起服成功");

    const adminReg = await api("POST", "admin/auth/register", {
      body: { username: "gm_achievement_title", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = adminReg.data && adminReg.data.token;
    check(adminReg.code === 0 && !!adminToken, "注册超管", adminReg.message);
    const player = await api("POST", "auth/register", { body: { username: "ach_title_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家", player.message);
    const role = await api("POST", "roles", { token: playerToken, body: { name: "称号成就侠", occupation: "1", sex: "1" } });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号", role.message);

    group("一、手动把称号获取途径设为 achievement 后才能选为成就奖励");
    const t1 = await api("POST", "admin/titles", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { label: "成就称号甲", animation: "title/13031", acquireChannel: "achievement",
        attributes: {
          maxHp: 500, hpRecover: 0,
          physicalAttack: { min: 0, max: 0 }, magicAttack: { min: 0, max: 0 }, taoistAttack: { min: 0, max: 0 },
          physicalDefense: { min: 0, max: 0 }, magicDefense: { min: 0, max: 0 }, taoistDefense: { min: 0, max: 0 },
        } },
    });
    check(t1.code === 0 && !!t1.data && !!t1.data.id, "新建称号甲（渠道 achievement）", t1.message);
    const titleId1 = t1.data && t1.data.id;
    checkEqual(t1.data && t1.data.acquireChannel, "achievement", "称号甲渠道是 achievement");

    const t2 = await api("POST", "admin/titles", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { label: "成就称号乙", animation: "title/13031", acquireChannel: "upgrade" },
    });
    check(t2.code === 0 && !!t2.data && !!t2.data.id, "新建称号乙（原渠道 upgrade）", t2.message);
    const titleId2 = t2.data && t2.data.id;
    checkEqual(t2.data && t2.data.acquireChannel, "upgrade", "新建时渠道是 upgrade");
    check(t2.data && typeof t2.data.upgradeOrder === "number", "upgrade 渠道有升级链序号");

    const a1 = await api("POST", "admin/achievements", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: {
        category: "level", label: "称号成就甲", description: "领取成就获得称号甲",
        condition: { type: "level", target: "", count: 1 },
        rewards: { bindGold: 100, exp: 0, items: [], titleId: titleId1 },
      },
    });
    check(a1.code === 0 && !!a1.data, "新建成就甲（奖励 achievement 渠道称号甲）", a1.message);
    checkEqual(a1.data && a1.data.rewards && a1.data.rewards.titleId, titleId1, "成就 DTO 回显 rewards.titleId");

    // 渠道不对：服务端 400 拒绝，且不替运营改称号渠道
    const blocked = await api("POST", "admin/achievements", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: {
        category: "level", label: "渠道未放开的成就",
        condition: { type: "level", target: "", count: 1 },
        rewards: { bindGold: 0, exp: 0, items: [], titleId: titleId2 },
      },
    });
    check(blocked.code !== 0 && /通过成就领取/.test(blocked.message), "未手动设渠道的称号拒绝设为奖励", `${blocked.code} ${blocked.message}`);
    const titlesList = await api("GET", "admin/titles?page=1&size=100", { token: adminToken, zoneId: ADMIN_ZONE });
    const titleAfterBlocked = (titlesList.data && titlesList.data.list || []).find((row) => row.id === titleId2);
    checkEqual(titleAfterBlocked && titleAfterBlocked.acquireChannel, "upgrade", "拒绝后称号乙渠道未被自动改动");

    // 手动改渠道后再设奖励
    const switchChannel = await api("PATCH", `admin/titles/${titleId2}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { acquireChannel: "achievement" },
    });
    check(switchChannel.code === 0 && switchChannel.data && switchChannel.data.acquireChannel === "achievement",
      "手动把称号乙改为「通过成就领取」", switchChannel.message);
    check(switchChannel.data && switchChannel.data.upgradeOrder === null, "手动切走 upgrade 后升级链序号清空");

    const a2 = await api("POST", "admin/achievements", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: {
        category: "level", label: "称号成就乙", description: "领取成就获得称号乙",
        condition: { type: "level", target: "", count: 1 },
        rewards: { bindGold: 200, exp: 0, items: [], titleId: titleId2 },
      },
    });
    check(a2.code === 0 && !!a2.data, "新建成就乙（选手动改好渠道的称号乙）", a2.message);

    group("二、领取成就 → 称号进角色 achievementTitles，且可佩戴 / 生效");
    const mine = await api("GET", "achievements/me", { token: playerToken });
    check(mine.code === 0 && Array.isArray(mine.data && mine.data.achievements), "我的成就快照", mine.message);
    const view1 = (mine.data.achievements || []).find((row) => row.id === a1.data.id);
    const view2 = (mine.data.achievements || []).find((row) => row.id === a2.data.id);
    checkEqual(view1 && view1.rewardTitleId, titleId1, "客户端成就视图带 rewardTitleId（甲）");
    checkEqual(view2 && view2.rewardTitleId, titleId2, "客户端成就视图带 rewardTitleId（乙）");

    const claim1 = await api("POST", "achievements/claim", { token: playerToken, body: { achievementId: a1.data.id } });
    check(claim1.code === 0 && !!claim1.data, "领取成就甲", claim1.message);
    check(
      Array.isArray(claim1.data.titleIds) && claim1.data.titleIds.length === 1 && claim1.data.titleIds[0] === titleId1,
      "单条领取回执 titleIds 含称号甲",
      JSON.stringify(claim1.data && claim1.data.titleIds),
    );

    const roleAfterClaim = await api("GET", `roles/${roleId}`, { token: playerToken });
    check(roleAfterClaim.code === 0 && !!roleAfterClaim.data, "读角色详情", roleAfterClaim.message);
    const data1 = roleAfterClaim.data && roleAfterClaim.data.data;
    check(
      Array.isArray(data1 && data1.achievementTitles) && data1.achievementTitles.includes(titleId1),
      "角色存档 achievementTitles 含称号甲",
      JSON.stringify(data1 && data1.achievementTitles),
    );

    const worn = await api("POST", `roles/${roleId}/growth-wear`, {
      token: playerToken,
      body: { kind: "title", slot: "worn", level: titleId1, revision: roleAfterClaim.data.revision },
    });
    check(worn.code === 0 && !!worn.data, "链外成就称号可佩戴（worn）", worn.message);
    checkEqual(worn.data && worn.data.data && worn.data.data.titleWorn, titleId1, "佩戴槽写入称号甲");

    const effective = await api("POST", `roles/${roleId}/growth-wear`, {
      token: playerToken,
      body: { kind: "title", slot: "effective", level: titleId1, revision: worn.data.revision },
    });
    check(effective.code === 0 && !!effective.data, "链外成就称号可生效（effective）", effective.message);
    checkEqual(effective.data && effective.data.data && effective.data.data.titleEffective, titleId1, "生效槽写入称号甲");
    check(
      effective.data && effective.data.data && effective.data.data.maxHp >= 500,
      "称号甲的属性按生效槽重算（maxHp ≥ 500）",
      effective.data && effective.data.data && effective.data.data.maxHp,
    );

    group("三、一键领取 → 称号乙也进清单，未拥有时不放行佩戴");
    const preClaimAll = await api("GET", `roles/${roleId}`, { token: playerToken });
    const beforeAll = preClaimAll.data;
    const premature = await api("POST", `roles/${roleId}/growth-wear`, {
      token: playerToken,
      body: { kind: "title", slot: "worn", level: titleId2, revision: beforeAll.revision },
    });
    check(premature.code !== 0, "未领取成就乙时不能佩戴称号乙", `${premature.code} ${premature.message}`);

    const claimAll = await api("POST", "achievements/claim-all", { token: playerToken });
    check(claimAll.code === 0 && !!claimAll.data, "一键领取成功", claimAll.message);
    check(
      Array.isArray(claimAll.data.titleIds) && claimAll.data.titleIds.includes(titleId2),
      "一键领取回执 titleIds 含称号乙",
      JSON.stringify(claimAll.data && claimAll.data.titleIds),
    );
    const roleAfterAll = await api("GET", `roles/${roleId}`, { token: playerToken });
    const owned = roleAfterAll.data && roleAfterAll.data.data && roleAfterAll.data.data.achievementTitles;
    check(Array.isArray(owned) && owned.includes(titleId1) && owned.includes(titleId2), "角色 achievementTitles 含两枚称号", JSON.stringify(owned));
    checkEqual(new Set(owned).size, owned.length, "achievementTitles 去重");
    const wear2 = await api("POST", `roles/${roleId}/growth-wear`, {
      token: playerToken,
      body: { kind: "title", slot: "worn", level: titleId2, revision: roleAfterAll.data.revision },
    });
    check(wear2.code === 0, "领取后可佩戴称号乙", wear2.message);

    group("四、守卫：不存在称号 / 贵族引用称号");
    const badTitle = await api("POST", "admin/achievements", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: {
        category: "level", label: "坏称号成就",
        condition: { type: "level", target: "", count: 1 },
        rewards: { bindGold: 0, exp: 0, items: [], titleId: "not-a-title-id" },
      },
    });
    check(badTitle.code !== 0, "奖励称号不存在时拒绝保存", `${badTitle.code} ${badTitle.message}`);

    const nobleTitle = await api("POST", "admin/titles", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { label: "贵族渠道称号", animation: "title/13031", acquireChannel: "noble" },
    });
    check(nobleTitle.code === 0 && !!nobleTitle.data && !!nobleTitle.data.id, "新建贵族渠道称号", nobleTitle.message);
    if (nobleTitle) {
      const inUse = await api("POST", "admin/achievements", {
        token: adminToken, zoneId: ADMIN_ZONE,
        body: {
          category: "level", label: "贵族占用成就",
          condition: { type: "level", target: "", count: 1 },
          rewards: { bindGold: 0, exp: 0, items: [], titleId: nobleTitle.data.id },
        },
      });
      check(inUse.code !== 0 && /通过成就领取/.test(inUse.message), "贵族渠道称号未手动改途径时拒绝设为成就奖励", `${inUse.code} ${inUse.message}`);
      const listAfter = await api("GET", "admin/achievements?page=1&size=100", { token: adminToken, zoneId: ADMIN_ZONE });
      check(!(listAfter.data.list || []).some((row) => row.label === "贵族占用成就"), "拒绝路径不写入半截成就");
    }

    group("五、OpenAPI 契约");
    const openapi = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "openapi.json"), "utf8"));
    const schemas = openapi.components && openapi.components.schemas;
    check(!!schemas && !!schemas.AchievementRewardsDto && "titleId" in schemas.AchievementRewardsDto.properties,
      "openapi AchievementRewardsDto 含 titleId");
    check(!!schemas && !!schemas.AchievementViewDto && "rewardTitleId" in schemas.AchievementViewDto.properties,
      "openapi AchievementViewDto 含 rewardTitleId");
    check(!!schemas && !!schemas.AchievementClaimResultDto && "titleIds" in schemas.AchievementClaimResultDto.properties,
      "openapi AchievementClaimResultDto 含 titleIds");
    check(!!schemas && !!schemas.AchievementClaimAllResultDto && "titleIds" in schemas.AchievementClaimAllResultDto.properties,
      "openapi AchievementClaimAllResultDto 含 titleIds");

    finish("成就奖励称号专项 e2e 通过");
  } catch (error) {
    console.error(error);
    finish("成就奖励称号专项 e2e 失败");
  } finally {
    if (app) await app.close();
    for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(`${DB_PATH}${suffix}`, { force: true });
  }
})();
