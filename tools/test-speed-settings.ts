/**
 * 动作速度 / 移动速度配置（#2391，`speed_settings`）服务端与三端接线单测
 *
 * 跑法：`node --experimental-strip-types --no-warnings tools/test-speed-settings.ts`
 * （`make admin-test` 自动包含 `tools/test-*.ts`）
 *
 * 盯的口径：
 * 1. 纯函数：`speedRateProblems` / `speedSettingsProblems` 合法 = 空数组；缺键 / 越界 / NaN /
 *    非对象逐项点名，不抛错；
 * 2. 常量：角色 11 键 / 怪物 5 键与客户端 `configs/speed.ts` 各自同序（缺一个动作就会静默退回 1 轮/秒）；
 *    中文名由服务端两份权威常量经快照下发，客户端不写死；
 * 3. 服务端落库链路：建表 / 仓储 / service（自检报错、整份校验 + 40000）/ 控制器
 *    （管理端受众、审计类型 speedSettings、operationId）/ 模块注册 / 配置表清单；
 * 4. 快照：DTO 字段 + `build()` 返回键 + 客户端 SNAPSHOT_SECTIONS（三方对读）；
 * 5. 退役：`runtime_params.auto_battle` 的 walkSpeed/runSpeed（DTO / 常量 / 推荐值 / 启动迁移删键）、
 *    角色存档 `speedRate`、互见帧 `sr`；
 * 6. 本地库导出的 `config-sync.sql` 带 `speed_settings` 行（含出厂角色 / 怪物倍率与走跑速度）。
 *
 * 改守点必须反证：`audit` 的每个结构判据都对变异文本返回问题。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  ACTION_SPEED_MAX,
  ACTION_SPEED_MIN,
  MONSTER_ACTION_LABELS,
  MONSTER_SPEED_RATE_ACTIONS,
  ROLE_ACTION_LABELS,
  ROLE_SPEED_RATE_ACTIONS,
  RUN_SPEED_MAX,
  RUN_SPEED_MIN,
  WALK_SPEED_MAX,
  WALK_SPEED_MIN,
  speedRateProblems,
  speedSettingsProblems,
} from "../server/src/common/constants/speed-settings.ts";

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

const ROLE_KEYS = ["stand", "walk", "run", "other", "attack_crit", "attack_normal", "attack_jump", "attack_remote", "crouch", "injured", "die"];
const MONSTER_KEYS = ["stand", "walk", "attack", "injured", "die"];

//#region 一、纯函数：校验器只报问题、不抛错，逐项点名

check(ROLE_SPEED_RATE_ACTIONS.length === 11, "角色动作键恰有 11 个", ROLE_SPEED_RATE_ACTIONS.length);
check(ROLE_SPEED_RATE_ACTIONS.join(",") === ROLE_KEYS.join(","), "角色动作键与 role-actions.ts 同序", [...ROLE_SPEED_RATE_ACTIONS]);
check(MONSTER_SPEED_RATE_ACTIONS.length === 5, "怪物动作键恰有 5 个", MONSTER_SPEED_RATE_ACTIONS.length);
check(MONSTER_SPEED_RATE_ACTIONS.join(",") === MONSTER_KEYS.join(","), "怪物动作键与 monster-actions.ts 同序", [...MONSTER_SPEED_RATE_ACTIONS]);
check(ROLE_ACTION_LABELS.attack_remote === "远程攻击" && ROLE_ACTION_LABELS.stand === "站立", "角色中文名取自 HTML 显示名");
check(MONSTER_ACTION_LABELS.stand === "待机" && MONSTER_ACTION_LABELS.attack === "攻击", "怪物中文名独立定义（与角色不同）");
check(ACTION_SPEED_MIN === 0.1 && ACTION_SPEED_MAX === 20, "动作速度上下限 = 0.1 / 20", [ACTION_SPEED_MIN, ACTION_SPEED_MAX]);
check(WALK_SPEED_MIN === 20 && WALK_SPEED_MAX === 400, "走路速度上下限 = 20 / 400", [WALK_SPEED_MIN, WALK_SPEED_MAX]);
check(RUN_SPEED_MIN === 20 && RUN_SPEED_MAX === 400, "跑步速度上下限 = 20 / 400", [RUN_SPEED_MIN, RUN_SPEED_MAX]);

function validRate(actions: readonly string[], value = 1): Record<string, number> {
  const rate: Record<string, number> = {};
  for (const action of actions) rate[action] = value;
  return rate;
}
const roleRate = (value = 1) => validRate(ROLE_KEYS, value);
const monsterRate = (value = 2) => validRate(MONSTER_KEYS, value);

function validSettings(): Record<string, unknown> {
  return { roleSpeedRate: roleRate(1), monsterSpeedRate: monsterRate(2), walkSpeed: 64, runSpeed: 128 };
}

check(speedRateProblems("角色动作速度", roleRate(), ROLE_SPEED_RATE_ACTIONS).length === 0, "合法角色动作表 → 无问题");
check(speedRateProblems("怪物默认动作速度", monsterRate(), MONSTER_SPEED_RATE_ACTIONS).length === 0, "合法怪物动作表 → 无问题");
check(speedSettingsProblems(validSettings()).length === 0, "合法整份配置 → 无问题");
check(speedSettingsProblems(null).length === 1, "null → 报「必须是对象」", speedSettingsProblems(null));
check(speedSettingsProblems([]).length === 1, "数组 → 报「必须是对象」", speedSettingsProblems([]));
check(speedSettingsProblems({}).length > 0, "空对象 → 缺键报问题");
check(
  speedSettingsProblems({ ...validSettings(), roleSpeedRate: { ...roleRate(), attack_normal: 0 } }).some((item) => item.includes("attack_normal")),
  "角色动作速度 0 → 点名 attack_normal（0.1 下限）",
);
check(
  speedSettingsProblems({ ...validSettings(), monsterSpeedRate: { ...monsterRate(), die: 99 } }).some((item) => item.includes("die")),
  "怪物动作速度 99 → 点名越上限",
);
check(
  speedSettingsProblems({ ...validSettings(), monsterSpeedRate: { ...monsterRate(), stand: Number.NaN } }).some((item) => item.includes("stand")),
  "怪物动作速度 NaN → 点名",
);
check(
  speedSettingsProblems({ ...validSettings(), walkSpeed: 10 }).some((item) => item.includes("走路速度")),
  "走路速度 10 → 低于下限 20",
);
check(
  speedSettingsProblems({ ...validSettings(), runSpeed: 401 }).some((item) => item.includes("跑步速度")),
  "跑步速度 401 → 高于上限 400",
);
check(
  speedSettingsProblems({ ...validSettings(), walkSpeed: "64" }).length === 0,
  "数字字符串可行（DTO whitelist 前会转数）",
);
{
  const { attack_normal, ...missing } = roleRate();
  void attack_normal;
  check(
    speedRateProblems("角色动作速度", missing, ROLE_SPEED_RATE_ACTIONS).some((item) => item.includes("attack_normal")),
    "缺一个动作键 → 点名缺的键（不许静默继承）",
  );
}
//#endregion

//#region 二、结构判据（可变异，供反证复用）

interface Sources {
  controller: string;
  service: string;
  repository: string;
  database: string;
  rows: string;
  module: string;
  gameConfigModule: string;
  configTables: string;
  auditTarget: string;
  snapshotDto: string;
  snapshotService: string;
  runtimeParams: string;
  runtimeRecommended: string;
  runtimeDto: string;
  initialRole: string;
  presence: string;
  protocol: string;
  clientSpeed: string;
  clientGameConfig: string;
  clientApply: string;
  clientRole: string;
  adminPage: string;
  adminApp: string;
  adminLayout: string;
  genApi: string;
  configSyncSql: string;
}

function audit(sources: Sources): string[] {
  const problems: string[] = [];
  const need = (label: string, ok: boolean) => {
    if (!ok) problems.push(label);
  };

  // —— 控制器：管理端受众 + 路由 + 两个操作 + 审计类型 ——
  // 只认代码行：注释里提「写操作带 @AuditTarget(...)」不算挂了装饰器
  const controllerCode = stripComments(sources.controller);
  need("控制器必须是管理端受众", /@ApiAudience\("admin"\)/.test(controllerCode));
  need("控制器路由必须是 admin/speed-settings", /@Controller\("admin\/speed-settings"\)/.test(controllerCode));
  need("控制器必须有 GET（adminSpeedSettings.get）", /@Get\(\)/.test(controllerCode) && /operationId: "adminSpeedSettings\.get"/.test(controllerCode));
  need("控制器必须有 PUT（adminSpeedSettings.update）", /@Put\(\)/.test(controllerCode) && /operationId: "adminSpeedSettings\.update"/.test(controllerCode));
  need("PUT 必须挂 @AuditTarget(\"speedSettings\")", /@AuditTarget\("speedSettings"\)/.test(controllerCode));
  need("控制器 PUT 必须收 UpdateSpeedSettingsDto", /update\(@Body\(\) dto: UpdateSpeedSettingsDto\)/.test(controllerCode));

  // —— 服务：启动自检报错（不静默补默认）+ 整份校验 40000 + 整行更新 ——
  const serviceCode = stripComments(sources.service);
  need("服务必须实现 OnApplicationBootstrap", /implements OnApplicationBootstrap/.test(serviceCode));
  need("启动自检缺行 / 坏值要点名 logger.error（不静默补默认）", /onApplicationBootstrap\(\): void/.test(serviceCode) && /this\.logger\.error\(/.test(serviceCode));
  need("update 必须用 speedSettingsProblems 整份校验", /speedSettingsProblems\(/.test(serviceCode));
  need("不合法必须抛 BizException(PARAM_INVALID)", /BizException\(BizCode\.PARAM_INVALID/.test(serviceCode));
  need("写入走仓储 update 单行（id: 1）", /id:\s*1/.test(serviceCode) && /repository\.update\(/.test(serviceCode));
  need("读写按 JSON 字符串落 TEXT 列", /JSON\.stringify/.test(serviceCode) && /role_speed_rate/.test(serviceCode) && /monster_speed_rate/.test(serviceCode));

  // —— 仓储：单行表 SQL ——
  need("仓储 seed 用 INSERT OR IGNORE（upsert 单行）", /INSERT OR IGNORE INTO speed_settings/.test(sources.repository));
  need("仓储 get 查 id = 1", /SELECT \* FROM speed_settings WHERE id = 1/.test(sources.repository));
  need("仓储 update 按 id = 1 整行更新", /UPDATE speed_settings SET[\s\S]*WHERE id = 1/.test(sources.repository));

  // —— 建表 + 启动迁移删旧键 ——
  need("建表：speed_settings 单行约束（CHECK id = 1）", /CREATE TABLE IF NOT EXISTS speed_settings/.test(sources.database) && /CHECK \(id = 1\)/.test(sources.database));
  for (const [column, type] of [
    ["role_speed_rate", "TEXT"],
    ["monster_speed_rate", "TEXT"],
    ["walk_speed", "INTEGER"],
    ["run_speed", "INTEGER"],
    ["updated_at", "INTEGER"],
  ] as const) {
    need(`建表带列 ${column}`, new RegExp(`${column}\\s+${type}`).test(stripComments(sources.database)));
  }
  need(
    "启动迁移删掉存量 auto_battle 的 walkSpeed / runSpeed 旧键",
    /for \(const retired of \["walkSpeed", "runSpeed"\]\)/.test(sources.database) && /delete parsed\[retired\]/.test(sources.database),
  );
  need("启动迁移不再补 walkSpeed = 64 / runSpeed = 128", !/parsed\.walkSpeed = 64/.test(sources.database) && !/parsed\.runSpeed = 128/.test(sources.database));

  // —— 行类型 / 模块装配 / 审计类型 / 配置表 ——
  need("rows.ts 有 SpeedSettingsRow 五列", /interface SpeedSettingsRow \{[\s\S]*?role_speed_rate: string;[\s\S]*?monster_speed_rate: string;[\s\S]*?walk_speed: number;[\s\S]*?run_speed: number;/.test(sources.rows));
  need(
    "database.module 装配并导出 SpeedSettingsRepository（providers + exports）",
    (sources.module.match(/SpeedSettingsRepository/g) || []).length >= 2,
  );
  need("game-config.module 注册控制器与服务", /AdminSpeedSettingsController/.test(sources.gameConfigModule) && /SpeedSettingsService/.test(sources.gameConfigModule));
  need("审计目标登记 speedSettings", /"speedSettings"/.test(sources.auditTarget));
  need("CONFIG_TABLES 登记 speed_settings", /"speed_settings"/.test(sources.configTables));

  // —— 快照：DTO + build() + 契约（三方对读） ——
  const snapshotDtoSource = stripComments(sources.snapshotDto);
  need("快照 DTO 声明 speedSettings 字段", /speedSettings!\s*:\s*SpeedSettingsDto;/.test(snapshotDtoSource));
  need("快照 DTO 挂 @Type(() => SpeedSettingsDto)", /@Type\(\(\) => SpeedSettingsDto\)[\s\S]*?speedSettings!: SpeedSettingsDto;/.test(snapshotDtoSource));
  need("snapshot() 的 build 返回 speedSettings: this.speedSettings.get()", /speedSettings: this\.speedSettings\.get\(\),/.test(sources.snapshotService));
  need("客户端 SNAPSHOT_SECTIONS 列了 speedSettings（object）", /\{ key: "speedSettings", label: "[^"]+", kind: "object" \}/.test(sources.clientGameConfig));
  need("客户端契约校验调 collectSpeedSettingsProblems", /collectSpeedSettingsProblems\(/.test(sources.clientGameConfig));

  // —— 退役：runtime_params 走 / 跑速度 ——
  const runtimeParamsCode = stripComments(sources.runtimeParams);
  const autoBattleIface = /export interface AutoBattleParams \{[\s\S]*?\n\}/.exec(runtimeParamsCode)?.[0] ?? "";
  need("AutoBattleParams 不再有 walkSpeed / runSpeed", !/walkSpeed|runSpeed/.test(autoBattleIface));
  need("RUNTIME_PARAM_KEYS.autoBattle 不再含走 / 跑速度", !/"walkSpeed"|"runSpeed"/.test(runtimeParamsCode));
  need("推荐值不再含走 / 跑速度", !/walkSpeed\s*:|runSpeed\s*:/.test(stripComments(sources.runtimeRecommended)));
  const runtimeDtoCode = stripComments(sources.runtimeDto);
  need("runtime-params DTO 不再有走 / 跑速度", !/walkSpeed|runSpeed/.test(runtimeDtoCode));
  need("runtime-params DTO 仍保留步长两键", /walkStepLength/.test(runtimeDtoCode) && /runStepLength/.test(runtimeDtoCode));

  // —— 退役：角色存档 speedRate / 互见帧 sr ——
  const initialRoleCode = stripComments(sources.initialRole);
  need("新角色存档不再写 speedRate", !/speedRate\s*:/.test(initialRoleCode) && !/DEFAULT_SPEED_RATE/.test(initialRoleCode));
  const presenceCode = stripComments(sources.presence);
  need("互见不再转发 speedRate（speedRateOf / appearance.sr 已删）", !/function speedRateOf/.test(presenceCode) && !/appearance\.sr\s*=/.test(presenceCode));
  const protocolAppearance = /export interface RealtimePlayerAppearance \{[\s\S]*?\n\}/.exec(stripComments(sources.protocol))?.[0] ?? "";
  need("RealtimePlayerAppearance 不再有 sr 字段", protocolAppearance.length > 0 && !/\bsr\?:/.test(protocolAppearance));

  // —— 客户端接线 ——
  need(
    "客户端 speed.ts 承接快照字段（角色 / 怪物速率 + 中文名 + 走跑速度）",
    /interface SpeedSettingsRuntime \{[\s\S]*?roleSpeedRate: SpeedRate;[\s\S]*?monsterSpeedRate: SpeedRate;[\s\S]*?roleActionLabels: Record<string, string>;[\s\S]*?monsterActionLabels: Record<string, string>;[\s\S]*?walkSpeed: number;[\s\S]*?runSpeed: number;/.test(sources.clientSpeed),
  );
  need("applyConfigSnapshot 调 applySpeedSettings 且在 applyContentSnapshot 之前", (() => {
    const a = sources.clientApply.indexOf("applySpeedSettings(snapshot.speedSettings)");
    const b = sources.clientApply.indexOf("applyContentSnapshot(snapshot)");
    return a >= 0 && b >= 0 && a < b;
  })());
  need("客户端怪物表现兜底改 speedSettings.monsterSpeedRate（不再有 monsterDefaultSpeedRate）", /speedRate: \{ \.\.\.speedSettings\.monsterSpeedRate, \.\.\.\(row\.speedRate \?\? \{\}\) \}/.test(sources.clientGameConfig) && !/\bmonsterDefaultSpeedRate\b/.test(stripComments(sources.clientGameConfig)));
  need("客户端 role.ts 不再有 defaultRoleSpeedRate（本地速度表移除）", !/defaultRoleSpeedRate/.test(stripComments(sources.clientRole)));

  // —— 管理端 ——
  need("管理端页读写 speedSettingsApi 并把 walkSpeed/runSpeed 放进提交体", /speedSettingsApi\.update\(payload\)/.test(sources.adminPage) && /walkSpeed: Number\(draft\.walkSpeed\)/.test(sources.adminPage) && /runSpeed: Number\(draft\.runSpeed\)/.test(sources.adminPage));
  need("管理端路由 /speed-settings 挂 SpeedSettingsPage", /path="speed-settings"/.test(sources.adminApp) && /<SpeedSettingsPage \/>/.test(sources.adminApp));
  need("管理端导航有「动作速度」入口", /to: "\/speed-settings", label: "动作速度"/.test(sources.adminLayout));
  need("gen-api MODULES 登记 adminSpeedSettings → speedSettingsApi", /adminSpeedSettings:\s*\{\s*target:\s*"admin",\s*export:\s*"speedSettingsApi"\s*\}/.test(sources.genApi));

  // —— 本地库导出的 config-sync.sql 带 speed_settings 行 ——
  need("config-sync.sql 头部表清单含 speed_settings", /-- tables:[^\n]*\bspeed_settings\b/.test(sources.configSyncSql));
  need("config-sync.sql 头部 counts 含 speed_settings=1", /-- counts:[^\n]*\bspeed_settings=1\b/.test(sources.configSyncSql));
  const speedRow = /INSERT INTO "speed_settings"[^\n]*/.exec(sources.configSyncSql)?.[0] ?? "";
  const rowRates = [...speedRow.matchAll(/'(\{[^']*\})'/g)].map((item) => JSON.parse(item[1]) as Record<string, number>);
  need(
    "config-sync.sql 插入 speed_settings 行（角色 11 键 / 怪物 5 键倍率 + 走跑速度）",
    /"speed_settings" \("id", "monster_speed_rate", "role_speed_rate", "run_speed", "updated_at", "walk_speed"\) VALUES \(1, '[^']*', '[^']*', \d+, \d+, \d+\);/.test(speedRow) &&
      rowRates.length === 2 &&
      Object.keys(rowRates[0]).join(",") === MONSTER_KEYS.join(",") &&
      Object.keys(rowRates[1]).join(",") === ROLE_KEYS.join(","),
    rowRates.map((rate) => Object.keys(rate).join(",")),
  );
  const runtimeRow = /INSERT INTO "runtime_params"[^\n]*/.exec(sources.configSyncSql)?.[0] ?? "";
  need("config-sync.sql 的 runtime_params.auto_battle 不再含 walkSpeed / runSpeed", runtimeRow.length > 0 && !/\\?"walkSpeed\\?"/.test(runtimeRow) && !/\\?"runSpeed\\?"/.test(runtimeRow));

  return problems;
}

const sources: Sources = {
  controller: read("server/src/modules/game-config/admin-speed-settings.controller.ts"),
  service: read("server/src/modules/game-config/speed-settings.service.ts"),
  repository: read("server/src/database/repositories/speed-settings.repository.ts"),
  database: read("server/src/database/database.service.ts"),
  rows: read("server/src/database/rows.ts"),
  module: read("server/src/database/database.module.ts"),
  gameConfigModule: read("server/src/modules/game-config/game-config.module.ts"),
  configTables: read("server/scripts/lib/config-tables.cjs"),
  auditTarget: read("server/src/common/decorators/audit-target.decorator.ts"),
  snapshotDto: read("server/src/modules/game-config/dto/client-config.dto.ts"),
  snapshotService: read("server/src/modules/game-config/client-config.service.ts"),
  runtimeParams: read("server/src/common/constants/runtime-params.ts"),
  runtimeRecommended: read("server/src/common/constants/runtime-params-recommended.ts"),
  runtimeDto: read("server/src/modules/game-config/dto/runtime-params.dto.ts"),
  initialRole: read("server/src/modules/roles/initial-role.ts"),
  presence: read("server/src/modules/realtime/player-presence.service.ts"),
  protocol: read("server/src/modules/realtime/realtime.protocol.ts"),
  clientSpeed: read("client/assets/configs/speed.ts"),
  clientGameConfig: read("client/assets/configs/game-config.ts"),
  clientApply: read("client/assets/configs/apply-snapshot.ts"),
  clientRole: read("client/assets/configs/role.ts"),
  adminPage: read("admin/src/pages/SpeedSettingsPage.tsx"),
  adminApp: read("admin/src/App.tsx"),
  adminLayout: read("admin/src/components/Layout.tsx"),
  genApi: read("tools/gen-api.cjs"),
  configSyncSql: read("server/data/config-sync.sql"),
};

//#region 三、接线判据：当前源码必须全绿

const problems = audit(sources);
check(problems.length === 0, "接线判据全部通过", problems.join("；"));

// 客户端常量（configs/speed.ts）与服务端同值、同序
const clientSpeed = sources.clientSpeed;
check(/export const ACTION_SPEED_MIN = 0\.1;/.test(clientSpeed) && /export const ACTION_SPEED_MAX = 20;/.test(clientSpeed), "客户端动作速度上下限同值");
check(
  /export const WALK_SPEED_MIN = 20;/.test(clientSpeed) && /export const WALK_SPEED_MAX = 400;/.test(clientSpeed),
  "客户端走路速度上下限同值",
);
check(/export const RUN_SPEED_MIN = 20;/.test(clientSpeed) && /export const RUN_SPEED_MAX = 400;/.test(clientSpeed), "客户端跑步速度上下限同值");
const parseClientKeys = (name) => {
  const body = new RegExp(`export const ${name}: ACTION\\[\\] = \\[([\\s\\S]*?)\\];`).exec(clientSpeed)?.[1] ?? "";
  return [...body.matchAll(/ACTION\.([A-Z0-9_]+)/g)].map((item) => item[1].toLowerCase());
};
check(parseClientKeys("ROLE_ACTION_KEYS").join(",") === ROLE_KEYS.join(","), "客户端角色 11 键与服务端同序", parseClientKeys("ROLE_ACTION_KEYS"));
check(parseClientKeys("MONSTER_ACTION_KEYS").join(",") === MONSTER_KEYS.join(","), "客户端怪物 5 键与服务端同序", parseClientKeys("MONSTER_ACTION_KEYS"));
//#endregion

//#region 四、反证（判据自身必须判红）

{
  const mutated = { ...sources, controller: sources.controller.replace(/@AuditTarget\("speedSettings"\)/g, "") };
  check(audit(mutated).some((item) => item.includes("AuditTarget")), "反向：去掉审计类型 → 判红");
}
{
  const mutated = { ...sources, service: sources.service.replace(/speedSettingsProblems\(/g, "JSON.parse(") };
  check(audit(mutated).some((item) => item.includes("speedSettingsProblems")), "反向：update 不做整份校验 → 判红");
}
{
  const mutated = { ...sources, database: sources.database.replace('for (const retired of ["walkSpeed", "runSpeed"])', 'for (const retired of ["none"])') };
  check(audit(mutated).some((item) => item.includes("walkSpeed")), "反向：启动迁移不删走 / 跑旧键 → 判红");
}
{
  const mutated = { ...sources, initialRole: sources.initialRole.replace("data.speedRate", "data.speedRate") + "\nconst x = { speedRate: 1 };\n" };
  check(audit(mutated).some((item) => item.includes("speedRate")), "反向：新角色存档又写 speedRate → 判红");
}
{
  const mutated = { ...sources, snapshotService: sources.snapshotService.replace("speedSettings: this.speedSettings.get(),", "") };
  check(audit(mutated).some((item) => item.includes("build 返回 speedSettings")), "反向：快照漏发 speedSettings 段 → 判红");
}
{
  const mutated = { ...sources, clientApply: sources.clientApply.replace("applySpeedSettings(snapshot.speedSettings);", "") };
  check(audit(mutated).some((item) => item.includes("applySpeedSettings")), "反向：快照不落 applySpeedSettings → 判红");
}
{
  const mutated = {
    ...sources,
    clientGameConfig: sources.clientGameConfig.replace("{ key: \"speedSettings\"", "{ key: \"speedSettingz\""),
  };
  check(audit(mutated).some((item) => item.includes("SNAPSHOT_SECTIONS")), "反向：客户端契约漏 speedSettings 段 → 判红");
}
{
  const mutated = { ...sources, configSyncSql: sources.configSyncSql.replace(/INSERT INTO "speed_settings"[^\n]*\n/, "") };
  check(audit(mutated).some((item) => item.includes("speed_settings")), "反向：config-sync.sql 缺 speed_settings 行 → 判红");
}
//#endregion

console.log(`PASS test-speed-settings.ts（${passed} checks）`);
