#!/usr/bin/env node
/**
 * 排行榜前三名内观效果客户端守点（client/tools/test-leaderboard-in-show.cjs）
 *
 * 盯的不变量（反证见文末，基于 stripComments 后同一份文本）：
 * 一、LeaderboardFrame 的三个 `in_show_slot` 实例由编辑器逐项拖入 @property（缺件 fail-fast），
 *     内部四件内观节点（裸模 / 衣服 / 武器 / 名字）按 in_show_slot.prefab 固定静态子结构取件；
 * 二、LeaderboardDialog 按名次顺序复用角色弹窗同一套 RoleInShowView（mountInto 唯一入口），
 *     外观键只读服务端下发的 `entry.appearance`、名字读 `entry.name`，不写死装备 / 性别 / 名字；
 * 三、RoleInShowView 接受最小内观数据源 RoleInShowSubject（含 name），角色弹窗与排行榜共用同一解析路径；
 * 四、prefab 三枚槽位与 in_show_slot.prefab 四件节点结构一致，生成类型两端同批；
 * 五、整窗形态：根即整窗，openStaticRoot + bindRootCloseButton，不再内嵌 DialogFrame。
 *
 * 用法：node client/tools/test-leaderboard-in-show.cjs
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
  for (let i = open; i < src.length; i += 1) {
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
  if (condition) { passed += 1; return true; }
  failures.push(label);
  return false;
}

const frame = strip(read(ROOT, "assets/ui/features/social/LeaderboardFrame.ts"));
const dialog = strip(read(ROOT, "assets/ui/features/social/LeaderboardDialog.ts"));
const rail = strip(read(ROOT, "assets/ui/features/hud/MapEntryRail.ts"));
const inShow = strip(read(ROOT, "assets/ui/features/role/RoleInShowView.ts"));
const apiModels = read(ROOT, "assets/ui/utils/net/ApiModels.ts");
const framePrefab = JSON.parse(read(ROOT, "assets/ui/features/social/LeaderboardFrame.prefab"));
const slotPrefab = JSON.parse(read(ROOT, "assets/ui/features/role/in_show_slot.prefab"));
const slotMeta = JSON.parse(read(ROOT, "assets/ui/features/role/in_show_slot.prefab.meta"));

//#region 一、LeaderboardFrame：三个槽位 @property + 静态子结构

const complete = bodyOf(frame, "public isComplete(): boolean");
check(/@property\(\{ type: Node \}\)\s*public top1InShowSlot/.test(frame), "top1InShowSlot 由编辑器拖入");
check(/@property\(\{ type: Node \}\)\s*public top2InShowSlot/.test(frame), "top2InShowSlot 由编辑器拖入");
check(/@property\(\{ type: Node \}\)\s*public top3InShowSlot/.test(frame), "top3InShowSlot 由编辑器拖入");
check(complete.includes("this.top1InShowSlot") && complete.includes("this.top2InShowSlot") && complete.includes("this.top3InShowSlot"),
  "isComplete 校验三枚内观槽位（缺件 fail-fast）");
check(inShow.includes('getChildByName("no_cloth_in_show")') && inShow.includes('getChildByName("cloth_in_show")') &&
  inShow.includes('getChildByName("weapon_in_show")') && inShow.includes('getChildByName("name")'),
  "RoleInShowView.partsOf 复用 in_show_slot.prefab 四件静态节点（含 name）");
check(inShow.includes("public static mountInto(slot: Node, subject: RoleInShowSubject)") && inShow.includes("label.string = name"),
  "RoleInShowView.mountInto 统一挂载并写名字 Label");
check(frame.includes("return [this.top1InShowSlot, this.top2InShowSlot, this.top3InShowSlot]"), "topInShowSlots 按 1 → 2 → 3 名次顺序");

//#endregion

//#region 二、LeaderboardDialog：前三名按角色弹窗同口径显示

const renderTop = bodyOf(dialog, "private renderTopInShows(entries: LeaderboardEntry[])");
check(renderTop.includes("frame.topInShowSlots"), "按三个槽位遍历");
check(renderTop.includes("view = RoleInShowView.mountInto(slot, subject)") && !renderTop.includes("new RoleInShowView("),
  "复用角色弹窗同一套 RoleInShowView.mountInto（只传槽位 + 数据源）");
check(renderTop.includes("view.refresh(subject)"), "榜单刷新走指纹判重不重建");
check(renderTop.includes("slot.active = false"), "不足三人时隐藏空槽");
const subject = bodyOf(dialog, "private inShowSubjectOf(entry: LeaderboardEntry)");
check(subject.includes("entry.appearance") && subject.includes("ap?.cloth") && subject.includes("ap?.weapon") && subject.includes("ap.sex === SEX.GRIL"),
  "外观键只读服务端 appearance，性别按 SEX 枚举回落");
check(subject.includes("name: entry.name"), "名字读服务端 entry.name，与角色弹窗共用 RoleInShowSubject");
check(dialog.includes("this.renderTopInShows(state.page ? state.page.list : [])"), "榜单重绘时同步刷新前三名内观");
check(!/cloth_\d|weapon_\d|"cloth"|"weapon"/.test(subject.replace(/ap\?\.cloth|ap\?\.weapon/g, "")), "排行榜不写死任何装备 id");

//#endregion

//#region 三、RoleInShowView：最小内观数据源

check(inShow.includes("export interface RoleInShowSubject"), "RoleInShowView 导出最小内观数据源");
check(inShow.includes("constructor(role: RoleInShowSubject, staticBody: Node, staticCloth: Node, staticWeapon: Node, staticName: Node)"),
  "构造函数接受 RoleInShowSubject 与四个静态节点（角色弹窗完整 Role 兼容）");
check(inShow.includes("name: string;"), "RoleInShowSubject 含 name 字段");
check(inShow.includes("refresh(role: RoleInShowSubject)"), "refresh 同样接受 RoleInShowSubject");
check(!inShow.includes('from "../../../entities/Role"'), "不再依赖完整 Role 实体");

//#endregion

//#region 四、prefab 与生成类型

const slotNames = ["in_show_slot", "in_show_slot-001", "in_show_slot-002"];
const slotPositions = ["0,-140.964", "-180,-165.04", "180,-165.04"];
const instanceNodes = framePrefab.filter((o) => o && o.__type__ === "cc.Node" && o._prefab && framePrefab[o._prefab.__id__]?.asset?.__uuid__ === slotMeta.uuid);
check(instanceNodes.length === 3, "LeaderboardFrame.prefab 含三枚 in_show_slot 实例", instanceNodes.length);
const overrides = instanceNodes.map((n) => {
  const inst = framePrefab[framePrefab[n._prefab.__id__].instance.__id__];
  const pos = inst.propertyOverrides.map((ref) => framePrefab[ref.__id__]).find((o) => o.propertyPath.join(".") === "_lpos");
  const name = inst.propertyOverrides.map((ref) => framePrefab[ref.__id__]).find((o) => o.propertyPath.join(".") === "_name");
  return `${name?.value}|${pos?.value?.x},${pos?.value?.y}`;
});
check(slotNames.every((name, i) => overrides[i] === `${name}|${slotPositions[i]}`), "第 1 / 2 / 3 名槽位位置与命名正确", overrides.join(" / "));
const slotNodeNames = slotPrefab.filter((o) => o && o.__type__ === "cc.Node").map((o) => o._name);
check(["no_cloth_in_show", "cloth_in_show", "weapon_in_show", "name"].every((n) => slotNodeNames.includes(n)), "in_show_slot.prefab 四件静态节点齐全（含 name）");
check(apiModels.includes("export type LeaderboardAppearance = {") && apiModels.includes("appearance: LeaderboardAppearance;"),
  "客户端生成类型含 LeaderboardAppearance 与 LeaderboardEntry.appearance");

//#endregion

//#region 五、整窗形态（根即整窗，不再内嵌 DialogFrame）

const closeMeta = JSON.parse(read(ROOT, "assets/ui/features/base/DialogCloseButton.prefab.meta"));
const shellMeta = JSON.parse(read(ROOT, "assets/ui/features/shell/DialogFrame.prefab.meta"));
const instanceUuids = framePrefab.filter((o) => o && o.__type__ === "cc.PrefabInfo" && o.instance).map((o) => o.asset?.__uuid__);
check(instanceUuids.filter((u) => u === closeMeta.uuid).length === 1, "LeaderboardFrame.prefab 恰好一枚 DialogCloseButton 实例");
check(!instanceUuids.includes(shellMeta.uuid), "LeaderboardFrame.prefab 不再内嵌 DialogFrame（#2202 整窗形态）");
check(/@property\(\{ type: Node \}\)\s*public closeButtonNode/.test(frame) && /public get closeButton\(\): Button \| null/.test(frame),
  "LeaderboardFrame 关闭键由编辑器拖入 @property");
check(complete.includes("this.closeButtonNode") && complete.includes("this.closeButton"), "isComplete 校验关闭键引用（缺件 fail-fast）");
check(/@property\(\{ type: Node \}\)\s*public selfLabelNode/.test(frame) && /public get selfLabel\(\): Label \| null/.test(frame),
  "LeaderboardFrame 自己排名文字由编辑器拖入 @property");
check(complete.includes("this.selfLabelNode") && complete.includes("this.selfLabel"), "isComplete 校验 selfLabelNode 引用（缺件 fail-fast）");
check(bodyOf(dialog, "open()").includes("this.openStaticRoot(() => this.build())") && !dialog.includes("this.openFrame("),
  "LeaderboardDialog 走 openStaticRoot，不再走 bindNestedShell 旧壳路径");
check(dialog.includes("bindRootCloseButton") && bodyOf(dialog, "private mountBody(): LeaderboardFrame").includes("bindRootCloseButton(frame.closeButton, node)"),
  "整窗关闭键接管统一 DIALOG_CLOSE_EVENT 广播");
check(!/name:\s*"leaderboard_dialog"|title:\s*"排 行 榜"|size:\s*Size\.ZERO\.clone\(\)\.set\(600,\s*460\)/.test(dialog),
  "整窗尺寸 / 标题 / 节点名全烘在 prefab，TS 不再传壳配置");
check(dialog.includes("LeaderboardStore.reload(LEADERBOARD_BOARD.COMBAT)") && dialog.includes("LeaderboardStore.state(LEADERBOARD_BOARD.COMBAT)") && !dialog.includes("LEADERBOARD_BOARD.LEVEL"),
  "弹窗只展示服务端战力榜（等级榜另做弹窗）");
check(/selfRank:\s*"战力榜 · 你的排名 \{rank\}"/.test(dialog) && bodyOf(dialog, "private render()").includes("frame.setSelfText("),
  "自己排名文字按服务端 me.rank 动态写入「战力榜 · 你的排名 N」");
check(!/summaryLabelNode|selfRow|listSlot|listContent|emptyNode|LeaderboardRow|clearChildren|createRow|renderRows|renderSummary|metaText|updatedText/.test(frame + dialog),
  "已删节点对应的旧逻辑在整窗骨架与弹窗中全部清除");
check(/import LeaderboardDialog from "\.\.\/social\/LeaderboardDialog";/.test(rail) &&
  /private leaderboardDialog = new LeaderboardDialog\(\);/.test(rail) &&
  /key === "ranking"[\s\S]*?this\.leaderboardDialog\.open\(\)/.test(bodyOf(rail, "private bindEntry(key: string, node: Node)")),
  "MapEntryRail 的 ranking 按钮点击打开排行榜弹窗");

//#endregion

//#region 六、反证（stripComments 后同一份文本）

function assertRule(text, rule, label, shouldPass = true) {
  const ok = rule(text);
  check(ok === shouldPass, `反证：${label}`);
}

assertRule(frame.replace("public top1InShowSlot", "public top1Slot"),
  (t) => /@property\(\{ type: Node \}\)\s*public top1InShowSlot/.test(t), "去掉 top1InShowSlot @property → 规则失效", false);
assertRule(frame.replace(/this\.top3InShowSlot/g, "null"),
  (t) => bodyOf(t, "public isComplete(): boolean").includes("this.top3InShowSlot"), "isComplete 漏掉第三槽位 → 规则失效", false);
assertRule(frame.replace("public closeButtonNode", "public closeNode"),
  (t) => /@property\(\{ type: Node \}\)\s*public closeButtonNode/.test(t), "去掉 closeButtonNode @property → 规则失效", false);
assertRule(dialog.replace("this.openStaticRoot(() => this.build())", "this.openFrame(layout, () => {})"),
  (t) => bodyOf(t, "open()").includes("this.openStaticRoot(() => this.build())"), "退回 openFrame 旧壳路径 → 规则失效", false);
assertRule(frame.replace("public selfLabelNode", "public selfNode"),
  (t) => /@property\(\{ type: Node \}\)\s*public selfLabelNode/.test(t), "去掉 selfLabelNode @property → 规则失效", false);
assertRule(dialog.replace(/LEADERBOARD_BOARD\.COMBAT/g, "LEADERBOARD_BOARD.LEVEL"),
  (t) => bodyOf(t, "private render()").includes("LeaderboardStore.state(LEADERBOARD_BOARD.COMBAT)"), "弹窗改拉等级榜 → 规则失效", false);
assertRule(dialog.replace("bindRootCloseButton(frame.closeButton, node)", ""),
  (t) => bodyOf(t, "private mountBody(): LeaderboardFrame").includes("bindRootCloseButton(frame.closeButton, node)"), "漏绑整窗关闭键 → 规则失效", false);
assertRule(dialog.replace("view = RoleInShowView.mountInto(slot, subject);", "view = new Node() as RoleInShowView;"),
  (t) => bodyOf(t, "private renderTopInShows(entries: LeaderboardEntry[])").includes("RoleInShowView.mountInto(slot, subject)"), "退回手拼内观 → 规则失效", false);
assertRule(dialog.replace("name: entry.name ?? \"\",", "name: \"\","),
  (t) => bodyOf(t, "private inShowSubjectOf(entry: LeaderboardEntry)").includes("name: entry.name"), "排行榜名字写死 → 规则失效", false);
assertRule(inShow.replace("this.updateName(role);", ""),
  (t) => bodyOf(t, "refresh(role: RoleInShowSubject)").includes("this.updateName(role)"), "refresh 漏写名字 → 规则失效", false);
assertRule(dialog.replace("const ap = entry.appearance;", "const ap = { sex: '1', cloth: '', weapon: '' };"),
  (t) => bodyOf(t, "private inShowSubjectOf(entry: LeaderboardEntry)").includes("entry.appearance"), "改用本地写死外观 → 规则失效", false);
assertRule(inShow.replace("export interface RoleInShowSubject", "interface RoleInShowSubject"),
  (t) => t.includes("export interface RoleInShowSubject"), "退回强依赖完整 Role → 规则失效", false);
assertRule(rail.replace(/key === "ranking"[\s\S]*?this\.leaderboardDialog\.open\(\)/, ""),
  (t) => bodyOf(t, "private bindEntry(key: string, node: Node)").includes('key === "ranking"'), "ranking 按钮不绑排行榜弹窗 → 规则失效", false);

//#endregion

if (failures.length === 0) {
  console.log(`PASS test-leaderboard-in-show.cjs（${passed} checks）`);
  process.exit(0);
}
console.log(`FAIL test-leaderboard-in-show.cjs：${failures.length} 条未通过（通过 ${passed} 条）`);
failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`));
process.exit(1);
