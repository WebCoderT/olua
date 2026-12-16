#!/usr/bin/env node
/**
 * 不可逆操作必须过确认框 —— 源码守点（#1852）
 *
 * 设计侧铁律：删除 / 踢人 / 解散这类**不可恢复**的动作，必须先弹一次二选一
 * （稿 09 onote「点『删除』弹确认框」、稿 12 onote「踢出弹确认框」「解散弹确认框」）。
 * 这类退化不报错、不崩，只是「点一下东西就没了」，回归时极难被发现，
 * 所以按方法体钉死：动作方法里必须出现确认框调用，真正的执行要挪到回调里。
 *
 * 判据取源码结构（方法体），不取数值；改实现方式时按新结构改写这里即可。
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let pass = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) {
    pass += 1;
    return;
  }
  failures.push(detail ? `${name} —— ${detail}` : name);
}

/** 取一个方法（含 async / 修饰符）的方法体：从签名后的第一个 `{` 起按大括号配对 */
function methodBody(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) return null;
  const open = src.indexOf("{", start);
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  return null;
}

//#region 邮件：删除必须弹确认
{
  const src = read("assets/ui/components/dialogs/MailDialog.ts");
  const onRemove = methodBody(src, "private onRemove(row: MailView, removable: boolean)");
  check("MailDialog.onRemove 方法体在（删除入口改名了？）", !!onRemove);
  check(
    "邮件删除先弹确认框（onRemove 里 new ConfirmDialog）",
    !!onRemove && /new ConfirmDialog\(/.test(onRemove),
    "不可恢复动作被改成一键直删",
  );
  check(
    "邮件删除的确定回调里才执行删除（onConfirm 内 doRemove）",
    !!onRemove && /onConfirm:[\s\S]*doRemove\(/.test(onRemove),
    "删除调用跑到了确认前",
  );
  // 文案已收口到 texts（#1711 统一文案口径）：mail.ts 引用 key，key 的正文带 {title}
  check(
    "邮件删除确认框：正文带邮件标题占位 {title}",
    /removeConfirmText: getText\("mail_remove_confirm_text"\)/.test(read("assets/configs/mail.ts")) &&
      /mail_remove_confirm_text: "[^"]*\{title\}/.test(read("assets/configs/texts.ts")),
  );
}

//#region 队伍：踢人 / 解散必须弹确认，退出不弹
{
  const src = read("assets/ui/components/dialogs/PartyDialog.ts");
  const kick = methodBody(src, "private kick(member: PartyMemberEntry): void");
  const disband = methodBody(src, "private disband(): void");
  const leave = methodBody(src, "private leave(): void");
  check("PartyDialog.kick 方法体在", !!kick);
  check("PartyDialog.disband 方法体在", !!disband);
  check("队长踢人先弹确认框（kick 里 this.confirm）", !!kick && /this\.confirm\(/.test(kick), "踢人被改成一键直踢");
  check("解散先弹确认框（disband 里 this.confirm）", !!disband && /this\.confirm\(/.test(disband), "解散被改成一键直散");
  check(
    "踢出的帧在确认之后才发（kick 的 this.send 在 confirm 回调里）",
    !!kick && /this\.confirm\([\s\S]*this\.send\(PARTY_ACTION\.KICK/.test(kick),
    "发帧跑到了确认前",
  );
  check(
    "退出队伍不弹确认（稿 12 onote 只要求踢出 / 解散）",
    !!leave && !/this\.confirm\(/.test(leave),
    "退出队被加了确认框（与稿不符）",
  );
  const resetBody = methodBody(src, "protected reset()");
  check(
    "确认框统一收口（closeConfirm 存在，关窗时调用）",
    /private closeConfirm\(\)/.test(src) && !!resetBody && /this\.closeConfirm\(\)/.test(resetBody),
  );
}

//#region 帮会：退出不是解散，解散必须确认（既有实现，防回退）
{
  const src = read("assets/ui/components/dialogs/GuildPanel.ts");
  check("帮会解散走确认框（askDisband → confirm）", /askDisband[\s\S]{0,400}this\.confirm\(/.test(src), "帮会解散的确认框被绕过");
}

//#region 确认框自身：取消/遮罩都不能触发确定
{
  const src = read("assets/ui/components/dialogs/ConfirmDialog.ts");
  check("确认框点遮罩不做任何事（不把随手一点当确定/取消）", /点遮罩空白处\*\*不做任何事\*\*/.test(src));
}

if (failures.length) {
  console.error(failures.map((f) => `  [!!] ${f}`).join("\n"));
  console.error(`\n失败 ${failures.length} 条（不可逆操作缺确认 = 玩家一失手就丢东西）`);
  process.exit(1);
}
console.log(`PASS：不可逆操作确认框守点 ${pass} 条全部通过。`);
