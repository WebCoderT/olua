/**
 * 贵族档「生效状态」可视化多选（#1968）的单测
 *
 * 跑法：`node --experimental-strip-types tools/test-noble-status-picker.ts`（`make admin-test` 会带上）
 *
 * 用户口径：#1964 把贵族档的自动称号 / 特效换成了可视化关联弹窗，但「生效状态」还是
 * 一排纯文字复选框 —— 状态长什么样看不见，状态一多也难找。生效状态是**多选**关联
 * （单档最多 20 个，服务端 `NOBLE_STATUS_IDS_MAX`），这里盯的是**不会报错、只会悄悄错**的几处：
 *
 * 1. **候选源必须筛 `owner=role`**：贵族档挂的是角色状态，把怪物状态（9000~9999）混进
 *    候选就是「配了但永远不生效」的隐形坑。
 * 2. **预览与游戏同源**：状态候选的动画取它**内嵌特效**（关联「特效管理」记录），
 *    与状态列表「特效」列同源 —— 弹窗里看到的循环就是挂到玩家身上播的那组；
 *    若哪天预览改成自己拼资源路径，两端就对不齐了。
 * 3. **上限与至少 1 个的约束不能松**：上限只在弹窗里拦（超了当场 toast），保存按钮的
 *    「至少 1 个」由提交校验拦 —— 任何一处被拆掉，运营就能配出一张废档。
 * 4. **旧复选框彻底退场**：`statusOptions` / `toggleStatus` / `<input type="checkbox">`
 *    留在任何一处都是两套并行的选择路径，改一处另一处悄悄失效。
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

//#region 一、通用组件：弹窗支持多选 + 有多选字段

const pickerSource = read("admin/src/components/entity/AssociationPicker.tsx");

check(pickerSource.includes("multiple?: boolean"), "AssociationPicker 有 multiple 开关（不传 = 单选，老调用不受影响）");
check(pickerSource.includes("onConfirm?: (picked: AssociationCandidate[]) => void"), "多选「确定」回传整批候选（预览不必再查一遍）");
check(pickerSource.includes("maxSelected?: number"), "多选有上限入参（超了当场拦，不悄悄吞）");
check(pickerSource.includes("toggleDraft"), "多选点候选是切换选中（不关闭弹窗）");
check(pickerSource.includes("AssociationMultiField"), "文件里导出多选字段组件");
check(pickerSource.includes('title="移除这条关联"'), "已选卡片可单独移除");

/** 切出一段函数 / 常量的函数体（按大括号配对；跳过参数解构的 `{}`，别把说明文字当成代码） */
function bodyOf(source: string, marker: string): string {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `找不到锚点：${marker}`);
  // 函数体的 `{` 紧跟在参数列表收尾（`) {` 或箭头 `=> {`）之后 —— 参数解构自己也带 `{}`，
  // 不能取第一个 `{`；两种收尾取更早出现的那个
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

const multiFieldBody = bodyOf(pickerSource, "export function AssociationMultiField");
check(multiFieldBody.includes("maxSelected={max}"), "多选字段把上限传给弹窗（上限只在弹窗里拦）");
check(multiFieldBody.includes("onChange(picked.map((candidate) => candidate.id)"), "「确定」回传 id 清单（顺序 = 勾选顺序）");
check(multiFieldBody.includes("border-warn/30 bg-warn/5"), "查不到的已保存 id 标黄（不装作没值）");

//#endregion

//#region 二、贵族页：生效状态走多选字段，候选源筛角色状态

const noblesPage = read("admin/src/pages/NoblesPage.tsx");

check(noblesPage.includes("<AssociationMultiField"), "生效状态走可视化多选字段（#1968）");
check(
  noblesPage.includes("values={form.statusIds}") && noblesPage.includes("max={STATUS_IDS_MAX}"),
  "多选字段吃 form.statusIds、上限对齐 STATUS_IDS_MAX",
);
check(noblesPage.includes("pickerTitle=\"选择生效状态\""), "多选弹窗有标题（贵族页自己的候选源，不走特效那套）");

/** 状态候选映射函数体：预览必须与游戏同源 */
const candidateBody = bodyOf(noblesPage, "function statusCandidateOf");
check(candidateBody.includes("row.effect"), "状态候选预览取内嵌特效（与状态列表「特效」列同源）");
check(candidateBody.includes("action: effect.action || \"\""), "特效动画带 action 分组（与客户端 loadFramesForEffect 同口径）");

const loaderBody = bodyOf(noblesPage, "const statusAssociationLoader");
check(loaderBody.includes('owner: "role"'), "状态候选源只出角色状态（怪物状态混进来 = 配了但永不生效）");

check(noblesPage.includes("statusCache") && noblesPage.includes("fetchAllRoleStatuses"), "已保存 id 的解析走模块级缓存（不逐个发请求）");

/** 上限对齐的注释锁（锁格式不锁数值：数值真相在服务端常量里） */
check(
  /const STATUS_IDS_MAX = \d+;/.test(noblesPage) && noblesPage.includes("NOBLE_STATUS_IDS_MAX"),
  "STATUS_IDS_MAX 注释里点名服务端 NOBLE_STATUS_IDS_MAX（两边一致别各自排）",
);

/** 至少 1 个的保存约束还在（服务端也要求 1 ~ N 个，前端先拦省一次 400） */
check(
  noblesPage.includes("form.statusIds.length === 0") && noblesPage.includes("submitInvalid"),
  "状态清单为空时保存按钮禁用（至少 1 个）",
);

//#endregion

//#region 三、旧复选框路径彻底退场

for (const legacy of ["statusOptions", "toggleStatus", "loadStatusOptions", "type=\"checkbox\""]) {
  check(!noblesPage.includes(legacy), `贵族页不再有 ${legacy}（两套选择路径并行 = 改一处另一处悄悄失效）`);
}

//#endregion

//#region 四、列表直显（#1970）：不点进编辑也能看全

// 用户口径：「将能显示的全部显示出来，不要点进编辑页面才能看到」——
// 生效状态列改「图标 + 名称」芯片，自动获得列称号 / 特效带动画预览（与编辑弹窗同源）
check(noblesPage.includes("<StatusChips"), "列表生效状态列走芯片组件（图标 + 名称）");
check(!noblesPage.includes("item.statusIds.join"), "列表不再裸拼状态 id（看不明白是什么）");

const chipsBody = bodyOf(noblesPage, "function StatusChips");
check(chipsBody.includes("loadRoleStatuses"), "芯片名称走模块级状态缓存（与编辑弹窗候选预览同源）");
check(chipsBody.includes("row ? label : `#${id}`"), "id 查不到照实显示 id（不装作没值）");
check(chipsBody.includes('zoomable={false}'), "芯片图标不放大查看（外层不是可点按钮，但缩放弹层会打断列表滚动）");

check(
  noblesPage.includes("<EntityImage") && noblesPage.includes("size={32}") && noblesPage.includes("lazy"),
  "自动获得列称号 / 特效带动画预览（32px，lazy 进视口才加载）",
);
// 「折扣 / 自动获得」挤一列看不清（#1970 用户反馈）→ 拆成三列，各配各的表头
check(
  noblesPage.includes("<th className={thClass}>商城折扣</th>")
    && noblesPage.includes("<th className={thClass}>自动称号</th>")
    && noblesPage.includes("<th className={thClass}>自动特效</th>"),
  "折扣 / 称号 / 特效拆成三列（挤在一格里看不清）",
);
check(!noblesPage.includes("折扣 / 自动获得"), "合并列头「折扣 / 自动获得」退场");
check(noblesPage.includes('action: item.effect.action || ""'), "特效预览带 action 分组（与客户端 loadFramesForEffect 同口径）");

//#endregion

console.log(`PASS test-noble-status-picker.ts（${passed} checks）`);
