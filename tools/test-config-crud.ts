/**
 * 技能 / 状态配置的增删（#1696）单测
 *
 * 跑法：`node --experimental-strip-types tools/test-config-crud.ts`（`make admin-test` 会带上）
 *
 * 用户口径：「技能配置和状态配置都需要可添加可删除」。2026-12 全库主键统一 UUID 后，
 * 行 id 一律由服务端分配 UUID（入参里的 id 被忽略）—— 旧版「四位数字按段位判归属」的
 * 手填号口径连同 `common/constants/config-id` 那份段位规则一起下线，归属只看 `owner`。
 *
 * 这一份盯的是**不会报错、只会悄悄错**的四处：
 *
 * 1. **id 只由服务端生成**：DTO 不再收 id；建行必须走 `newUuid()`，且同一份表单
 *    提交两次拿到两条不同记录（不是把客户端传的 id 原样入库）。
 * 2. **归属缺省 role**：`owner` 没传就落 role（旧口径缺省是 monster），
 *    漏了会让新技能进「怪物技能」清单 —— 客户端按角色技能渲染时直接看不到。
 * 3. **删除闸不能整段消失**：放开角色技能删除时最容易顺手把「被怪物挂载引用」也删掉；
 *    状态侧则是「被技能 `status_id` 引用」/「被贵族等级引用」—— 少了它，引用方会挂一个
 *    查不到的状态。
 * 4. **管理端两个页面都要有入口**：只加接口不加按钮等于没做；反过来只加按钮不加接口
 *    则是点一次报一次错。
 *
 * 源码断言按**方法体 / 组件切片**做（不是整文件正则）：同一个文件里别处的注释会提到旧口径，
 * 拿整文件当判据会得到「注释里写了历史就被判红」的假 FAIL。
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

//#region 一、DTO：不收客户端 id，段位规则已下线

console.log("\nDTO：id 由服务端分配 UUID，不再按段位手填");

const skillDto = read("server/src/modules/game-config/dto/skill.dto.ts");
check(skillDto.includes("export class CreateSkillDto extends UpdateSkillDto"), "CreateSkillDto 复用编辑字段（只多 owner）");
check(skillDto.includes("owner?: string;"), "CreateSkillDto 带 owner（缺省 role）");
check(!skillDto.includes("SKILL_ID_PATTERN"), "技能 DTO 不再用段位正则（id 改服务端 UUID）");
check(!skillDto.includes("idRuleText"), "技能 DTO 不再拼四位段位文案");
check(!skillDto.includes("/^9\\d{3}$/"), "旧的四位数字字面量（只许 9000~9999）已删（不许回潮）");

const statusDto = read("server/src/modules/game-config/dto/status.dto.ts");
check(statusDto.includes("export class CreateStatusDto extends UpdateStatusDto"), "CreateStatusDto 复用编辑字段（只多 owner）");
check(statusDto.includes("owner?: string;"), "CreateStatusDto 带 owner（缺省 role）");
check(!statusDto.includes("STATUS_ID_PATTERN"), "状态 DTO 不再用段位正则（id 改服务端 UUID）");
check(!statusDto.includes("idRuleText"), "状态 DTO 不再拼四位段位文案");
check(
  !/不提供创建 \/ 删除/.test(bodyOf(statusDto, "export class UpdateStatusDto", 0)),
  "UpdateStatusDto 的注释不再写「不提供创建 / 删除」",
);

//#endregion

//#region 二、service：id 服务端生成，归属缺省 role，删除各留一道闸

console.log("\nservice：id 服务端生成、归属缺省 role，删除闸各留一道");

const service = read("server/src/modules/game-config/game-config.service.ts");
const createSkill = bodyOf(service, "createSkill(dto: CreateSkillDto): SkillDto {");
check(createSkill.includes("const id = newUuid();"), "createSkill 的行 id 由服务端生成 UUID");
check(!createSkill.includes("dto.id"), "createSkill 不吃客户端传的 id（入参里没有 id）");
check(createSkill.includes('?? "role"'), "createSkill 的归属缺省是 role（不是写死 monster）");
check(!createSkill.includes("只支持创建怪物技能"), "旧版「只支持怪物技能」的拒绝已删");
check(createSkill.includes("skillsRepo.insert(row)"), "createSkill 仍然插行");
check(createSkill.includes("touchRuntime()"), "createSkill 建完要重装运行期配置（否则要等重启）");

const deleteSkill = bodyOf(service, "deleteSkill(id: string): { deleted: boolean } {", 1);
check(!deleteSkill.includes('row.owner !== "monster"'), "deleteSkill 不再拦角色技能");
check(deleteSkill.includes("countBySkill(id)"), "deleteSkill 仍拦「被怪物挂载引用」");
check(deleteSkill.includes("skillsRepo.remove(id)"), "deleteSkill 真的删行");

const createStatus = bodyOf(service, "createStatus(dto: CreateStatusDto): StatusDto {");
check(createStatus.includes("const id = newUuid();"), "createStatus 的行 id 由服务端生成 UUID");
check(!createStatus.includes("dto.id"), "createStatus 不吃客户端传的 id");
check(createStatus.includes('?? "role"'), "createStatus 的归属缺省是 role");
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
check(createStatus.includes('this.statusEffectIdValue(dto.effectId ?? "")'), "建行时 effectId 也走「查得到才收」（空串 = 不挂特效）");

const updateStatus = bodyOf(service, "updateStatus(id: string, dto: UpdateStatusDto): StatusDto {");
check(!updateStatus.includes("combat"), "改状态也不再写 combat");

const deleteStatus = bodyOf(service, "deleteStatus(id: string): { deleted: boolean } {", 1);
check(deleteStatus.includes("listByStatusId(id)"), "deleteStatus 查「被哪些技能引用」");
check(deleteStatus.includes("仍被"), "拒删文案说明「仍被引用」");
check(deleteStatus.includes("names"), "拒删文案点名具体技能（只说数量运营还得自己找）");
check(deleteStatus.includes("statusesRepo.remove(id)"), "deleteStatus 真的删行");
check(deleteStatus.indexOf("listByStatusId") < deleteStatus.indexOf("statusesRepo.remove"), "先查引用再删（顺序写反 = 闸形同虚设）");
check(deleteStatus.includes("findByStatusId(id)") && deleteStatus.includes("STATUS_IN_USE_BY_NOBLE"), "deleteStatus 还拦「被贵族等级引用」（删掉会静默少特权）");

//#endregion

//#region 三、仓储与控制器：新路由齐备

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

//#region 四、管理端：两个页面都有入口，且不再按段位判归属

console.log("\n管理端：技能页 / 状态页都有新增与删除入口");

const skillsPage = read("admin/src/pages/SkillsPage.tsx");
const skillCreateDialog = sliceBetween(skillsPage, "function SkillCreateDialog(", "\n/**\n * 技能配置管理");
check(skillCreateDialog.includes("owner:"), "新建技能弹窗有「归属」");
check(skillCreateDialog.includes("occupation:"), "新建技能弹窗有「职业归属」（角色技能靠它进技能栏）");
check(!skillsPage.includes("ownerOfConfigId"), "技能页不再按 id 段位判归属（id 由服务端分配 UUID）");
check(!skillsPage.includes("idRuleText"), "技能页不再展示四位段位提示");
check(skillsPage.includes("新增技能"), "工具栏按钮叫「新增技能」（不再是「新增怪物技能」）");
check(!skillsPage.includes('{item.owner === "monster" ? ('), "行内删除不再只给怪物技能");
check(skillsPage.includes("onClick={() => void removeSkill(item)}"), "行内删除按钮仍在");
check(skillsPage.includes("角色技能也能删"), "删除确认里说明角色技能也能删");
check(!/角色技能只可编辑/.test(skillsPage), "页面说明不再写「角色技能只可编辑」");

const statusesPage = read("admin/src/pages/StatusesPage.tsx");
const statusCreateDialog = sliceBetween(statusesPage, "function StatusCreateDialog(", "function StatusEditDialog({");
check(!statusCreateDialog.includes("ownerOfConfigId"), "新建状态不再按 id 段位判归属");
check(!statusesPage.includes("idRuleText"), "状态页不再展示四位段位提示");
check(statusCreateDialog.includes("statusesApi.create") || statusesPage.includes("statusesApi.create"), "状态页调用新增接口");
check(statusesPage.includes("新增状态"), "工具栏有「新增状态」");
check(statusesPage.includes("statusesApi.remove"), "行内删除调用删除接口");
check(statusesPage.includes("onClick={() => void removeStatus(item)}"), "行内删除按钮存在");
check(!/只可编辑、不可新增 \/ 删除/.test(statusesPage), "页面说明不再写「只可编辑、不可新增 / 删除」");
check(statusesPage.includes("<StatusCreateDialog"), "新建弹窗挂到了页面上（只写组件不挂 = 点不开）");

//#endregion

console.log(`\n✓ ${passed} 项通过`);
