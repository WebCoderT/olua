/**
 * 状态「身上特效 = 关联技能特效记录」（#1685）的单测
 *
 * 跑法：`node --experimental-strip-types tools/test-status-effect.ts`（`make ci-static` 会带上）
 *
 * 用户口径：「状态配置中，是关联特效，不是自成一派，关联的就是技能特效中的数据」。
 * 这一份盯的是**不会报错、只会悄悄错**的几处：
 *
 * 1. **建表 / 仓储 / DTO / 客户端四处必须同批换**：旧五列（`effect` + `effect_hold_last`
 *    + 三个挂点）留在任何一处都是「管理端看不见、游戏里还在按另一套播」—— 这是 #1670 /
 *    #1680 反复踩过的形态，所以每一处都用**列定义行**匹配（注释里提旧列名不算，否则守点假红）。
 * 2. **迁移的复用判据**：同一个 `effect/status/2004@0` 被三条状态共用是常态；判据写漏一项
 *    （比如只比资源）就会让「缩放不同的两个状态」被并成一条，其中一条的光大小悄悄变了。
 * 3. **旧五列不完整时宁可跳过**：搬一半比不搬更糟（一半状态有光、一半没有，还看不出来）。
 * 4. **状态侧不限类别**：`statusEffectIdValue` 里一旦出现类别比较，运营配「区域类」就会
 *    被 400 挡掉 —— 而状态根本不是一个「施法瞬间」，四类的语义在这里都不成立。
 * 5. **客户端按记录演**：`playMode` / `layer` / `offsets` / `scale` 全部读记录，三处
 *    （StatusManager / MonsterManager / configs）口径必须一致，否则角色与怪物的同一个
 *    状态长得不一样。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  parseEffectOffsets,
  serializeEffectOffsets,
  EFFECT_DIRECTION_COUNT,
} from "../server/src/common/constants/effect.ts";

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

/**
 * 切出一段方法 / 类的函数体（按大括号配对）
 *
 * 只看函数体的理由：同一个文件里别处的注释会提到旧列名（比如建表语句上方那段
 * 「#1685 之前这里是 effect + effect_hold_last…」），整文件正则会把说明文字当成代码。
 */
function bodyOf(source: string, marker: string, braceIndex = 0): string {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `找不到锚点：${marker}`);
  // 返回类型里也可能带大括号（`update(...): { changes: number }`），所以要能指定第几个 `{`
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
  assert.fail(`大括号不配对：${marker}`);
}

/** 一段 SQL / 文本里有没有「以某列名开头的列定义」（注释与字符串里提到不算） */
function definesColumn(block: string, column: string): boolean {
  return new RegExp(`^\\s*${column}\\s+(TEXT|INTEGER|REAL|BLOB)`, "m").test(block);
}

//#region 一、迁移依赖的常量口径（铺 8 方向的形状）

const offsetsZero = serializeEffectOffsets(
  Array.from({ length: EFFECT_DIRECTION_COUNT }, () => ({ x: 0, y: 0 })),
);
const roundTrip = parseEffectOffsets(offsetsZero);
check(roundTrip.length === EFFECT_DIRECTION_COUNT, `铺满 ${EFFECT_DIRECTION_COUNT} 个方向`, roundTrip.length);
check(
  roundTrip.every((offset) => offset.x === 0 && offset.y === 0),
  "旧口径（一组 x/y）铺满后每个方向同值",
  roundTrip,
);

const offsetsLegacy = parseEffectOffsets(
  serializeEffectOffsets(
    Array.from({ length: EFFECT_DIRECTION_COUNT }, () => ({ x: -8, y: 120.5 })),
  ),
);
check(
  offsetsLegacy.every((offset) => offset.x === -8 && offset.y === 120.5),
  "非 0 偏移也逐项搬过去（不是只搬第一项）",
  offsetsLegacy[0],
);

// 状态 → 特效记录的迁移（#1685）在 #1736 起不再写 category：那一列已从表上删掉，
// 迁移 INSERT 里若还带着它，老库升级时会直接 "no such column"（守点在 test-effect.ts）
//#endregion

//#region 二、建表：statuses 只有 effect_id，旧五列不许回来

const databaseSource = read("server/src/database/database.service.ts");
const createStatuses = databaseSource.slice(
  databaseSource.indexOf("CREATE TABLE IF NOT EXISTS statuses"),
  databaseSource.indexOf("CREATE TABLE IF NOT EXISTS", databaseSource.indexOf("CREATE TABLE IF NOT EXISTS statuses") + 10),
);
check(definesColumn(createStatuses, "effect_id"), "statuses 建表有 effect_id 列", createStatuses.slice(0, 80));
for (const legacy of ["effect", "effect_hold_last", "effect_offset_x", "effect_offset_y", "effect_scale"]) {
  check(!definesColumn(createStatuses, legacy), `statuses 建表不再定义旧列 ${legacy}`);
}

//#endregion

//#region 三、迁移：五列 → 记录 → 回填 effect_id → 删列

const migrateBody = bodyOf(databaseSource, "private migrateStatusEffects(): void");
check(
  migrateBody.includes('hasColumn("statuses", "effect")'),
  "幂等判据是「列是否存在」（删列之后整段 no-op）",
);
check(
  migrateBody.includes("legacyColumns") && migrateBody.includes("missing.length > 0"),
  "旧五列不完整时整段跳过（搬一半比不搬更糟）",
);
check(
  migrateBody.includes("WHERE effect <> '' AND (effect_id IS NULL OR effect_id = '' OR effect_id = 0)"),
  "只搬「旧值非空且还没关联记录」的行",
);
check(
  migrateBody.includes('row.effect_hold_last === 1 ? "hold_last" : "loop"'),
  "播放形态由 effect_hold_last 决定（1 → 停尾帧）",
);
check(
  migrateBody.includes("EFFECT_DIRECTION_COUNT") && migrateBody.includes("serializeEffectOffsets"),
  "旧口径的一组偏移铺满 8 个方向",
);
check(
  migrateBody.includes("const key = ") && migrateBody.includes("seen.get(key)"),
  "同配置的记录复用（不给同一个资源造两个 id）",
);
check(
  /const key = `\$\{row\.effect\}\|\$\{playMode\}\|\$\{offsets\}\|\$\{scale\}`/.test(migrateBody),
  "复用判据 = 资源 + 播放形态 + 偏移 + 缩放（少一项就会把配置不同的两条并掉）",
);
check(
  migrateBody.includes('"UPDATE statuses SET effect_id = ? WHERE id = ?"'),
  "回填 effect_id（不是留着旧列当第二套口径）",
);
check(migrateBody.includes("dropStatusEffectColumns()"), "迁移最后一步删列");

const dropBody = bodyOf(databaseSource, "private dropStatusEffectColumns(): void");
for (const legacy of ["effect_hold_last", "effect_offset_x", "effect_offset_y", "effect_scale", "effect"]) {
  check(dropBody.includes(`"${legacy}"`), `dropStatusEffectColumns 删掉了 ${legacy}`);
}

// 槽位下线那一段（#1670）要兼顾两种库形态：旧列还在 / 已经收口到 effect_id
const slotAwayBody = bodyOf(databaseSource, "private migrateEffectStatusSlotAway(): void");
check(
  slotAwayBody.includes('hasColumn("statuses", "effect")') && slotAwayBody.includes('hasColumn("statuses", "effect_id")'),
  "状态槽位下线同时支持「旧列还在」与「已收口」两种库（写死一路会在另一种库上静默失效）",
);
check(
  slotAwayBody.includes("SET effect_id = (") || slotAwayBody.includes("effect_id = ("),
  "已收口的库直接按记录 id 回填",
);

// 调用顺序：槽位回填必须在状态特效折叠之前（否则槽位补的那条会被折叠判据跳过）
const slotAwayAt = databaseSource.indexOf("this.migrateEffectStatusSlotAway();");
const statusEffectsAt = databaseSource.indexOf("this.migrateStatusEffects();");
check(slotAwayAt > 0 && statusEffectsAt > slotAwayAt, "先 migrateEffectStatusSlotAway 再 migrateStatusEffects", {
  slotAwayAt,
  statusEffectsAt,
});

//#endregion

//#region 四、仓储：列清单换成 effect_id（漏登记 = 接口 200 但库没变）

const repositorySource = read("server/src/database/repositories/status.repository.ts");
for (const [name, marker, braceIndex] of [
  ["seedRow", "seedRow(row: StatusRow): void", 0],
  // `update(...): { changes: number }` 的返回类型也带大括号 → 取第二个 `{`
  ["update", "update(row: StatusRow)", 1],
] as const) {
  const body = bodyOf(repositorySource, marker, braceIndex);
  check(body.includes("effect_id"), `${name} 的列清单里有 effect_id`);
  for (const legacy of ["effect_hold_last", "effect_offset_x", "effect_offset_y", "effect_scale"]) {
    check(!body.includes(legacy), `${name} 不再写旧列 ${legacy}`);
  }
  // UPDATE 的 SET 段与 WHERE 之间只有 id 一个参数：少了 effect_id 就不会报错，只是 quietly 不落库
  if (name === "update") {
    check(/effect_id\s*=\s*\?/.test(body), "update 的 SET 里有 effect_id = ?");
  }
}

//#endregion

//#region 五、引用计数：删特效前必须连状态一起查（否则状态的关联被删成野 id）

const effectRepoSource = read("server/src/database/repositories/effect.repository.ts");
const countRefsBody = bodyOf(effectRepoSource, "countReferences(id: string): number");
check(countRefsBody.includes("FROM statuses WHERE effect_id = ?"), "countReferences 把状态的引用也算上");
check(
  effectRepoSource.includes("referencingStatuses(id: string)"),
  "referencingStatuses 存在（拒删文案要点名「状态 9501 xxx」）",
);

//#endregion

//#region 六、服务层：不限类别 + 校验不改库

const serviceSource = read("server/src/modules/game-config/game-config.service.ts");
const effectIdValueBody = bodyOf(serviceSource, "private statusEffectIdValue(id: string): string");
check(effectIdValueBody.includes('if (!id) return "";'), "空串一律归空（空串 = 不挂特效）");
check(effectIdValueBody.includes("effectsRepo.findById"), "非空时必须查得到记录");
check(effectIdValueBody.includes("PARAM_INVALID"), "查不到 → 40000（不是静默写野 id）");
check(
  !/category/i.test(effectIdValueBody),
  "不校验类别（用户口径「不限类别，任意选」：状态不是施法瞬间，四类语义都不成立）",
  effectIdValueBody.match(/category/gi),
);

const updateStatusBody = bodyOf(serviceSource, "updateStatus(id: string, dto: UpdateStatusDto): StatusDto");
check(updateStatusBody.includes("next.effect_id = this.statusEffectIdValue(dto.effectId)"), "updateStatus 走校验函数再落库");
check(
  updateStatusBody.includes("StatusDto.from(this.requireStatus(id), this.effectsMap())"),
  "回执把记录展开（客户端不用再查一遍）",
);

const deleteEffectBody = bodyOf(serviceSource, "deleteEffect(id: string): EffectDeletedDto");
check(deleteEffectBody.includes("referencingStatuses"), "删特效前查引用它的状态");
check(deleteEffectBody.includes("BizException.conflict"), "被引用 → 409（不是 400：请求没错，是东西还在被用）");
check(deleteEffectBody.includes("状态 ${row.id}"), "拒删文案点名状态 id");

const listStatusesBody = bodyOf(serviceSource, "listStatuses(query: StatusQueryDto): PageResult<StatusDto>");
check(listStatusesBody.includes("effectsMap()"), "列表用同一张记录表展开（不是各查各的）");

//#endregion

//#region 七、DTO：effect 从字符串变成记录对象

const dtoSource = read("server/src/modules/game-config/dto/status.dto.ts");
const statusDtoBody = bodyOf(dtoSource, "export class StatusDto {");
check(statusDtoBody.includes("effectId: string"), "StatusDto 有 effectId");
check(
  statusDtoBody.includes("effect: EffectDto | null"),
  "StatusDto 的 effect 是记录对象（旧版是资源路径字符串 —— 类型变了就是客户端那半边要跟着改）",
);
check(
  statusDtoBody.includes("dto.effect = dto.effectId ? (effectsById?.get(dto.effectId) ?? null) : null"),
  "展开口径：id → 记录；查不到 / 没配 → null",
);
for (const legacy of ["effectHoldLast", "effectOffsetX", "effectOffsetY", "effectScale"]) {
  check(!statusDtoBody.includes(legacy), `StatusDto 不再有 ${legacy}`);
}

const updateDtoBody = bodyOf(dtoSource, "export class UpdateStatusDto {");
check(updateDtoBody.includes("effectId?: string"), "UpdateStatusDto 有 effectId");
check(updateDtoBody.includes("@IsString"), "effectId 必须是字符串（UUID / 空串）");
for (const legacy of ["effectHoldLast", "effectOffsetX", "effectOffsetY", "effectScale"]) {
  check(!updateDtoBody.includes(legacy), `UpdateStatusDto 不再收 ${legacy}（白名单外会被静默剔除，比报错更难发现）`);
}

//#endregion

//#region 八、管理端：状态页只留一个「关联特效」下拉，挂点工作台已删

const statusPage = read("admin/src/pages/StatusesPage.tsx");
check(statusPage.includes("effectId"), "状态页表单有 effectId");
check(statusPage.includes("StatusEffectField"), "状态页有「关联特效」字段组件");
// #1964：关联要走可视化选择（动画预览 + 服务端翻页弹窗），不再有纯文字下拉
check(statusPage.includes("<AssociationField"), "身上特效走可视化关联字段（AssociationField，#1964）");
check(/effectAssociationLoader/.test(statusPage) && /resolveEffectById/.test(statusPage), "身上特效共用特效候选源与当前值解析（#1964）");
check(
  statusPage.includes("effectId: form.effectId"),
  "提交时原样发字符串（effect_id 现在是 UUID 文本列）",
);
for (const legacy of ["effectHoldLast", "effectOffsetX", "effectOffsetY", "effectScale"]) {
  check(!statusPage.includes(legacy), `状态页不再有 ${legacy}`);
}
check(
  fs.existsSync(path.join(process.cwd(), "admin/src/components/EffectPlacementWorkbench.tsx")) === false,
  "挂点工作台已删（状态不再有自己的挂点）",
);
for (const page of ["StatusesPage.tsx", "SkillsPage.tsx", "EffectsPage.tsx"]) {
  const source = read(`admin/src/pages/${page}`);
  check(!source.includes("EffectPlacementWorkbench"), `${page} 不再引用挂点工作台`);
}

//#endregion

//#region 九、客户端：三处都按记录演（角色 / 怪物 / 快照转换）

const configSource = read("client/assets/configs/game-config.ts");
const statusRowToConfigBody = bodyOf(configSource, "function statusRowToConfig(row: StatusRow): StatusConfig");
check(statusRowToConfigBody.includes('effectId: String(row.effectId ?? "")'), "快照转换读 effectId");
check(statusRowToConfigBody.includes("toSkillEffect(row.effect)"), "快照转换用的是同一个 toSkillEffect（与技能伴随特效用同一套记录 → 演出配置的转换）");

// StatusManager 的特效装配已收敛到 StatusEffectLayer（#1978）：断言对象跟着搬
const statusLayer = read("client/assets/ui/core/StatusEffectLayer.ts");
check(
  statusLayer.includes('record.playMode === "loop" ? "loop" : "hold_last"'),
  "状态身上的光：loop 走循环，其余按停尾帧（once 在状态上等于「亮一下就没了」）",
);
check(statusLayer.includes('record.layer === "under"'), "层级读记录（under 走特效底层）");
check(
  statusLayer.includes("record.offsets[") || statusLayer.includes("applyOffset"),
  "挂点读记录的 8 方向偏移",
);
check(
  read("client/assets/ui/core/StatusManager.ts").includes("this.layer.apply(statusId, config.effect ?? null)"),
  "StatusManager 喂给共享层的还是状态行内嵌的那份记录（#1978 收敛后不换数据源）",
);
check(statusLayer.includes("setFacingProvider"), "朝向由外部注入（共享层不认识角色，#1978）");
check(!read("client/assets/ui/core/StatusManager.ts").includes("effectHoldLast"), "客户端不再读旧的单值字段");

const monsterManager = read("client/assets/ui/core/MonsterManager.ts");
check(monsterManager.includes("placeStatusEffect"), "怪物侧也有按记录摆位的方法");
check(monsterManager.includes("getDirectionIndex"), "怪物侧的偏移也按朝向取");

const statusTypes = read("client/assets/types/status.ts");
check(statusTypes.includes("effectId?: string"), "客户端 StatusConfig 有 effectId");
check(statusTypes.includes("effect?: SkillEffectConfig"), "客户端 StatusConfig 的 effect 是记录类型");
check(!statusTypes.includes("effectHoldLast"), "客户端类型里已没有 effectHoldLast");

//#endregion

console.log(`状态身上特效关联单测全绿（共 ${passed} 条断言）`);
