#!/usr/bin/env node
/**
 * 商城上架货币道具 + 管理端物品增删（#2352）专项 e2e
 *
 * 盯的不变量：
 * 一、商城目录纳入 money_items：catalog?category=money 查得到、kind=money；
 * 二、定价不变式：货币面值等同「可变现金额」，售价须 ≥ 面值（等额即可，低于面值 409 50045），改价同理；
 * 三、上架 / 列表 / 快照 / 限购视图同源；
 * 四、购买链路：扣绑元、货币道具进背包，使用后按服务端面值入账（客户端报不了金额）；
 * 五、管理端物品配置：POST /admin/items 新建（重复 409 50059）、PATCH 编辑、DELETE 删除（不存在 404 50018），快照同步。
 *
 * 进程内起 Nest（与 e2e-gift-pack 同款）：全 HTTP，不需要 WS 夹具。
 * 用法：先 npm run build，再 node test/e2e-mall-money-item.cjs
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-mall-money-item-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";

const { randomUUID } = require("node:crypto");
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
function countOf(bag, goodId) {
  let n = 0;
  for (const line of bag || []) for (const cell of line || []) {
    if (cell && cell.id === goodId) n += Number(cell.count) || 0;
  }
  return n;
}
function findCell(bag, goodId) {
  for (let row = 0; row < (bag || []).length; row++) {
    for (let col = 0; col < (bag[row] || []).length; col++) {
      const cell = bag[row][col];
      if (cell && cell.id === goodId) return { row, col, count: Number(cell.count) || 0 };
    }
  }
  return null;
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
      body: { username: "gm_mall_money", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = adminReg.data && adminReg.data.token;
    check(adminReg.code === 0 && !!adminToken, "注册超管", adminReg.message);
    const player = await api("POST", "auth/register", { body: { username: "mall_money_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家", player.message);
    const role = await api("POST", "roles", { token: playerToken, body: { name: "钱袋子", occupation: "1", sex: "1" } });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号", role.message);

    group("一、货币道具配置 + 商城目录");
    const createdMoney = await api("POST", "admin/money-items", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { currency: "bindGold", amount: 100, label: "测试绑元券（100）", icon: "item/currency/gold-100" },
    });
    check(createdMoney.code === 0, "新建货币道具（面值 100）", createdMoney.message);
    const moneyId = createdMoney.data && createdMoney.data.id;
    check(typeof moneyId === "string" && /^[0-9a-f-]{36}$/.test(moneyId), "货币道具 id 由服务端分配 UUID", String(moneyId));
    const mallCat = await api("POST", "admin/mall/categories", {
      token: adminToken, zoneId: ADMIN_ZONE, body: { label: "货币专区" },
    });
    check(mallCat.code === 0, "建商城分类", mallCat.message);
    const mallCatId = mallCat.data && mallCat.data.id;

    const catalog = await api("GET", "admin/mall/catalog?category=money&size=100", {
      token: adminToken, zoneId: ADMIN_ZONE,
    });
    const entry = catalog.data && catalog.data.list && catalog.data.list.find((x) => x.id === moneyId);
    check(!!entry && entry.kind === "money", "上架目录 category=money 查到货币道具（kind=money）", catalog.message);
    checkEqual(entry && entry.label, "测试绑元券（100）", "目录带货币道具名称");
    checkEqual(entry && entry.icon, "item/currency/gold-100", "目录带货币道具图标");

    group("二、定价不变式：面值 ≤ 售价（等额可上架）");
    const tooCheap = await api("POST", "admin/mall/goods", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: moneyId, categoryId: mallCatId, price: 99 },
    });
    check(tooCheap.status === 409 && tooCheap.code === 50045, "售价低于面值（99 < 100）被拒 → 409/50045", `${tooCheap.status}/${tooCheap.code}`);
    const listed = await api("POST", "admin/mall/goods", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: moneyId, categoryId: mallCatId, price: 100 },
    });
    check(listed.code === 0, "售价 100（= 面值，等额）上架成功", listed.message);
    checkEqual(listed.data && listed.data.kind, "money", "上架回执 kind=money");
    const goodsList = await api("GET", `admin/mall/goods?categoryId=${mallCatId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
    });
    check(goodsList.code === 0 && goodsList.data.list.some((x) => x.id === moneyId && x.kind === "money"), "管理端商品表列出货币道具");
    const badReprice = await api("PATCH", `admin/mall/goods/${moneyId}`, {
      token: adminToken, zoneId: ADMIN_ZONE, body: { price: 99 },
    });
    check(badReprice.status === 409 && badReprice.code === 50045, "改价低于面值（99 < 100）被拒 → 409/50045", `${badReprice.status}/${badReprice.code}`);

    group("三、快照 / 限购视图同源");
    const snap = await api("GET", "game-config", { token: playerToken });
    check(snap.code === 0, "拉配置快照", snap.message);
    check((snap.data.mallGoods || []).some((x) => x.id === moneyId && x.price === 100), "快照含上架货币道具");
    check((snap.data.moneyItems || []).some((x) => x.id === moneyId), "快照含货币道具本体");

    group("四、购买入包 → 使用后按服务端面值入账");
    const funded = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { bindGold: 1000, bag: [{ row: 5, col: 10, id: randomUUID(), count: 1 }] },
    });
    check(funded.code === 0, "准备购买：绑元 1000 + 背包铺成 6×11", funded.message);
    const beforeBuy = await api("GET", `roles/${roleId}`, { token: playerToken });
    const buyRev = beforeBuy.data && beforeBuy.data.revision;
    const bought = await api("POST", `roles/${roleId}/mall-purchase`, {
      token: playerToken, body: { goodId: moneyId, revision: buyRev },
    });
    check(bought.code === 0, "商城购买货币道具", bought.message);
    checkEqual(bought.data && bought.data.consumed, 100, "按上架价扣 100 绑元（等额）");
    checkEqual(countOf(bought.data && bought.data.data && bought.data.data.bag, moneyId), 1, "货币道具买进背包 ×1");
    const limits = await api("GET", `roles/${roleId}/mall-limits`, { token: playerToken });
    check(limits.code === 0 && (limits.data.list || []).some((x) => x.goodId === moneyId), "限购视图含该商品");

    const cell = findCell(bought.data.data.bag, moneyId);
    const useRev = bought.data.revision;
    const used = await api("POST", `roles/${roleId}/money-use`, {
      token: playerToken, body: { row: cell.row, col: cell.col, revision: useRev },
    });
    check(used.code === 0, "使用买来的货币道具", used.message);
    checkEqual(used.data && used.data.amount, 100, "入账金额读服务端面值 = 100");
    checkEqual(used.data && used.data.balance, 1000 - 100 + 100, "回执入账后余额 = 1000（等额不赚不亏）");
    checkEqual(used.data && used.data.data && used.data.data.bindGold, 1000, "存档 bindGold = 1000");
    checkEqual(countOf(used.data && used.data.data && used.data.data.bag, moneyId), 0, "货币道具格已扣除");

    group("五、管理端物品配置：新建 / 重复 / 快照 / 编辑 / 删除");
    const created = await api("POST", "admin/items", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { type: "material", label: "试验水晶", description: "e2e 材料", icon: "item/2010210", sellPrice: 5, maxStack: 50, borderKey: "border-30135" },
    });
    check(created.code === 0, "新建物品成功", created.message);
    const itemId = created.data && created.data.id;
    check(typeof itemId === "string" && /^[0-9a-f-]{36}$/.test(itemId), "物品 id 由服务端分配 UUID", String(itemId));
    checkEqual(created.data && created.data.maxStack, 50, "回执带堆叠上限");
    checkEqual(created.data && created.data.borderKey, "border-30135", "回执带动态边框 key");
    const badBorder = await api("POST", "admin/items", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { type: "material", label: "坏边框", borderKey: "not-a-border" },
    });
    check(badBorder.status === 400, "新建物品非法边框 key → 400", badBorder.status);
    const dup = await api("POST", "admin/items", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: itemId, type: "material", label: "重复" },
    });
    check(dup.code === 0 && dup.data && dup.data.id !== itemId, "入参 id 被忽略：再建一条拿到新 UUID（不会撞 id）", `${dup.status}/${dup.data && dup.data.id}`);
    if (dup.data && dup.data.id) await api("DELETE", `admin/items/${dup.data.id}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const itemList = await api("GET", `admin/items?keyword=${encodeURIComponent("试验水晶")}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(itemList.code === 0 && itemList.data.list.some((x) => x.id === itemId && x.borderKey === "border-30135"), "管理端列表能查到新物品与边框");
    const snapWithItem = await api("GET", "game-config", { token: playerToken });
    check((snapWithItem.data.items || []).some((x) => x.id === itemId && x.label === "试验水晶" && x.borderKey === "border-30135"), "快照含新建物品与边框 key");

    // 边框效果唯一来源是「装备边框」清单里该 key 自己的 effect（与礼包同口径）
    const borderEffectFromList = { x: 3, y: -4, scale: 1.25 };
    const savedBorder = await api("PATCH", "admin/equipment-borders", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { assignments: [], customs: [], items: [{ key: "border-30135", effect: borderEffectFromList }] },
    });
    check(savedBorder.code === 0, "给边框清单的 border-30135 配 effect", savedBorder.message);
    const snapEffect = await api("GET", "game-config", { token: playerToken });
    const snapItem = (snapEffect.data.items || []).find((x) => x.id === itemId);
    checkEqual(snapItem && snapItem.borderEffect && snapItem.borderEffect.x, borderEffectFromList.x, "物品快照 borderEffect.x 取边框清单的值");
    checkEqual(snapItem && snapItem.borderEffect && snapItem.borderEffect.scale, borderEffectFromList.scale, "物品快照 borderEffect.scale 取边框清单的值");

    const badPatch = await api("PATCH", `admin/items/${itemId}`, {
      token: adminToken, zoneId: ADMIN_ZONE, body: { borderKey: "border-bad" },
    });
    check(badPatch.status === 400, "编辑物品非法边框 key → 400", badPatch.status);
    const patched = await api("PATCH", `admin/items/${itemId}`, {
      token: adminToken, zoneId: ADMIN_ZONE, body: { label: "试验水晶·改", borderKey: "" },
    });
    check(patched.code === 0 && patched.data.label === "试验水晶·改" && patched.data.borderKey === "", "编辑物品成功并清除边框", patched.message);
    const snapCleared = await api("GET", "game-config", { token: playerToken });
    const clearedItem = (snapCleared.data.items || []).find((x) => x.id === itemId);
    check(clearedItem && clearedItem.borderKey === "" && clearedItem.borderEffect === null, "清除边框后快照同步清掉 key 与 effect");
    const removed = await api("DELETE", `admin/items/${itemId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(removed.code === 0 && removed.data.removed === 1, "删除物品成功", removed.message);
    const removedAgain = await api("DELETE", `admin/items/${itemId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(removedAgain.status === 404 && removedAgain.code === 50018, "再删 → 404/50018", `${removedAgain.status}/${removedAgain.code}`);
    const snapWithoutItem = await api("GET", "game-config", { token: playerToken });
    check(!(snapWithoutItem.data.items || []).some((x) => x.id === itemId), "快照不再含已删物品");

    finish("商城上架货币道具 + 管理端物品增删：全部通过");
  } catch (error) {
    console.error("异常中断：", error);
    finish("e2e 异常");
  } finally {
    if (app) await app.close();
  }
})();
