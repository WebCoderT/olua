#!/usr/bin/env node
/**
 * 成就一键领取（POST /achievements/claim-all）专项 e2e
 *
 * 盯的不变量：
 * 一、GET /achievements/me 的 summary.achieved / total 与 categories 由服务端权威下发；
 * 二、claim-all 一次领完全部「已达成未领」成就，返回合计与最新快照，未达成的不误领；
 * 三、重复调用幂等（claimedCount=0），单条领取对已领 / 未达成仍分别报 50133 / 50132；
 * 四、无玩家令牌 401；OpenAPI 契约含 claim-all 路由与 AchievementClaimAllResult 模型。
 *
 * 进程内起 Nest（与 e2e-mall-level-scroll 同款）：全 HTTP，不需要 WS 夹具。
 * 用法：先 npm run build，再 node test/e2e-achievement-claim-all.cjs
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-achievement-claim-all-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";

const fs = require("node:fs");
const path = require("node:path");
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
      body: { username: "gm_achievement_all", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = adminReg.data && adminReg.data.token;
    check(adminReg.code === 0 && !!adminToken, "注册超管", adminReg.message);
    const player = await api("POST", "auth/register", { body: { username: "ach_all_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家", player.message);
    const role = await api("POST", "roles", { token: playerToken, body: { name: "领奖侠", occupation: "1", sex: "1" } });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号", role.message);

    group("一、配置两条已达成 + 一条未达成成就");
    const makeAchievement = (label, count, bindGold, exp) =>
      api("POST", "admin/achievements", {
        token: adminToken, zoneId: ADMIN_ZONE,
        body: {
          category: "level",
          label,
          description: `${label} 说明`,
          condition: { type: "level", target: "", count },
          rewards: { bindGold, exp, items: [] },
        },
      });
    const a1 = await makeAchievement("一键领甲", 1, 100, 10);
    const a2 = await makeAchievement("一键领乙", 1, 250, 20);
    const a3 = await makeAchievement("尚未达成", 999, 900, 90);
    check(a1.code === 0 && a2.code === 0 && a3.code === 0, "新建三条成就", `${a1.message} / ${a2.message} / ${a3.message}`);
    const id1 = a1.data && a1.data.id;
    const id2 = a2.data && a2.data.id;
    const id3 = a3.data && a3.data.id;
    check(!!id1 && !!id2 && !!id3, "成就 id 由服务端分配");

    const mine = await api("GET", "achievements/me", { token: playerToken });
    check(mine.code === 0 && !!mine.data, "我的成就快照", mine.message);
    const mineData = mine.data || {};
    checkEqual(mineData.achievements && mineData.achievements.length, 3, "快照返回全部三条成就");
    checkEqual(mineData.summary && mineData.summary.total, 3, "summary.total = 3");
    checkEqual(mineData.summary && mineData.summary.achieved, 2, "summary.achieved = 2");
    checkEqual(mineData.summary && mineData.summary.claimed, 0, "summary.claimed = 0");
    check(
      JSON.stringify(mineData.categories) ===
        JSON.stringify([
          { key: "level", label: "等级" },
          { key: "rebirth", label: "转生" },
          { key: "combat", label: "战斗力" },
          { key: "kill", label: "击杀" },
        ]),
      "categories 由服务端下发：等级/转生/战斗力/击杀，无「全部」",
    );

    group("二、一键领取：一次领完已达成，未达成不误领");
    const claimed = await api("POST", "achievements/claim-all", { token: playerToken });
    check(claimed.code === 0 && !!claimed.data, "claim-all 成功", claimed.message);
    const result = claimed.data || {};
    checkEqual(result.claimedCount, 2, "claim-all 领取 2 条");
    checkEqual(result.bindGold, 350, "claim-all 绑定元宝合计 = 350");
    checkEqual(result.exp, 30, "claim-all 经验合计 = 30");
    check(Array.isArray(result.items) && result.items.length === 0, "items 合计为空数组");
    check(Array.isArray(result.mailIds) && result.mailIds.length === 0, "mailIds 为空数组（无需转邮件）");
    checkEqual(result.summary && result.summary.total, 3, "回执 summary.total = 3");
    checkEqual(result.summary && result.summary.achieved, 2, "回执 summary.achieved = 2");
    checkEqual(result.summary && result.summary.claimed, 2, "回执 summary.claimed = 2");
    check(JSON.stringify(result.categories) === JSON.stringify(mineData.categories), "回执下发的 categories 与 mine 一致");
    const byId = new Map((result.achievements || []).map((item) => [item.id, item]));
    check(byId.get(id1) && byId.get(id1).claimed === true, "成就甲已领");
    check(byId.get(id2) && byId.get(id2).claimed === true, "成就乙已领");
    check(byId.get(id3) && byId.get(id3).claimed === false && byId.get(id3).achieved === false, "未达成成就未被误领");

    group("三、幂等与单条领取口径不变");
    const again = await api("POST", "achievements/claim-all", { token: playerToken });
    check(again.code === 0, "重复 claim-all 不报错", again.message);
    checkEqual(again.data && again.data.claimedCount, 0, "重复 claim-all 领取 0 条");
    checkEqual(again.data && again.data.bindGold, 0, "重复 claim-all 元宝合计 0");
    checkEqual(again.data && again.data.exp, 0, "重复 claim-all 经验合计 0");
    checkEqual(again.data && again.data.summary && again.data.summary.claimed, 2, "重复 claim-all 已领数仍为 2");

    const singleClaimed = await api("POST", "achievements/claim", { token: playerToken, body: { achievementId: id1 } });
    checkEqual(singleClaimed.status, 409, "单条领取已领成就仍报 409");
    checkEqual(singleClaimed.code, 50133, "单条领取已领成就业务码 50133");
    const singleLocked = await api("POST", "achievements/claim", { token: playerToken, body: { achievementId: id3 } });
    checkEqual(singleLocked.status, 409, "单条领取未达成成就仍报 409");
    checkEqual(singleLocked.code, 50132, "单条领取未达成成就业务码 50132");

    group("四、鉴权与 OpenAPI 契约");
    const noToken = await api("POST", "achievements/claim-all");
    checkEqual(noToken.status, 401, "无玩家令牌 claim-all 返回 401");
    const openapi = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "openapi.json"), "utf8"));
    check(!!openapi.paths && !!openapi.paths["/achievements/claim-all"], "openapi 含 /achievements/claim-all");
    check(!!openapi.components && !!openapi.components.schemas && !!openapi.components.schemas.AchievementClaimAllResultDto, "openapi 含 AchievementClaimAllResultDto 模型");
    check(
      !!(openapi.paths && openapi.paths["/achievements/claim-all"] && openapi.paths["/achievements/claim-all"].post &&
        openapi.paths["/achievements/claim-all"].post.operationId === "achievement.claimAll"),
      "claim-all operationId = achievement.claimAll",
    );

    group("五、角色存档账本确认");
    const detail = await api("GET", `roles/${roleId}`, { token: playerToken });
    check(detail.code === 0 && !!detail.data, "读取角色详情", detail.message);
    const bindGold = detail.data && detail.data.data && detail.data.data.bindGold;
    checkEqual(bindGold, 350, "一键领取的绑定元宝落到角色账本");
  } catch (error) {
    failures.push(`异常：${error && error.stack ? error.stack : String(error)}`);
  } finally {
    if (app) await app.close();
  }
  finish("成就一键领取专项 e2e 全部通过");
})();
