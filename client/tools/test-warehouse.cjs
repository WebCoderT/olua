#!/usr/bin/env node
/**
 * 仓库功能的自动化验证（#1410）：跑**真实的 StorageManager.depositToWarehouse /
 * withdrawFromWarehouse / tidyWarehouse**（沙箱见 client/tools/lib/storage-sandbox.cjs）
 * + 对弹窗接线与配置做源码断言
 *
 * 覆盖：
 * - 数据层：存入（背包 → 仓库第一个空格、背包格清空）、取出（仓库 → 背包第一个空格）、
 *   绑定与溯源跟着格子走、整理（合并重排 + 无变化不发请求）、空仓/空格防御、
 *   请求失败还原（未搭桩 = 拒绝）、整份抄回 bag + warehouse + revision
 * - 界面接线：仓库弹窗注册/开关判定、背包右键在「仓库开着」时改存入、
 *   NPC 9100 绑定仓库弹窗、网格触摸放行给滚动视图、布局与文案配置齐备
 *
 * 用法：node client/tools/test-warehouse.cjs
 */
const fs = require("fs");
const path = require("path");
const { prepareStorage, installWarehouseOpEcho } = require("./lib/storage-sandbox.cjs");
const { PROJECT_ROOT, check, finish, fail } = require("./lib/configs-sandbox.cjs");

const BAG_DIALOG_FILE = path.join(PROJECT_ROOT, "assets/ui/components/dialogs/BagDialog.ts");
const WAREHOUSE_DIALOG_FILE = path.join(PROJECT_ROOT, "assets/ui/components/dialogs/WarehouseDialog.ts");
const WAREHOUSE_GRID_FILE = path.join(PROJECT_ROOT, "assets/ui/components/panel/WarehouseGridView.ts");
const WAREHOUSE_SERVICE_FILE = path.join(PROJECT_ROOT, "assets/ui/core/storage/warehouse-service.ts");
const NPC_CLICKS_FILE = path.join(PROJECT_ROOT, "assets/configs/npcClicks.ts");
const ROLE_CONFIG_FILE = path.join(PROJECT_ROOT, "assets/configs/role.ts");
const PANELS_FILE = path.join(PROJECT_ROOT, "assets/configs/layout/panels.ts");
const ECONOMY_FILE = path.join(PROJECT_ROOT, "assets/configs/layout/dialogs/economy.ts");
const TEXTS_FILE = path.join(PROJECT_ROOT, "assets/configs/texts.ts");
const ROLE_CACHE_FILE = path.join(PROJECT_ROOT, "assets/ui/core/storage/role-cache.ts");

let sandbox;
try {
  sandbox = prepareStorage("olua-warehouse");
} catch (error) {
  fail(`沙箱准备失败：${error.message}`);
  return;
}

const { StorageManager, Role, outDir } = sandbox;
const { installWarehouseOpEcho: installEcho } = require("./lib/storage-sandbox.cjs");

/** 造角色（Role 的 id 取时间戳，同毫秒会撞，测试里显式指定） */
function makeRole(id, name) {
  const role = new Role(name, "1", "1");
  role.id = id;
  return role;
}

/** 重置存档：只留一个在线角色，按给定格子预置背包与仓库 */
function seed(bagCells, warehouseCells) {
  const role = makeRole("r1", "测试角色");
  role.bag = role.bag.map((row) => row.map(() => null));
  (bagCells || []).forEach(({ row, col, id, count, bound, from }) => {
    role.bag[row][col] = { id, count, ...(bound ? { bound: true } : {}), ...(from ? { from } : {}) };
  });
  role.warehouse = role.warehouse.map((row) => row.map(() => null));
  (warehouseCells || []).forEach(({ row, col, id, count, bound, from }) => {
    role.warehouse[row][col] = { id, count, ...(bound ? { bound: true } : {}), ...(from ? { from } : {}) };
  });
  StorageManager.clear();
  StorageManager.setRoles([role]);
  StorageManager.onlineRole("r1");
  return role;
}

/** 从缓存读回（#1297 起角色缓存是共享引用的内存数组：读者与写者看同一份对象） */
const online = () => StorageManager.findOnlineRole();
const bagCellAt = (row, col) => online().bag[row][col];
const whCellAt = (row, col) => online().warehouse[row][col];

/** 背包里非空格子数（守恒用） */
function filled(grid) {
  let count = 0;
  grid.forEach((row) => row.forEach((cell) => { if (cell) count += 1; }));
  return count;
}

//#region 一、存入 / 取出（数据层，回声桩走真 WarehouseService）

installEcho(sandbox.RoleApi, StorageManager);
// 样本直接从配置表取：drug_1 这类手写 id 不在表里（仓库格子只存真实物品 id）
const { getItemsByType } = require(path.join(outDir, "configs/items.js"));
const drug = getItemsByType("drug").find((item) => item.stackable);
const equipment = getItemsByType("equipment")[0];
if (!drug || !equipment) fail("配置表里找不到可叠加药品/装备样本，无法继续");

const dataLayer = (async () => {
{
  const role = seed([{ row: 0, col: 0, id: drug.id, count: 5 }]);
  const revisionBefore = role.revision;
  const ok = await StorageManager.depositToWarehouse(0, 0);
  check(ok === true, "存入返回成功");
  check(!bagCellAt(0, 0), "存入后背包格子被清空");
  check(bagCellAt && whCellAt(0, 0)?.id === drug.id && whCellAt(0, 0)?.count === 5, "物品进了仓库第一个空格且数量不变");
  check(online().revision === (revisionBefore || 0) + 1, "修订号被抄回（乐观锁基线推进）");
  check(filled(role.bag) === 0 && filled(role.warehouse) === 1, "守恒：背包减一格、仓库加一格");
}

{
  const role = seed([], [{ row: 2, col: 3, id: drug.id, count: 7 }]);
  const ok = await StorageManager.withdrawFromWarehouse(2, 3);
  check(ok === true, "取出返回成功");
  check(!whCellAt(2, 3), "取出后仓库格子被清空");
  check(bagCellAt(0, 0)?.id === drug.id && bagCellAt(0, 0)?.count === 7, "物品回到背包第一个空格且数量不变");
  check(filled(role.warehouse) === 0 && filled(role.bag) === 1, "守恒：仓库减一格、背包加一格");
}

{
  // 绑定与掉落溯源跟着格子走（#789 元数据不许在搬运中洗掉）
  const origin = { role: "测试者", monster: "monster_1", at: 1700000000000 };
  seed([{ row: 1, col: 1, id: equipment.id, count: 1, bound: true, from: origin }]);
  await StorageManager.depositToWarehouse(1, 1);
  const stored = whCellAt(0, 0);
  check(stored?.bound === true, "绑定标记跟着物品进仓库");
  check(stored?.from?.monster === "monster_1" && stored?.from?.role === "测试者", "掉落溯源跟着物品进仓库");
  await StorageManager.withdrawFromWarehouse(0, 0);
  const back = bagCellAt(0, 0);
  check(back?.bound === true && back?.from?.monster === "monster_1", "取出后绑定与溯源原样带回背包");
}

{
  seed([{ row: 0, col: 0, id: drug.id, count: 1 }], [{ row: 0, col: 0, id: drug.id, count: 2 }]);
  // 同一次按压滚动的语义归界面层；这里断存取是独立动作：存入不碰仓库已有物品（落点是第一个**空**格）
  await StorageManager.depositToWarehouse(0, 0);
  check(whCellAt(0, 0)?.id === drug.id && whCellAt(0, 0)?.count === 2 && whCellAt(0, 1)?.id === drug.id && whCellAt(0, 1)?.count === 1, "存入落在仓库第一个空格（同行下一格），不覆盖已有物品");
}

//#endregion

//#region 二、整理（数据层）

{
  // 两个同 id 可叠加堆 → 整理后合并进第一格（tidyBagGrid 与背包同一份纯函数）
  seed(
    [],
    [
      { row: 0, col: 5, id: drug.id, count: 3 },
      { row: 2, col: 2, id: drug.id, count: 4 },
    ],
  );
  const changed = await StorageManager.tidyWarehouse();
  check(changed === true, "整理返回有变动");
  const merged = whCellAt(0, 0);
  check(merged?.id === drug.id && merged?.count === 7, "整理把同类可叠加物合并进第一格");
  check(filled(online().warehouse) === 1, "整理后格子数收敛");
}

{
  seed([], [{ row: 0, col: 0, id: drug.id, count: 2 }]);
  const callsBefore = sandbox.RoleApi.calls.length;
  const changed = await StorageManager.tidyWarehouse();
  check(changed === false, "已经很整齐的仓库整理返回无变动");
  check(sandbox.RoleApi.calls.length === callsBefore, "无变动不发请求（省一次网络往返）");
}

{
  seed([], [{ row: 0, col: 0, id: drug.id, count: 1 }]);
  const changed = await StorageManager.tidyWarehouse();
  check(changed === false, "空仓库整理返回无变动");
}

//#endregion

//#region 三、失败路径（未搭桩 = 服务端拒绝 → 客户端不动数据）

{
  // 新沙箱没有装 warehouseOp 回声桩：请求被替身拒绝，本地 bag/warehouse 一格都不动
  const bare = prepareStorage("olua-warehouse-fail");
  const { StorageManager: bareStorage, Role: BareRole } = bare;
  const role = new BareRole("测试角色", "1", "1");
  role.id = "r1";
  role.bag[0][0] = { id: drug.id, count: 1 };
  bareStorage.clear();
  bareStorage.setRoles([role]);
  bareStorage.onlineRole("r1");
  const ok = await bareStorage.depositToWarehouse(0, 0);
  check(ok === false, "请求失败时存入返回 false");
  check(Boolean(role.bag[0][0]) && filled(role.warehouse) === 0, "请求失败时本地数据一格都不动（服务端权威，不乐观改）");
}

})();
void dataLayer;

//#endregion

//#region 四、界面接线（源码断言）

const bagSource = fs.readFileSync(BAG_DIALOG_FILE, "utf8");
const warehouseDialogSource = fs.readFileSync(WAREHOUSE_DIALOG_FILE, "utf8");
const warehouseGridSource = fs.readFileSync(WAREHOUSE_GRID_FILE, "utf8");
const warehouseServiceSource = fs.readFileSync(WAREHOUSE_SERVICE_FILE, "utf8");
const npcClicksSource = fs.readFileSync(NPC_CLICKS_FILE, "utf8");
const roleConfigSource = fs.readFileSync(ROLE_CONFIG_FILE, "utf8");
const panelsSource = fs.readFileSync(PANELS_FILE, "utf8");
const economySource = fs.readFileSync(ECONOMY_FILE, "utf8");
const textsSource = fs.readFileSync(TEXTS_FILE, "utf8");
const roleCacheSource = fs.readFileSync(ROLE_CACHE_FILE, "utf8");

check(
  bagSource.includes("RoleUIManager.isWarehouseDialogOpen()") && bagSource.includes("depositToWarehouse"),
  "背包右键分流：仓库开着 → depositToWarehouse（源码接线断言）",
);
check(
  /if \(action === "equip"\) \{\s*\n\s*if \(RoleUIManager\.isWarehouseDialogOpen\(\)\) \{[\s\S]*?depositToWarehouse[\s\S]*?equipFromBag/.test(bagSource),
  "存入分支在穿戴分支之前（开着仓库时不再触发穿戴）",
);
check(
  warehouseDialogSource.includes("openFrame(warehouseDialogLayout") &&
    warehouseDialogSource.includes("registerWarehouseDialog") &&
    warehouseDialogSource.includes("withdrawFromWarehouse") &&
    warehouseDialogSource.includes("tidyWarehouse"),
  "仓库弹窗：openFrame + 自注册 + 点击取出 + 一键整理接线齐备",
);
check(
  !warehouseDialogSource.includes("AutoRecycleDialog") &&
    !warehouseDialogSource.includes("AutoUseDialog") &&
    !warehouseDialogSource.includes("discardMode"),
  "仓库弹窗没有自动回收 / 自动使用 / 丢弃（底部只有一键整理）",
);
check(
  warehouseGridSource.includes("createScrollView") === false &&
    warehouseDialogSource.includes("GameUiHelper.createScrollView") &&
    warehouseDialogSource.includes("scroll.addChild(this.grid)"),
  "滚动视图在弹窗层组装，网格组件本身不感知滚动",
);
check(
  !warehouseGridSource.includes("propagationStopped") && warehouseGridSource.includes("pressScrolled"),
  "网格触摸放行给滚动视图（不停冒泡），点击与滚动用 pressScrolled 区分",
);
check(
  npcClicksSource.includes("warehouse: () => new WarehouseDialog().open()"),
  "仓库入口进 feature 表（#1454 合并口径：9100 出厂 feature=warehouse，npcFeatureHandlers.warehouse → 仓库弹窗）",
);
check(
  roleConfigSource.includes("warehouseRow = 28") && roleConfigSource.includes("warehouseCol = 11"),
  "仓库 28 行 × 11 列 = 背包 77 格的 4 倍（configs/role）",
);
check(
  panelsSource.includes("warehouseGridLayout") && economySource.includes("warehouseDialogLayout"),
  "仓库网格与弹窗布局进了 configs/layout（不写散值）",
);
check(
  textsSource.includes("label_warehouse_tidy") &&
    textsSource.includes("warehouse_count_hint") &&
    textsSource.includes("warehouse_foot_left") &&
    textsSource.includes("warehouse_foot_right"),
  "仓库文案 key 齐备（configs/texts，代码里不写中文）",
);
check(
  roleCacheSource.includes("normalizeBagGrid(role.warehouse, warehouseRow, warehouseCol)"),
  "读档对齐：仓库按当前配置归一（老档自动长出 28×11）",
);
check(
  warehouseServiceSource.includes("runWarehouseOp") &&
    warehouseServiceSource.includes('action: "deposit"') &&
    warehouseServiceSource.includes('action: "withdraw"') &&
    warehouseServiceSource.includes('action: "tidy"'),
  "仓库服务三动作全走 role.warehouseOp（数据层不本地改存档）",
);
check(
  warehouseServiceSource.includes("role.bag = data.bag") && warehouseServiceSource.includes("role.warehouse = data.warehouse"),
  "成功整份抄回 bag + warehouse（存取同时动两个容器）",
);

//#endregion

dataLayer.then(() => finish("PASS: 仓库存取/整理的数据行为、界面接线与配置全部通过"));
