/**
 * 技能 / 状态配置的增删（#1696）单测
 *
 * 跑法：`node --experimental-strip-types tools/test-config-crud.ts`（`make admin-test` 会带上）
 *
 * 用户口径：「技能配置和状态配置都需要可添加可删除」，三个待定点是
 * ① 角色技能也开（1000–8999）② 状态 id 按归属分段（角色 2000–8999 / 怪物 9000–9999）
 * ③ 被引用时拒删并点名。
 *
 * 这一份盯的是**不会报错、只会悄悄错**的四处：
 *
 * 1. **段位规则只有一份**：服务端 DTO 的 `@Matches`、service 的归属校验、管理端的即时提示
 *    都读 `common/constants/config-id`。任何一处另写字面量，都会漂成「表单放行、接口 400」。
 * 2. **归属与段位必须对齐**：只看 `dto.owner` 不看 id 段，能造出「客户端按角色技能显示、
 *    服务端 AI 从不释放」的行 —— 全程没有任何报错。
 * 3. **删除闸不能整段消失**：放开角色技能删除时最容易顺手把「被怪物挂载引用」也删掉；
 *    状态侧则是「被技能 `status_id` 引用」—— 少了它，引用方会挂一个查不到的状态。
 * 4. **管理端两个页面都要有入口**：只加接口不加按钮等于没做；反过来只加按钮不加接口
 *    则是点一次报一次错。
 *
 * 源码断言按**方法体 / 组件切片**做（不是整文件正则）：同一个文件里别处的注释会提到旧口径，
 * 拿整文件当判据会得到「注释里写了历史就被判红」的假 FAIL。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  SKILL_ID_PATTERN,
  STATUS_ID_PATTERN,
  idRuleText,
  ownerOfConfigId,
} from "../server/src/common/constants/config-id.ts";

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
  // 统一行尾（#2177）：SkillsPage 等是 CRLF，切片终点的 "\n/**" 会匹配 0 次导致误红。
  return fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
}

/** 切出一段（含起点、不含终点）—— 组件 / 页面区块用，不依赖大括号配对 */
function sliceBetween(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `找不到起点：${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.ok(to > from, `找不到终点：${end}`);
  return source.slice(from, to);
}

/**
 * 切出一段方法 / 函数的函数体（按大括号配对）
 *
 * `braceIndex` 用来跳过返回值里的大括号（`remove(id): { changes: number }`）。
 */
function bodyOf(source: string, marker: string, braceIndex = 0): string {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `找不到锚点：${marker}`);
  let open = -1;
  for (let seen = 0, cursor = start; seen <= braceIndex; seen += 1) {
    open = source.indexOf("{", cursor);
    assert.ok(open >= 0, `锚点后面没有第 ${braceIndex + 1} 个 '{'：${marker}`);
    cursor = open + 1;
  }
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, index + 1);
    }
  }
  throw new Error(`函数体没有闭合：${marker}`);
}

//#region 一、段位规则（纯函数）

console.log("段位规则：角色 / 怪物两段，边界含首尾");

check(ownerOfConfigId("1000", "skill") === "role", "技能 1000（普攻占位）落在角色段");
check(ownerOfConfigId("1012", "skill") === "role", "技能 1012 落在角色段");
check(ownerOfConfigId("8999", "skill") === "role", "技能 8999 是角色段的上界");
check(ownerOfConfigId("9000", "skill") === "monster", "技能 9000 是怪物段的下界");
check(ownerOfConfigId("9999", "skill") === "monster", "技能 9999 是怪物段的上界");
check(ownerOfConfigId("0999", "skill") === null, "三位数不是合法技能 id");
check(ownerOfConfigId("10000", "skill") === null, "五位数不是合法技能 id");
check(ownerOfConfigId("10a0", "skill") === null, "带字母不是合法技能 id");
check(ownerOfConfigId("", "skill") === null, "空串不是合法技能 id");

check(ownerOfConfigId("1999", "status") === null, "状态段从 2000 起，1999 不合法（1xxx 留给技能）");
check(ownerOfConfigId("2000", "status") === "role", "状态 2000 是角色段的下界");
check(ownerOfConfigId("2001", "status") === "role", "状态 2001 落在角色段");
check(ownerOfConfigId("8999", "status") === "role", "状态 8999 是角色段的上界");
check(ownerOfConfigId("9001", "status") === "monster", "状态 9001 落在怪物段");
check(ownerOfConfigId("9999", "status") === "monster", "状态 9999 是怪物段的上界");

check(SKILL_ID_PATTERN.test("1012") && SKILL_ID_PATTERN.test("9012"), "技能整段正则同时接受两段");
check(!SKILL_ID_PATTERN.test("0999"), "技能整段正则拒绝三位数");
check(STATUS_ID_PATTERN.test("2003") && STATUS_ID_PATTERN.test("9003"), "状态整段正则同时接受两段");
check(!STATUS_ID_PATTERN.test("1000"), "状态整段正则拒绝技能段（1000）");

check(idRuleText("skill").includes("1000~8999") && idRuleText("skill").includes("9000~9999"), "技能 id 提示写明两段");
check(idRuleText("status").includes("2000~8999") && idRuleText("status").includes("9000~9999"), "状态 id 提示写明两段");

//#endregion

//#region 二、DTO：段位校验读同一份常量

console.log("\nDTO：id 校验直引 config-id，旧版「只许 9xxx」不许回潮");

const skillDto = read("server/src/modules/game-config/dto/skill.dto.ts");
check(
  skillDto.includes("@Matches(SKILL_ID_PATTERN"),
  "CreateSkillDto 的 id 校验用 SKILL_ID_PATTERN（不是另写的字面量）",
);
check(skillDto.includes('idRuleText("skill")'), "技能 id 的 400 文案用 idRuleText 生成");
check(!skillDto.includes("/^9\\d{3}$/"), "旧的「只许 9000~9999」字面量已删（放开角色技能后不许回潮）");

const statusDto = read("server/src/modules/game-config/dto/status.dto.ts");
check(statusDto.includes("@Matches(STATUS_ID_PATTERN"), "CreateStatusDto 的 id 校验用 STATUS_ID_PATTERN");
check(statusDto.includes('idRuleText("status")'), "状态 id 的 400 文案用 idRuleText 生成");
check(statusDto.includes("export class CreateStatusDto extends UpdateStatusDto"), "CreateStatusDto 复用编辑字段（只多 id / owner）");
check(statusDto.includes("owner?: string;"), "CreateStatusDto 带 owner（缺省按 id 段推断）");
check(
  !/不提供创建 \/ 删除/.test(bodyOf(statusDto, "export class UpdateStatusDto", 0)),
  "UpdateStatusDto 的注释不再写「不提供创建 / 删除」",
);

//#endregion

//#region 三、service：归属按段位推断，删除各留一道闸

console.log("\nservice：归属跟 id 段走，删除闸各留一道");

const service = read("server/src/modules/game-config/game-config.service.ts");
const createSkill = bodyOf(service, "createSkill(dto: CreateSkillDto): SkillDto {");
check(createSkill.includes('ownerOfConfigId(dto.id, "skill")'), "createSkill 按 id 段推断归属");
check(createSkill.includes("?? segmentOwner"), "createSkill 的归属缺省值来自 id 段（不是写死 monster）");
check(createSkill.includes("owner !== segmentOwner"), "归属与段位不一致直接拒");
check(!createSkill.includes("只支持创建怪物技能"), "旧版「只支持怪物技能」的拒绝已删");
check(createSkill.includes("skillsRepo.insert(row)"), "createSkill 仍然插行");
check(createSkill.includes("touchRuntime()"), "createSkill 建完要重装运行期配置（否则要等重启）");

const deleteSkill = bodyOf(service, "deleteSkill(id: string): { deleted: boolean } {", 1);
check(!deleteSkill.includes('row.owner !== "monster"'), "deleteSkill 不再拦角色技能");
check(deleteSkill.includes("countBySkill(id)"), "deleteSkill 仍拦「被怪物挂载引用」");
check(deleteSkill.includes("skillsRepo.remove(id)"), "deleteSkill 真的删行");

const createStatus = bodyOf(service, "createStatus(dto: CreateStatusDto): StatusDto {");
check(createStatus.includes('ownerOfConfigId(dto.id, "status")'), "createStatus 按 id 段推断归属");
check(createStatus.includes("?? segmentOwner"), "createStatus 的归属缺省值来自 id 段");
check(createStatus.includes("owner !== segmentOwner"), "状态归属与段位不一致直接拒");
check(createStatus.includes("statusesRepo.findByKey(dto.id)"), "createStatus 先查重");
check(createStatus.includes("statusesRepo.insert(row)"), "createStatus 插行");
check(createStatus.includes("touchRuntime()"), "createStatus 建完要重装运行期配置");
check(createStatus.includes("duration: dto.duration ?? 10"), "建行默认持续 10 秒");
check(createStatus.includes('source: dto.source ?? "skill"'), "建行默认来源 skill");
// #1713：分类 / 层数 / 周期整块下线，建行与 DTO 都不该再出现
check(!/^\s*kind\?: string;/m.test(statusDto), "状态 DTO 不再暴露 kind");
check(!/^\s*maxStacks\?: number;/m.test(statusDto), "状态 DTO 不再暴露 maxStacks");
check(!/^\s*tickMs\?: number;/m.test(statusDto), "状态 DTO 不再暴露 tickMs");
check(!/^\s*tickEffect\?:/m.test(statusDto), "状态 DTO 不再暴露 tickEffect");
check(!/^\s*combat\?:/m.test(statusDto), "状态 DTO 不再暴露 combat（格挡 / 攻防倍率整块下线）");
check(!createStatus.includes("max_stacks:"), "建行不再写 max_stacks");
check(!createStatus.includes("tick_ms:"), "建行不再写 tick_ms");
check(!createStatus.includes("combat:"), "建行不再写 combat");
check(createStatus.includes("this.statusEffectIdValue(dto.effectId ?? 0)"), "建行时 effectId 也走「查得到才收」");

const updateStatus = bodyOf(service, "updateStatus(id: string, dto: UpdateStatusDto): StatusDto {");
check(!updateStatus.includes("combat"), "改状态也不再写 combat");

const deleteStatus = bodyOf(service, "deleteStatus(id: string): { deleted: boolean } {", 1);
check(deleteStatus.includes("listByStatusId(id)"), "deleteStatus 查「被哪些技能引用」");
check(deleteStatus.includes("仍被"), "拒删文案说明「仍被引用」");
check(deleteStatus.includes("names"), "拒删文案点名具体技能（只说数量运营还得自己找）");
check(deleteStatus.includes("statusesRepo.remove(id)"), "deleteStatus 真的删行");
check(deleteStatus.indexOf("listByStatusId") < deleteStatus.indexOf("statusesRepo.remove"), "先查引用再删（顺序写反 = 闸形同虚设）");

//#endregion

//#region 四、仓储与控制器：新路由齐备

console.log("\n仓储 / 控制器：insert / remove / 两个新路由");

const statusRepo = read("server/src/database/repositories/status.repository.ts");
const insertStatus = bodyOf(statusRepo, "insert(row: StatusRow): void {");
check(insertStatus.includes("INSERT INTO statuses"), "StatusRepository.insert 是普通 INSERT（撞 id 要炸，不静默吞）");
check(!insertStatus.includes("OR IGNORE"), "insert 不是 seed 的 OR IGNORE（否则重复 id 会静默成功）");
const removeStatusSql = bodyOf(statusRepo, "remove(id: string): { changes: number } {", 1);
check(removeStatusSql.includes("DELETE FROM statuses WHERE id = ?"), "StatusRepository.remove 按 id 删");
check(!/不能增删/.test(statusRepo), "仓储注释不再写「不能增删」");

const skillRepo = read("server/src/database/repositories/skill.repository.ts");
check(skillRepo.includes("listByStatusId(statusId: string): SkillRow[]"), "SkillRepository 提供 listByStatusId（删状态的引用闸）");
check(skillRepo.includes("WHERE status_id = ?"), "引用查询按 status_id 过滤");

const statusController = read("server/src/modules/game-config/admin-status.controller.ts");
check(statusController.includes("@Post()"), "状态控制器有 POST");
check(statusController.includes('operationId: "adminStatus.create"'), "新增状态的 operationId");
check(statusController.includes('@Delete(":id")'), "状态控制器有 DELETE");
check(statusController.includes('operationId: "adminStatus.remove"'), "删除状态的 operationId");
check(statusController.includes("gameConfigService.createStatus(dto)"), "POST 调到 createStatus");
check(statusController.includes("gameConfigService.deleteStatus(id)"), "DELETE 调到 deleteStatus");

const skillController = read("server/src/modules/game-config/admin-skill.controller.ts");
check(!skillController.includes("只支持怪物技能"), "技能控制器不再写「只支持怪物技能」");
check(skillController.includes('operationId: "adminSkill.create"'), "新增技能的 operationId 保留");
check(skillController.includes('operationId: "adminSkill.remove"'), "删除技能的 operationId 保留");

//#endregion

//#region 五、管理端：两个页面都有入口，且读同一份规则

console.log("\n管理端：技能页 / 状态页都有新增与删除入口");

const skillsPage = read("admin/src/pages/SkillsPage.tsx");
const skillCreateDialog = sliceBetween(skillsPage, "function SkillCreateDialog(", "\n/**\n * 技能配置管理");
check(skillCreateDialog.includes("owner:"), "新建技能弹窗有「归属」");
check(skillCreateDialog.includes("occupation:"), "新建技能弹窗有「职业归属」（角色技能靠它进技能栏）");
check(skillCreateDialog.includes('ownerOfConfigId(form.id.trim(), "skill")'), "新建技能按 id 段校验归属");
check(skillsPage.includes('import { idRuleText, ownerOfConfigId } from'), "技能页直引服务端段位规则（不另写一份）");
check(skillsPage.includes("新增技能"), "工具栏按钮叫「新增技能」（不再是「新增怪物技能」）");
check(!skillsPage.includes("{item.owner === \"monster\" ? ("), "行内删除不再只给怪物技能");
check(skillsPage.includes("onClick={() => void removeSkill(item)}"), "行内删除按钮仍在");
check(skillsPage.includes("角色技能也能删"), "删除确认里说明角色技能也能删");
check(!/角色技能只可编辑/.test(skillsPage), "页面说明不再写「角色技能只可编辑」");

const statusesPage = read("admin/src/pages/StatusesPage.tsx");
const statusCreateDialog = sliceBetween(statusesPage, "function StatusCreateDialog(", "function StatusEditDialog({");
check(statusCreateDialog.includes('ownerOfConfigId(form.id.trim(), "status")'), "新建状态按 id 段校验归属");
check(statusCreateDialog.includes("statusesApi.create") || statusesPage.includes("statusesApi.create"), "状态页调用新增接口");
check(statusesPage.includes('import { idRuleText, ownerOfConfigId } from'), "状态页直引服务端段位规则");
check(statusesPage.includes("新增状态"), "工具栏有「新增状态」");
check(statusesPage.includes("statusesApi.remove"), "行内删除调用删除接口");
check(statusesPage.includes("onClick={() => void removeStatus(item)}"), "行内删除按钮存在");
check(!/只可编辑、不可新增 \/ 删除/.test(statusesPage), "页面说明不再写「只可编辑、不可新增 / 删除」");
check(statusesPage.includes("<StatusCreateDialog"), "新建弹窗挂到了页面上（只写组件不挂 = 点不开）");

//#endregion

console.log(`\n✓ ${passed} 项通过`);
