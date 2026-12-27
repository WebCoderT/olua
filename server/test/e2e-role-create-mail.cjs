#!/usr/bin/env node
/**
 * 建号欢迎邮件专项 e2e（server/test/e2e-role-create-mail.cjs）
 *
 * 用户口径：新创建的角色自动发一封邮件；邮件里的「创建的礼包」以**礼包道具本身**进玩家手里，
 * 玩家点领取后礼包进背包，再在背包里点「使用」由服务端按 `gift_packs` 清单展开。
 *
 * 盯的不变量：
 * 一、**默认关闭**：没配过时读出来是空白停用配置，建号一封都不发（空库不塞信）；
 * 二、**配置校验**：启用缺标题 / 附件物品不存在 / 附件超 20 / 保质期越界全部 400 且库不动；
 * 三、**礼包道具可作附件**：`gift_packs` 的 id 被 `itemExists` 认作物品，允许填进 `items`；
 * 四、**建号即同步投递**：`role:created` 同步分发，角色落库返回时收件箱里已经有那封信，
 *     channel=reward、kind=create_gift、标题/正文/绑元/经验/附件与配置一致，保质期按天折算；
 * 五、**附件是预告**：发信时背包里没有礼包道具；玩家点领取才入包，重复领 50142、未领不能删 50143；
 * 六、**礼包不自动展开**：领到的是礼包道具本身，背包使用时才扣一格并按 `gift_packs` 清单发奖；
 * 七、**只管后续建号**：改配置 / 停用不影响已发出的邮件，也不给历史角色补发；`ttlDays=0` 为永久；
 * 八、**订阅失败不影响建号**：事件总线隔离订阅方异常，配置行坏掉时建号照常成功、只是没发信。
 *
 * 进程内起 Nest（与 e2e-gift-pack 同款）：全 HTTP + 直读内存库，不需要 WS 夹具。
 * 用法：先 npm run build，再 node test/e2e-role-create-mail.cjs
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-role-create-mail-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { DatabaseService } = require("../dist/database/database.service");
const { GameEventsService } = require("../dist/common/events/game-events.service");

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

function countOf(bag, goodId) {
  let n = 0;
  for (const line of bag || []) for (const cell of line || []) {
    if (cell && cell.id === goodId) n += Number(cell.count) || 0;
  }
  return n;
}

function findWelcome(mails) {
  return (mails || []).find((m) => m.kind === "create_gift");
}

(async () => {
  let app = null;
  try {
    group("零、准备：起服 → 超管 / 材料 / 礼包 / 玩家");
    app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
    app.setGlobalPrefix("api");
    app.useGlobalPipes(httpValidationPipe());
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.listen(0);
    baseUrl = `${await app.getUrl()}/api`;
    check(true, "进程内起服成功");

    const db = app.get(DatabaseService);
    const events = app.get(GameEventsService);
    check(events.listenerCount("role:created") >= 1, "role:created 已有订阅方", events.listenerCount("role:created"));

    // 内存库没有材料行：直插两条材料，让礼包内容与建号邮件附件的存在性校验认得它们
    const now = Date.now();
    db.run(
      "INSERT OR IGNORE INTO items (id, type, label, icon, sell_price, max_stack, updated_at) VALUES (?,?,?,?,?,?,?)",
      ["mat_hide_welcome", "material", "兽皮", "", 0, 99, now],
    );
    db.run(
      "INSERT OR IGNORE INTO items (id, type, label, icon, sell_price, max_stack, updated_at) VALUES (?,?,?,?,?,?,?)",
      ["mat_iron_welcome", "material", "铁矿", "", 0, 99, now],
    );

    const adminReg = await api("POST", "admin/auth/register", {
      body: { username: "gm_welcome", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = adminReg.data && adminReg.data.token;
    check(adminReg.code === 0 && !!adminToken, "注册超管", adminReg.message);
    // 触发一次 refreshAll（物品存在性判定读运行时缓存）
    const refresh = await api("PATCH", "admin/items/mat_hide_welcome", {
      token: adminToken, zoneId: ADMIN_ZONE, body: { label: "兽皮" },
    });
    check(refresh.code === 0, "刷新运行时配置缓存", refresh.message);

    const gift = await api("POST", "admin/gift-packs", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: {
        label: "建号礼包", description: "给兽皮铁矿", icon: "item/gift/newbie",
        items: [{ goodId: "mat_hide_welcome", count: 3 }, { goodId: "mat_iron_welcome", count: 2 }],
        maxStack: 99, sellPrice: 0,
      },
    });
    check(gift.code === 0, "建礼包（游戏内邮件附件要用礼包道具 id）", gift.message);
    const GIFT_ID = gift.data && gift.data.id;
    check(typeof GIFT_ID === "string" && /^[0-9a-f-]{36}$/.test(GIFT_ID), "礼包 id 由服务端分配 UUID", String(GIFT_ID));

    const newPlayer = async (username, name) => {
      const reg = await api("POST", "auth/register", { body: { username, password: "pass1234" } });
      const token = reg.data && reg.data.token;
      check(reg.code === 0 && !!token, `注册玩家 ${username}`, reg.message);
      const roleRes = await api("POST", "roles", { token, body: { name, occupation: "1", sex: "1" } });
      return { token, roleRes, roleId: roleRes.data && roleRes.data.id };
    };

    group("一、默认关闭：不配就不发信");
    const initial = await api("GET", "admin/role-create-mail", { token: adminToken });
    check(initial.code === 0, "读默认配置", initial.message);
    checkEqual(initial.data && initial.data.enabled, false, "默认停用");
    checkEqual(initial.data && initial.data.title, "", "默认空标题");
    checkEqual(initial.data && initial.data.items && initial.data.items.length, 0, "默认没有附件");
    checkEqual(initial.data && initial.data.ttlDays, 30, "默认保质期 30 天");
    checkEqual(initial.data && initial.data.updatedAt, 0, "未配置过 updatedAt=0");
    checkEqual(db.count("SELECT COUNT(*) FROM role_create_mails"), 0, "读取不造库行");

    const p0 = await newPlayer("welcome_off", "默认号");
    check(p0.roleRes.code === 0 && !!p0.roleId, "默认关闭时建号成功", p0.roleRes.message);
    const box0 = await api("GET", "mails/me", { token: p0.token });
    checkEqual(box0.code, 0, "拉取收件箱", box0.message);
    check(!findWelcome(box0.data && box0.data.mails), "默认关闭时收件箱没有欢迎邮件");
    checkEqual(db.count("SELECT COUNT(*) FROM role_mails WHERE role_id = ?", [p0.roleId]), 0, "role_mails 一行未写");

    group("二、配置校验：非法输入 400 且库不动");
    const noTitle = await api("PUT", "admin/role-create-mail", {
      token: adminToken, body: { enabled: true, title: "   " },
    });
    checkEqual(noTitle.status, 400, "启用但没标题 → 400");
    const badItem = await api("PUT", "admin/role-create-mail", {
      token: adminToken,
      body: { enabled: true, title: "坏附件", items: [{ goodId: "no_such_good", count: 1 }] },
    });
    checkEqual(badItem.status, 400, "附件物品不存在 → 400");
    const tooMany = await api("PUT", "admin/role-create-mail", {
      token: adminToken,
      body: { enabled: true, title: "太多附件", items: Array.from({ length: 21 }, () => ({ goodId: "mat_hide_welcome", count: 1 })) },
    });
    checkEqual(tooMany.status, 400, "附件超过 20 条 → 400");
    const badTtl = await api("PUT", "admin/role-create-mail", {
      token: adminToken, body: { enabled: false, title: "越界保质期", ttlDays: 99999 },
    });
    checkEqual(badTtl.status, 400, "保质期超过上限 → 400");
    checkEqual(db.count("SELECT COUNT(*) FROM role_create_mails"), 0, "四次拒绝后配置表仍为空");

    group("三、启用配置：礼包道具作为附件");
    const config = {
      enabled: true,
      title: "欢迎来到 olua",
      body: "这是你的建号礼包，记得领取。",
      bindGold: 500,
      exp: 120,
      items: [{ goodId: GIFT_ID, count: 2 }],
      ttlDays: 7,
    };
    const saved = await api("PUT", "admin/role-create-mail", { token: adminToken, body: config });
    check(saved.code === 0, "保存启用配置（附件是礼包道具）", saved.message);
    checkEqual(saved.data && saved.data.enabled, true, "回执 enabled=true");
    checkEqual(saved.data && saved.data.title, config.title, "回执标题");
    checkEqual(saved.data && saved.data.bindGold, config.bindGold, "回执绑定元宝");
    checkEqual(saved.data && saved.data.exp, config.exp, "回执经验");
    checkEqual(saved.data && saved.data.ttlDays, config.ttlDays, "回执保质期");
    checkEqual(saved.data && saved.data.items && saved.data.items[0].goodId, GIFT_ID, "回执附件物品 id");
    checkEqual(saved.data && saved.data.items && saved.data.items[0].count, 2, "回执附件数量");
    check(saved.data && saved.data.updatedAt > 0, "回执带保存时刻");
    const reread = await api("GET", "admin/role-create-mail", { token: adminToken });
    checkEqual(reread.data && reread.data.title, config.title, "GET 回读与保存一致");
    checkEqual(db.count("SELECT COUNT(*) FROM role_create_mails"), 1, "单行配置只有一行");

    group("四、建号即同步发信：附件是预告、未入包");
    const p1 = await newPlayer("welcome_on", "欢迎号");
    check(p1.roleRes.code === 0 && !!p1.roleId, "启用后建号成功", p1.roleRes.message);
    const box1 = await api("GET", "mails/me", { token: p1.token });
    const welcome = findWelcome(box1.data && box1.data.mails);
    check(!!welcome, "收件箱立刻有一封 create_gift 邮件");
    checkEqual(welcome && welcome.channel, "reward", "频道 reward");
    checkEqual(welcome && welcome.title, config.title, "邮件标题与配置一致");
    checkEqual(welcome && welcome.body, config.body, "邮件正文与配置一致");
    checkEqual(welcome && welcome.bindGold, config.bindGold, "邮件绑定元宝与配置一致");
    checkEqual(welcome && welcome.exp, config.exp, "邮件经验与配置一致");
    checkEqual(welcome && welcome.claimed, false, "默认未领");
    checkEqual(welcome && welcome.attachments && welcome.attachments.length, 1, "附件一条");
    checkEqual(welcome && welcome.attachments && welcome.attachments[0].goodId, GIFT_ID, "附件是礼包道具本身");
    checkEqual(welcome && welcome.attachments && welcome.attachments[0].count, 2, "附件礼包 ×2");

    const row1 = db.get("SELECT * FROM role_mails WHERE id = ?", [welcome.id]);
    checkEqual(row1 && row1.kind, "create_gift", "落库 kind=create_gift");
    checkEqual(row1 && row1.batch_id, null, "单发不写 batch_id");
    check(
      row1 && row1.expires_at !== null && row1.expires_at - row1.created_at === 7 * 24 * 3600_000,
      "保质期按配置天数折算",
      row1 && `expires_at-created_at=${row1.expires_at - row1.created_at}`,
    );

    // 模拟客户端上线后铺开 6×11 背包网格（新档初始 bag=[]，入包按服务端固定网格落位）
    const grid = await api("PATCH", `admin/roles/${p1.roleId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 5, col: 10, id: "mat_hide_welcome", count: 1 }] },
    });
    check(grid.code === 0, "铺开 6×11 背包网格", grid.message);

    const roleBefore = await api("GET", `roles/${p1.roleId}`, { token: p1.token });
    checkEqual(countOf(roleBefore.data && roleBefore.data.data && roleBefore.data.data.bag, GIFT_ID), 0, "发信不会直接把礼包塞进背包");

    const cantDelete = await api("DELETE", `mails/${welcome.id}`, { token: p1.token });
    checkEqual(cantDelete.code, 50143, "未领奖励不能删 → 50143");

    group("五、领取：礼包道具入包，重复领被拒");
    const claimed = await api("POST", `mails/${welcome.id}/claim`, { token: p1.token });
    check(claimed.code === 0, "领取欢迎邮件", claimed.message);
    checkEqual(claimed.data && claimed.data.bindGold, config.bindGold, "领取回执带绑定元宝");
    checkEqual(claimed.data && claimed.data.exp, config.exp, "领取回执带经验");
    checkEqual(claimed.data && claimed.data.items && claimed.data.items[0].goodId, GIFT_ID, "领取回执带礼包道具");
    const roleAfter = await api("GET", `roles/${p1.roleId}`, { token: p1.token });
    const bagAfterClaim = roleAfter.data && roleAfter.data.data && roleAfter.data.data.bag;
    checkEqual(countOf(bagAfterClaim, GIFT_ID), 2, "背包拿到礼包 ×2");
    checkEqual(countOf(bagAfterClaim, "mat_hide_welcome"), 1, "领取时**不展开**礼包内容（只有预铺的 1 份材料）");
    const rev = roleAfter.data && roleAfter.data.revision;
    const revRes = await api("POST", `roles/${p1.roleId}/gift-use`, {
      token: p1.token, body: { row: 5, col: 9, revision: rev },
    });
    checkEqual(revRes.code, 20040, "空格子使用礼包 → 20040（说明领到的是礼包道具，不是散件）");

    const again = await api("POST", `mails/${welcome.id}/claim`, { token: p1.token });
    checkEqual(again.code, 50142, "重复领取 → 50142");

    group("六、背包使用礼包：扣一格 + 按 gift_packs 清单展开");
    let giftCell = null;
    (bagAfterClaim || []).forEach((line, r) => (line || []).forEach((cell, c) => {
      if (cell && cell.id === GIFT_ID) giftCell = { row: r, col: c, count: cell.count };
    }));
    check(!!giftCell && Number(giftCell.count) === 2, "背包里找到礼包格 ×2");
    const useRev = db.get("SELECT revision FROM roles WHERE id = ?", [p1.roleId]).revision;
    const used = await api("POST", `roles/${p1.roleId}/gift-use`, {
      token: p1.token, body: { row: giftCell.row, col: giftCell.col, revision: useRev },
    });
    check(used.code === 0, "使用礼包", used.message);
    checkEqual(used.data && used.data.giftId, GIFT_ID, "回执带礼包 id");
    const bag = used.data && used.data.data && used.data.data.bag;
    checkEqual(countOf(bag, GIFT_ID), 1, "礼包 ×2 → ×1（只扣一格）");
    checkEqual(countOf(bag, "mat_hide_welcome"), 4, "按清单展开兽皮 ×3（加预铺的 1 份 = 4）");
    checkEqual(countOf(bag, "mat_iron_welcome"), 2, "按清单展开铁矿 ×2");

    group("七、只管之后建号：改配置不追历史、停用即停、0 天 = 永久");
    const changed = await api("PUT", "admin/role-create-mail", {
      token: adminToken,
      body: { ...config, title: "第二版欢迎信", items: [], ttlDays: 0 },
    });
    check(changed.code === 0, "改成第二版（无附件、永久有效）", changed.message);
    const oldBox = await api("GET", "mails/me", { token: p1.token });
    const oldWelcome = findWelcome(oldBox.data && oldBox.data.mails);
    checkEqual(oldWelcome && oldWelcome.title, config.title, "已发出的旧邮件标题不变");
    checkEqual(oldWelcome && oldWelcome.claimed, true, "旧邮件保持已领状态");

    const p2 = await newPlayer("welcome_v2", "永久号");
    const box2 = await api("GET", "mails/me", { token: p2.token });
    const welcome2 = findWelcome(box2.data && box2.data.mails);
    check(!!welcome2 && welcome2.title === "第二版欢迎信", "新角色收到第二版欢迎信");
    checkEqual(welcome2 && welcome2.attachments && welcome2.attachments.length, 0, "第二版没有附件");
    const row2 = db.get("SELECT * FROM role_mails WHERE id = ?", [welcome2.id]);
    checkEqual(row2 && row2.expires_at, null, "ttlDays=0 → expires_at 为 NULL（永久）");

    const disabled = await api("PUT", "admin/role-create-mail", {
      token: adminToken, body: { ...config, enabled: false, title: "停用后的信" },
    });
    check(disabled.code === 0, "停用配置", disabled.message);
    const p3 = await newPlayer("welcome_stopped", "停用后号");
    const box3 = await api("GET", "mails/me", { token: p3.token });
    check(!findWelcome(box3.data && box3.data.mails), "停用后建号不再发信");
    check(!!findWelcome((await api("GET", "mails/me", { token: p2.token })).data.mails), "停用不给历史角色补发 / 撤信");

    group("八、订阅隔离：欢迎邮件发信失败不影响建号");
    db.run("UPDATE role_create_mails SET enabled = 1, items = ? WHERE id = 1", ["{broken-json"]);
    const p4 = await newPlayer("welcome_fault", "故障号");
    check(p4.roleRes.code === 0 && !!p4.roleId, "订阅方抛错时建号仍成功", p4.roleRes.message);
    const box4 = await api("GET", "mails/me", { token: p4.token });
    check(!findWelcome(box4.data && box4.data.mails), "发信失败只丢欢迎邮件，不影响角色落库");

    finish("建号欢迎邮件（默认关闭 / 校验 / 自动投递 / 领取入包 / 礼包展开 / 事件隔离）：全部通过");
  } catch (error) {
    console.error("异常中断：", error);
    finish("建号欢迎邮件 e2e 异常");
  } finally {
    if (app) await app.close();
  }
})();
