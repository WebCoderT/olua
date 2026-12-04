#!/usr/bin/env node
/**
 * NPC 点击与对话框守点单测（#1841 路由 + #1843 纯对话）
 *
 * 口径：
 * - 点 NPC：**配了点击功能**直接开功能窗；**没配**弹对话条；
 * - 对话条**只承接关闭**（右上角 × 与底部「关闭」），没有任务/功能按钮槽，翻页保留。
 *
 * 这条链断在哪都不报错——配了功能的 NPC 点了没反应、对话条又长出按钮、或关闭入口没接上——所以钉住：
 *
 * 一、**路由在 QuestTalk.report**（MapObjectSpawner 点 NPC 的唯一入口）：
 *    - 配了 feature 先取 `npc.onClick` 直接调，**再**发 talk（talk 型任务进度靠这一发推进）；
 *    - report 里不许再出现 `NpcDialog.open`（#1513 的「先摆对话条」分支退场）。
 * 二、**NpcDialog 只承接关闭**：
 *    - 对 feature NPC 永久关门（`open()` 开头早退）；
 *    - 任务/功能动作链整体退场（actionsOf / runAction / footerButtons / 「打开」）；
 *    - 两个关闭入口都接线（Header/CloseButton 与 Footer/Actions/NextButton）；
 *    - 配置表只剩 close 一颗按钮，相关文案键不残留。
 * 三、**prefab 结构守住**（编辑器回写清 _name 是既现 bug，见 2026-12-03 记忆）：
 *    - 节点名零缺失、「Footer/Actions」只有一颗子按钮、正文/进度点仍在。
 *
 * 用法：node client/tools/test-npc-direct-feature.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let failed = 0;
const check = (name, ok) => {
  console.log(`  [${ok ? "OK" : "!!"}] ${name}`);
  if (!ok) failed++;
};

/** 按大括号配对切出方法体（顶格/缩进通用；见 olua-code-quality 口径） */
function methodBody(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) return null;
  const open = src.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return null;
}

const questTalk = read("assets/ui/utils/net/QuestTalk.ts");
const npcDialog = read("assets/ui/components/dialogs/NpcDialog.ts");
// #1881 配置已删：节点名契约迁进 NpcDialog.ts 导出，单一真相随组件走
const npcDialogLayout = npcDialog;
const texts = read("assets/configs/texts.ts");
const prefab = JSON.parse(read("assets/ui/prefabs/NpcDialog.prefab"));

console.log("— A. QuestTalk 路由 —");

const report = methodBody(questTalk, "static report(npcId: string): void");
check("QuestTalk.report 方法体在位", Boolean(report));
if (report) {
  const onClickAt = report.indexOf("npc.onClick?.()");
  const talkAt = report.indexOf("this.talk(npcId, false)");
  check("report 里直接调 npc.onClick?.()（配了 feature 就开功能窗）", onClickAt >= 0);
  check("report 里仍发 this.talk（任务进度/对话文案靠这一发）", talkAt >= 0);
  check("先开功能窗再发 talk（onClick 可能同步开窗，talk 是异步上报）", onClickAt >= 0 && talkAt >= 0 && onClickAt < talkAt);
  check("report 不再调 NpcDialog.open（#1513 的先摆对话条分支退场）", !/NpcDialog\.open/.test(report));
}

console.log("— B. NpcDialog 只承接关闭 —");

const open = methodBody(npcDialog, "static open(npcId: string, dialog: string): void");
check("NpcDialog.open(npcId, dialog) 方法体在位（quests 参数已退场）", Boolean(open));
if (open) {
  check("open() 开头就早退 feature NPC（talk 响应回来也是空操作）",
    /if \(npcs\.get\(npcId\)\?\.feature\) return;/.test(open));
  check("open() 不再接收/使用 quests（任务动作链整体退场）", !/quests/i.test(open));
}
check("任务/功能动作链整体退场（actionsOf / runAction / footerButtons / openFeature 全无）",
  !/actionsOf|runAction|footerButtons|openFeature|slotRuns|MAX_ACTIONS/.test(npcDialog));

const mount = methodBody(npcDialog, "private static mount(prefab: Prefab): Node");
check("mount() 方法体在位", Boolean(mount));
if (mount) {
  check("右上角 × 已接线（Header/CloseButton → close）",
    /nodes\.closeIcon[^\n]*NpcDialog\.close\(\)/.test(mount));
  check("底部「关闭」已接线（Footer/Actions/NextButton → close）",
    /buttons\.close\.node[^\n]*NpcDialog\.close\(\)/.test(mount));
}
check("翻页仍保留（点正文 + Enter）",
  /TOUCH_END/.test(npcDialog) && /KeyCode\.ENTER/.test(npcDialog));

console.log("— C. 配置与文案残留 —");

check("配置表只剩 close 一颗按钮", /close: \{ node: "NextButton", label: "NextButtonLabel" \}/.test(npcDialogLayout) && !/first:|second:/.test(npcDialogLayout));
for (const key of ["label_npc_dialog_accept", "label_npc_dialog_submit", "npc_dialog_accepted_tip", "npc_dialog_submitted_tip", "label_npc_dialog_open"]) {
  check(`文案键 ${key} 已退场`, !npcDialogLayout.includes(key) && !texts.includes(key));
}

console.log("— D. prefab 结构 —");

const nodes = prefab.filter((o) => o && o.__type__ === "cc.Node");
const byName = (name) => prefab.find((o) => o && o.__type__ === "cc.Node" && o._name === name);
check("节点名零缺失（编辑器回写清 _name 的守卫）", nodes.every((n) => Boolean(n._name)));
for (const name of ["Header", "Body", "Footer", "Dots", "Actions", "CloseButton", "NextButton", "Text", "Name"]) {
  check(`prefab 节点 ${name} 在位`, Boolean(byName(name)));
}
const actions = byName("Actions");
check("Footer/Actions 只有一颗按钮（动作槽退场）", Boolean(actions) && (actions._children || []).length === 1);

console.log(failed ? `FAIL：${failed} 项` : "PASS：NPC 点击路由与纯对话对话框守点全部通过。");
process.exit(failed ? 1 : 0);
