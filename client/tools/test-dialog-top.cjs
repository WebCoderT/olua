#!/usr/bin/env node
/**
 * 「同屏多弹窗，点哪个哪个在最上」的自动化验证
 *
 * 一半跑**真实代码**：client/tools/lib/layer-sandbox.cjs 把 ui/core/LayerManager.ts 编进沙箱
 * （cc 垫片只实现 Node 的父子与兄弟序号语义，照抄引擎 3.8.7 的 setSiblingIndex），
 * 于是弹窗清单与置顶算法是真跑的，不是复刻；另一半是源码断言（接线有没有齐）。
 *
 * 盯的不变量（改层级相关代码后必须全绿）：
 * · 点弹窗 → 浮到其它弹窗之上             · 已经在最上层时再点不动（不白改一次兄弟序号）
 * · 只在**已登记弹窗**之间排序：飘字提示、悬停物品详情这类临时层仍在弹窗之上
 * · 从弹窗内任意节点（含把触摸收住的网格格子）点到，都能沿祖先找到所属弹窗并提上来
 * · 不在任何弹窗里的节点（HUD）被点到保持原位 · 已销毁的弹窗从清单里清掉，不会把弹窗提到不存在的位置
 * · 两条输入通道都接管（TOUCH_START + MOUSE_DOWN），且**不注册 MOUSE_MOVE**（会吞指针移动）
 * · 所有弹窗的挂载点都走 addDialogToUILayer（漏一个 = 那个弹窗点不动）
 * · #1408 ESC 关顶窗：closeTopDialog 关「已登记弹窗里最上层」的那个，先广播关闭事件再销毁；
 *   hasOpenDialog 是设置入口 ESC 快捷键让位的判据（有弹窗时按键归关窗）
 * · 临时层 / HUD / 死亡遮罩 / 升级特效仍走 addToUILayer（提层不能把它们卷进来）
 *
 * 用法：node client/tools/test-dialog-top.cjs
 * 找不到 tsc 时可用环境变量指定：TSC=/path/to/typescript/bin/tsc node client/tools/test-dialog-top.cjs
 */
const fs = require("fs");
const path = require("path");
const { prepareLayer } = require("./lib/layer-sandbox.cjs");
const { PROJECT_ROOT, check, finish, fail } = require("./lib/configs-sandbox.cjs");

/** GameUiHelper 已按域拆到 helpers/parts/（#1115 批次 1）：断言用源码 = barrel + 全部 parts 拼接 */
function gameUiSourceCombined(helperTsPath) {
  const dir = path.join(path.dirname(helperTsPath), "parts");
  return [fs.readFileSync(helperTsPath, "utf8"),
    ...fs.readdirSync(dir).filter((x) => x.endsWith(".ts")).sort().map((x) => fs.readFileSync(path.join(dir, x), "utf8"))].join("\n");
}


const LAYER_MANAGER_FILE = path.join(PROJECT_ROOT, "assets/ui/core/LayerManager.ts");
const GAME_UI_HELPER_FILE = path.join(PROJECT_ROOT, "assets/ui/helpers/GameUiHelper.ts");
const GAME_FILE = path.join(PROJECT_ROOT, "assets/ui/Game.ts");
const STORAGE_MANAGER_FILE = path.join(PROJECT_ROOT, "assets/ui/core/StorageManager.ts");
const HOVER_TIP_MANAGER_FILE = path.join(PROJECT_ROOT, "assets/ui/core/HoverTipManager.ts");
const DIALOG_DIR = path.join(PROJECT_ROOT, "assets/ui/components/dialogs");

const read = (file) => fs.readFileSync(file, "utf8");

/** 取一个静态方法的函数体（从签名到下一个两空格缩进的闭合花括号），用于精确断言里面写了什么 */
function methodBody(source, signature) {
  const after = source.split(signature)[1];
  if (after === undefined) return "";
  return after.split("\n  }")[0];
}

let sandbox;
try {
  sandbox = prepareLayer("olua-dialog-top");
} catch (error) {
  fail(`沙箱准备失败：${error.message}`);
  return;
}

const { LayerManager, Node, isValid } = sandbox;

//#region A. 行为（真实 LayerManager + 引擎语义的 Node 垫片）

console.log("— A. 弹窗层级：点哪个哪个浮到其它弹窗之上 —");

const scene = new Node("scene");
LayerManager.initLayer(scene, { visibility: 0, node: new Node("main_camera") });
const uiLayer = LayerManager.UILayer;
/** UI 层当前的子节点顺序（自下而上，最后一个是「最上层」） */
const order = () => uiLayer.children.map((child) => child.name).join(" → ");

check(uiLayer.name === "ui_layer" && uiLayer.parent === scene, "UI 层挂在场景下（垫片语义：initLayer 建出 ui_layer）");

// 常驻 HUD（不登记）→ 三个弹窗（登记）→ 飘字提示（临时层，弹窗之后创建）
const hud = new Node("bottom_bar");
LayerManager.addToUILayer(hud);
const bag = new Node("bag_dialog");
const roleInfo = new Node("role_info_dialog");
const rank = new Node("rank_upgrade_dialog");
LayerManager.addDialogToUILayer(bag);
LayerManager.addDialogToUILayer(roleInfo);
LayerManager.addDialogToUILayer(rank);
check(order() === "bottom_bar → bag_dialog → role_info_dialog → rank_upgrade_dialog", "弹窗按打开顺序叠在 HUD 之上（后开的在上）", order());

const tip = new Node("tip");
LayerManager.addToUILayer(tip);
check(order() === "bottom_bar → bag_dialog → role_info_dialog → rank_upgrade_dialog → tip", "飘字提示在弹窗之后创建（临时层本就该在最上）", order());

// 点背包 → 浮到其它弹窗之上，但要停在飘字之下
LayerManager.raiseDialog(bag);
check(order() === "bottom_bar → role_info_dialog → rank_upgrade_dialog → bag_dialog → tip", "点背包 → 浮到其它弹窗之上", order());
check(uiLayer.children[uiLayer.children.length - 1] === tip, "抬弹窗不越过最上层弹窗之上的临时层（飘字仍在最上）");

// 已经在最上层 → 不动
const beforeNoop = order();
LayerManager.raiseDialog(bag);
check(order() === beforeNoop, "已经是最上层时再点不动（不白改一次兄弟序号）", order());

// 未登记的节点被点到保持原位
LayerManager.raiseDialog(hud);
check(order() === beforeNoop && uiLayer.children[0] === hud, "未被登记的 HUD 节点被点到保持原位（提层只认已登记弹窗）");

// 悬停物品详情也是临时层（弹窗之后再点开），抬弹窗同样不越过它
const detail = new Node("good_detail_dialog");
LayerManager.addToUILayer(detail);
LayerManager.raiseDialog(roleInfo);
check(order() === "bottom_bar → rank_upgrade_dialog → bag_dialog → role_info_dialog → tip → good_detail_dialog", "点角色信息 → 浮到背包之上，仍留在飘字/悬停详情之下", order());

// 弹窗销毁后被清出清单（否则置顶会追着一个已经不存在的位置，把其它弹窗提上去）
rank.destroy();
const mall = new Node("mall_dialog");
LayerManager.addDialogToUILayer(mall);
check(LayerManager.dialogNodes.filter((item) => item.name === "rank_upgrade_dialog").length === 0, "已销毁的弹窗在下次登记时从清单里清掉（清单不会越积越长）");
check(LayerManager.dialogNodes.length === 3 && LayerManager.dialogNodes.includes(mall), "清单里只剩 3 个活着的弹窗（背包 / 角色信息 / 商城）", LayerManager.dialogNodes.map((item) => item.name).join("/"));
LayerManager.raiseDialog(roleInfo);
check(uiLayer.children[uiLayer.children.length - 1] === roleInfo && uiLayer.children.indexOf(roleInfo) > uiLayer.children.indexOf(mall), "点角色信息 → 浮到商城之上（销毁的军衔弹窗不再参与排序）", order());

// 手势区域把触摸收住（不让事件冒泡到弹窗根）时，由它自己调 raiseDialog → 沿祖先找到所属弹窗
const grid = new Node("bag_grid");
bag.addChild(grid);
const cell = new Node("cell");
grid.addChild(cell);
LayerManager.raiseDialog(cell);
check(uiLayer.children[uiLayer.children.length - 1] === bag && uiLayer.children.indexOf(bag) > uiLayer.children.indexOf(roleInfo), "在网格格子上按下 → 沿祖先把背包弹窗提上来（网格把触摸收住了，事件到不了弹窗根）", order());
LayerManager.raiseDialog(roleInfo);
LayerManager.raiseDialog(cell);
check(order() === "bottom_bar → tip → good_detail_dialog → mall_dialog → role_info_dialog → bag_dialog", "再点一次网格 → 背包重新浮到角色信息之上", order());
const loose = new Node("loose_node");
uiLayer.addChild(loose);
LayerManager.raiseDialog(loose);
check(uiLayer.children[uiLayer.children.length - 1] === loose, "不在任何弹窗里的节点被点到保持原位（找不到所属弹窗就什么都不做）", order());

// #1408 ESC 关窗：closeTopDialog 关「已登记弹窗里兄弟序号最大」的那个（与点击置顶同一口径）
check(LayerManager.hasOpenDialog() === true, "有弹窗开着时 hasOpenDialog 为真（ESC 快捷键让位的判据）");
check(LayerManager.closeTopDialog() === true && !isValid(bag), "ESC → 关掉最上层的已登记弹窗（此时是背包）", order());
check(LayerManager.dialogNodes.includes(roleInfo) && LayerManager.dialogNodes.includes(mall), "关掉的弹窗不再参与后续排序，其余保留");
check(LayerManager.closeTopDialog() === true && !isValid(roleInfo), "再按一次 ESC → 关下一个（角色信息）");
check(LayerManager.closeTopDialog() === true && !isValid(mall), "第三次 ESC → 关最后一个（商城）");
check(LayerManager.hasOpenDialog() === false, "弹窗关光后 hasOpenDialog 为假（设置入口的 ESC 快捷键恢复打开语义）");
check(LayerManager.closeTopDialog() === false, "没有弹窗时 closeTopDialog 返回 false（无事发生）");

//#endregion

//#region B. 接线（源码断言）

console.log("\n— B. 接线（源码断言）—");

const layerSource = read(LAYER_MANAGER_FILE);
const helperSource = gameUiSourceCombined(GAME_UI_HELPER_FILE);
const gameSource = read(GAME_FILE);
const storageSource = require("./lib/storage-src.cjs").storageSourceFor(STORAGE_MANAGER_FILE);
const hoverTipSource = read(HOVER_TIP_MANAGER_FILE);
// #1386 弹窗骨架 prefab 化：bindDialogRaiseOnPress 实现移到 utils/input/DialogBehavior（GameUiHelper re-export），
// 行为接线随骨架进 components/dialogs/DialogFrame.ts 的 start()
const dialogBehaviorSource = read(path.join(PROJECT_ROOT, "assets/ui/utils/input/DialogBehavior.ts"));
const dialogFrameSource = read(path.join(PROJECT_ROOT, "assets/ui/components/dialogs/DialogFrame.ts"));

check(/static addDialogToUILayer\(node: Node\)/.test(layerSource) && /static raiseDialog\(node: Node\)/.test(layerSource), "LayerManager 对外两个入口：登记挂载 + 置顶");
check(/const dialog = this\.findDialog\(node\);/.test(layerSource) && /if \(!dialog\) return;/.test(layerSource), "raiseDialog 从任意节点沿祖先找所属弹窗（手势区域把触摸收住时靠它）");
check(/private static findDialog\(node: Node\): Node \| null/.test(layerSource) && /current = current\.parent;/.test(layerSource), "findDialog 沿祖先找最近的已登记弹窗，找不到返回 null（HUD/临时层被点到不动）");
check(/item\.parent !== parent/.test(layerSource) && /getSiblingIndex\(\)/.test(layerSource) && /setSiblingIndex\(topIndex\)/.test(layerSource), "置顶按「同父兄弟里最上层的那个弹窗」定位（改兄弟序号即后绘制在上）");
check(/if \(topIndex <= index\) return;/.test(layerSource), "已在最上层时提前返回（不做无意义的重排）");
check(/dialogNodes = this\.dialogNodes\.filter\(\(item\) => isValid\(item\)\)/.test(layerSource), "登记时清掉已销毁的清单项");

const raiseBody = methodBody(dialogBehaviorSource, "function bindDialogRaiseOnPress(node: Node) {");
check(Boolean(raiseBody), "GameUiHelper.bindDialogRaiseOnPress 存在（#1386 起实现在 utils/input/DialogBehavior，GameUiHelper re-export）");
check(/TOUCH_START/.test(raiseBody) && /LayerManager\.raiseDialog\(node\)/.test(raiseBody), "触摸通道：TOUCH_START 冒泡到弹窗根即置顶（点弹窗内任何位置都算）");
check(/MOUSE_DOWN/.test(raiseBody) && /HAS_MOUSE/.test(raiseBody), "鼠标通道：MOUSE_DOWN 补一次（只在有鼠标的环境登记）");
check(!/MOUSE_MOVE/.test(raiseBody), "不注册 MOUSE_MOVE（节点一旦命中就会吞掉指针移动，指针样式与按住走路都会卡住）");
check(/trackUiPress\(node\)/.test(raiseBody), "顺带登记「按压起点」（与 blockClickThrough 同一套口径，幂等）");

// #1386：置顶/拦截随骨架进 DialogFrame 组件的 start() —— createDialog 实例化 prefab 即自动获得
check(/bindDialogRaiseOnPress\(this\.node\)/.test(dialogFrameSource) && /blockClickThrough\(this\.node\)/.test(dialogFrameSource), "DialogFrame.start() 里挂上置顶与点击拦截（走 createDialog 的弹窗全部自动获得该行为）");
check(/protected start\(\)/.test(dialogFrameSource) && /protected onLoad\(\)/.test(dialogFrameSource), "DialogFrame 摆位（onLoad）与行为接线（start）分离：编辑器里只摆位不接事件");

// 每个弹窗的挂载点都必须登记：漏一个，那个弹窗就点不动
// [文件, 登记式挂载次数（弹窗）, 普通挂载次数（临时层，如商城/背包的悬停详情）]
const dialogFiles = [
  // #1115 批次 4：标准开关弹窗的骨架挂载统一在 BaseDialog.openFrame（dialog-kit.ts 1 处），
  // 组件内只剩「非骨架节点」（确认框 / 悬停详情）的挂载
  ["dialog-kit.ts", 1, 0],
  ["RankUpgradeDialog.ts", 1, 0],
  ["WarSoulDialog.ts", 1, 0],
  ["TitleUpgradeDialog.ts", 1, 0],
  ["SkillListDialog.ts", 0, 0],
  ["SkillShortcutSettingDialog.ts", 1, 0],
  ["MapTeleportDialog.ts", 1, 0],
  ["MapPreviewDialog.ts", 1, 0],
  ["RoleInfoDialog.ts", 0, 0],
  ["MallDialog.ts", 0, 1],
  ["BagDialog.ts", 1, 0],
  // #1408：NPC 对话条改走登记挂载（参与 ESC 关顶窗排序；翻页与任务快捷键的键盘监听不变）
  ["NpcDialog.ts", 1, 0],
];
/** 数一个文件里的挂载调用：addToUILayer 是 addDialogToUILayer 的子串，用后顾把前者摘掉 */
const countMount = (source, api) => (source.match(new RegExp(`(?<!Dialog)${api}\\(`, "g")) ?? []).length;
for (const [file, registeredCount, plainCount] of dialogFiles) {
  const source = read(path.join(DIALOG_DIR, file));
  const registered = countMount(source, "addDialogToUILayer");
  const plain = countMount(source, "addToUILayer");
  check(registered === registeredCount && plain === plainCount, `${file}：弹窗全部走 addDialogToUILayer（${registeredCount} 个），临时层仍走 addToUILayer（${plainCount} 个）`, `实测 登记 ${registered} / 普通 ${plain}`);
}
const mallSource = read(path.join(DIALOG_DIR, "MallDialog.ts"));
check(/extends BaseDialog/.test(mallSource), "商城面板走 BaseDialog 标准骨架（openFrame 的 createDialog 自带置顶 / 拦截 / 拖动，不再需要单独挂）");
const bagSource = read(path.join(DIALOG_DIR, "BagDialog.ts"));
check(/GameUiHelper\.bindDialogRaiseOnPress\(this\.bagGrid\)/.test(bagSource), "背包网格自己挂一次置顶（它在 setupTouchOwnership 里收住触摸，TOUCH_START 到不了弹窗根）");
check(/TOUCH_START, this\.stopTouchBubble/.test(read(path.join(PROJECT_ROOT, "assets/ui/components/panel/BagGridView.ts"))), "背包网格仍然停住触摸冒泡（拖动不带着弹窗一起动，这是它必须自己挂置顶的原因）");

const confirmSource = read(path.join(DIALOG_DIR, "ConfirmDialog.ts"));
check(/GameUiHelper\.bindDialogRaiseOnPress\(this\)/.test(confirmSource), "全屏确认框也登记置顶（与其它弹窗同一套口径）");
check(/propagationStopped = true/.test(confirmSource), "确认框仍然独占触摸（遮罩命中时事件不会冒泡到它下面的弹窗——兄弟不在冒泡链上）");
check(/blockClickThrough\(this\)/.test(confirmSource), "确认框仍然独占鼠标通道");

// 不该被卷进来的：HUD / 临时层 / 死亡遮罩 / 升级特效
// 飘字是临时层：游戏内仍挂 UI 图层（保持最上，不参与弹窗置顶排序）；
// 登录/选角这类没调 initLayer 的场景没有图层容器，改挂场景里的 Canvas —— 注意不是场景根：
// Canvas 的原点才是屏幕中心，挂场景根会把飘字摆到世界原点（= 屏幕左下角顶点外），见 GameUiHelper.mountFloatingTip
check(/function mountFloatingTip\(tip: Node\)/.test(helperSource) && /if \(uiLayer && isValid\(uiLayer\) && uiLayer\.scene\)[\s\S]{0,80}LayerManager\.addToUILayer\(tip\)/.test(helperSource), "飘字提示：游戏内仍挂 UI 图层（临时层保持最上），非游戏场景挂 Canvas");
check(/getComponent\(Canvas\)\) \?\? scene/.test(helperSource) && /host\.addChild\(tip\)/.test(helperSource), "非游戏场景的飘字挂在 Canvas 下（原点 = 屏幕中心），不是场景根");
check(/LayerManager\.addToUILayer\(detailDialog\)/.test(helperSource), "悬停物品详情仍是 addToUILayer（同上）");
check(/LayerManager\.addToUILayer\(detail\)/.test(mallSource), "商城的悬停详情仍是 addToUILayer（同上）");
check(/LayerManager\.addToUILayer\(dialog\)/.test(hoverTipSource), "悬停提示仍是 addToUILayer（同上）");
check(/LayerManager\.addToUILayer\(this\.bottomBar\)/.test(gameSource) && /LayerManager\.addToUILayer\(this\.roleInfoBar\)/.test(gameSource) && /LayerManager\.addToUILayer\(this\.smallMap\)/.test(gameSource), "三个常驻 HUD 区域仍是 addToUILayer（点它们不该跑到弹窗之上）");
check(/LayerManager\.addToUILayer\(monsterInfoPanel\)/.test(gameSource), "怪物信息面板仍是 addToUILayer（同上）");
check(/LayerManager\.addToUILayer\(this\.deathDialog\)/.test(gameSource), "死亡遮罩仍是 addToUILayer：不参与置顶排序，保持盖在弹窗之上");
check(
  /const upgradeEffect = GameUiHelper\.createUpgradeEffect\(\);\s*\n\s*if \(upgradeEffect\) LayerManager\.addToUILayer\(upgradeEffect\);/.test(storageSource),
  "升级特效仍是 addToUILayer（临时特效不参与排序；判空是 #594 的开关 —— 服务端关了不建节点）",
);

// #1408 ESC 关闭最上层弹窗：一条关闭链路（Game 监听 → closeTopDialog → 广播事件 → BaseDialog 钩子）
const npcDialogSource = read(path.join(DIALOG_DIR, "NpcDialog.ts"));
const bottomNavSource = read(path.join(PROJECT_ROOT, "assets/ui/components/hud/BottomNavButton.ts"));
const dialogKitSource = read(path.join(PROJECT_ROOT, "assets/ui/components/dialogs/dialog-kit.ts"));
const closeTopBody = methodBody(layerSource, "static closeTopDialog(): boolean {");
check(Boolean(closeTopBody), "LayerManager.closeTopDialog 存在（ESC 关窗的唯一实现，挂在弹窗清单上）");
check(/emit\(DIALOG_CLOSE_EVENT\)/.test(closeTopBody) && /if \(isValid\(top\)\) top\.destroy\(\)/.test(closeTopBody), "关顶窗先广播 DIALOG_CLOSE_EVENT 再销毁（BaseDialog 借此先跑 onClose 钩子；无监听时兜底销毁）");
check(/static hasOpenDialog\(\): boolean/.test(layerSource) && /dialogNodes\.some\(\(item\) => isValid\(item\)\)/.test(layerSource), "hasOpenDialog 只看还活着的已登记弹窗（临时层不算）");
check(/on\(DIALOG_CLOSE_EVENT, \(\) => this\.close\(\)\)/.test(dialogKitSource), "BaseDialog 监听关闭事件走本类 close()（× / ESC 关窗都不跳过 onClose 钩子）");
check(/emit\(DIALOG_CLOSE_EVENT\)/.test(dialogFrameSource) && dialogFrameSource.indexOf("emit(DIALOG_CLOSE_EVENT)") < dialogFrameSource.indexOf("this.node.destroy()"), "× 关闭键同样先广播再销毁（与 ESC 同一条收尾语义）");
check(/addDialogToUILayer\(node\)/.test(npcDialogSource) && !/LayerManager\.addToUILayer\(node\)/.test(npcDialogSource), "NPC 对话条登记进弹窗清单（参与 ESC 关顶窗的排序）");
check(!/KeyCode\.ESCAPE/.test(npcDialogSource), "NPC 对话条不再自己监听 ESC（统一走关顶窗，ENTER 翻页保留）");
const bottomBarSource = read(path.join(PROJECT_ROOT, "assets/ui/components/hud/BottomBar.ts"));
const navKeyCodeBody = methodBody(bottomNavSource, "function navKeyCode(name: string): number | null {");
check(Boolean(navKeyCodeBody) && !/ESC/.test(navKeyCodeBody), "navKeyCode 不监听 ESC（#1412：ESC 全权归 Game.onEscKeyDown，双监听按注册序各自响应同一次按键会竞态）");
check(/openSettings\(\) \{[\s\S]{0,80}settingsDialog\.open\(\)/.test(bottomBarSource), "BottomBar.openSettings 存在（ESC 无弹窗可关时的兜底落点，与点击设置入口同一实例）");
check(/input\.on\(Input\.EventType\.KEY_DOWN, this\.onEscKeyDown, this\)/.test(gameSource) && /input\.off\(Input\.EventType\.KEY_DOWN, this\.onEscKeyDown, this\)/.test(gameSource), "Game 注册全局 ESC 监听并在场景卸载时显式摘掉（input 不随节点销毁回收）");
check(/if \(event\.keyCode === KeyCode\.ESCAPE\) \{/.test(gameSource) && /if \(LayerManager\.closeTopDialog\(\)\) return;/.test(gameSource) && /this\.bottomBar\?\.openSettings\(\)/.test(gameSource), "ESC 单一决策者（#1412）：先关最上层弹窗，关不掉才开设置（#1423 起 ESC/M 同一监听器分流，M 归世界地图）");

//#endregion

finish("PASS：弹窗层级（点哪个哪个在最上）行为与接线全部通过。");
