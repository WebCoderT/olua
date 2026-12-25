/**
 * 管理端通用组件收敛守点（tools/test-item-count-list.ts）
 *
 * 同一类东西只留一个来源：
 * - 「物品 id × 数量」清单 → `ItemCountList`（礼包内容 / 建号邮件附件 / 单发 / 群发共 4 处）；
 * - 邮件「标题 / 正文 / 元宝 / 经验 / 附件」→ `MailComposeFields`（3 处）；
 * - 表格行内小按钮 → `Button size="xs"`；多行文本 → `TextArea`；
 * - 筛选条 → `FilterBar`；只读权限提示 → `readOnlyHint`。
 *
 * 跑法：`node --experimental-strip-types tools/test-item-count-list.ts`
 * （由 `make admin-test` 自动带上）
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const list = (rel: string) => fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true });

let passed = 0;
function ok(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

const shared = read("admin/src/components/entity/ItemCountList.tsx");
const compose = read("admin/src/components/MailComposeFields.tsx");
const ui = read("admin/src/components/ui.tsx");
const giftPage = read("admin/src/pages/GiftPacksPage.tsx");
const welcomePage = read("admin/src/pages/RoleCreateMailPage.tsx");
const sendPage = read("admin/src/pages/MailSendPage.tsx");
const broadcastPage = read("admin/src/pages/MailBroadcastPage.tsx");

console.log("ItemCountList 共享来源");

ok("礼包管理页引用共享清单组件", () => {
  assert.match(giftPage, /import\s*\{\s*ItemCountList\s*\}\s*from\s*"\.\.\/components\/entity\/ItemCountList"/);
  assert.match(giftPage, /<ItemCountList\b/);
});

ok("邮件公共表单引用同一份共享清单组件", () => {
  assert.match(compose, /import\s*\{\s*ItemCountList\s*\}\s*from\s*"\.\/entity\/ItemCountList"/);
  assert.match(compose, /<ItemCountList\b/);
});

ok("三个邮件页面都引用 MailComposeFields 且不再自带清单交互", () => {
  for (const page of [welcomePage, sendPage, broadcastPage]) {
    assert.match(page, /import\s*\{[^}]*\bMailComposeFields\b[^}]*\}\s*from\s*"\.\.\/components\/MailComposeFields"/);
    assert.match(page, /<MailComposeFields\b/);
    assert.doesNotMatch(page, /EntityPickButton|onPickMany|batchCount|setItemCount|setItemWeight|removeItem|<EntityPicker\b/);
  }
});

ok("三页都复用 emptyMailCompose / mailNumeric / mailAttachmentsOf", () => {
  for (const page of [welcomePage, sendPage, broadcastPage]) {
    assert.match(page, /emptyMailCompose/);
    assert.match(page, /mailNumeric/);
    assert.match(page, /mailAttachmentsOf/);
  }
});

console.log("ItemCountList 交互与边界");

ok("单选追加 / 批量添加 / 换 / 移除都齐全", () => {
  assert.match(shared, /\+ 添加物品/);
  assert.match(shared, /批量添加/);
  assert.match(shared, /multiple=\{pickBatch\}/);
  assert.match(shared, /onSelect=\{onPick\}/);
  assert.match(shared, /onSelectMany=\{onPickMany\}/);
  assert.match(shared, />\s*换\s*</);
  assert.match(shared, />\s*移除\s*</);
});

ok("随机模式权重列可开关，只读态走纯文本不渲染控件", () => {
  assert.match(shared, /showWeight\s*\?/);
  assert.match(shared, /disabled\s*\?\s*\(\s*<span className="text-xs text-ink-3">×\{item\.count\}<\/span>/);
  assert.match(shared, /disabled\s*\?\s*null\s*:\s*\(\s*<div className="flex flex-wrap items-center gap-2">/);
});

ok("条目上限与数量上限由调用方传入且按服务端口径钳制", () => {
  assert.match(shared, /GIFT_ITEM_COUNT_MAX = 9999/);
  assert.match(shared, /maxItems\s*=\s*60/);
  assert.match(shared, /Math\.min\(GIFT_ITEM_COUNT_MAX, Math\.max\(1, Math\.floor\(count\) \|\| 1\)\)/);
  assert.match(shared, /items\.length < maxItems/);
  assert.match(shared, /slice\(0, Math\.max\(0, maxItems - items\.length\)\)/);
});

ok("礼包 60 条 / 邮件附件 20 条按各自服务端 DTO 传入，附件无权重列", () => {
  assert.match(giftPage, /maxItems=\{60\}/);
  assert.match(compose, /maxItems=\{20\}/);
  assert.doesNotMatch(compose, /showWeight/);
});

console.log("通用控件视觉收敛");

ok("Button 内置 xs 档，页面不再手写表格小按钮样式", () => {
  assert.match(ui, /xs:\s*"px-2\.5 py-1 text-xs"/);
  for (const dir of ["admin/src/pages", "admin/src/components"]) {
    for (const entry of list(dir)) {
      if (!entry.name.endsWith(".tsx")) continue;
      const src = read(`${dir}/${entry.name}`);
      assert.doesNotMatch(src, /<Button\b[^>]*className="[^"]*px-2\.5 py-1 text-xs/, dir + "/" + entry.name);
    }
  }
});

ok("TextArea 是唯一 textarea 实现，页面不再各拼样式", () => {
  assert.match(ui, /export function TextArea/);
  assert.match(ui, /focus:border-gold/);
  for (const dir of ["admin/src/pages", "admin/src/components"]) {
    for (const entry of list(dir)) {
      if (!entry.name.endsWith(".tsx")) continue;
      const src = read(`${dir}/${entry.name}`);
      if (entry.name === "ui.tsx") continue;
      assert.doesNotMatch(src, /<textarea\b/, dir + "/" + entry.name);
    }
  }
});

ok("筛选条统一走 FilterBar，不再手写 Card + 查询/重置按钮", () => {
  for (const entry of list("admin/src/pages")) {
    if (!entry.name.endsWith(".tsx")) continue;
    const src = read(`admin/src/pages/${entry.name}`);
    assert.doesNotMatch(src, /<Card>\s*<div className="flex flex-wrap items-end gap-2">[\s\S]*?<Button onClick=\{submitSearch\}>/, entry.name);
  }
});

ok("只读权限提示统一走 readOnlyHint，不再各页抄文案", () => {
  for (const entry of list("admin/src/pages")) {
    if (!entry.name.endsWith(".tsx")) continue;
    const src = read(`admin/src/pages/${entry.name}`);
    assert.doesNotMatch(src, /当前角色没有「[^」]*」权限，[^」"]*只读/, entry.name);
  }
});

console.log(`\n共享组件守点：${passed} 项通过`);
