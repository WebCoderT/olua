#!/usr/bin/env node
/**
 * 客户端活动入口（按钮脚本 / 控制器 / 服务 / 专属弹窗接线）守点
 *
 * 盯的不变量（含反证）：
 * 一、ActivityEntryButton 挂在活动按钮上，持固定 activityKey 与专属弹窗 prefab，
 *     打开走通用 LotteryDialog.openWithActivity，不写死任何活动名称或数值；
 * 二、ActivityEntryManager 接受编辑器传入的按钮节点，读后台开启活动决定显隐，
 *     点击时复核活动仍开启，不硬编码活动 key；
 * 三、Game 以 activityEntryButtons 数组接按钮，start 绑定、stop 清理，
 *     不再持有旧的 lotteryDialogPrefab 注入；
 * 四、ActivityService 只读 RoleApi.activities，失败返回 null（宁可隐藏不显示无效入口）；
 * 五、服务端协议与客户端类型均带开启活动 key 与奖池大奖 grandItems 字段。
 *
 * 用法：node client/tools/test-activity-entry.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const REPO = path.resolve(ROOT, "..");
const read = (base, rel) => fs.readFileSync(path.join(base, rel), "utf8").replace(/\r\n/g, "\n");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");
const bodyOf = (src, sig) => {
  const at = src.indexOf(sig);
  if (at < 0) return "";
  const open = src.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(at, i + 1);
    }
  }
  return "";
};

let passed = 0;
const failures = [];
function check(condition, label) {
  if (condition) {
    passed += 1;
    return true;
  }
  failures.push(label);
  return false;
}

const button = strip(read(ROOT, "assets/ui/features/activity/ActivityEntryButton.ts"));
const manager = strip(read(ROOT, "assets/ui/features/activity/ActivityEntryManager.ts"));
const service = strip(read(ROOT, "assets/ui/core/storage/activity-service.ts"));
const game = strip(read(ROOT, "assets/ui/Game.ts"));
const api = strip(read(ROOT, "assets/ui/utils/net/Api.ts"));
const models = strip(read(ROOT, "assets/ui/utils/net/ApiModels.ts"));
const serverActivities = strip(read(REPO, "server/src/common/constants/activity.ts"));
const serverRolesController = strip(read(REPO, "server/src/modules/roles/roles.controller.ts"));
const serverAdminController = strip(read(REPO, "server/src/modules/game-config/admin-activity.controller.ts"));
const adminPage = strip(read(REPO, "admin/src/pages/ActivitiesPage.tsx"));
const adminLottery = strip(read(REPO, "admin/src/pages/LotteryPoolsPage.tsx"));

// 一、按钮脚本
check(/@ccclass\("ActivityEntryButton"\)/.test(button), "ActivityEntryButton 注册 cocos 类");
check(/@property public activityKey: string = "mo_long_bao_zang";/.test(button), "按钮脚本带固定 activityKey 及默认示例 key");
check(/@property\(\{ type: Prefab \}\)\s*public dialogPrefab: Prefab \| null = null;/.test(button), "按钮脚本接专属弹窗 prefab");
check(/public setVisible\(visible: boolean\): void \{\s*this\.node\.active = Boolean\(visible\);/.test(bodyOf(button, "public setVisible")), "按钮显隐只切 active");
check(/new LotteryDialog\(\)\.openWithActivity\(this\.dialogPrefab!, this\.activityKey\.trim\(\)\)/.test(bodyOf(button, "public open()")), "按钮打开通用弹窗并传 prefab 与活动 key");
check(!/setContentSize|setPosition|\.color\s*=|addComponent\(/.test(button), "按钮脚本不写几何 / 样式 / 动态加组件");

// 二、活动控制器
check(/constructor\(buttonNodes: ReadonlyArray<Node \| null> = \[\]\)/.test(bodyOf(manager, "constructor")), "控制器接受编辑器传入的按钮节点数组");
check(/node\.getComponent\(ActivityEntryButton\)/.test(bodyOf(manager, "constructor")), "按钮必须挂 ActivityEntryButton 脚本");
check(/bindPointerAction\(entry\.node/.test(bodyOf(manager, "bind()")), "控制器绑定按钮点击");
check(/entry\.setVisible\(false\)/.test(bodyOf(manager, "bind()")), "首次拉取前默认隐藏，不闪无效入口");
check(/ActivityService\.loadActivities\(\)/.test(bodyOf(manager, "async refresh()")) && /keys\.has\(entry\.activityKey\.trim\(\)\)/.test(bodyOf(manager, "async refresh()")), "按后台开启活动 key 显隐按钮");
check(/ActivityService\.loadActivities\(\)/.test(bodyOf(manager, "private async openEntry")) && /entry\.open\(\)/.test(bodyOf(manager, "private async openEntry")), "点击时复核活动仍开启再打开弹窗");
check(!/mo_long_bao_zang|魔龙宝藏/.test(manager), "控制器不硬编码任何活动名称或 key");

// 三、Game 接线
check(/@property\(\{ type: \[Node\] \}\)\s*activityEntryButtons: Node\[\] = \[\];/.test(game), "Game 暴露 activityEntryButtons 数组接按钮");
check(/new ActivityEntryManager\(this\.activityEntryButtons\)/.test(game) && /activityEntryManager\.bind\(\)/.test(game), "Game.start 创建并绑定活动控制器");
check(/activityEntryManager\?\.dispose\(\)/.test(game), "Game.stop 清理控制器引用");
check(!/lotteryDialogPrefab/.test(game) && !/LotteryFrame\.setPrefab/.test(game), "Game 不再持有旧 lotteryDialogPrefab 注入");

// 四、服务与协议
check(/RoleApi\.activities\(role\.id\)/.test(bodyOf(service, "static async loadActivities()")), "活动服务只读 RoleApi.activities");
check(/return null;/.test(bodyOf(service, "static async loadActivities()")), "活动读取失败返回 null（不显示无效入口）");
check(/activities: \(id: string/.test(api), "客户端 Api 生成 activities 方法");
check(/export type ActivityEntryView = \{/.test(models) && /export type ActivityList = \{/.test(models), "客户端生成活动视图类型");
check(/grandItems: LotteryItemView\[\]/.test(models) && /isGrand: boolean/.test(models), "客户端奖池类型含 grandItems 与 isGrand");
check(/ACTIVITY_KEY_PATTERN/.test(serverActivities), "服务端活动 key 格式常量唯一来源");
check(/operationId: "role\.activities"/.test(serverRolesController), "服务端玩家侧活动查询接口已登记");
check(/operationId: "adminActivity\.create"/.test(serverAdminController), "服务端管理端活动管理接口已登记");

// 五、管理端
check(/activitiesApi\.create/.test(adminPage) && /固定 key/.test(adminPage), "管理端活动管理页建名称 + 固定 key");
check(/activitiesApi\.list/.test(adminLottery) && /activityKey/.test(adminLottery), "奖池页选择客户端活动");
check(/isGrand: checked/.test(adminLottery) && !/isGrand: false \} : line/.test(adminLottery), "奖池大奖改为多选（不顶掉其它行）");

// 六、反证
const probe = (b, m, g, s) =>
  /@property public activityKey: string = "mo_long_bao_zang";/.test(b) &&
  /@property\(\{ type: Prefab \}\)\s*public dialogPrefab: Prefab \| null = null;/.test(b) &&
  /new LotteryDialog\(\)\.openWithActivity\(this\.dialogPrefab!, this\.activityKey\.trim\(\)\)/.test(b) &&
  /ActivityService\.loadActivities\(\)/.test(m) &&
  /keys\.has\(entry\.activityKey\.trim\(\)\)/.test(m) &&
  /active\.some\(\(row\) => row\.key === entry\.activityKey\.trim\(\)\)/.test(m) &&
  /@property\(\{ type: \[Node\] \}\)\s*activityEntryButtons: Node\[\] = \[\];/.test(g) &&
  /new ActivityEntryManager\(this\.activityEntryButtons\)/.test(g) &&
  /RoleApi\.activities\(role\.id\)/.test(s) &&
  /catch \{\s*return null;/.test(s);
const cases = [
  ["按钮脚本丢掉 dialogPrefab", { b: button.replace("@property({ type: Prefab })\n  public dialogPrefab: Prefab | null = null;", "public dialogPrefab: Prefab | null = null;") }],
  ["按钮脚本丢掉 activityKey", { b: button.replace('@property public activityKey: string = "mo_long_bao_zang";', "public activityKey: string = 'mo_long_bao_zang';") }],
  ["按钮不走 openWithActivity", { b: button.replace("new LotteryDialog().openWithActivity(this.dialogPrefab!, this.activityKey.trim());", "new LotteryDialog().open();") }],
  ["控制器按写死 key 显隐", { m: manager.replace("keys.has(entry.activityKey.trim())", 'entry.activityKey.trim() === "mo_long_bao_zang"') }],
  ["控制器点击不复核活动", { m: manager.replace("const stillOpen = active !== null && active.some((row) => row.key === entry.activityKey.trim());", "const stillOpen = true;") }],
  ["Game 退回旧 lotteryDialogPrefab 注入", { g: game.replace("activityEntryButtons: Node[] = [];", "lotteryDialogPrefab: Prefab | null = null;") }],
  ["活动服务读失败改返回空数组兜底", { s: service.replace(/catch \{\s*return null;\s*\}/, "catch { return []; }") }],
];
for (const [name, patch] of cases) {
  check(probe(patch.b ?? button, patch.m ?? manager, patch.g ?? game, patch.s ?? service) === false, `反证：${name} 必须被拦`);
}

console.log(`客户端活动入口守点：${passed} 条通过 / ${failures.length} 条失败`);
if (failures.length) {
  for (const item of failures) console.error(`  ✘ ${item}`);
  process.exit(1);
}
