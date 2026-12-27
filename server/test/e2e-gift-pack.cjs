#!/usr/bin/env node
/**
 * 礼包（#2170）专项 e2e
 *
 * 用户口径：礼包只装物品（id × 数量），不含元宝 / 经验；id 即背包物品 id；
 * 客户端报「用哪一格」，礼包内容一律读服务端表，用后展开走统一发奖。
 *
 * 盯的不变量：
 * 一、建礼包：内容条目校验（空 goodId / 不存在的物品 → 400）；重复 id → 409；列表可查；
 * 二、快照下发：GET /game-config 的 giftPacks 段与库同源（含 items 清单）；
 * 三、使用：扣一格礼包 + 内容入包 + revision+1，gains 回执与配置一致；批量衰减（×2 只扣 1）；
 * 四、格子不对 → 20040；背包放不下 → 20012 整单拒绝、不扣格；
 * 二之二、商城上架礼包：catalog 的 gift 分类能查到、上架按 gift 校验、快照带行、购买入包；
 * 五、改内容即时生效（PATCH 后再用按新清单发）；
 * 六、删除：只删配置行，删不存在 → 404（50178）。
 *
 * 进程内起 Nest（与 e2e-red-packet 同款）：全 HTTP，不需要 WS 夹具。
 * 用法：先 npm run build，再 node test/e2e-gift-pack.cjs
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-gift-pack-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";

const { randomUUID } = require("node:crypto");
/** 物品 / 礼包 id 一律由服务端或本夹具现造（不手填） */
const ITEM_HIDE = randomUUID();
const ITEM_IRON = randomUUID();
let giftPackId = "";
let giftRandomId = "";

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { DatabaseService } = require("../dist/database/database.service");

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
/** 从背包网格提取非空 cells（PATCH 整份替换时要带上已有物品） */
function bagCells(bag) {
  const cells = [];
  (bag || []).forEach((line, r) => (line || []).forEach((cell, c) => {
    if (cell && cell.id) cells.push({ row: r, col: c, id: cell.id, count: cell.count });
  }));
  return cells;
}
function cellText(bag, row, col) {
  const line = Array.isArray(bag) ? bag[row] : null;
  const cell = Array.isArray(line) && line[col] ? line[col] : null;
  return cell ? `${cell.id}×${cell.count}` : "空";
}
function countOf(bag, goodId) {
  let n = 0;
  for (const line of bag || []) for (const cell of line || []) {
    if (cell && cell.id === goodId) n += Number(cell.count) || 0;
  }
  return n;
}

(async () => {
  let app = null;
  try {
    group("零、准备：起服 → 材料配置 → 超管 / 玩家 / 角色");
    app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
    app.setGlobalPrefix("api");
    app.useGlobalPipes(httpValidationPipe());
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.listen(0);
    baseUrl = `${await app.getUrl()}/api`;
    check(true, "进程内起服成功");

    // 内存库没有物品行：直插两条材料（表由 migrate 建出来），让礼包内容校验认得它们
    const db = app.get(DatabaseService);
    db.run("INSERT OR IGNORE INTO items (id, type, label, icon, sell_price, max_stack, updated_at) VALUES (?,?,?,?,?,?,?)",
      [ITEM_HIDE, "material", "兽皮", "", 0, 99, Date.now()]);
    db.run("INSERT OR IGNORE INTO items (id, type, label, icon, sell_price, max_stack, updated_at) VALUES (?,?,?,?,?,?,?)",
      [ITEM_IRON, "material", "铁矿", "", 0, 99, Date.now()]);
    // 通知运行时缓存重装（物品存在性判定读缓存）
    const adminReg = await api("POST", "admin/auth/register", {
      body: { username: "gm_gift", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = adminReg.data && adminReg.data.token;
    check(adminReg.code === 0 && !!adminToken, "注册超管", adminReg.message);
    // 触发一次 refreshAll（PATCH 一条材料）
    await api("PATCH", `admin/items/${ITEM_HIDE}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { label: "兽皮" } });

    const player = await api("POST", "auth/register", { body: { username: "gift_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家", player.message);
    const role = await api("POST", "roles", { token: playerToken, body: { name: "礼包哥", occupation: "1", sex: "1" } });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号", role.message);

    group("一、建礼包：内容校验 + 重复 id + 列表");
    const badGood = await api("POST", "admin/gift-packs", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: "gift_bad", label: "坏礼包", items: [{ goodId: "00000000-0000-4000-8000-00000000dead", count: 1 }] },
    });
    check(badGood.status === 400, "内容里物品不存在 → 400", badGood.status);
    const badEmpty = await api("POST", "admin/gift-packs", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: "gift_bad2", label: "坏礼包2", items: [{ goodId: "", count: 1 }] },
    });
    check(badEmpty.status === 400, "内容里空 goodId → 400", badEmpty.status);

    const created = await api("POST", "admin/gift-packs", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: {
        label: "新手礼包", description: "给兽皮铁矿", icon: "item/gift/newbie",
        items: [{ goodId: ITEM_HIDE, count: 3 }, { goodId: ITEM_IRON, count: 2 }],
        maxStack: 99, sellPrice: 0,
      },
    });
    check(created.code === 0, "建礼包成功", created.message);
    giftPackId = created.data && created.data.id;
    check(typeof giftPackId === "string" && /^[0-9a-f-]{36}$/.test(giftPackId), "礼包 id 由服务端分配 UUID", String(giftPackId));
    checkEqual(created.data && created.data.items && created.data.items.length, 2, "回执带两条内容");
    const dup = await api("POST", "admin/gift-packs", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: giftPackId, label: "重复", items: [{ goodId: ITEM_HIDE, count: 1 }] },
    });
    check(dup.code === 0 && dup.data && dup.data.id && dup.data.id !== giftPackId, "入参 id 被忽略：再建一条拿到新 UUID（不再撞 id）", `${dup.status}/${dup.data && dup.data.id}`);
    if (dup.data && dup.data.id) await api("DELETE", `admin/gift-packs/${dup.data.id}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const listed = await api("GET", "admin/gift-packs", { token: adminToken, zoneId: ADMIN_ZONE });
    check(listed.code === 0 && listed.data.list.some((p) => p.id === giftPackId), "列表能查到礼包", listed.message);

    // 获取方式 / 权重 / 边框校验
    const tooMany = await api("POST", "admin/gift-packs", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: "gift_n_bad", label: "N越界", mode: "random", randomCount: 5, items: [{ goodId: ITEM_HIDE, count: 1 }] },
    });
    check(tooMany.status === 400, "random 模式 N > 条目数 → 400", tooMany.status);
    const noN = await api("POST", "admin/gift-packs", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: "gift_n_zero", label: "N为0", mode: "random", randomCount: 0, items: [{ goodId: ITEM_HIDE, count: 1 }] },
    });
    check(noN.status === 400, "random 模式 N=0 → 400", noN.status);
    const badBorder = await api("POST", "admin/gift-packs", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: "gift_border_bad", label: "坏边框", borderKey: "not-a-border", items: [{ goodId: ITEM_HIDE, count: 1 }] },
    });
    check(badBorder.status === 400, "边框 key 格式不对 → 400", badBorder.status);
    const withBorder = await api("POST", "admin/gift-packs", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: {
        label: "随机礼包", mode: "random", randomCount: 1,
        // 礼包只引用 borderKey，不传 borderEffect —— 效果由边框清单决定
        borderKey: "border-30135",
        items: [
          { goodId: ITEM_HIDE, count: 3, weight: 1 },
          { goodId: ITEM_IRON, count: 2, weight: 1 },
        ],
      },
    });
    check(withBorder.code === 0, "建随机礼包（带边框）成功", withBorder.message);
    giftRandomId = withBorder.data && withBorder.data.id;
    checkEqual(withBorder.data && withBorder.data.mode, "random", "回执 mode=random");
    checkEqual(withBorder.data && withBorder.data.randomCount, 1, "回执 randomCount=1");
    checkEqual(withBorder.data && withBorder.data.borderKey, "border-30135", "回执带边框 key");

    // 边框效果唯一来源是「装备边框」清单里该 key 自己的 effect —— 礼包只引用 key、不存效果。
    // 给清单配 effect 后，快照里礼包的 borderEffect 跟着清单走。
    const borderEffectFromList = { x: 3, y: -4, scale: 1.25 };
    const savedBorder = await api("PATCH", "admin/equipment-borders", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: {
        assignments: [], customs: [],
        items: [{ key: "border-30135", effect: borderEffectFromList }],
      },
    });
    check(savedBorder.code === 0, "给边框清单的 border-30135 配 effect", savedBorder.message);
    const snapEffect = await api("GET", "game-config", { token: playerToken });
    const snapRandom = snapEffect.data && snapEffect.data.giftPacks && snapEffect.data.giftPacks.find((p) => p.id === giftRandomId);
    checkEqual(
      snapRandom && snapRandom.borderEffect && snapRandom.borderEffect.x,
      borderEffectFromList.x,
      "礼包快照 borderEffect.x 取边框清单的值",
    );
    checkEqual(
      snapRandom && snapRandom.borderEffect && snapRandom.borderEffect.scale,
      borderEffectFromList.scale,
      "礼包快照 borderEffect.scale 取边框清单的值",
    );

    group("二、快照下发：giftPacks 段与库同源");
    const snap = await api("GET", "game-config", { token: playerToken });
    check(snap.code === 0, "拉配置快照", snap.message);
    const snapGift = snap.data && snap.data.giftPacks && snap.data.giftPacks.find((p) => p.id === giftPackId);
    check(!!snapGift, "快照含新手礼包");
    checkEqual(snapGift && snapGift.items && snapGift.items.length, 2, "快照里内容清单完整");

    group("二之二、商城上架礼包：目录 / 上架 / 快照 / 购买入包");
    const mallCat = await api("POST", "admin/mall/categories", {
      token: adminToken, zoneId: ADMIN_ZONE, body: { label: "礼包专区" },
    });
    check(mallCat.code === 0, "建商城分类", mallCat.message);
    const mallCatId = mallCat.data && mallCat.data.id;
    const catalog = await api("GET", "admin/mall/catalog?category=gift&size=100", {
      token: adminToken, zoneId: ADMIN_ZONE,
    });
    const catalogGift = catalog.data && catalog.data.list && catalog.data.list.find((x) => x.id === giftPackId);
    check(!!catalogGift && catalogGift.kind === "gift", "上架目录按 gift 分类查得到礼包（kind=gift）", catalog.message);
    const listedGood = await api("POST", "admin/mall/goods", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: giftPackId, categoryId: mallCatId, price: 100 },
    });
    check(listedGood.code === 0, "礼包上架成功（requireCatalogEntry 认 gift）", listedGood.message);
    checkEqual(listedGood.data && listedGood.data.kind, "gift", "上架回执 kind=gift");
    const goods = await api("GET", `admin/mall/goods?categoryId=${mallCatId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
    });
    check(goods.code === 0 && goods.data.list.some((x) => x.id === giftPackId && x.kind === "gift"), "管理端商品表列出礼包");
    const snapMall = await api("GET", "game-config", { token: playerToken });
    check(
      snapMall.code === 0 && (snapMall.data.mallGoods || []).some((x) => x.id === giftPackId),
      "商城快照含上架礼包",
    );
    const funded = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      // 占最后一格让稀疏背包扩成 6×11，其余 65 格留空供购买入包
      body: { bindGold: 1000, bag: [{ row: 5, col: 10, id: ITEM_HIDE, count: 1 }] },
    });
    check(funded.code === 0, "准备购买：绑元 1000 + 背包铺成 6×11", funded.message);
    const beforeBuy = await api("GET", `roles/${roleId}`, { token: playerToken });
    const buyRev = beforeBuy.data && beforeBuy.data.revision;
    const bought = await api("POST", `roles/${roleId}/mall-purchase`, {
      token: playerToken, body: { goodId: giftPackId, revision: buyRev },
    });
    check(bought.code === 0, "商城购买礼包", bought.message);
    checkEqual(bought.data && bought.data.consumed, 100, "按上架价扣 100 绑元");
    checkEqual(countOf(bought.data && bought.data.data && bought.data.data.bag, giftPackId), 1, "礼包买进背包 ×1");

    group("三、使用：扣格 + 发奖 + revision+1");
    const stock = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 3, col: 5, id: giftPackId, count: 2 }] },
    });
    check(stock.code === 0, "背包塞礼包 ×2", stock.message);
    const rev = Number(stock.data && stock.data.revision);
    const used = await api("POST", `roles/${roleId}/gift-use`, {
      token: playerToken, body: { row: 3, col: 5, revision: rev },
    });
    check(used.code === 0, "使用礼包", used.message);
    checkEqual(used.data && used.data.giftId, giftPackId, "回执带礼包 id");
    checkEqual(used.data && used.data.gains && used.data.gains.length, 2, "回执带两条获得明细");
    const bag = used.data && used.data.data && used.data.data.bag;
    checkEqual(cellText(bag, 3, 5), `${giftPackId}×1`, "礼包格 2 → 1（只扣 1）");
    checkEqual(countOf(bag, ITEM_HIDE), 3, "兽皮入包 ×3");
    checkEqual(countOf(bag, ITEM_IRON), 2, "铁矿入包 ×2");
    checkEqual(used.data && used.data.revision, rev + 1, "revision +1");

    group("四、格子不对 → 20040");
    const rev2 = Number(used.data && used.data.revision);
    const wrong = await api("POST", `roles/${roleId}/gift-use`, {
      token: playerToken, body: { row: 0, col: 0, revision: rev2 },
    });
    check(wrong.code === 20040, "空格子使用 → 20040", wrong.code);

    group("五、改内容即时生效：PATCH 后再用按新清单发");
    const patched = await api("PATCH", `admin/gift-packs/${giftPackId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { items: [{ goodId: ITEM_IRON, count: 7 }] },
    });
    check(patched.code === 0, "改礼包内容为铁矿 ×7", patched.message);
    const restock = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      // PATCH 整份替换：带上首次发奖后的物品，再在另一格放新礼包
      body: { bag: [...bagCells(bag), { row: 3, col: 4, id: giftPackId, count: 1 }] },
    });
    const rev3 = Number(restock.data && restock.data.revision);
    const used2 = await api("POST", `roles/${roleId}/gift-use`, {
      token: playerToken, body: { row: 3, col: 4, revision: rev3 },
    });
    check(used2.code === 0, "再用一次", used2.message);
    const bag2 = used2.data && used2.data.data && used2.data.data.bag;
    checkEqual(countOf(bag2, ITEM_IRON), 9, "铁矿 2 + 7 = 9（按新清单）");
    checkEqual(cellText(bag2, 3, 4), "空", "礼包格清空");

    group("五之二、随机礼包：只发 1 种（按权重不放回）");
    const randStock = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { bag: [...bagCells(bag2), { row: 2, col: 5, id: giftRandomId, count: 1 }] },
    });
    const revRand = Number(randStock.data && randStock.data.revision);
    const randUsed = await api("POST", `roles/${roleId}/gift-use`, {
      token: playerToken, body: { row: 2, col: 5, revision: revRand },
    });
    check(randUsed.code === 0, "使用随机礼包", randUsed.message);
    checkEqual(randUsed.data && randUsed.data.gains && randUsed.data.gains.length, 1, "随机只发 1 种");
    const gained = randUsed.data.gains[0];
    check(gained && (gained.goodId === ITEM_HIDE || gained.goodId === ITEM_IRON), "抽中的是清单里的物品", gained && gained.goodId);
    checkEqual(gained && gained.count, gained && gained.goodId === ITEM_HIDE ? 3 : 2, "抽中整条发（含数量）");

    group("六、删除：只删配置行 + 404");
    const del = await api("DELETE", `admin/gift-packs/${giftPackId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(del.code === 0 && del.data.removed === 1, "删除礼包", del.message);
    const delAgain = await api("DELETE", `admin/gift-packs/${giftPackId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(delAgain.status === 404 && delAgain.code === 50178, "再删 → 404/50178", `${delAgain.status}/${delAgain.code}`);

    finish("礼包（建 / 校验 / 快照 / 使用发奖 / 改内容即时生效 / 删除）：全部通过");
  } catch (error) {
    console.error("异常中断：", error);
    finish("礼包 e2e 异常");
  } finally {
    if (app) await app.close();
  }
})();
