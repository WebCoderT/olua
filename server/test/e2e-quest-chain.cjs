#!/usr/bin/env node
/**
 * 任务链专项 e2e（server/test/e2e-quest-chain.cjs，issue #2183）
 *
 * 锁的是「免 NPC 接取 + 链一个连着一个」这套新口径的形状与流转，不锁具体数值：
 *
 * 一、**链 CRUD**：建链（id 由服务端生成 UUID）/ 改属性 / 删链（有玩家进度时拒删）；
 * 二、**节点编排**：整份 questIds 重排，seq 0..n-1，同时回写 quests.prev_quest_id（链首清空、其余=上一环）；
 *    重复任务 / 不存在的任务 / 任务已挂别的链 → 400；
 * 三、**自动接链首**：玩家拉 GET quests/me 时惰性补接链首（accepted）；重复拉不会重复写（幂等）；
 * 四、**交完接下一环**：本环 claimed 后同一响应带回下一环 accepted；
 * 五、**免 NPC 接取**：accept 一个 npc_id 不存在、未挂链的任务也成功（距离闸已删）；
 * 六、**talk 删除**：管理端建/改任务时 objective.type=talk → 400。
 *
 * 进程内起 Nest（与 e2e-samsara / e2e-lottery 同款）：管理端接口 + 玩家 quest 接口，
 * 击杀进度用 DatabaseService 直接摆到 ready（击杀结算本身由 realtime 那套 e2e 守）。
 * 前置：先 `npm run build`。
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-quest-chain-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";

const { randomUUID } = require("node:crypto");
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

/** 插一条 kill 任务（内存库没有任务种子，e2e 自带夹具；npc_id 可填不存在值以验免 NPC 接取）—— id 是 UUID */
function seedQuest(db, label, npcId, minLevel = 1) {
  const id = randomUUID();
  db.run(
    `INSERT INTO quests (id, kind, label, description, prev_quest_id, min_level, npc_id,
       objective_type, objective_target, objective_count, reward_bind_gold, reward_exp, reward_items, updated_at)
     VALUES (?, 'main', ?, '', '', ?, ?, 'kill', ?, 1, 10, 5, '[]', ?)`,
    [id, label, minLevel, npcId, `monster_${id}`, Date.now()],
  );
  return id;
}

function stateOf(snapshot, questId) {
  return (snapshot?.quests ?? []).find((row) => row.questId === questId);
}

(async () => {
  let app = null;
  try {
    group("零、准备：起服 → 超管 / 玩家 / 角色 → 任务夹具");

    app = await startApp();
    check(true, "进程内起服成功");

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_quest_chain", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = superAdmin.data && superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "注册超管拿到令牌", superAdmin.message);

    const player = await api("POST", "auth/register", { body: { username: "quest_chain_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家拿到令牌", player.message);

    const role = await api("POST", "roles", {
      token: playerToken,
      body: { name: "链哥", occupation: "1", sex: "1" },
    });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号成功", role.message);

    const db = app.get(DatabaseService);
    // 三环连成链 + 一条链外任务（用于免 NPC 接取测试）
    const q1 = seedQuest(db, "杀狼 1", "npc_any", 1);
    const q2 = seedQuest(db, "杀狼 2", "npc_any", 1);
    const q3 = seedQuest(db, "杀狼 3", "npc_any", 1);
    const qOther = seedQuest(db, "链外任务", "npc_not_exist", 1);
    check(db.count("SELECT COUNT(1) AS total FROM quests") === 4, "任务夹具 4 条已落库");

    // #2199：传送落点夹具。q1 单区；q2 两区，且「先入库的地图」排在前面（地图 id 已是 UUID，
    // 不再有数值序；定序口径是地图列表序 = maps.rowid），验服务端按地图入库序定序。
    const MAP_SINGLE = "00000000-0000-4000-8000-000000000007";
    const MAP_FIRST = "00000000-0000-4000-8000-000000000002";
    const MAP_SECOND = "00000000-0000-4000-8000-000000000009";
    for (const [mapId, label] of [
      [MAP_SINGLE, "单区图"],
      [MAP_FIRST, "先入库的图"],
      [MAP_SECOND, "后入库的图"],
    ]) {
      db.run("INSERT INTO maps (map_id, label) VALUES (?, ?)", [mapId, label]);
    }
    const seedSpawnArea = (mapId, monsterKey, cx, cy) =>
      db.run(
        `INSERT INTO map_spawn_areas
           (map_id, name, monster_key, min, max, refresh_sec, cx, cy, w, h, updated_at)
         VALUES (?, ?, ?, 1, 1, 30, ?, ?, 100, 100, ?)`,
        [mapId, `area_${mapId}_${monsterKey}`, monsterKey, cx, cy, Date.now()],
      );
    seedSpawnArea(MAP_SINGLE, `monster_${q1}`, 321, -456);
    // 故意先插「后入库的图」的区：刷怪区是自己顺序，定序看的是地图行的先后
    seedSpawnArea(MAP_SECOND, `monster_${q2}`, 911, -922);
    seedSpawnArea(MAP_FIRST, `monster_${q2}`, 222, -333);
    check(db.count("SELECT COUNT(1) AS total FROM map_spawn_areas") === 3, "刷怪区夹具 3 条已落库");

    const admin = (method, route, body) => api(method, route, { token: adminToken, zoneId: ADMIN_ZONE, body });
    const me = () => api("GET", "quests/me", { token: playerToken });

    //#region 一、链 CRUD

    group("一、链 CRUD");

    const initial = await admin("GET", "admin/quest-chains");
    check(initial.code === 0 && Array.isArray(initial.data) && initial.data.length === 0, "初始无链（空表合法）", initial.message);

    const created = await admin("POST", "admin/quest-chains", { label: "主线链", kind: "main" });
    const chainId = created.data && created.data.id;
    check(created.code === 0 && typeof chainId === "string" && chainId.length === 36, "建链成功（id 服务端生成 UUID）", JSON.stringify(created.data));
    checkEqual(created.data?.enabled, 1, "新链默认启用");
    checkEqual(created.data?.nodes?.length, 0, "新链是空节点");

    const secondCreated = await admin("POST", "admin/quest-chains", { label: "日常链", kind: "daily" });
    const dailyChainId = secondCreated.data && secondCreated.data.id;
    check(secondCreated.code === 0 && !!dailyChainId && dailyChainId !== chainId, "再建一条链拿到另一个 UUID");

    const patched = await admin("PATCH", `admin/quest-chains/${chainId}`, { label: "主线·狼", enabled: 1 });
    checkEqual(patched.data?.label, "主线·狼", "改链名生效");

    //#endregion

    //#region 二、节点编排 + prev 回写

    group("二、节点编排（整份 questIds）与 prev 回写");

    const reordered = await admin("PUT", `admin/quest-chains/${chainId}/nodes`, {
      questIds: [q1, q2, q3],
    });
    check(reordered.code === 0, "整链重排成功", `${reordered.status}/${reordered.message}`);
    checkEqual(
      (reordered.data?.nodes ?? []).map((node) => node.questId).join(","),
      [q1, q2, q3].join(","),
      "节点按 seq 升序返回",
    );
    check((reordered.data?.nodes ?? []).every((node, index) => node.seq === index), "seq 0..2");
    checkEqual(db.get("SELECT prev_quest_id FROM quests WHERE id = ?", [q1]).prev_quest_id, "", "链首 prev 清空");
    checkEqual(db.get("SELECT prev_quest_id FROM quests WHERE id = ?", [q2]).prev_quest_id, q1, "第二环 prev = 第一环");
    checkEqual(db.get("SELECT prev_quest_id FROM quests WHERE id = ?", [q3]).prev_quest_id, q2, "第三环 prev = 第二环");

    const dupNodes = await admin("PUT", `admin/quest-chains/${chainId}/nodes`, { questIds: [q1, q1] });
    check(dupNodes.status === 400 && dupNodes.message.includes("重复"), "链内重复任务 → 400", dupNodes.message);

    const missing = await admin("PUT", `admin/quest-chains/${chainId}/nodes`, { questIds: [q1, "not_exist"] });
    check(missing.status === 400 && missing.message.includes("不存在"), "链内任务不存在 → 400", missing.message);

    // 第二条件任务占用 q1 → 跨链占用被拒
    const crossChain = await admin("PUT", `admin/quest-chains/${dailyChainId}/nodes`, { questIds: [q1] });
    check(crossChain.status === 400 && crossChain.message.includes("已挂在链"), "任务已挂别的链 → 400", crossChain.message);

    // #2199：任务类型取链，不取 quests.kind —— 故意把 q3 行上的旧值改歪
    db.run("UPDATE quests SET kind = 'weekly' WHERE id = ?", [q3]);
    const snapshot = await api("GET", "game-config", { token: playerToken });
    const snapshotQuest = (snapshot.data?.quests ?? []).find((row) => row.id === q3);
    checkEqual(snapshotQuest?.kind, "main", "玩家快照的任务类型来自任务链 kind");

    //#endregion

    //#region 三、自动接链首（惰性补接，幂等）

    group("三、自动接链首");

    const firstSnapshot = await me();
    check(firstSnapshot.code === 0, "拉我的任务快照成功", firstSnapshot.message);
    checkEqual(stateOf(firstSnapshot.data, q1)?.status, "accepted", "进游戏自动接链首 q1");
    check(stateOf(firstSnapshot.data, q2) === undefined, "第二环不提前接（严格按链顺序）");

    const again = await me();
    const q1Rows = (again.data?.quests ?? []).filter((row) => row.questId === q1);
    checkEqual(q1Rows.length, 1, "重复拉快照不重复接（幂等）");

    //#endregion

    //#region 三之二、HUD 任务目标传送落点（#2199）

    group("三之二、任务目标传送落点");

    const teleportOne = await api("POST", "quests/teleport-target", { token: playerToken, body: { questId: q1 } });
    check(teleportOne.code === 0, "进行中 kill 任务能取到传送落点", `${teleportOne.status}/${teleportOne.message}`);
    checkEqual(teleportOne.data?.mapId, MAP_SINGLE, "落点取刷怪区所在地图");
    checkEqual(teleportOne.data?.x, 321, "落点 x 取刷怪区中心");
    checkEqual(teleportOne.data?.y, -456, "落点 y 取刷怪区中心");
    checkEqual(teleportOne.data?.monsterKey, `monster_${q1}`, "落点回显目标怪 key");

    const teleportNotAccepted = await api("POST", "quests/teleport-target", {
      token: playerToken,
      body: { questId: q2 },
    });
    check(teleportNotAccepted.code === 20015, "未接取的任务不能当坐标查询器", teleportNotAccepted.message);

    //#endregion

    //#region 四、交完自动接下一环

    group("四、交付后自动接下一环");

    // kill 进度由 realtime 击杀推进，这里直接把 q1 摆到 ready（击杀结算另有 e2e 守）
    db.run("UPDATE quest_progress SET status = 'ready', progress = 1 WHERE role_id = ? AND quest_id = ?", [roleId, q1]);
    const submitted = await api("POST", "quests/submit", { token: playerToken, body: { questId: q1 } });
    check(submitted.code === 0, "交付链首成功", `${submitted.status}/${submitted.message}`);
    checkEqual(stateOf(submitted.data, q1)?.status, "claimed", "链首标记已领奖");
    checkEqual(stateOf(submitted.data, q2)?.status, "accepted", "同一响应带回自动接上的第二环 q2");

    const teleportTwo = await api("POST", "quests/teleport-target", { token: playerToken, body: { questId: q2 } });
    checkEqual(teleportTwo.data?.mapId, MAP_FIRST, "同怪多区时服务端按地图入库序稳定选第一区");

    //#endregion

    //#region 五、免 NPC 接取

    group("五、免 NPC 接取（距离闸已删）");

    // qOther 的 npc_id 是不存在的 id；若距离闸还在必然 20032，现在应直接接上
    const accepted = await api("POST", "quests/accept", { token: playerToken, body: { questId: qOther } });
    check(accepted.code === 0, "未挂链、NPC 不存在的任务也能接（无距离闸）", `${accepted.status}/${accepted.message}`);
    checkEqual(stateOf(accepted.data, qOther)?.status, "accepted", "接取后进度行 accepted");

    const teleportNoArea = await api("POST", "quests/teleport-target", {
      token: playerToken,
      body: { questId: qOther },
    });
    check(teleportNoArea.status === 404 && teleportNoArea.code === 50039, "目标怪没有刷怪区 → 50039", teleportNoArea.message);

    //#endregion

    //#region 六、talk 目标删除

    group("六、talk 目标已删除");

    const talkCreate = await admin("POST", "admin/quests", {
      label: "对话任务",
      objective: { type: "talk", target: "npc_any", count: 1 },
    });
    check(talkCreate.status === 400, "新建任务 objective.type=talk → 400", `${talkCreate.status}`);

    const talkUpdate = await admin("PATCH", `admin/quests/${q1}`, {
      objective: { type: "talk", target: "npc_any", count: 1 },
    });
    check(talkUpdate.status === 400, "编辑任务 objective.type=talk → 400", `${talkUpdate.status}`);

    //#endregion

    //#region 七、有进度拒删链 + 清进度后删成功

    group("七、删链守卫");

    const blockedRemove = await admin("DELETE", `admin/quest-chains/${chainId}`);
    check(blockedRemove.status === 400 && blockedRemove.message.includes("进度"), "链上仍有进度 → 拒删", blockedRemove.message);

    db.run("DELETE FROM quest_progress WHERE role_id = ?", [roleId]);
    const removed = await admin("DELETE", `admin/quest-chains/${chainId}`);
    check(removed.code === 0, "清进度后删链成功", `${removed.status}/${removed.message}`);
    checkEqual(db.count("SELECT COUNT(1) AS total FROM quest_chain_nodes WHERE chain_id = ?", [chainId]), 0, "删链连节点一起清");
    checkEqual(db.get("SELECT prev_quest_id FROM quests WHERE id = ?", [q2]).prev_quest_id, "", "删链后链上任务 prev 清空");

    const after = await admin("GET", "admin/quest-chains");
    check((after.data ?? []).every((chain) => chain.id !== chainId), "删掉的链不在列表里");

    //#endregion

    await app.close();
    app = null;
    finish("任务链全部通过");
  } catch (error) {
    if (app) await app.close().catch(() => {});
    console.error(error);
    process.exit(1);
  }
})();
