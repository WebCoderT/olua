#!/usr/bin/env node
/**
 * 物品获取播报 + 公告模板专项 e2e（server/test/e2e-gain-broadcast.cjs）
 *
 * 盯的不变量：
 * 一、管理端公告模块返回八类途径模板（标签 / 默认文案由服务端权威给出），
 *     可按 path 单独改文案与启停；非法 path 400，玩家令牌越权 403。
 * 二、九类可入包物品表都有 `broadcastOnGain` 列并随管理端 PATCH 即时生效，
 *     不传则该列不变。
 * 三、统一入包算子落库成功后按途径取模板渲染，写一条 `source = gain_broadcast`
 *     的跑马灯指令；物品没勾 / 途径停用 / 模板空白都不播；手动播放仍是 `manual`。
 * 四、八类途径的 `{way}` 中文名与模板占位符 `{role}/{item}/{count}` 全部套对。
 * 五、跑马灯优先级：公告列表（manual / once / daily）high 可打断，物品获取播报 normal 不打断，
 *     `announcementMarquee` 帧按来源带正确 priority。
 *
 * 进程内起 Nest（与 e2e-achievement-claim-all 同款）：全 HTTP + 真实服务调用，无 WS 夹具。
 * 用法：先 npm run build，再 node test/e2e-gain-broadcast.cjs
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-gain-broadcast-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";

const os = require("node:os");
const path = require("node:path");
const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { DatabaseService } = require("../dist/database/database.service");
const { AnnouncementPlaybackRepository } = require("../dist/database/repositories/announcement-playback.repository");
const { GainBroadcastService } = require("../dist/modules/announcement/gain-broadcast.service");
const { RealtimeService } = require("../dist/modules/realtime/realtime.service");
const { RolesService } = require("../dist/modules/roles/roles.service");
const { announcementMarqueePriorityOf } = require("../dist/common/constants/announcement");
const {
  GAIN_BROADCAST_PATHS,
  GAIN_BROADCAST_MONSTER_DROP_TEMPLATE,
  gainBroadcastDefaultTemplateOf,
} = require("../dist/common/constants/announcement-template");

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

process.env.DB_PATH = path.join(os.tmpdir(), `olua-e2e-gain-broadcast-${process.pid}.db`);
const DB_FILE = process.env.DB_PATH;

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

/** 九类物品的最小夹具行（所有 broadcast_on_gain 初始 0） */
function seedItems(db) {
  const now = Date.now();
  const run = (sql, params) => db.prepare(sql).run(...params);
  run(
    `INSERT INTO equipments (id, slot, level, label, sell_price, icon, description, tags, bind_on_drop,
      broadcast_on_gain, occupation, sex, weapon_type, updated_at)
     VALUES (?, 'weapon', 1, '播报测试剑', 0, '', '', '[]', 0, 0, '4', '3', '', ?)`,
    ["eq_broadcast", now],
  );
  run(
    `INSERT INTO drugs (id, label, description, icon, level, sell_price, max_stack, cooldown,
      effect_hp, effect_mp, effect_hp_percent, effect_mp_percent, bind_on_drop, broadcast_on_gain, updated_at)
     VALUES (?, '播报测试药', '', '', 1, 0, 99, 0, 10, 0, 0, 0, 0, 0, ?)`,
    ["drug_broadcast", now],
  );
  run(
    `INSERT INTO items (id, type, label, description, icon, level, sell_price, max_stack,
      bind_on_drop, broadcast_on_gain, border_key, updated_at)
     VALUES (?, 'material', '播报测试材料', '', '', 1, 0, 99, 0, 0, '', ?)`,
    ["item_broadcast", now],
  );
  run(
    `INSERT INTO money_items (id, label, description, icon, currency, amount, max_stack, sell_price,
      bind_on_drop, broadcast_on_gain, updated_at)
     VALUES (?, '播报测试金砖', '', '', 'bindGold', 100, 99, 0, 0, 0, ?)`,
    ["money_broadcast", now],
  );
  run(
    `INSERT INTO gift_packs (id, label, description, icon, items, mode, random_count, border_key, border_effect,
      max_stack, sell_price, bind_on_drop, broadcast_on_gain, updated_at)
     VALUES (?, '播报测试礼包', '', '', '[{"goodId":"item_broadcast","count":1}]', 'all', 0, '', '', 99, 0, 1, 0, ?)`,
    ["gift_broadcast", now],
  );
  run(
    `INSERT INTO level_scrolls (id, label, description, icon, min_level, max_level, max_stack, sell_price,
      bind_on_drop, broadcast_on_gain, updated_at)
     VALUES (?, '播报测试卷轴', '', '', 1, 1, 99, 0, 0, 0, ?)`,
    ["scroll_broadcast", now],
  );
  run(`INSERT INTO skills (id, label) VALUES ('1001', '播报测试技能')`, []);
  run(
    `INSERT INTO skill_books (id, label, description, icon, skill_id, occupation, max_stack, sell_price,
      bind_on_drop, broadcast_on_gain, updated_at)
     VALUES (?, '播报测试技能书', '', '', '1001', '4', 99, 0, 0, 0, ?)`,
    ["book_broadcast", now],
  );
  run(`INSERT INTO maps (map_id, label, type) VALUES ('1', '播报测试安全图', '0')`, []);
  run(
    `INSERT INTO return_stones (id, label, description, icon, target_map_id, max_stack, sell_price,
      bind_on_drop, broadcast_on_gain, updated_at)
     VALUES (?, '播报测试回城石', '', '', '1', 99, 0, 0, 0, ?)`,
    ["stone_broadcast", now],
  );
  run(
    `INSERT INTO red_packets (id, label, description, icon, amount_yuan, max_stack, sell_price,
      bind_on_drop, broadcast_on_gain, updated_at)
     VALUES (?, '播报测试红包', '', '', 1, 99, 0, 0, 0, ?)`,
    ["packet_broadcast", now],
  );
}

(async () => {
  let app = null;
  try {
    group("零、准备：建表 → 九类物品夹具 → 起服 → 超管 / 玩家 / 角色");
    const { ensureSchema, seedGrowthFixture, withDb } = require("./lib/config-fixtures.cjs");
    ensureSchema(DB_FILE);
    seedGrowthFixture(DB_FILE);
    withDb(DB_FILE, seedItems);

    app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
    app.setGlobalPrefix("api");
    app.useGlobalPipes(httpValidationPipe());
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.listen(0);
    baseUrl = `${await app.getUrl()}/api`;
    check(true, "进程内起服成功");

    const adminReg = await api("POST", "admin/auth/register", {
      body: { username: "gm_gain_broadcast", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = adminReg.data && adminReg.data.token;
    check(adminReg.code === 0 && !!adminToken, "注册超管", adminReg.message);
    const player = await api("POST", "auth/register", { body: { username: "gain_bcaster", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家", player.message);
    const role = await api("POST", "roles", { token: playerToken, body: { name: "播报侠", occupation: "1", sex: "1" } });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号", role.message);
    // 初始角色 data.bag = []，先借管理端铺成 28×11 网格，拾取 / 发奖才有空格可入包
    const bagReady = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 5, col: 10, id: "drug_broadcast", count: 1 }] },
    });
    check(bagReady.code === 0, "准备背包网格（28×11）", bagReady.message);

    const db = app.get(DatabaseService);
    const playbacks = app.get(AnnouncementPlaybackRepository);
    const gainBroadcast = app.get(GainBroadcastService);
    const rolesService = app.get(RolesService);
    checkEqual(playbacks.count(), 0, "初始没有播放指令");

    group("一、公告模块八类播报模板接口");
    const list = await api("GET", "admin/announcement-templates", { token: adminToken, zoneId: ADMIN_ZONE });
    check(list.code === 0 && Array.isArray(list.data), "GET /admin/announcement-templates 成功", list.message);
    checkEqual(list.data.length, GAIN_BROADCAST_PATHS.length, "八类途径恒全返回");
    const labels = list.data.map((row) => row.label);
    for (const expected of ["怪物掉落", "开启礼包", "商城购买", "任务奖励", "成就奖励", "抽奖", "邮件领取", "运营补发"]) {
      check(labels.includes(expected), `服务端下发途径中文名「${expected}」`);
    }
    checkEqual(
      list.data.find((row) => row.path === "monster_drop").content,
      "恭喜{role}通过击杀怪物{monster}，获取到了掉落{item}×{count}！",
      "怪物掉落默认模板使用专用文案与 {monster} 占位符",
    );
    check(list.data.every((row) => row.content === gainBroadcastDefaultTemplateOf(row.path)),
      "八类默认模板都与服务端权威一致");
    check(list.data.filter((row) => row.path !== "monster_drop").every(
      (row) => row.content.includes("{role}") && row.content.includes("{way}") && row.content.includes("{item}") && row.content.includes("{count}")),
      "七类通用模板含四个占位符");
    check(list.data.every((row) => row.enabled === true), "默认全部启用");
    const playerRead = await api("GET", "admin/announcement-templates", { token: playerToken, zoneId: ADMIN_ZONE });
    check([401, 403].includes(playerRead.status), "玩家令牌读管理端模板被拒绝", playerRead.status);
    const badPath = await api("PUT", "admin/announcement-templates/not_a_path", {
      token: adminToken, zoneId: ADMIN_ZONE, body: { content: "x", enabled: true },
    });
    checkEqual(badPath.status, 400, "未知途径保存被 400 拒");

    const custom = "【全服播报】{role}通过{way}获得{item}×{count}！";
    const saved = await api("PUT", "admin/announcement-templates/monster_drop", {
      token: adminToken, zoneId: ADMIN_ZONE, body: { content: custom, enabled: true },
    });
    check(saved.code === 0 && saved.data.content === custom, "保存怪物掉落模板即时生效", saved.message);

    group("二、九类可入包物品的 broadcastOnGain 管理端开关");
    const tables = [
      ["equipments", "equipments", "eq_broadcast"],
      ["drugs", "drugs", "drug_broadcast"],
      ["items", "items", "item_broadcast"],
      ["money_items", "money-items", "money_broadcast"],
      ["gift_packs", "gift-packs", "gift_broadcast"],
      ["level_scrolls", "level-scrolls", "scroll_broadcast"],
      ["skill_books", "skill-books", "book_broadcast"],
      ["return_stones", "return-stones", "stone_broadcast"],
      ["red_packets", "red-packets", "packet_broadcast"],
    ];
    for (const [table, route, id] of tables) {
      const before = db.get("SELECT broadcast_on_gain FROM " + table + " WHERE id = ?", [id]);
      checkEqual(Number(before.broadcast_on_gain), 0, `${table} 初始默认 0（不播报）`);
      // 技能书表更新 DTO 走整份字段，其余走部分更新
      const body = table === "skill_books"
        ? {
            label: "播报测试技能书", description: "", icon: "", skillId: "1001",
            occupation: "4", maxStack: 99, sellPrice: 0, bindOnDrop: false, broadcastOnGain: true,
          }
        : { broadcastOnGain: true };
      const res = await api("PATCH", `admin/${route}/${id}`, {
        token: adminToken, zoneId: ADMIN_ZONE, body,
      });
      check(res.code === 0, `${table} 管理端 PATCH broadcastOnGain=true 成功`, res.message);
      const after = db.get("SELECT broadcast_on_gain FROM " + table + " WHERE id = ?", [id]);
      checkEqual(Number(after.broadcast_on_gain), 1, `${table} 落库为 1`);
    }
    const partial = await api("PATCH", "admin/items/item_broadcast", {
      token: adminToken, zoneId: ADMIN_ZONE, body: { description: "部分更新描述" },
    });
    check(partial.code === 0, "物品部分更新成功", partial.message);
    const afterPartial = db.get("SELECT broadcast_on_gain FROM items WHERE id = ?", ["item_broadcast"]);
    checkEqual(Number(afterPartial.broadcast_on_gain), 1, "不传 broadcastOnGain 时保持原值");

    group("三、统一入包算子按途径渲染模板（真实落库链路）");
    const beforeCount = playbacks.count();
    rolesService.pickDrop(player.data.account.id, "item_broadcast", 3, { monsterName: "赤月恶魔" });
    const rows = playbacks.afterSeq(0, 100).filter((row) => row.source === "gain_broadcast");
    checkEqual(rows.length, beforeCount + 1, "拾取入包写一条 gain_broadcast 指令");
    const last = rows[rows.length - 1];
    checkEqual(last.text, "【全服播报】播报侠通过怪物掉落获得播报测试材料×3！", "模板占位符 {role}/{way}/{item}/{count} 渲染正确");
    checkEqual(last.zone_id, null, "物品获取播报面向全服");

    rolesService.grantQuestRewards(player.data.account.id, roleId, null, {
      bindGold: 0, exp: 0, items: [{ goodId: "item_broadcast", count: 2 }],
    }, "achievement");
    const afterAch = playbacks.afterSeq(last.seq, 100);
    checkEqual(afterAch.length, 1, "成就发奖写一条播报指令");
    check(afterAch[0].text.includes("通过成就奖励获取到了播报测试材料×2"), "成就奖励途径套「成就奖励」模板", afterAch[0].text);
    checkEqual(afterAch[0].source, "gain_broadcast", "播报指令 source = gain_broadcast");

    // 停用怪物掉落模板后不再播，但其他途径不受影响
    await api("PUT", "admin/announcement-templates/monster_drop", {
      token: adminToken, zoneId: ADMIN_ZONE, body: { content: custom, enabled: false },
    });
    const seqBefore = playbacks.afterSeq(0, 1000).at(-1).seq;
    rolesService.pickDrop(player.data.account.id, "item_broadcast", 1);
    checkEqual(playbacks.afterSeq(seqBefore, 100).length, 0, "停用的途径不再写播报指令");
    rolesService.grantQuestRewards(player.data.account.id, roleId, null, {
      bindGold: 0, exp: 0, items: [{ goodId: "item_broadcast", count: 1 }],
    }, "admin_grant");
    const afterAdmin = playbacks.afterSeq(seqBefore, 100);
    checkEqual(afterAdmin.length, 1, "停用单一途径不影响其他途径");
    check(afterAdmin[0].text.includes("通过运营补发获取到了播报测试材料×1"), "运营补发途径套「运营补发」模板", afterAdmin[0].text);

    // 物品不勾播报时不写指令
    await api("PATCH", "admin/items/item_broadcast", {
      token: adminToken, zoneId: ADMIN_ZONE, body: { broadcastOnGain: false },
    });
    const seqBeforeMute = playbacks.afterSeq(0, 1000).at(-1).seq;
    rolesService.grantQuestRewards(player.data.account.id, roleId, null, {
      bindGold: 0, exp: 0, items: [{ goodId: "item_broadcast", count: 5 }],
    }, "quest");
    checkEqual(playbacks.afterSeq(seqBeforeMute, 100).length, 0, "物品取消勾选后任何途径都不播");

    group("四、八类途径逐一渲染与手动公告互不影响");
    const reEnabled = await api("PUT", "admin/announcement-templates/monster_drop", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { content: GAIN_BROADCAST_MONSTER_DROP_TEMPLATE, enabled: true },
    });
    check(reEnabled.code === 0 && reEnabled.data.enabled === true, "恢复怪物掉落默认模板", reEnabled.message);
    await api("PATCH", "admin/items/item_broadcast", {
      token: adminToken, zoneId: ADMIN_ZONE, body: { broadcastOnGain: true },
    });
    const seqBeforeAll = playbacks.afterSeq(0, 1000).at(-1).seq;
    for (const item of GAIN_BROADCAST_PATHS) {
      gainBroadcast.enqueue({ roleName: "播报侠", goodId: "item_broadcast", count: 1, path: item.key, monsterName: "赤月恶魔" });
    }
    const allRows = playbacks.afterSeq(seqBeforeAll, 100);
    checkEqual(allRows.length, 8, "八类途径各写一条指令");
    check(allRows.some((r) => r.text === "恭喜播报侠通过击杀怪物赤月恶魔，获取到了掉落播报测试材料×1！"),
      "怪物掉落途径渲染 {monster} 专用默认文案");
    for (const item of GAIN_BROADCAST_PATHS) {
      if (item.key === "monster_drop") continue;
      const row = allRows.find((r) => r.text.includes(`通过${item.label}获取到了`));
      check(!!row, `途径 ${item.key} 渲染出中文名「${item.label}」`);
    }
    check(allRows.every((row) => row.source === "gain_broadcast"), "八条全部带 gain_broadcast source");
    const manualRow = playbacks.enqueue({
      announcement_id: "manual-1", text: "运营手动公告", zone_id: null,
      source: "manual", dedupe_key: "manual:e2e", created_at: Date.now(),
    });
    check(manualRow === true, "后台手动公告仍可独立播放");
    const manual = db.get("SELECT source FROM announcement_playbacks WHERE dedupe_key = ?", ["manual:e2e"]);
    checkEqual(manual.source, "manual", "手动公告不与物品播报混同");

    group("五、跑马灯优先级：公告列表 high 可打断，物品获取播报 normal 不打断");
    checkEqual(announcementMarqueePriorityOf("gain_broadcast"), "normal", "物品获取播报优先级 normal");
    for (const source of ["manual", "once", "daily"]) {
      checkEqual(announcementMarqueePriorityOf(source), "high", `公告列表 ${source} 优先级 high`);
    }
    const realtime = app.get(RealtimeService);
    const sent = [];
    const origSend = realtime.sendToViewers;
    realtime.sendToViewers = (_recipients, frame) => {
      if (frame.type === "announcementMarquee") sent.push(frame);
    };
    realtime.connections.set("e2e-priority-viewer", {});
    realtime.announcementPlaybackCursor = 0;
    try {
      realtime.sweepAnnouncementPlaybacks();
    } finally {
      realtime.connections.delete("e2e-priority-viewer");
      realtime.sendToViewers = origSend;
    }
    const gainFrames = sent.filter((f) => f.data.text.includes("恭喜播报侠"));
    check(gainFrames.length > 0 && gainFrames.every((f) => f.data.priority === "normal"),
      "物品获取播报帧带 priority=normal", `共 ${gainFrames.length} 条`);
    check(sent.some((f) => f.data.text === "运营手动公告" && f.data.priority === "high"),
      "公告列表手动播放帧带 priority=high");
  } catch (error) {
    failures.push(`异常：${error && error.stack ? error.stack : String(error)}`);
  } finally {
    if (app) await app.close();
    try { require("node:fs").unlinkSync(DB_FILE); } catch { /* 忽略清理失败 */ }
    finish(failures.length === 0 ? "✓ 物品获取播报 + 公告模板 e2e 通过" : "✗ 物品获取播报 + 公告模板 e2e 失败");
  }
})();
