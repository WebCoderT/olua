/**
 * 技能自动释放的「客户端右键开关 + 服务端边框配置」全链路守点（2026-12-26）
 *
 * 跑法：`node --experimental-strip-types --disable-warning=ExperimentalWarning tools/test-skill-auto-border.ts`
 * （`make admin-test` 自动包含 `tools/test-*.ts`）
 *
 * 盯的口径：
 * 1. 服务端 `skills.auto_border_key` 列：建表 + 启动补列 + SkillRow + 仓储列清单 +
 *    runtime cache + SkillDto / UpdateSkillDto（`border-<编号>` 或空串）+ service 读写；
 * 2. 管理端技能编辑弹窗：可引用边框清单挑自动释放边框，`canAuto=false` 时禁用 / 提交压空串；
 * 3. 客户端双闸：服务端 `canAuto` + 客户端右键偏好（`skill-auto-prefs` 按角色落本机）都允许
 *    才算可自动释放；`SkillManager.autoSkillEntries` / `tryCast` 都走这道闸；
 * 4. 快捷栏：左键释放、右键切换（`rightPressing` 挡住引擎右键模拟的 TOUCH_END 施法），
 *    双允许时通过 `GoodSlotView.setBorderKey` 显示管理端配的边框；
 * 5. 悬停详情弹窗：`resetGoodDetailHover` 必须把复用窗节点收起，不能只清状态留下窗口；
 * 6. `config-sync.sql` 的 `skills` 表带 `auto_border_key` 列。
 *
 * 改守点必反证：`audit` 的每个关键判据都对变异文本返回问题。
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

function read(relative: string): string {
  const file = path.join(process.cwd(), relative);
  assert.ok(fs.existsSync(file), `源文件不存在：${relative}`);
  return fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
}

const stripComments = (source: string): string =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

interface Sources {
  database: string;
  rows: string;
  repository: string;
  cache: string;
  dto: string;
  service: string;
  adminPage: string;
  clientTypes: string;
  clientConfig: string;
  clientAutoCast: string;
  clientPrefs: string;
  skillManager: string;
  shortcutSlot: string;
  goodSlot: string;
  dialogBuilder: string;
  configSyncSql: string;
}

const sources: Sources = {
  database: stripComments(read("server/src/database/database.service.ts")),
  rows: stripComments(read("server/src/database/rows.ts")),
  repository: stripComments(read("server/src/database/repositories/skill.repository.ts")),
  cache: stripComments(read("server/src/common/runtime-config-cache.ts")),
  dto: stripComments(read("server/src/modules/game-config/dto/skill.dto.ts")),
  service: stripComments(read("server/src/modules/game-config/game-config.service.ts")),
  adminPage: stripComments(read("admin/src/pages/SkillsPage.tsx")),
  clientTypes: stripComments(read("client/assets/types/skill.ts")),
  clientConfig: stripComments(read("client/assets/configs/game-config.ts")),
  clientAutoCast: stripComments(read("client/assets/ui/core/storage/skill-auto-cast.ts")),
  clientPrefs: stripComments(read("client/assets/ui/core/storage/skill-auto-prefs.ts")),
  skillManager: stripComments(read("client/assets/ui/core/SkillManager.ts")),
  shortcutSlot: stripComments(read("client/assets/ui/components/hud/ShortcutKeySlot.ts")),
  goodSlot: stripComments(read("client/assets/ui/components/common/GoodSlotView.ts")),
  dialogBuilder: stripComments(read("client/assets/ui/helpers/parts/dialog-builder.ts")),
  configSyncSql: read("server/data/config-sync.sql"),
};

function audit(s: Sources): string[] {
  const problems: string[] = [];

  // 一、服务端落库与快照
  if (!/auto_border_key\s+TEXT\s+NOT\s+NULL\s+DEFAULT\s+''/.test(s.database)) problems.push("建表缺 auto_border_key 列");
  if (!/ensureColumn\("skills", "auto_border_key", "TEXT NOT NULL DEFAULT ''"\)/.test(s.database)) problems.push("启动补列缺 auto_border_key");
  if (!/auto_border_key: string;/.test(s.rows)) problems.push("SkillRow 缺 auto_border_key");
  if (!/\["auto_border_key", \(row\) => row\.auto_border_key\]/.test(s.repository)) problems.push("仓储列清单漏登记 auto_border_key");
  if (!/autoBorderKey: row\.auto_border_key \?\? ""/.test(s.cache)) problems.push("runtime cache 未下发 autoBorderKey");
  if (!/dto\.autoBorderKey = row\.auto_border_key \?\? ""/.test(s.dto)) problems.push("SkillDto.from 未回填 autoBorderKey");
  if (!/autoBorderEffect: \{ x: number; y: number; scale: number \} \| null;/.test(s.dto)) problems.push("SkillDto 缺 autoBorderEffect");
  if (!/\/\^\(\|border-\\d\+\)\$\//.test(s.dto)) problems.push("UpdateSkillDto 未校验 autoBorderKey 形状");
  if (!/next\.auto_border_key = dto\.autoBorderKey\.trim\(\)/.test(s.service)) problems.push("updateSkill 未落 auto_border_key");
  if (!/auto_border_key: \(dto\.autoBorderKey \?\? ""\)\.trim\(\)/.test(s.service)) problems.push("createSkill 未写 auto_border_key");
  if (!/auto_border_key/.test(s.configSyncSql)) problems.push("config-sync.sql 的 skills 表缺 auto_border_key 列");

  // 二、管理端
  if (!/autoBorderKey: item\.autoBorderKey \?\? ""/.test(s.adminPage)) problems.push("管理端表单回填缺 autoBorderKey");
  if (!/autoBorderKey: form\.canAuto && !isPlaceSkill \? form\.autoBorderKey\.trim\(\) : ""/.test(s.adminPage)) problems.push("管理端提交未按 canAuto / 区域技能压空 autoBorderKey");
  if (!/disabled=\{!form\.canAuto \|\| isPlaceSkill\}/.test(s.adminPage)) problems.push("管理端 canAuto=false / 区域技能时边框选择器未禁用");
  if (!/checked=\{locked \? true : isPlaceSkill \? false : form\.canAuto\}/.test(s.adminPage)) problems.push("管理端区域技能「可被自动战斗释放」未勾死为关");
  if (!/appearanceOptions\("border", borderItems\)/.test(s.adminPage)) problems.push("管理端未接边框清单选择器");

  // 三、客户端双闸与偏好
  if (!/autoBorderKey\?: string;/.test(s.clientTypes)) problems.push("SkillConfig 缺 autoBorderKey");
  if (!/\^border-\\d\+\$\/\.test\(row\.autoBorderKey\.trim\(\)\)/.test(s.clientConfig)) problems.push("快照清洗缺 autoBorderKey 形状校验");
  if (!/export function isSkillAutoAllowed/.test(s.clientAutoCast) || !/if \(!config\?\.canAuto\) return false/.test(s.clientAutoCast)) {
    problems.push("客户端双闸未先判服务端 canAuto");
  }
  if (!/if \(config\.isBasicAttack === true\) return true;/.test(s.clientAutoCast)) {
    problems.push("基础攻击未恒为自动释放");
  }
  if (!/export function toggleSkillAuto/.test(s.clientAutoCast) || !/if \(!config\.canAuto\)/.test(s.clientAutoCast)) {
    problems.push("右键切换未在服务端不允许时拒绝");
  }
  if (!/config\.targetType === SkillTargetType\.PLACE/.test(s.clientAutoCast)) {
    problems.push("区域技能未禁止自动释放（恒跟随鼠标位置释放）");
  }
  if (!/if \(config\.isBasicAttack === true\) \{[\s\S]*?return true;/.test(s.clientAutoCast)) {
    problems.push("基础攻击右键未锁死为恒开");
  }
  if (!/autoBorderPickOf/.test(s.clientAutoCast) || !/isSkillAutoAllowed\(skillId\)/.test(s.clientAutoCast)) {
    problems.push("边框口径未走双闸");
  }
  if (!/autoBorderEffect\?: unknown;/.test(s.clientConfig) || !/parseAppearanceEffect\(row\.autoBorderEffect/.test(s.clientConfig)) {
    problems.push("客户端快照未承接边框清单效果");
  }
  if (!/sys\.localStorage\.setItem\(`\$\{KEY_PREFIX\}:\$\{roleId\}`/.test(s.clientPrefs)) {
    problems.push("客户端自动释放偏好未按角色落本机");
  }
  if (!/isSkillAutoAllowed\(skillId, role\.id\)/.test(s.skillManager)) problems.push("SkillManager 候选未走双闸");
  // 追击已选中的超距目标只做寻路接近，不再受 canAuto / 右键自动释放双闸限制（双闸只管挂机选怪）
  if (!/AutoBattle\.requestSkill\(skillId, target\)/.test(s.skillManager) || /isSkillAutoAllowed\(skillId\) && AutoBattle\.requestSkill/.test(s.skillManager)) {
    problems.push("追击已选目标未走 AutoBattle.requestSkill，或仍被自动释放双闸错误限制");
  }

  // 四、快捷栏交互与悬停详情关闭
  if (!/onSlotMouseDown/.test(s.shortcutSlot) || !/getPointerButton\(event\) !== "right"/.test(s.shortcutSlot)) {
    problems.push("快捷栏未接右键切换");
  }
  if (!/if \(this\.rightPressing\) return;/.test(s.shortcutSlot)) problems.push("右键模拟的 TOUCH_END 未挡住施法");
  if (!/refreshAutoBorder\(\)/.test(s.shortcutSlot) || !/goodSlot\.setBorderKey\(key, effect\)/.test(s.shortcutSlot)) {
    problems.push("右键切换后未刷快捷栏边框");
  }
  if (!/public setBorderKey\(key\?: string, effect\?: AppearanceEffect\)/.test(s.goodSlot)) problems.push("GoodSlotView 缺只刷边框入口");
  if (!/if \(hoverView && isValid\(hoverView\.node\)\) hoverView\.node\.active = false;/.test(s.dialogBuilder)) {
    problems.push("resetGoodDetailHover 未收起复用弹窗节点（点击后弹窗关不掉）");
  }

  return problems;
}

const problems = audit(sources);
check(problems.length === 0, "全链路接线", problems.join("；"));
console.log(`PASS：技能自动释放双闸 + 边框配置 + 悬停弹窗关闭（${passed} 项）`);

//#region 反证：关键路径改坏必须判红

const mutations: Array<{ label: string; mutate: (s: Sources) => Sources; keyword: string }> = [
  {
    label: "建表删 auto_border_key",
    mutate: (s) => ({ ...s, database: s.database.replace(/auto_border_key\s+TEXT\s+NOT\s+NULL\s+DEFAULT\s+''/g, "") }),
    keyword: "建表",
  },
  {
    label: "仓储漏登记 auto_border_key",
    mutate: (s) => ({ ...s, repository: s.repository.replace(/\["auto_border_key",[^\n]*\n/g, "") }),
    keyword: "仓储",
  },
  {
    label: "管理端提交不按 canAuto 压空",
    mutate: (s) => ({ ...s, adminPage: s.adminPage.replace(/autoBorderKey: form\.canAuto && !isPlaceSkill \? form\.autoBorderKey\.trim\(\) : ""/g, "autoBorderKey: form.autoBorderKey") }),
    keyword: "管理端提交",
  },
  {
    label: "基础攻击不再恒为自动释放",
    mutate: (s) => ({ ...s, clientAutoCast: s.clientAutoCast.replace(/if \(config\.isBasicAttack === true\) return true;/g, "") }),
    keyword: "基础攻击",
  },
  {
    label: "客户端双闸去掉服务端 canAuto 判断",
    mutate: (s) => ({ ...s, clientAutoCast: s.clientAutoCast.replace(/if \(!config\?\.canAuto\) return false;/g, "") }),
    keyword: "客户端双闸",
  },
  {
    label: "快捷栏右键误触发施法",
    mutate: (s) => ({ ...s, shortcutSlot: s.shortcutSlot.replace(/if \(this\.rightPressing\) return;/g, "") }),
    keyword: "TOUCH_END",
  },
  {
    label: "resetGoodDetailHover 不收节点",
    mutate: (s) => ({ ...s, dialogBuilder: s.dialogBuilder.replace(/if \(hoverView && isValid\(hoverView\.node\)\) hoverView\.node\.active = false;/g, "") }),
    keyword: "resetGoodDetailHover",
  },
  {
    label: "config-sync.sql 删 auto_border_key",
    mutate: (s) => ({ ...s, configSyncSql: s.configSyncSql.replace(/auto_border_key/g, "") }),
    keyword: "config-sync.sql",
  },
];

for (const item of mutations) {
  const found = audit(item.mutate(sources));
  check(found.some((text) => text.includes(item.keyword)), `反向：${item.label} → 判红`, found);
  passed += 1;
}

console.log(`PASS：反证 ${mutations.length} 项全部判红`);
