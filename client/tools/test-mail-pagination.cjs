#!/usr/bin/env node
/**
 * 消息中心分页 + 行池 + 缓存复用守点（#2214 治「打开卡顿很久」）
 *
 * 背景：邮件行原来每次 render 都 clearChildren 后按全量邮件 createRow（一封约 8 节点），
 * 邮件一多节点爆炸。改成与背包 / 商城同款做法：一次建满 pageSize 行骨架，翻页 / 切频道
 * 只 fillRow 填数据；关闭只隐藏缓存整窗，重开不重建。
 *
 * 本守点只检验**逻辑结构**（铁律：测试不读 prefab / scene 的 JSON，不锁 UI 几何 / 文案数值）：
 * A. 分页：pageSize、renderPage 的 slice + 夹范围、切频道后夹回合法页；
 * B. 行池：ensureRowPool 只建满一次（守卫条件）、fillRow 填数据、渲染路径不再 clearChildren(content) 全量重建；
 * C. 事件不串页：行 / 领取 / 删除闭包按行上现取的 __mailRow / __mailBusy 判，不带旧 id 闭包；
 * D. 缓存复用：close 只 active=false 且退订、open 复用分支不再 instantiate 整窗；
 * E. 翻页条五件 + 文案唯一来源在 configs/texts.ts（mail.ts 只按字段 getText 引用，组件不写死中文）。
 *
 * 用法：node client/tools/test-mail-pagination.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const dialog = read("assets/ui/components/dialogs/MailDialog.ts");
const mailConfig = read("assets/configs/mail.ts");
const textsConfig = read("assets/configs/texts.ts");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

// 取方法体（到下一个同级 private/public 方法或 region 注释）的切片工具
function methodBody(src, sig) {
  const at = src.indexOf(sig);
  if (at < 0) return "";
  return src.slice(at, at + 2600);
}

// ── A. 分页 ──
check("每页行数 pageSize=4", /pageSize:\s*4/.test(dialog));
const renderPage = methodBody(dialog, "private renderPage(");
check("renderPage 存在", !!renderPage);
check("pageCount 按可见条数向上取整（至少 1 页）", /this\.pageCount\s*=\s*Math\.max\(1,\s*Math\.ceil\(visible\.length\s*\/\s*size\)\)/.test(renderPage));
check("页码夹进 [0, pageCount-1]", /this\.page\s*=\s*Math\.min\(Math\.max\(this\.page,\s*0\),\s*this\.pageCount\s*-\s*1\)/.test(renderPage));
check("当前页按 start/size 切片（只取一页）", /const start\s*=\s*this\.page\s*\*\s*size;[\s\S]*?visible\.slice\(start,\s*start\s*\+\s*size\)/.test(renderPage));
check("翻页闭包读当前 page/pageCount（不缓存旧值）", /gotoPage\(this\.page\s*-\s*1\)/.test(dialog) && /gotoPage\(this\.page\s*\+\s*1\)/.test(dialog) && /gotoPage\(this\.pageCount\s*-\s*1\)/.test(dialog));

// ── B. 行池（只建一次，切页不重建） ──
const ensure = methodBody(dialog, "private ensureRowPool(");
const guard = /if \(this\.rowHost && isValid\(this\.rowHost\) && this\.rows\.length === layout\.pagination\.pageSize\) return;/.test(ensure);
check("ensureRowPool 有「已建满则直接返回」守卫（只建一次）", guard);
check("行池建满 pageSize 行骨架", /for \(let i = 0; i < layout\.pagination\.pageSize; i\+\+\)[\s\S]*?this\.createRow\(\)[\s\S]*?this\.rows\.push\(row\)/.test(ensure));
check("fillRow 存在且只写数据 / 重绘 Graphics（不建节点）", /private fillRow\(row: Node, mail: MailView, busy: boolean\)/.test(dialog) && /title\.string\s*=\s*mail\.title/.test(dialog));
check("render 路径不再对内容容器 clearChildren 全量重建", !/clearChildren\(content\)/.test(renderPage) && !/clearChildren\(this\.rowHost/.test(dialog));
check("切页只切 active + fillRow，不 destroy / 不 createRow", /row\.active\s*=\s*Boolean\(mail\);[\s\S]*?this\.fillRow\(row, mail/.test(renderPage) && !/destroy\(\)/.test(renderPage) && !/createRow\(/.test(renderPage));
check("静态预览样例在运行时隐藏（编辑器仍可见）", /hideStaticPreview\(content\)/.test(dialog));

// ── C. 事件不串页 ──
const createAction = methodBody(dialog, "private createAction()");
const createRemove = methodBody(dialog, "private createRemove()");
const createRow = methodBody(dialog, "private createRow()");
check("行点击按现取的 __mailRow 判已读，不带 id 闭包", /__mailRow/.test(createRow) && !/createRow\(row:/.test(dialog));
check("领取回调现取行上邮件与忙碌态", /row\.__mailBusy[\s\S]*?row\.__mailRow[\s\S]*?this\.onClaim\(row\.__mailRow\.id\)/.test(createAction));
check("删除回调现取行上邮件与可删态", /this\.onRemove\(row\.__mailRow,\s*Boolean\(row\.__removable\)\)/.test(createRemove));

// ── D. 缓存复用 ──
check("close 只隐藏不销毁", /close\(\) \{[\s\S]*?this\.dialog\.active\s*=\s*false/.test(dialog));
const closeBody = dialog.slice(dialog.indexOf("close() {"), dialog.indexOf("isOpen(): boolean"));
check("close 里没有 destroy 整窗", !/this\.dialog\.destroy\(\)/.test(closeBody));
check("close 退订 Store", /this\.unsubscribe\(\)/.test(closeBody));
check("close 收掉删除确认框（子弹窗不随隐藏消失）", /this\.closeRemoveConfirm\(\)/.test(closeBody));
check("open 有复用分支（节点有效时只重挂 + 刷新）", /if \(this\.dialog && isValid\(this\.dialog\)\) \{[\s\S]*?this\.dialog\.active\s*=\s*true[\s\S]*?this\.bindStore\(\)/.test(dialog));
check("复用分支不 instantiate 整窗（createDialog 只在全量路径）", !/createDialog/.test(dialog.slice(dialog.indexOf("if (this.dialog && isValid(this.dialog)) {"), dialog.indexOf("// 首次："))));

// ── E. 翻页条 + 文案唯一来源 ──
["firstPageButton", "prevPageButton", "nextPageButton", "lastPageButton", "pageIndicator"].forEach((f) => {
  check(`翻页条引用 ${f} 存在`, new RegExp(`private ${f}: Node \\| null = null`).test(dialog));
});
check("翻页条五件在 buildPager 里建", /private buildPager\(/.test(dialog) && /createPageButton/.test(dialog));
check("页码用 configs 文案模板（运行时填 page/total）", /texts\.pageIndicator\.split\("\{page\}"\)/.test(dialog) && /split\("\{total\}"\)/.test(dialog));
// 文案唯一真相在 configs/texts.ts，mail.ts 只按字段 getText 引用（#配置样式可视化）
["firstPage", "prevPage", "nextPage", "lastPage", "pageIndicator"].forEach((k) => {
  check(`mail.ts 字段 ${k} 走 getText 引用`, new RegExp(`${k}:\\s*getText\\("mail_`).test(mailConfig));
});
[
  ["mail_first_page", "首 页"],
  ["mail_prev_page", "上一页"],
  ["mail_next_page", "下一页"],
  ["mail_last_page", "末 页"],
  ["mail_page_indicator", "第 {page} / {total} 页"],
].forEach(([key, zh]) => {
  check(`文案 ${key} 定义在 configs/texts.ts`, new RegExp(`${key}:\\s*"${zh.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).test(textsConfig));
});
check("mail.ts 不自带中文文案值", !/:\s*"[^"]*[\u4e00-\u9fff]/.test(mailConfig));
check("mail.ts 从 texts.ts 引入 getText", /import\s*\{\s*getText\s*\}\s*from\s*"\.\/texts"/.test(mailConfig));
const codeLines = dialog.split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
check("组件代码里不写死翻页中文", !/首\s*页|上一页|下一页|末\s*页/.test(codeLines));

if (failures === 0) {
  console.log("[mail-pagination] PASS");
} else {
  console.error(`[mail-pagination] FAIL (${failures})`);
  process.exitCode = 1;
}
