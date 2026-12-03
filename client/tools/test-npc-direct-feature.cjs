#!/usr/bin/env node
/**
 * NPC 点击直接进功能窗守点单测（#1841）
 *
 * 口径：**没配点击功能**的 NPC 点一下弹对话条；**配了**的直接打开对应功能窗（对话条退场）。
 * 这条链断在哪都不报错——配了功能的 NPC 点了没反应、或对话条又把功能挡了一层——所以钉住：
 *
 * 一、**路由在 QuestTalk.report**（MapObjectSpawner 点 NPC 的唯一入口）：
 *    - 配了 feature 先取 `npc.onClick` 直接调（npcClicks 注册表按 feature 路由），**再**发 talk
 *      （talk 型任务进度靠这一发推进，顺序不能倒——onClick 可能同步开窗，talk 是网络异步）；
 *    - report 里不许再出现 `NpcDialog.open`（#1513 的「先摆对话条」分支退场）。
 * 二、**NpcDialog 对 feature NPC 永久关门**：`open()` 第一件事就是早退，
 *    talk 响应对这类 NPC 回来也是空操作，不会再把对话条盖到功能窗上。
 * 三、**「打开」按钮整体退场**：`openFeature` 方法、footerButtons 的 feature 补位、
 *    `npcDialogTexts.open` / `label_npc_dialog_open` 文案键都不许残留。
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
const npcDialogTexts = read("assets/configs/layout/dialogs/npcDialog.ts");
const texts = read("assets/configs/texts.ts");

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

console.log("— B. NpcDialog 对 feature NPC 关门 —");

const open = methodBody(npcDialog, "static open(npcId: string, dialog: string, quests: QuestState[] = []): void");
check("NpcDialog.open 方法体在位", Boolean(open));
if (open) {
  check("open() 开头就早退 feature NPC（talk 响应回来也是空操作）",
    /if \(npcs\.get\(npcId\)\?\.feature\) return;/.test(open));
  check("早退在所有渲染逻辑之前（方法体里 return 位于赋值 npcId 之前）",
    open.indexOf("npcs.get(npcId)?.feature") < open.indexOf("NpcDialog.npcId = npcId"));
}
check("openFeature 方法已退场", !/openFeature/.test(npcDialog));

console.log("— C. 「打开」按钮残留 —");

check("footerButtons 不再补「打开」", !/npcDialogTexts\.open/.test(npcDialog));
check("npcDialog.ts 文案表无 open 键", !/open: "label_npc_dialog_open"/.test(npcDialogTexts));
check("texts.ts 无 label_npc_dialog_open 键", !/label_npc_dialog_open/.test(texts));

console.log(failed ? `FAIL：${failed} 项` : "PASS：NPC 点击直接进功能窗守点全部通过。");
process.exit(failed ? 1 : 0);
