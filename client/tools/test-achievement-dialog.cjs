#!/usr/bin/env node
/**
 * 成就弹窗（左侧分类列表 + 成就按钮接线）客户端守点（client/tools/test-achievement-dialog.cjs）
 *
 * 盯的不变量（反证见文末）：
 * 一、小地图下方成就按钮（MapEntryRail 的 `achievement`）接线打开成就弹窗；
 * 二、左侧分类列表的键与中文名全部来自服务端接口下发的 `categories`，前端不存任何后端可改的分类文案；
 * 三、分类项走 `ActievemtntClass.prefab` 静态骨架：选中 255 / 未选中 140（仅透明度区分，与 TabItem 同口径），
 *     TS 只写文本与切不透明度，不改颜色 / 粗体 / 下划线，按分类键筛选右列表；
 * 四、AchievementBody 的关闭键 + 三个新 @property 与节点契约齐全，fail-fast 不留手拼兜底；
 * 五、整窗形态：openStaticRoot + bindRootCloseButton，prefab 根下 DialogCloseButton 实例通过 closeButtonNode 传递；
 * 六、服务端 mine / claim 均下发 categories，生成类型两端同批。
 *
 * 用法：node client/tools/test-achievement-dialog.cjs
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

const rail = strip(read(ROOT, "assets/ui/features/hud/MapEntryRail.ts"));
const dialog = strip(read(ROOT, "assets/ui/features/growth-wardrobe/AchievementDialog.ts"));
const body = strip(read(ROOT, "assets/ui/features/growth-wardrobe/AchievementBody.ts"));
const texts = strip(read(ROOT, "assets/configs/achievement.ts"));
const store = strip(read(ROOT, "assets/ui/core/AchievementStore.ts"));
const apiModels = read(ROOT, "assets/ui/utils/net/ApiModels.ts");
const clientApi = read(ROOT, "assets/ui/utils/net/Api.ts");
const clientRoutes = read(ROOT, "assets/ui/utils/net/ApiRoutes.ts");
const controller = strip(read(REPO, "server/src/modules/achievement/achievement.controller.ts"));
const service = strip(read(REPO, "server/src/modules/achievement/achievement.service.ts"));
const dto = strip(read(REPO, "server/src/modules/achievement/dto/achievement.dto.ts"));
const constants = strip(read(REPO, "server/src/common/constants/achievement.ts"));
const generated = read(ROOT, "assets/ui/utils/net/ApiModels.ts");

// 一、成就按钮接线
check(/import AchievementDialog from "..\/growth-wardrobe\/AchievementDialog";/.test(rail), "MapEntryRail import 了 AchievementDialog");
check(/private achievementDialog = new AchievementDialog\(\);/.test(rail), "MapEntryRail 持有成就弹窗实例");
const bindEntry = bodyOf(rail, "private bindEntry(key: string, node: Node)");
check(/key === "achievement"[\s\S]*?this\.achievementDialog\.open\(\)/.test(bindEntry), "achievement 按钮点击打开成就弹窗");
check(/key === "ranking"[\s\S]*?this\.leaderboardDialog\.open\(\)/.test(bindEntry), "ranking 按钮点击打开排行榜弹窗");

// 二、分类列表全部来自服务端接口，前端零分类文案表
check(!/["'](全部|等级|转生|战斗力|击杀)["']/.test(texts), "configs/achievement.ts 不存任何分类中文名");
check(!/["'](全部|等级|转生|战斗力|击杀)["']/.test(dialog), "AchievementDialog.ts 不写死分类中文名");
check(/AchievementCategory/.test(dialog), "AchievementDialog 使用服务端 AchievementCategory 类型");
check(/const categories = state\.data \? state\.data\.categories : \[\];/.test(dialog), "分类列表读 AchievementStore 快照里的 categories");
check(/this\.renderCategories\(view, categories\)/.test(dialog), "render 把服务端 categories 交给分类渲染");
check(/label\.string = item\.label;/.test(dialog), "分类项写服务端下发的 label");
check(/bindPointerAction\(node, \(\) => this\.selectCategory\(item\.key\)/.test(dialog), "分类项按服务端 key 绑点击");
check(
  /rows\.filter\(\(row\) => row\.category === this\.activeCategory\)/.test(dialog) &&
  /categories\.length > 0 && !categories\.some\(\(item\) => item\.key === this\.activeCategory\)/.test(dialog) &&
  /this\.activeCategory = categories\[0\]\.key;/.test(dialog),
  "右列表按服务端分类键筛选，首次打开/分类失效回落到服务端首项（无「全部」）",
);
check(/this\.categorySignature = signature;/.test(dialog), "分类集合不变不重建分类节点（避免点击回调内销毁）");
check(/this\.activeCategory = "";\s*this\.categorySignature = "";\s*this\.classItems = \[\];/.test(bodyOf(dialog, "protected reset()")), "reset 复位分类筛选、签名与分类项引用");

// 三之二、分类项选中态：仅透明度（选中 255 / 未选中 140），与 TabItem 同口径
const applyActive = bodyOf(dialog, "function applyCategoryActive(node: Node, active: boolean)");
check(/const UNSELECTED_OPACITY = 140;/.test(dialog), "未选中分类项不透明度为 140（半透明）");
check(/const opacity = node\.getComponent\(UIOpacity\) \?\? node\.addComponent\(UIOpacity\);\s*opacity\.opacity = active \? 255 : UNSELECTED_OPACITY;/.test(applyActive), "分类项选中 255 / 未选中 140，只改 UIOpacity");
check(/applyCategoryActive\(node, item\.key === this\.activeCategory\)/.test(bodyOf(dialog, "private renderCategories")), "分类项初始化即按当前选中态设透明度");
check(/for \(const item of this\.classItems\) \{\s*applyCategoryActive\(item\.node, item\.key === key\);\s*\}/.test(bodyOf(dialog, "private selectCategory(key: string)")), "点分类只切不透明度，不重建分类节点");
check(!/\.color\s*=|\.isBold\s*=|\.isUnderline\s*=/.test(dialog) && !/\bFFE000\b|ffe000/i.test(dialog), "TS 不改颜色 / 粗体 / 下划线 / FFE000 等静态样式（#2142）");

// 三、AchievementBody 契约（含右上角关闭键的 @property 传递入口）
check(/classList: "achievement_class"/.test(body) && /classContent: "actevement_class_list_content"/.test(body), "节点契约登记左侧分类视口与内容容器");
check(/@property\(\{ type: Node \}\)\s*public closeButtonNode: Node \| null = null;/.test(body) && /public get closeButton\(\): Button \| null/.test(body), "AchievementBody 提供 closeButtonNode @property 与 closeButton getter");
check(/@property\(\{ type: Node \}\)\s*public classScroll: Node \| null = null;/.test(body) && /@property\(\{ type: Node \}\)\s*public classContent: Node \| null = null;/.test(body) && /@property\(\{ type: Prefab \}\)\s*public classPrefab: Prefab \| null = null;/.test(body), "AchievementBody 新增三个 @property 且类型与 prefab 一致");
check(/this\.closeButton &&\s*this\.classScroll &&\s*this\.classContent &&\s*this\.classPrefab/.test(bodyOf(body, "public isComplete(): boolean")), "isComplete 纳入关闭键与分类三项引用");
check(/blockClickThrough\(this\.classScroll\)/.test(bodyOf(body, "protected onLoad()")), "分类视口拦鼠标穿透");

// 四、整窗形态与关闭键接线
check(/import BaseDialog, \{ bindRootCloseButton \}/.test(dialog), "AchievementDialog 导入 bindRootCloseButton");
check(/this\.openStaticRoot\(\(\) => this\.build\(\)\)/.test(bodyOf(dialog, "open()")), "整窗形态走 openStaticRoot，不再套 DialogFrame 壳");
check(!/\blayout\s*=/.test(dialog) && !/Size\.ZERO/.test(dialog), "整窗尺寸 / 标题 / 关闭键只读 prefab，TS 不传 layout");
check(/bindRootCloseButton\(view\.closeButton, node\)/.test(bodyOf(dialog, "private mountBody()")), "关闭键走统一关闭广播");
check(/!view\.isComplete\(\) \|\| !view\.closeButton/.test(dialog), "关闭键未绑定时 fail-fast");

// 五、服务端单一权威 + 两端协议同批
check(/ACHIEVEMENT_CATEGORY_OPTIONS/.test(constants) && /ACHIEVEMENT_CATEGORY_KEYS/.test(constants), "服务端分类键集与中文名同源");
check(
  /ACHIEVEMENT_CATEGORY_KEYS = \["level", "rebirth", "combat", "kill"\]/.test(constants) &&
  /level: "等级",\s*rebirth: "转生",\s*combat: "战斗力",\s*kill: "击杀"/.test(constants) &&
  !/key: "all"/.test(constants),
  "服务端分类细分为等级/转生/战斗力/击杀且不含「全部」",
);
check(/categories: AchievementCategoryDto\[\];/.test(dto), "玩家侧成就 DTO 带 categories");
check(/export type AchievementCategory = \{/.test(generated) && /categories: AchievementCategory\[\];/.test(generated), "生成类型含 AchievementCategory 与 categories");
check(/return \{ achievements: views, categories: \[\.\.\.ACHIEVEMENT_CATEGORY_OPTIONS\], summary:/.test(service), "mine 下发 categories");
check(/categories: \[\.\.\.ACHIEVEMENT_CATEGORY_OPTIONS\],/.test(bodyOf(service, "claim(accountId: string, achievementId: string)")), "claim 回执下发 categories");
check(/categories: AchievementCategory\[\];/.test(apiModels), "ApiModels 与服务端同批");

// 六、总进度（achieved / total）与一键领取（服务端 claim-all）
check(/@property\(\{ type: Node \}\)\s*public totalProgressNode: Node \| null = null;/.test(body) && /public get totalProgressLabel\(\): Label \| null/.test(body), "AchievementBody 提供总进度节点 @property 与 Label getter");
check(/@property\(\{ type: Node \}\)\s*public claimAllButtonNode: Node \| null = null;/.test(body) && /public get claimAllButton\(\): ToneButton \| null/.test(body), "AchievementBody 提供一键领取节点 @property 与 ToneButton getter");
check(/this\.totalProgressLabel &&\s*this\.claimAllButton/.test(bodyOf(body, "public isComplete(): boolean")), "isComplete 纳入总进度与一键领取引用");
const storeClaimAll = store.slice(store.indexOf("static async claimAll()"), store.indexOf("static clear()"));
check(/AchievementApi\.claimAll\(\)/.test(storeClaimAll) && /busyId: "\*"/.test(storeClaimAll), "AchievementStore.claimAll 调服务端接口并以 busyId=\"*\" 与单条领取互斥");
check(/data: data \?\? this\.state\.data/.test(storeClaimAll), "一键领取成功用服务端全量快照覆盖");
const renderSummary = bodyOf(dialog, "private renderSummary(");
check(/formatAchievementProgress\(summary\?\.achieved \?\? 0, summary\?\.total \?\? 0\)/.test(renderSummary), "总进度显示服务端 achieved / total（客户端不算）");
check(/rows\.some\(\(row\) => row\.achieved && !row\.claimed\)/.test(renderSummary) && /claimAll\.setInteractable\(!busyId && hasClaimable\)/.test(renderSummary), "一键领取按全量成就判可领并置灰防连点");
check(/this\.renderSummary\(view, state\.data\?\.summary, state\.busyId, rows\)/.test(bodyOf(dialog, "private render()")), "render 把服务端 summary 交给总进度渲染");
check(/view\.claimAllButton!\.onTap\(\(\) => void this\.onClaimAll\(\), this\)/.test(bodyOf(dialog, "private mountBody()")), "一键领取事件只在挂本体时绑一次");
check(/AchievementStore\.claimAll\(\)/.test(bodyOf(dialog, "private async onClaimAll()")), "一键领取按钮走 AchievementStore.claimAll");
check(/@Post\("claim-all"\)/.test(controller) && /operationId: "achievement\.claimAll"/.test(controller), "服务端提供 POST /achievements/claim-all");
check(/claimAll: "\/achievements\/claim-all"/.test(clientRoutes) && /AchievementApi = \{[\s\S]*?claimAll:/.test(clientApi), "两端生成接口含 claimAll");
check(/export type AchievementClaimAllResult = \{/.test(generated), "生成类型含 AchievementClaimAllResult");

// 七、prefab 静态结构（关闭键与分类项是否已由编辑器传递）
const dialogPrefabPath = path.join(ROOT, "assets/ui/features/growth-wardrobe/AchievementDialog.prefab");
const classPrefabPath = path.join(ROOT, "assets/ui/features/growth-wardrobe/ActievemtntClass.prefab");
const CLOSE_BUTTON_UUID = "5e5bb396-6697-400d-bba1-30870f46561b";
if (fs.existsSync(dialogPrefabPath) && fs.existsSync(classPrefabPath)) {
  const dp = JSON.parse(fs.readFileSync(dialogPrefabPath, "utf8").replace(/\r\n/g, "\n"));
  const cp = JSON.parse(fs.readFileSync(classPrefabPath, "utf8").replace(/\r\n/g, "\n"));
  const names = (arr) => arr.filter((o) => o.__type__ === "cc.Node").map((o) => o._name);
  check(names(dp).includes("achievement_class") && names(dp).includes("actevement_class_list_content"), "AchievementDialog.prefab 有左侧分类视口与内容容器");
  check(names(cp).includes("ActievemtntClass") && names(cp).includes("label"), "ActievemtntClass.prefab 有根与 label 节点");
  check(cp.some((o) => o.__type__ === "cc.Label"), "ActievemtntClass.prefab 挂 cc.Label");
  check(dp.some((o) => o.__type__ === "cc.PrefabInfo" && o.asset?.__uuid__ === CLOSE_BUTTON_UUID), "AchievementDialog.prefab 根下内嵌 DialogCloseButton 实例");
  const dangling = (arr) => arr.reduce((n, o) => n + Object.keys(o).filter((k) => o[k] && typeof o[k] === "object" && typeof o[k].__id__ === "number" && !(o[k].__id__ >= 0 && o[k].__id__ < arr.length)).length, 0);
  check(dangling(dp) === 0 && dangling(cp) === 0, "两份成就 prefab 0 dangling 引用");
} else {
  check(false, "缺少 ActievemtntClass.prefab（等待编辑器传递）");
}

// 八、反证：拿掉任一环必须被拦
const probe = (d, b, t, r, s) =>
  /this\.openStaticRoot\(\(\) => this\.build\(\)\)/.test(d) &&
  /bindRootCloseButton\(view\.closeButton, node\)/.test(d) &&
  /const categories = state\.data \? state\.data\.categories : \[\];/.test(d) &&
  /label\.string = item\.label;/.test(d) &&
  /applyCategoryActive\(node, item\.key === this\.activeCategory\)/.test(d) &&
  /applyCategoryActive\(item\.node, item\.key === key\)/.test(d) &&
  /const opacity = node\.getComponent\(UIOpacity\) \?\? node\.addComponent\(UIOpacity\);\s*opacity\.opacity = active \? 255 : UNSELECTED_OPACITY;/.test(d) &&
  /const UNSELECTED_OPACITY = 140;/.test(d) &&
  /rows\.filter\(\(row\) => row\.category === this\.activeCategory\)/.test(d) &&
  /this\.activeCategory = categories\[0\]\.key;/.test(d) &&
  !/["'](全部|等级|转生|战斗力|击杀)["']/.test(d) &&
  !/\.color\s*=|\.isBold\s*=|\.isUnderline\s*=|\bFFE000\b|ffe000/i.test(d) &&
  /this\.closeButton &&/.test(b) &&
  /this\.classPrefab/.test(b) &&
  !/["'](全部|等级|转生|战斗力|击杀)["']/.test(t) &&
  /this\.achievementDialog\.open\(\)/.test(r) &&
  /categories: \[\.\.\.ACHIEVEMENT_CATEGORY_OPTIONS\]/.test(s);
const baseline = probe(dialog, body, texts, rail, service);
check(baseline, "正例：当前源码满足全部不变量");
const cases = [
  ["恢复前端写死分类文案", { t: texts.replace('claimSuccess: "成就奖励已领取"', 'claimSuccess: "全部"') }],
  ["分类不读服务端 categories", { d: dialog.replace("state.data.categories : []", "state.data.achievements : []") }],
  ["分类项不写服务端 label", { d: dialog.replace("label.string = item.label;", "void label;") }],
  ["点分类不切透明度", { d: dialog.replace("applyCategoryActive(item.node, item.key === key);", "void item;") }],
  ["未选中态改为不透明", { d: dialog.replace("const UNSELECTED_OPACITY = 140;", "const UNSELECTED_OPACITY = 255;") }],
  ["TS 直接写背景色", { d: dialog.replace("opacity.opacity = active ? 255 : UNSELECTED_OPACITY;", "node.getComponent(Sprite)!.color = new Color(255, 224, 0);\n  opacity.opacity = active ? 255 : UNSELECTED_OPACITY;") }],
  ["TS 直接写加粗下划线", { d: dialog.replace("label.string = item.label;", "label.string = item.label;\n      label.isBold = true;\n      label.isUnderline = true;") }],
  ["右列表不按分类筛选", { d: dialog.replace("rows.filter((row) => row.category === this.activeCategory)", "rows") }],
  ["恢复「全部」无筛选回退", { d: dialog.replace("this.activeCategory = categories[0].key;", 'this.activeCategory = "all";') }],
  ["AchievementBody 不要求 classPrefab", { b: body.replace("this.classPrefab &&", "") }],
  ["AchievementBody 不要求关闭键", { b: body.replace("this.closeButton &&", "") }],
  ["退回 openFrame 旧壳路径", { d: dialog.replace("this.openStaticRoot(() => this.build())", "this.openFrame(layout, () => {})") }],
  ["关闭键不接统一关闭广播", { d: dialog.replace("bindRootCloseButton(view.closeButton, node);", "void view;") }],
  ["成就按钮不接打开回调", { r: rail.replace("this.achievementDialog.open()", "void 0") }],
  ["服务端不下发 categories", { s: service.split("categories: [...ACHIEVEMENT_CATEGORY_OPTIONS],").join("") }],
];
for (const [name, patch] of cases) {
  const bad = probe(
    patch.d ?? dialog,
    patch.b ?? body,
    patch.t ?? texts,
    patch.r ?? rail,
    patch.s ?? service,
  );
  check(bad === false, `反证：${name} 必须被拦`);
}

// 八之二、总进度与一键领取的反证
const claimProbe = (d, b, s, c) =>
  /formatAchievementProgress\(summary\?\.achieved \?\? 0, summary\?\.total \?\? 0\)/.test(bodyOf(d, "private renderSummary(")) &&
  /claimAll\.setInteractable\(!busyId && hasClaimable\)/.test(bodyOf(d, "private renderSummary(")) &&
  /view\.claimAllButton!\.onTap\(\(\) => void this\.onClaimAll\(\), this\)/.test(bodyOf(d, "private mountBody()")) &&
  /this\.totalProgressLabel &&\s*this\.claimAllButton/.test(bodyOf(b, "public isComplete(): boolean")) &&
  /busyId: "\*"/.test(s.slice(s.indexOf("static async claimAll()"), s.indexOf("static clear()"))) &&
  /AchievementApi\.claimAll\(\)/.test(s.slice(s.indexOf("static async claimAll()"), s.indexOf("static clear()"))) &&
  /@Post\("claim-all"\)/.test(c);
check(claimProbe(dialog, body, store, controller), "正例：总进度与一键领取满足不变量");
const claimCases = [
  ["总进度分子改成已领取", { d: dialog.replace("summary?.achieved ?? 0", "summary?.claimed ?? 0") }],
  ["一键领取不置灰", { d: dialog.replace("claimAll.setInteractable(!busyId && hasClaimable);", "void claimAll;") }],
  ["一键领取事件放进 render 重复绑", { d: dialog.replace("view.claimAllButton!.onTap(() => void this.onClaimAll(), this);", "void view;") }],
  ["isComplete 不要求总进度节点", { b: body.replace("this.totalProgressLabel &&", "") }],
  ["一键领取不与单条领取互斥", { s: store.replace('busyId: "*"', 'busyId: ""') }],
  ["一键领取不调服务端", { s: store.replace("AchievementApi.claimAll()", "AchievementApi.mine()") }],
  ["服务端删掉 claim-all 路由", { c: controller.replace('@Post("claim-all")', '@Post("claim-none")') }],
];
for (const [name, patch] of claimCases) {
  check(
    claimProbe(patch.d ?? dialog, patch.b ?? body, patch.s ?? store, patch.c ?? controller) === false,
    `反证：${name} 必须被拦`,
  );
}

console.log(`成就弹窗分类列表守点：${passed} 条通过 / ${failures.length} 条失败`);
if (failures.length) {
  for (const item of failures) console.error(`  ✘ ${item}`);
  process.exit(1);
}
