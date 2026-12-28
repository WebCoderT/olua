#!/usr/bin/env node
/**
 * NPC 点击功能「打开副本」逻辑守点（2026-12-28）
 *
 * 链路：服务端 NPC_FEATURES + npcs.dungeon_id（必填且须指向存在副本）
 *       → gen:api 两端模型 → 管理端功能与副本选择器
 *       → 客户端 npcClicks / NpcDialog 放行 → @property 拖入的「打开副本」按钮
 *       → CombatChannel.sendDungeonEnter → dungeonEnterResult（具体拒绝文案）/ world 帧进副本。
 *
 * 只校验逻辑接线与反证，不读 prefab / scene / meta、不锁 UI 几何与文案数值。
 *
 * 用法：node client/tools/test-npc-open-dungeon.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const REPO = path.resolve(ROOT, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const readRepo = (rel) => fs.readFileSync(path.join(REPO, rel), "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");

const dtoSrc = strip(readRepo("server/src/modules/game-config/dto/npc.dto.ts"));
const svcSrc = strip(readRepo("server/src/modules/game-config/game-config.service.ts"));
const npcDialogSrc = strip(read("assets/ui/components/dialogs/NpcDialog.ts"));
const clicksSrc = strip(read("assets/configs/npcClicks.ts"));
const combatSrc = strip(read("assets/ui/utils/net/CombatChannel.ts"));
const realtimeSrc = strip(read("assets/ui/utils/net/RealtimeClient.ts"));
const gameSrc = strip(read("assets/ui/Game.ts"));
const questTalkSrc = strip(read("assets/ui/utils/net/QuestTalk.ts"));

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

const bodyOf = (src, marker, endMarker) => {
  const start = src.indexOf(marker);
  if (start < 0) return "";
  const end = endMarker ? src.indexOf(endMarker, start) : -1;
  return end > start ? src.slice(start, end) : src.slice(start);
};

function main() {
  console.log("— 一、服务端值域与副本绑定校验 —");
  const features = bodyOf(dtoSrc, "export const NPC_FEATURES = [", "] as const;");
  check(/"openDungeon"/.test(features), "NPC_FEATURES 登记 openDungeon");
  check(/\bdungeonId\??:\s*string/.test(dtoSrc), "NPC DTO 带 dungeonId 字段");
  const assertFn = bodyOf(svcSrc, "private assertNpcDungeonBinding(", "\n  }");
  check(/feature !== "openDungeon"/.test(assertFn), "只有 openDungeon 才要求副本绑定");
  check(/dungeonId\.trim\(\)/.test(assertFn) && /BizCode\.PARAM_INVALID/.test(assertFn), "未配副本 id → 40000 参数错误");
  check(/this\.dungeons\.findById\(dungeonId\)/.test(assertFn), "副本 id 必须指向库里存在的副本定义");
  const createNpc = bodyOf(svcSrc, "createNpc(dto: CreateNpcDto): NpcDto {", "\n  }");
  const updateNpc = bodyOf(svcSrc, "updateNpc(id: string, dto: UpdateNpcDto): NpcDto {", "\n  }");
  check(/this\.assertNpcDungeonBinding\(feature, dungeonId\)/.test(createNpc), "新建走绑定校验");
  check(/this\.assertNpcDungeonBinding\(feature, dungeonId\)/.test(updateNpc), "编辑走绑定校验");

  console.log("— 二、客户端点击入口与对话框放行 —");
  const handlers = bodyOf(clicksSrc, "const HANDLERS: Record<NpcFeatureKey", "};");
  check(/openDungeon:\s*\(npcId\)/.test(handlers), "npcClicks 补全 openDungeon handler（完整性守点）");
  check(/NpcDialog\.open\(npcId, npc\.dialog\)/.test(handlers), "openDungeon 点击打开 NpcDialog 而非直进副本");
  check(/if \(npc\?\.feature\) npc\.onClick\?\.\(\)/.test(questTalkSrc), "QuestTalk 仍统一触发 onClick");
  const openFn = bodyOf(npcDialogSrc, "static open(npcId: string, dialog: string): void {", "\n  }");
  check(/feature !== "openDungeon"/.test(openFn), "NpcDialog.open 放行 openDungeon，仍挡其它带功能 NPC");
  check(/@ccclass\("NpcDialog"\)/.test(npcDialogSrc) && /export default class NpcDialog extends Component/.test(npcDialogSrc),
    "NpcDialog 是可挂 prefab 根节点的 Component");
  const props = [...npcDialogSrc.matchAll(/@property\(\{ type: Node \}\) public (\w+)/g)].map((m) => m[1]);
  const requiredProps = [
    "closeIconNode", "closeButtonNode", "openDungeonButtonNode", "textNode",
    "nameNode", "metaNode", "portraitGlyphNode",
  ];
  check(requiredProps.every((p) => props.includes(p)), "NpcDialog 用 @property(Node) 暴露全部运行时引用");
  check(!/pageNode|dotsNode|PAGE_MAX_DOTS/.test(npcDialogSrc), "NpcDialog 无页码 / 翻页点引用");
  check(!/getChildByPath|getChildByName|npcDialogLayout/.test(npcDialogSrc), "NpcDialog 不按节点名/路径找按钮与文本");
  const onLoad = bodyOf(npcDialogSrc, "protected onLoad(): void {", "\n  }");
  check(/this\.bindAction\(this\.closeIconNode/.test(onLoad) && /this\.bindAction\(this\.closeButtonNode/.test(onLoad),
    "两个关闭入口都由 @property 引用绑定");
  check(/this\.bindAction\(this\.openDungeonButtonNode, "openDungeonButtonNode", \(\) => this\.enterDungeon\(\)\)/.test(onLoad),
    "根节点组件绑定「打开副本」按钮点击");
  const bindAction = bodyOf(npcDialogSrc, "private bindAction(", "\n  }");
  check(/node\.getComponent\(ToneButton\)/.test(bindAction) && /node\.on\(Button\.EventType\.CLICK/.test(bindAction),
    "按钮引用兼容 ToneButton 与 cc.Button");
  const enterDungeon = bodyOf(npcDialogSrc, "private enterDungeon(): void {", "\n  }");
  check(/CombatChannel\.sendDungeonEnter\(this\.dungeonId\)/.test(enterDungeon), "按钮点击发 dungeonEnter 帧");
  check(/this\.waitingDungeon/.test(enterDungeon) && /releaseDungeonWait/.test(npcDialogSrc), "进本请求在回执前去重");
  const render = bodyOf(npcDialogSrc, "private render(): void {", "\n  }");
  check(/this\.openDungeonButtonNode\.active = this\.dungeonId !== ""/.test(render), "仅 openDungeon 功能显示进本按钮");

  console.log("— 三、实时通道与组合根接线 —");
  check(/static sendDungeonEnter\(dungeonId: string\): boolean/.test(combatSrc) &&
    /type: "dungeonEnter"/.test(combatSrc), "CombatChannel 有 sendDungeonEnter 发送口");
  check(/static dispatchDungeonEnterResult\(data: unknown\): void/.test(combatSrc) &&
    /static onDungeonEnterResult/.test(combatSrc), "CombatChannel 有回执分发与出口");
  check(/frame\.type === "dungeonEnterResult"/.test(realtimeSrc) &&
    /CombatChannel\.dispatchDungeonEnterResult\(frame\.data\)/.test(realtimeSrc), "RealtimeClient 分发 dungeonEnterResult");
  const wired = bodyOf(gameSrc, "CombatChannel.onDungeonEnterResult = (result) => {", "\n    };");
  check(/NpcDialog\.releaseDungeonWait\(\)/.test(wired), "回执到达时解锁进本按钮");
  check(/NpcDialog\.close\(\)/.test(wired), "ok 时关掉 NPC 对话框（随后 world 帧切本）");
  check(/GameHelper\.dungeonEnterRejectText\(result\)/.test(wired) &&
    /createErrorTipText\(getText\(reject\.key, reject\.params\)\)/.test(wired), "拒绝时按 field 走红色错误飘字");
  check(/CombatChannel\.onDungeonEnterResult = null/.test(gameSrc), "onDestroy 清回调");

  console.log("— 四、副本无法进入提示 —");
  const helperSrc = strip(read("assets/ui/core/GameHelper.ts"));
  const rejectFn = bodyOf(helperSrc, "static dungeonEnterRejectText(", "\n  }\n");
  const fields = [
    "unknown", "level", "disabled", "closed", "expired", "limit", "member_limit",
    "party", "players", "zone", "combat", "full", "forbidden",
  ];
  check(fields.every((f) => rejectFn.includes(`case "${f}"`)), "副本拒绝覆盖服务端全部 field");
  check(/const label = result\.label \|\| "该副本"/.test(rejectFn), "副本名为空时有兜底，不出现「」");
  const textsSrc = read("assets/configs/texts.ts");
  check(fields.every((f) => textsSrc.includes(`reject_dungeon_${f}:`)) && textsSrc.includes("dungeon_enter_reject:"),
    "texts.ts 登记全部副本拒绝文案模板");

  console.log("— 五、反证 —");
  const badDialog = npcDialogSrc.replace(/if \(feature && feature !== "openDungeon"\) return;/, "if (feature) return;");
  check(badDialog !== npcDialogSrc, "反证基准：删掉 openDungeon 放行即可判红");
  const badProps = npcDialogSrc.replace(
    /@property\(\{ type: Node \}\) public openDungeonButtonNode: Node \| null = null;/, "");
  check(badProps !== npcDialogSrc, "反证基准：删掉 openDungeonButtonNode @property 即可判红");
  const badChannel = combatSrc.replace(/RealtimeClient\.send\(\{ type: "dungeonEnter", data: \{ dungeonId \} \}\);/, "");
  check(badChannel !== combatSrc, "反证基准：删掉 dungeonEnter 发送即可判红");
  const badReject = rejectFn.replace(/case "combat":[^\n]*/, "");
  check(badReject !== rejectFn, "反证基准：删掉一种拒绝原因的映射即可判红");

  if (failures > 0) {
    console.error(`\n[npc-open-dungeon] ${failures} 项失败`);
    process.exitCode = 1;
    return;
  }
  console.log("\n[npc-open-dungeon] 全绿");
}
main();
