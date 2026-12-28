/**
 * NPC 点击功能选择弹窗（#1976）的单测
 *
 * 跑法：`node --experimental-strip-types tools/test-npc-feature-picker.ts`（`make admin-test` 会带上）
 *
 * 用户口径：管理端 NPC 新建 / 编辑里「点击功能」原来是纯文字 `<select>`，25 个功能挤在
 * 一个下拉里没法检索。改成「点按钮 → 弹窗 → 搜名称 → 点一项回填」。这里盯的是
 * **不会报错、只会悄悄错**的几处：
 *
 * 1. **对照表与选择器必须共用同一份 META**：#1507 对照表的「动作名 / 界面 / 说明」三列
 *    与弹窗每行显示的是同一份常量 —— 两份定义迟早漂移（改了说明弹窗还显示旧的）。
 * 2. **检索串覆盖 key / 动作名 / 界面 / 说明**：运营记得的可能是「传送官」这种界面词，
 *    也可能是 autoRecycle 这种 key，漏任何一段就是「明明有却搜不到」。
 * 3. **选择器必须登记 pickerStack**：弹窗叠在编辑弹窗上，不登记就是「关选择器顺带把
 *    编辑弹窗关了」（改了一半的 NPC 内容全丢，与 IconField / EntityPicker 同一个坑）。
 * 4. **旧下拉彻底退场**：`<select>` 与按钮选择路径并行，改一处另一处悄悄失效。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

let passed = 0;

function check(condition: boolean, label: string, extra?: unknown): void {
  if (condition) {
    passed += 1;
    return;
  }
  console.error(`FAIL：${label}${extra === undefined ? "" : `（实际：${JSON.stringify(extra)}）`}`);
  process.exit(1);
}

/** 读仓库里的源文件（源码守点用；路径相对仓库根，与其它 tools/test-*.ts 同口径） */
function read(relative: string): string {
  const file = path.join(process.cwd(), relative);
  assert.ok(fs.existsSync(file), `源文件不存在：${relative}`);
  return fs.readFileSync(file, "utf8");
}

//#region 一、共享组件：META、检索、pickerStack

const pickerSource = read("admin/src/components/NpcFeaturePicker.tsx");

check(pickerSource.includes("export const NPC_FEATURE_META"), "功能 META 清单由选择器文件唯一持有（对照表与弹窗共用）");
check(pickerSource.includes("export function NpcFeaturePicker"), "有选择弹窗组件（检索 + 点选）");
check(pickerSource.includes("export function NpcFeaturePickField"), "有当前值字段组件（按钮点开弹窗）");
check(pickerSource.includes("usePickerStackEntry(true)"), "选择弹窗登记 pickerStack（编辑弹窗的 Esc 放行靠它）");

/** 检索串的函数体：key / 动作名 / 界面 / 说明 / 分组必须全量进搜索串 */
function bodyOf(source: string, marker: string): string {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `找不到锚点：${marker}`);
  const byParen = source.indexOf(") {", start);
  const byArrow = source.indexOf("=> {", start);
  const open = [byParen, byArrow].filter((index) => index >= 0).sort((a, b) => a - b)[0];
  assert.ok(open !== undefined, `锚点后面没有函数体：${marker}`);
  let depth = 0;
  for (let index = open + 2; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.ok(false, `锚点函数体没有闭合：${marker}`);
}

const filterBody = bodyOf(pickerSource, "export function filterNpcFeatures");
for (const field of ["key", "meta.label", "meta.screen", "meta.note", "meta.group"]) {
  check(filterBody.includes(field), `检索串覆盖 ${field}（漏了就是「明明有却搜不到」）`);
}
check(filterBody.includes("toLowerCase()"), "检索大小写不敏感（autoRecycle 与 autorecycle 都要能搜到）");
check(filterBody.includes("meta.group !== group"), "分组 chips 过滤生效（25 个功能靠分组缩小范围）");

/** 弹窗行必须带「动作名 + key + 界面 + 说明」：只显示动作名就是又一个背编号的下拉 */
const pickerBody = bodyOf(pickerSource, "export function NpcFeaturePicker");
check(pickerBody.includes("meta.label") && pickerBody.includes("meta.screen") && pickerBody.includes("meta.note"), "弹窗行显示动作名 + 界面 + 说明（对照表三列同源）");
check(pickerBody.includes('key || "（空串）"'), "空串（默认对话）在弹窗里照实标注，不装作没值");
check(pickerBody.includes("autoFocus"), "打开弹窗搜索框自动聚焦（开箱即搜）");

//#endregion

//#region 二、NPC 页：旧下拉退场，新建 / 编辑都走弹窗

const npcsPage = read("admin/src/pages/NpcsPage.tsx");

// 点击功能本身只走弹窗；原生 <Select> 只留给「打开副本」的关联副本 id（另一个字段，不是第二套功能入口）
check(!/<Select\b[^>]*value=\{\s*(form|draft)\.feature\b/.test(npcsPage),
  "点击功能不保留原生下拉（两套选择路径并行 = 改一处另一处悄悄失效）");
check(npcsPage.includes('form.feature === "openDungeon"') && npcsPage.includes('draft.feature === "openDungeon"'),
  "选「打开副本」时新建与编辑都显示关联副本字段");
check(!npcsPage.includes("NPC_FEATURE_META: Record"), "META 不再在页面里定义第二份（与弹窗漂移 = 说明对不上）");

const featureFieldCount = npcsPage.split("<NpcFeaturePickField").length - 1;
check(featureFieldCount === 2, "新建与编辑两处都走选择字段", featureFieldCount);

check(npcsPage.includes("from \"../components/NpcFeaturePicker\""), "对照表数据从共享文件引入（单一来源）");

/** 编辑 / 新建弹窗的 Esc 放行：选择器开着时不能连带关编辑弹窗 */
check(npcsPage.includes("if (!anyPickerOpen()) closeEdit()"), "编辑弹窗 onClose 有 anyPickerOpen 放行");
check(npcsPage.includes("if (!anyPickerOpen()) setCreating(false)"), "新建弹窗 onClose 有 anyPickerOpen 放行");

//#endregion

//#region 三、对照表弹窗仍在（只读入口不因选择器上线而丢）

check(npcsPage.includes("NPC 点击功能对照表"), "「点击功能对照表」只读弹窗保留（运营查「这个值点开什么」的入口）");
check(npcsPage.includes("NPC_FEATURE_GROUPS.map"), "对照表按分组渲染（顺序 = NPC_FEATURE_GROUPS）");

//#endregion

console.log(`PASS test-npc-feature-picker.ts（${passed} checks）`);
