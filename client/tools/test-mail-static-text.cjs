#!/usr/bin/env node
/**
 * 邮件窗静态文案守点（2026-12-16）
 *
 * 用户口径：静态元素（文字、页签顺序、按钮文字、空态、翻页条）一律烘在 prefab，
 * TS 只写必须随数据变化的文字。本守点直接读 prefab 的静态值，反证「编辑器里改了才生效」。
 *
 * 用法：node client/tools/test-mail-static-text.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const pf = JSON.parse(read("assets/ui/prefabs/dialogs/MailDialog.prefab"));
const dialog = read("assets/ui/components/dialogs/MailDialog.ts");
const bodyTs = read("assets/ui/components/dialogs/MailBody.ts");
const mailTs = read("assets/configs/mail.ts");

let failures = 0;
const check = (name, ok) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}`);
};

/** prefab 里所有 TextLabel / ToneButton 烘死的文案值 */
const baked = new Set();
for (const o of pf) {
  if (!o) continue;
  if (o.__type__ === "CCPropertyOverrideInfo" && (o.propertyPath?.[0] === "_string" || o.propertyPath?.[0] === "text") && typeof o.value === "string") {
    baked.add(o.value);
  }
}

const STATIC_TEXTS = [
  "消息中心", "未读", "· 待领",
  "全部", "系统", "奖励", "社交", "战斗",
  "一键领取", "公 告",
  "领取", "已领取", "删除", "无附件",
  "正在取邮件…", "没取到，稍后再试", "这个频道还没有消息", "收件箱是空的",
  "首 页", "上一页", "下一页", "末 页", "第 ", " / ", " 页",
];
for (const text of STATIC_TEXTS) check(`prefab 烘死静态文案「${text}」`, baked.has(text));

// 页签顺序也在 prefab：TabStrip.keys 与五枚静态槽位一一对应
const tab = pf.find((o) => o && Array.isArray(o.keys) && Array.isArray(o.slots) && o.slots.length === 5);
check("TabStrip 组件存在且五枚静态页签在位", !!tab);
check("prefab 烘死页签顺序", JSON.stringify(tab?.keys) === JSON.stringify(["all", "system", "reward", "social", "combat"]));

// 行池 / 空态 / 翻页条必须是 prefab 实体，运行时不再生成
for (const name of ["mail_row_1", "mail_row_2", "mail_row_3", "mail_row_4", "mail_empty_loading", "mail_first_page_button", "mail_page_number"]) {
  check(`prefab 里有实体节点 ${name}`, pf.some((o) => o && o.__type__ === "cc.Node" && o._name === name));
}
check("Body 契约声明固定四行", /rows: Node\[\]/.test(bodyTs) && /this\.rows\.length === 4/.test(bodyTs));
check("Body 契约声明四种空态", /emptyTips: Node\[\]/.test(bodyTs) && /this\.emptyTips\.length === 4/.test(bodyTs));

// 反证：代码里不能再写这些静态字，也不能通过 configs 间接写
const code = dialog.split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
for (const text of ["消息中心", "未读 ", "一键领取", "正在取邮件", "首 页", "上一页", "下一页", "末 页"]) {
  check(`代码不写死「${text}」`, !code.includes(text));
}
check("不调用 TabStrip.setup 传文案 / 顺序", !/bar\.setup\(/.test(dialog));
check("不调用 ToneButton.setText 写按钮字", !/setText\(/.test(dialog));
check("mail.ts 不再导出 mailChannels", !/mailChannels/.test(mailTs));
check("mail.ts 只保留动态文案字段", (mailTs.match(/getText\("mail_/g) ?? []).length < 25);

if (failures === 0) {
  console.log("[mail-static-text] PASS");
} else {
  console.error(`[mail-static-text] FAIL (${failures})`);
  process.exitCode = 1;
}
