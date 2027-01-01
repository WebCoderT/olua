#!/usr/bin/env node
/**
 * 活动专属抽奖弹窗（根即整窗 + 背景动画帧 + 15 个静态大奖框）客户端守点
 *
 * 盯的不变量（反证见文末）：
 * 一、`mo_long_bao_zang.prefab` 是根即整窗形态：640×360 根 Sprite 指向 sfx_700406_0 图集首帧，
 *     根挂 Draggable / DialogFocusRaise，18 枚嵌套实例（DialogCloseButton / 15 个 Slot 框 /
 *     单抽 / 十连），不再内嵌 DialogFrame、也不再有 Tab 与掉落的 cellPrefab；
 * 二、背景动画走唯一入口 AnimationHelper.playLoopAtlas，帧率从 prefab 上的
 *     LotteryFrame.backgroundFrameRate 传入（TS 不写死），关闭时 AnimationHelper.stopTree；
 * 三、LotteryDialog 走 openStaticRoot + bindRootCloseButton，不写 name / title / size；
 * 四、LotteryFrame 的 @property 与 prefab 序列化字段一一对应，isComplete 含关闭键与 15 个 Slot；
 * 五、只展示服务端下发的 grandItems（管理端勾的大奖），小奖不展示但仍参与服务端 roll；
 * 六、单抽 / 十连结算与结果独立弹窗链路完整保留。
 *
 * 用法：node client/tools/test-lottery-dialog.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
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

const dialog = strip(read(ROOT, "assets/ui/features/lottery/LotteryDialog.ts"));
const frame = strip(read(ROOT, "assets/ui/features/lottery/LotteryFrame.ts"));
const prefab = JSON.parse(read(ROOT, "assets/ui/features/lottery/mo_long_bao_zang.prefab"));
const shellAssert = read(ROOT, "tools/lib/prefab-shell-assert.cjs");
const plistMeta = read(ROOT, "assets/resources/ui/bgs/plist/sfx_700406_0.plist.meta");
const plist = read(ROOT, "assets/resources/ui/bgs/plist/sfx_700406_0.plist");
const bgUuid = plistMeta.match(/"uuid": "([0-9a-f-]{36})"/)[1];
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const uuidOf = (ts) => read(ROOT, ts + ".meta").match(/"uuid": "([0-9a-f-]{36})"/)[1];
const compress = (uuid) => {
  const hex = uuid.replace(/-/g, "");
  let out = hex.slice(0, 5);
  for (let i = 5; i < hex.length; i += 3) {
    const v = parseInt(hex.slice(i, i + 3), 16);
    out += B64[v >> 6] + B64[v & 63];
  }
  return out;
};

// 一、prefab 整窗形态
const root = prefab.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
const rootComps = (root?._components || []).map((c) => prefab[c.__id__]?.__type__).filter(Boolean);
check(root?._name === "mo_long_bao_zang" && root._active === true, "prefab 根为 mo_long_bao_zang 且 active");
const rootTransform = prefab[root._components.find((c) => prefab[c.__id__]?.__type__ === "cc.UITransform").__id__];
check(rootTransform?._contentSize?.width === 640 && rootTransform?._contentSize?.height === 360, "根节点 640×360");
check(rootComps.includes("cc.Sprite"), "根节点自带背景 Sprite");
const bgSprite = prefab[root._components.find((c) => prefab[c.__id__]?.__type__ === "cc.Sprite").__id__];
check(bgSprite?._spriteFrame?.__uuid__?.startsWith(bgUuid + "@"), "根 Sprite 指向 sfx_700406_0 图集首帧");
check(bgSprite?._atlas?.__uuid__ === bgUuid, "根 Sprite 的 atlas 为 sfx_700406_0");
check((plist.match(/<key>sfx_700406_0_\d{4}\.png<\/key>/g) || []).length === 9, "背景图集 9 帧");
check(rootComps.includes(compress(uuidOf("assets/ui/features/input/Draggable.ts"))), "根挂 Draggable（整窗可拖）");
check(rootComps.includes(compress(uuidOf("assets/ui/features/input/DialogFocusRaise.ts"))), "根挂 DialogFocusRaise（点窗置顶）");
check(rootComps.includes(compress(uuidOf("assets/ui/features/lottery/LotteryFrame.ts"))), "根挂 LotteryFrame（TS 可复用）");
check(!rootComps.includes("cc.DialogFrame") && !rootComps.some((t) => t === "DialogFrame"), "不再内嵌 DialogFrame 壳");

const instances = prefab.filter((o) => o && o.__type__ === "cc.PrefabInstance").length;
check(instances === 18, "恰好 18 枚嵌套实例（关闭键 / 15 个 Slot 框 / 单抽 / 十连）");
const overrideNames = prefab.filter((o) => o && o.__type__ === "CCPropertyOverrideInfo" && o.propertyPath?.[0] === "_name").map((o) => o.value);
const nodeNames = prefab.filter((o) => o && o.__type__ === "cc.Node" && typeof o._name === "string").map((o) => o._name);
const slotNames = ["Slot", ...Array.from({ length: 14 }, (_, i) => `Slot-${("000" + (i + 1)).slice(-3)}`)];
for (const name of ["DialogCloseButton", "lottery_draw_one_button", "lottery_draw_ten_button", ...slotNames]) {
  check(overrideNames.includes(name), `嵌套实例命名 ${name}`);
}
check(nodeNames.includes("lottery_list_scroll"), "静态框容器节点 lottery_list_scroll 在位");
check(!overrideNames.includes("Tab"), "已删除 Tab 嵌套实例");
check(shellAssert.includes("mo_long_bao_zang") && /NESTED_SHELL_PREFABS[\s\S]*?\];/.test(shellAssert) &&
  !shellAssert.slice(shellAssert.indexOf("NESTED_SHELL_PREFABS"), shellAssert.indexOf("];", shellAssert.indexOf("NESTED_SHELL_PREFABS"))).includes('"mo_long_bao_zang"'),
  "整窗清单登记 mo_long_bao_zang，且不在 NESTED_SHELL_PREFABS");

// 二、背景动画帧接线
check(/const BACKGROUND_ANIMATION = "ui\/bgs\/plist\/sfx_700406_0";/.test(dialog), "背景图集唯一来源路径");
check(/const BACKGROUND_CLIP = "lottery_background";/.test(dialog), "背景循环片段别名");
check(!/\bBACKGROUND_FRAME_RATE\b/.test(dialog), "TS 不再写死背景帧率常量");
check(/@property public backgroundFrameRate: number = 12;/.test(frame), "背景帧率由 LotteryFrame @property 传入，默认 12");
check(/AnimationHelper\.playLoopAtlas\(BACKGROUND_CLIP, node, BACKGROUND_ANIMATION, frame\.backgroundFrameRate\)/.test(dialog), "背景动画帧率取自 prefab 传入值");
check(/AnimationHelper\.stopTree\(this\.dialog\)/.test(bodyOf(dialog, "protected onClose()")), "关闭时停背景动画状态");
check(/import AnimationHelper from "\.\.\/\.\.\/helpers\/AnimationHelper";/.test(dialog), "import 唯一帧动画入口");

// 三、整窗打开路径与旧静态件清理
check(/this\.openStaticRoot\(\(\) => this\.build\(\)\)/.test(bodyOf(dialog, "open()")), "整窗走 openStaticRoot");
check(/bindRootCloseButton\(frame\.closeButton, node\)/.test(bodyOf(dialog, "private build(): Node")), "接管右上角统一关闭广播");
check(/openWithActivity\(prefab: Prefab, activityKey: string\)/.test(dialog), "支持活动按钮传入专属 prefab 与固定 key");
check(!/openFrame\(/.test(dialog), "不再走 openFrame 旧壳");
check(!/\bSize\b/.test(dialog) && !/name: "lottery_dialog"/.test(dialog) && !/title: getText/.test(dialog), "不传 name / title / size");
for (const gone of ["summaryLabel", "balanceLabel", "emptyTip", "pageIndicator", "drawnTodayLabel", "paintEmpty", "renderPager", "renderFooter", "refreshBalance", "prevPageButton", "nextPageButton", "tabViewNode", "tabView", "applyTabs", "selectPool", "refreshTabs", "TabView", "LOTTERY_PAGE_SIZE", "LotteryItemCell", "cellPrefab", "ScrollArea"]) {
  check(!new RegExp(`\\b${gone}\\b`).test(dialog + "\n" + frame), `已删静态件 ${gone} 不在 TS 中残留`);
}

// 四、LotteryFrame @property 与 prefab 序列化一致
const frameCompIndex = root._components.find((c) => compress(uuidOf("assets/ui/features/lottery/LotteryFrame.ts")) === prefab[c.__id__]?.__type__);
const serialized = prefab[frameCompIndex.__id__];
const props = [...frame.matchAll(/@property\(\{ type: (\w+) \}\)\s*public (\w+)/g)].map((m) => ({ type: m[1], name: m[2] }));
const expected = ["closeButtonNode", "drawOneButtonNode", "drawTenButtonNode"];
check(props.length === expected.length && expected.every((k) => props.some((p) => p.name === k)), "LotteryFrame @property 恰好三项且与契约一致");
for (const p of props) {
  check(p.type === "Node", `${p.name} 持 Node 引用`);
  check(p.name in serialized, `prefab 序列化含 ${p.name}`);
}
check(!serialized.scroll && !serialized.cellPrefab, "prefab 序列化已清空 scroll / cellPrefab 引用");
check(serialized.closeButtonNode?.__id__ === 2 && serialized.drawOneButtonNode?.__id__ === 136 && serialized.drawTenButtonNode?.__id__ === 153, "prefab 三个静态件引用指向对应嵌套实例");
check(/public get closeButton\(\): Button \| null/.test(frame), "closeButton getter 现取 cc.Button");
check(/export const LOTTERY_SLOT_COUNT = 15;/.test(frame), "静态展示框数量常量 15");
check(/export function lotterySlotName\(/.test(frame), "静态框按固定名取，不运行时 new 节点");
const isComplete = bodyOf(frame, "public isComplete(): boolean");
check(/this\.closeButton/.test(isComplete) && /this\.slots\.length === LOTTERY_SLOT_COUNT/.test(isComplete) && !/cellPrefab/.test(isComplete), "isComplete 覆盖关闭键与 15 个 Slot，不含旧网格");
check(!("backgroundFrameRate" in serialized) || (typeof serialized.backgroundFrameRate === "number" && serialized.backgroundFrameRate > 0), "prefab 若已写帧率须为正数");

// 五、业务链路保留：只展示大奖 + 单抽十连
check(/export const LOTTERY_SLOT_COUNT = 15;/.test(frame) && /grandItems/.test(bodyOf(dialog, "private renderSlots()")), "只展示服务端 grandItems（大奖），小奖不展示");
check(/slot\.active = Boolean\(item\)/.test(bodyOf(dialog, "private renderSlots()")), "管理端勾几条大奖就亮几个框，多余框隐藏");
check(/GoodSlotView\.instantiate\(\)/.test(bodyOf(dialog, "private renderSlots()")), "奖品内容走 GoodSlotView 复用挂进静态 Slot");
check(/row\.activityKey === this\.activityKey/.test(bodyOf(dialog, "private async loadPools(")), "按活动 key 过滤奖池");
check(/LotteryService\.loadLottery\(\)/.test(bodyOf(dialog, "private async loadPools(")), "奖池只读服务端信息");
check(/LotteryService\.drawLottery\(role, this\.activePoolId, count\)/.test(bodyOf(dialog, "private async draw(")) &&
  /LotteryResultDialog\.show\(result\.results\)/.test(bodyOf(dialog, "private async draw(")), "单抽 / 十连结算与结果独立弹窗保留");

// 六、反证：关键行回退必须被拦
const probe = (d, f, p) =>
  /const BACKGROUND_ANIMATION = "ui\/bgs\/plist\/sfx_700406_0";/.test(d) &&
  /openStaticRoot\(\(\) => this\.build\(\)\)/.test(d) &&
  /bindRootCloseButton\(frame\.closeButton, node\)/.test(d) &&
  /AnimationHelper\.playLoopAtlas\(BACKGROUND_CLIP, node, BACKGROUND_ANIMATION, frame\.backgroundFrameRate\)/.test(d) &&
  /@property public backgroundFrameRate: number = 12;/.test(f) &&
  /AnimationHelper\.stopTree\(this\.dialog\)/.test(d) &&
  /\?\.grandItems/.test(bodyOf(d, "private renderSlots()")) &&
  /row\.activityKey === this\.activityKey/.test(bodyOf(d, "private async loadPools(")) &&
  !/\bTabView\b|\btabViewNode\b|\bcellPrefab\b/.test(d + "\n" + f) &&
  /@property\(\{ type: Node \}\)\s*public closeButtonNode/.test(f) &&
  /this\.closeButton,/.test(bodyOf(f, "public isComplete(): boolean")) &&
  p.filter((o) => o && o.__type__ === "cc.PrefabInstance").length === 18 &&
  p.find((o) => o && o.__type__ === "cc.Sprite" && o._spriteFrame?.__uuid__?.startsWith(bgUuid + "@")) !== undefined;

const cases = [
  ["退回 openFrame 旧壳路径", { d: dialog.replace("this.openStaticRoot(() => this.build())", "this.openFrame(LOTTERY_FRAME, () => this.build())") }],
  ["关闭键不接统一关闭广播", { d: dialog.replace("bindRootCloseButton(frame.closeButton, node);", "void frame;") }],
  ["背景动画不播", { d: dialog.replace("AnimationHelper.playLoopAtlas(BACKGROUND_CLIP, node, BACKGROUND_ANIMATION, frame.backgroundFrameRate);", "void node;") }],
  ["背景帧率写死 12 不从 prefab 传", { d: dialog.replace("frame.backgroundFrameRate);", "12);") }],
  ["LotteryFrame 删除背景帧率 @property", { f: frame.replace("@property public backgroundFrameRate: number = 12;", "public backgroundFrameRate: number = 12;") }],
  ["背景动画改成静态单帧", { d: dialog.replace("BACKGROUND_ANIMATION = \"ui/bgs/plist/sfx_700406_0\"", "BACKGROUND_ANIMATION = \"ui/bgs/lottery\"") }],
  ["关闭不停动画状态", { d: dialog.replace("AnimationHelper.stopTree(this.dialog);", "void this.dialog;") }],
  ["LotteryFrame 删除关闭键 @property", { f: frame.replace("@property({ type: Node })\n  public closeButtonNode: Node | null = null;", "public closeButtonNode: Node | null = null;") }],
  ["isComplete 不要求关闭键", { f: frame.replace("this.closeButton,", "true,") }],
  ["展示框退回小奖 items", { d: dialog.replace("const grandItems = this.poolOf(this.activePoolId)?.grandItems ?? [];", "const grandItems = this.poolOf(this.activePoolId)?.items ?? [];") }],
  ["不按活动 key 过滤奖池", { d: dialog.replace("row.activityKey === this.activityKey", "true") }],
  ["prefab 根 Sprite 换掉背景图集", { p: prefab.map((o) => o && o.__type__ === "cc.Sprite" ? { ...o, _spriteFrame: { __uuid__: "00000000-0000-0000-0000-000000000000@0" } } : o) }],
  ["恢复 Tab 或 Slot 嵌套实例", { p: [...prefab, { __type__: "cc.PrefabInstance" }] }],
];
for (const [name, patch] of cases) {
  check(probe(patch.d ?? dialog, patch.f ?? frame, patch.p ?? prefab) === false, `反证：${name} 必须被拦`);
}

console.log(`活动专属抽奖弹窗守点：${passed} 条通过 / ${failures.length} 条失败`);
if (failures.length) {
  for (const item of failures) console.error(`  ✘ ${item}`);
  process.exit(1);
}
