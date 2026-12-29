#!/usr/bin/env node
/**
 * 消息中心分页 + prefab 行模板 + 缓存复用守点（#2214 治「打开卡顿很久」）
 *
 * 本守点只检验逻辑结构（不读 prefab / scene 的 JSON，不锁 UI 几何 / 文案数值）：
 * A. 分页：PAGE_SIZE=4、renderPage 的 slice + 夹范围、翻页闭包读当前 page/pageCount；
 * B. 行池：4 行从 MailBody.rowPrefab（MailRow.prefab）实例化一次后复用，切页只 fillRow + 切 active；
 * C. 事件不串页：行 / 领取 / 删除闭包按行上现取的 __mailRow / __mailBusy 判，不带旧 id；
 * D. 缓存复用：retainDialogOnClose 关闭只隐藏、onClose 退订、openStaticRoot 复用分支不再 instantiate 整窗；
 * E. 静态文案不回流：TS 不写死按钮 / 空态 / 翻页中文，mail.ts 只留数据驱动的 texts；
 * F. 根即整窗：脚本挂 prefab 根、所需对象全走 @property，零 getChildByName / 零旧空宿主。
 *
 * 用法：node client/tools/test-mail-pagination.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const dialog = read("assets/ui/features/social/MailDialog.ts");
const mailConfig = read("assets/configs/mail.ts");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

const codeLines = dialog.split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
const body = (sig) => {
  const at = dialog.indexOf(sig);
  return at < 0 ? "" : dialog.slice(at, at + 2600);
};

// ── A. 分页 ──
check("一屏固定 4 行", /const PAGE_SIZE = 4/.test(dialog));
const renderPage = body("private renderPage(");
check("renderPage 存在", !!renderPage);
check("pageCount 按可见条数向上取整（至少 1 页）", /this\.pageCount\s*=\s*Math\.max\(1,\s*Math\.ceil\(visible\.length\s*\/\s*PAGE_SIZE\)\)/.test(renderPage));
check("页码夹进 [0, pageCount-1]", /this\.page\s*=\s*Math\.min\(Math\.max\(this\.page,\s*0\),\s*this\.pageCount\s*-\s*1\)/.test(renderPage));
check("当前页按 start/size 切片（只取一页）", /const start\s*=\s*this\.page\s*\*\s*PAGE_SIZE;[\s\S]*?visible\.slice\(start,\s*start\s*\+\s*PAGE_SIZE\)/.test(renderPage));
check("翻页闭包读当前 page/pageCount（不缓存旧值）", /gotoPage\(this\.page\s*-\s*1\)/.test(dialog) && /gotoPage\(this\.page\s*\+\s*1\)/.test(dialog) && /gotoPage\(this\.pageCount\s*-\s*1\)/.test(dialog));

// ── B. prefab 行模板（首次实例化 4 行，切页只填数据） ──
check("行池从 prefab 的 MailBody.rowPrefab 实例化固定 4 份", /instantiate\(view\.rowPrefab\)/.test(dialog) && /for \(let i = 0; i < PAGE_SIZE; i\+\+\)/.test(dialog) && /this\.rows\.push\(row\)/.test(dialog));
check("createRows 只在 mountPrefab 调一次", /this\.createRows\(\)/.test(dialog) && (dialog.match(/this\.createRows\(\)/g) || []).length === 1);
check("fillRow 只填动态文本 / 切按钮可用性，不建节点", /private fillRow\(row: Node, mail: MailView, busy: boolean\)/.test(dialog) && /title\.string\s*=\s*mail\.title/.test(dialog));
check("已领取态切换按钮文字并禁用置灰",
  /actionLabel\.string\s*=\s*claimed\s*\?\s*texts\.actionClaimed\s*:\s*texts\.actionClaim/.test(dialog) &&
  /action\.interactable\s*=\s*!claimed\s*&&\s*!busy/.test(dialog));
check("渲染路径不再 clearChildren 全量重建", !/clearChildren/.test(dialog));
check("切页只切 active + fillRow，不 destroy / 不 instantiate 行", /active\(row,\s*Boolean\(mail\)\);[\s\S]*?this\.fillRow\(row, mail/.test(renderPage) && !/destroy\(\)/.test(renderPage) && !/instantiate/.test(renderPage));
check("四种空态按状态切 active（不写文案）", /showEmptyTip/.test(dialog) && /emptyTips/.test(dialog));

// ── C. 事件不串页 ──
const wireRows = body("private wireRows()");
check("行 / 领取 / 删除只在行池上绑一次", /__wired/.test(wireRows) && /slot\.__mailRow/.test(wireRows));
check("领取回调现取行上邮件与忙碌态", /const mail = slot\.__mailRow;[\s\S]*?slot\.__mailBusy[\s\S]*?this\.onClaim\(mail\.id\)/.test(wireRows));
check("删除回调现取行上邮件与可删态", /this\.onRemove\(mail,\s*Boolean\(slot\.__removable\)\)/.test(wireRows));

// ── D. 缓存复用 ──
check("整窗复用开关打开（BaseDialog 关闭只隐藏不销毁）", /protected retainDialogOnClose = true/.test(dialog));
const onCloseBody = dialog.slice(dialog.indexOf("protected onClose()"), dialog.indexOf("isOpen(): boolean"));
check("onClose 退订 Store", /this\.unsubscribe\(\)/.test(onCloseBody));
check("onClose 收掉删除确认框（子弹窗不随隐藏消失）", /this\.closeRemoveConfirm\(\)/.test(onCloseBody));
check("open 走 openStaticRoot（根即整窗 + reopen 复用只重订阅）", /this\.openStaticRoot\(\(\) => this\.build\(\), \(\) => this\.onReopen\(\)\)/.test(dialog));
check("reopen 只回第一页 + 重拉，不 instantiate 整窗", /private onReopen\(\) \{[\s\S]*?this\.page = 0;[\s\S]*?this\.bindStore\(\)/.test(dialog) && !/instantiate/.test(dialog.slice(dialog.indexOf("private onReopen()"), dialog.indexOf("private bindStore()"))));

// ── E. 静态文案不回流到 TS / configs ──
for (const field of ["pagerFirst", "pagerPrev", "pagerNext", "pagerLast", "pageNumber", "pageTotal"]) {
  check(`翻页条引用 ${field} 从 prefab Body 读`, new RegExp(`view\\.${field}`).test(dialog));
}
check("页码只写两个数字", /pageNumber\.string\s*=\s*`\$\{this\.page \+ 1\}`/.test(dialog) && /pageTotal\.string\s*=\s*`\$\{this\.pageCount\}`/.test(dialog));
["首\s*页", "上一页", "下一页", "末\s*页", "正在取邮件", "收件箱是空的", "一键领取", "消息中心", "全部", "系统", "已领取"].forEach((zh) => {
  check(`组件代码里不写死静态中文 ${zh}`, !new RegExp(zh).test(codeLines));
});
check("mail.ts 不再持有静态文案键", !/title:|summary:|channelAll:|emptyList:|firstPage:|pageIndicator:/.test(mailConfig));
check("mail.ts 仍按 getText 提供动态文案", /import\s*\{\s*getText\s*\}\s*from\s*"\.\/texts"/.test(mailConfig));
check("mail.ts 通过 getText 提供领取按钮两态文案",
  /actionClaim:\s*getText\("mail_action_claim"\)/.test(mailConfig) &&
  /actionClaimed:\s*getText\("mail_action_claimed"\)/.test(mailConfig));
check("mail.ts 无中文字面量", !/:\s*"[^"]*[\u4e00-\u9fff]/.test(mailConfig));

// ── F. 根即整窗 / @property 全传递 ──
const mailBody = read("assets/ui/features/social/MailBody.ts");
const mailRow = read("assets/ui/features/social/MailRow.ts");
check("整窗行为挂根（bindRootCloseButton + openStaticRoot）", /bindRootCloseButton\(view\.closeButton!, node\)/.test(dialog));
check("MailDialog / MailBody / MailRow 零按名查节点", !/getChildByName/.test(dialog + mailBody + mailRow));
check("MailDialog 不套旧空宿主 / 内嵌壳", !/createStaticDialogHost|mountShellBody/.test(dialog));
check("行内动态件全从 MailRow @property 读", ["titleLabel", "descLabel", "metaKindLabel", "metaTimeLabel", "actionLabel", "actionButton", "removeButton"].every((f) => new RegExp(`rowView\\.${f}`).test(dialog)));

// ── G. 一键领取当前页 + 领取后自动删除 CheckRow ──
const store = read("assets/ui/core/MailStore.ts");
const onClaimAll = body("private async onClaimAll()");
const onClaim = body("private async onClaim(id: string)");
check("一键领取恒可点击（不按待领数置灰）", /view\.claimAll\?\.setInteractable\(true\)/.test(dialog) && !/setInteractable\(unclaimed\s*>\s*0\)/.test(dialog));
check("一键领取只取当前页切片", /private visiblePageRows\(\)[\s\S]*?visible\.slice\(start,\s*start\s*\+\s*PAGE_SIZE\)/.test(dialog) && /this\.visiblePageRows\(\)\.filter\(\(mail\) => !mail\.claimed\)\.map\(\(mail\) => mail\.id\)/.test(onClaimAll));
check("一键领取按当前页 id 逐封领取（不走服务端全量 claim-all）", /MailStore\.claimAll\(ids,\s*this\.isAutoDeleteChecked\(\)\)/.test(onClaimAll) && !/GameMailApi\.claimAll\(\{\}\)/.test(store));
check("MailBody 声明自动删除 CheckRow @property", /autoDeleteToggleNode:\s*Node\s*\|\s*null/.test(mailBody) && /get autoDeleteToggle\(\):\s*CheckRow\s*\|\s*null/.test(mailBody));
check("勾选态现取 CheckRow.isChecked()", /private isAutoDeleteChecked\(\):\s*boolean[\s\S]*?autoDeleteToggle\?\.isChecked\(\)/.test(dialog));
check("手动领取勾选后直接删除", /const autoDelete = this\.isAutoDeleteChecked\(\)/.test(onClaim) && /if \(autoDelete\) \{\s*const removed = await MailStore\.remove\(id\)/.test(onClaim));
check("自动删除走逐封领取+删除，每封独立且同步角色一次", /for \(const id of ids\)/.test(store) && /GameMailApi\.claim\(id\)/.test(store) && /if \(autoDelete\)/.test(store) && /GameMailApi\.remove\(id\)/.test(store) && /syncRoleAfterClaim\(\)/.test(store));

if (failures === 0) {
  console.log("[mail-pagination] PASS");
} else {
  console.error(`[mail-pagination] FAIL (${failures})`);
  process.exitCode = 1;
}
