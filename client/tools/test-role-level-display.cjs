#!/usr/bin/env node
/**
 * 角色等级显示守点（#2097 建）
 *
 * 需求：全客户端统一显示 `0转1级[1级]` —— 前面「转生次数 + 当前等级」，方括号里是累计等级
 * （= 当前 + 历次转生门槛和）。0 转也要写出「0转」，累计与当前相同时也照样带括号。
 *
 * 四段断言：
 * 1. 格式行为：真编译 `configs/texts.ts` + `ui/core/role-level-text.ts`，逐字比对
 *    `0转1级[1级]` / `3转300级[1000级]`，并验脏值归一（负转生 / 累计小于当前 / 小数）；
 * 2. 单一出口：六处显示点（HUD、角色卡、立绘名牌、排行榜、帮会成员 + 待审批、社交、队伍）
 *    都走 `roleLevelText`，且没有任何一处自己拼 `${reborn}转…`；
 * 3. 服务端字段：社交 / 排行榜 / 帮会 / 队伍四类响应都带 reborn 与累计等级（缺了客户端只能
 *    显示「N级」，这正是本次要消灭的样子）；
 * 4. 反证：把 helper 的累计改成「等于当前等级」必须判红（证明断言真读到了格式）。
 *
 * 用法：node client/tools/test-role-level-display.cjs
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
const ASSETS = path.join(ROOT, "client/assets");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
let pass = 0;
let fail = 0;
const check = (cond, label, detail) => {
  if (cond) {
    pass += 1;
    return;
  }
  fail += 1;
  console.error(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

function findTsc() {
  const candidates = [process.env.TSC, path.join(ROOT, "client/node_modules/typescript/bin/tsc")];
  for (const root of ["/Applications/Cocos/Creator", "/Applications/CocosCreator"]) {
    if (!fs.existsSync(root)) continue;
    for (const version of fs.readdirSync(root)) {
      const base = path.join(root, version, "CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin");
      candidates.push(path.join(base, "tsc"), path.join(base, "tsc.js"));
    }
  }
  return candidates.find((c) => c && fs.existsSync(c)) ?? null;
}

//#region 1. 真编译 texts.ts + role-level-text.ts（只依赖 types/common，两者都用真文件）
const SANDBOX = path.join(os.tmpdir(), "olua-role-level-display");
const OUT = path.join(SANDBOX, "out");
const COMPILED = path.join(OUT, "compiled/ui/core/role-level-text.js");

function stage(helperSource) {
  fs.rmSync(OUT, { recursive: true, force: true });
  for (const dir of ["configs", "types", "ui/core"]) fs.mkdirSync(path.join(OUT, dir), { recursive: true });
  fs.writeFileSync(path.join(OUT, "configs/texts.ts"), fs.readFileSync(path.join(ASSETS, "configs/texts.ts"), "utf8"));
  fs.writeFileSync(path.join(OUT, "types/common.ts"), fs.readFileSync(path.join(ASSETS, "types/common.ts"), "utf8"));
  fs.writeFileSync(path.join(OUT, "ui/core/role-level-text.ts"), helperSource);
  fs.writeFileSync(
    path.join(OUT, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2019",
        module: "CommonJS",
        moduleResolution: "node",
        strict: false,
        skipLibCheck: true,
        esModuleInterop: true,
        noEmitOnError: false,
        outDir: "compiled",
        rootDir: ".",
        types: [],
      },
      include: ["configs/**/*.ts", "types/**/*.ts", "ui/**/*.ts"],
    }),
  );
}

function compile(helperSource) {
  const tsc = findTsc();
  if (!tsc) throw new Error("找不到 tsc（用 TSC=/path/to/tsc 指定）");
  stage(helperSource);
  const res = spawnSync(process.execPath, [tsc, "-p", path.join(OUT, "tsconfig.json")], { encoding: "utf8" });
  if (!fs.existsSync(COMPILED)) throw new Error(`编译失败：${res.stdout}\n${res.stderr}`);
  delete require.cache[require.resolve(COMPILED)];
  return require(COMPILED);
}

const helperSrc = read("client/assets/ui/core/role-level-text.ts");
const { roleLevelText } = compile(helperSrc);

check(typeof roleLevelText === "function", "role-level-text 导出 roleLevelText（格式唯一出口）");
check(roleLevelText({ reborn: 0, level: 1, totalLevel: 1 }) === "0转1级[1级]", "0 转也写出「0转」并带方括号", roleLevelText({ reborn: 0, level: 1, totalLevel: 1 }));
check(roleLevelText({ reborn: 3, level: 300, totalLevel: 1000 }) === "3转300级[1000级]", "转生后显示「N转M级[T级]」", roleLevelText({ reborn: 3, level: 300, totalLevel: 1000 }));
check(roleLevelText({ reborn: 1, level: 100, totalLevel: 401 }) === "1转100级[401级]", "累计等级不等于当前等级时两个数都出现");
// 脏值归一（显示层只夹脏值，不改业务值）
check(roleLevelText({ reborn: -1, level: 5, totalLevel: -9 }) === "0转5级[5级]", "负转生 / 负累计归一到 0 与当前等级", roleLevelText({ reborn: -1, level: 5, totalLevel: -9 }));
check(roleLevelText({ reborn: 2.7, level: 10.9, totalLevel: 20.9 }) === "2转10级[20级]", "小数向下取整", roleLevelText({ reborn: 2.7, level: 10.9, totalLevel: 20.9 }));
check(roleLevelText({ reborn: 0, level: 10, totalLevel: 5 }) === "0转10级[10级]", "累计小于当前时按当前（与 level-gate 的 max 口径一致）");
check(roleLevelText({ reborn: 0, level: 1 }) === "0转1级[1级]", "缺 totalLevel 时按当前等级兜底");
//#endregion

//#region 2. 六处显示点都走单一出口（谁自己拼「N转」，谁就会漂）
const displayPoints = [
  ["HUD 信息栏", "client/assets/ui/features/hud/RoleInfoBar.ts", /this\.levelLabel\.string = roleLevelText\(role\);/],
  ["选角角色卡", "client/assets/ui/RoleSelector.ts", /card\.setLevel\(roleLevelText\(role\)\);/],
  ["选角选中弹窗等级", "client/assets/ui/RoleSelector.ts", /this\.selectedRoleLevel\.string = role \? roleLevelText\(role\) : "";/],
  ["排行榜数值行", "client/assets/ui/features/social/LeaderboardDialog.ts", /roleLevelText\(\{ reborn: entry\.reborn, level: entry\.currentLevel, totalLevel: entry\.level \}\)/],
  ["帮会成员行", "client/assets/ui/features/social/GuildPanel.ts", /roleLevelText\(\{ reborn: item\.reborn, level: item\.level, totalLevel: item\.totalLevel \}\)/],
  ["社交好友行", "client/assets/ui/features/social/SocialDialog.ts", /roleLevelText\(\{ reborn: entry\.reborn, level: entry\.level, totalLevel: entry\.totalLevel \}\)/],
  ["队伍成员行", "client/assets/ui/features/social/PartyDialog.ts", /roleLevelText\(\{ reborn: member\.reborn, level: member\.level, totalLevel: member\.totalLevel \}\)/],
];
for (const [label, file, rule] of displayPoints) {
  check(rule.test(read(file)), `${label}走 roleLevelText`);
}
// 没有任何一处自己拼「X转Y级」（历史写法已全部下线）
const offenders = [];
for (const file of ["client/assets/ui/features/hud/RoleInfoBar.ts", "client/assets/ui/RoleSelector.ts"]) {
  const src = read(file);
  if (/\$\{[^}]*reborn[^}]*\}转/.test(src)) offenders.push(file);
}
check(offenders.length === 0, "没有显示点手拼「${reborn}转…」", offenders.join(", "));
// 旧文案 key 已下线（改成整串后它只会多出一个「级」）
check(!read("client/assets/configs/texts.ts").includes("role_select_level_suffix"), "role_select_level_suffix 已下线（角色卡 / 选中弹窗改用统一格式）");
// 说明句与 chip 是用户明确保留的两处：仍只显示当前等级
check(/role_select_sub: "[^"]*\{level\}/.test(read("client/assets/configs/texts.ts")), "选角左栏说明句保持「N 级」（用户明确保留）");
//#endregion

//#region 3. 服务端给全三个数（只给 level 就只能显示「N级」）
const serverCases = [
  ["社交 SocialEntryDto", "server/src/modules/social/dto/social.dto.ts", [/reborn: number;/, /totalLevel: number;/]],
  ["帮会 GuildMemberDto / GuildApplicationDto", "server/src/modules/social/dto/guild.dto.ts", [/reborn: number;/, /totalLevel: number;/]],
  ["排行榜 LeaderboardEntryDto", "server/src/modules/leaderboard/dto/leaderboard.dto.ts", [/currentLevel: number;/, /reborn: number;/]],
  ["队伍 RealtimePartyMember", "server/src/modules/realtime/realtime.protocol.ts", [/reborn: number;/, /totalLevel: number;/]],
];
for (const [label, file, rules] of serverCases) {
  const src = read(file);
  for (const rule of rules) check(rule.test(src), `${label} 带 ${rule.source.replace(/[\\/:]/g, "")}`);
}
// SQL 必须真的 join 出转生列（DTO 填 undefined 会退化成「0转N级[N级]」——没转过的角色看不出差别，转过的会错）
const socialRepo = read("server/src/database/repositories/social.repository.ts");
check((socialRepo.match(/_reborn_offset/g) ?? []).length >= 5, "社交三条列表 SQL 都 join 出转生列", String((socialRepo.match(/_reborn_offset/g) ?? []).length));
const guildRepo = read("server/src/database/repositories/guild.repository.ts");
check((guildRepo.match(/role_reborn_offset/g) ?? []).length >= 2, "帮会成员 / 待审批 SQL 都 join 出转生列");
check(read("server/src/database/repositories/party.repository.ts").includes("r.reborn_offset AS reborn_offset"), "队伍名单 SQL join 出转生列");
check(read("server/src/database/repositories/role.repository.ts").includes("r.reborn, r.reborn_offset"), "排行榜扫描 SQL 带上转生次数");
// 累计等级只在服务端现算（totalLevelOf），客户端不自己加门槛
check(
  !/reborn_offset|totalLevelOf|levelNeed/.test(read("client/assets/ui/core/role-level-text.ts")),
  "客户端不自己算累计等级（只显示服务端给的 totalLevel）",
);
//#endregion

//#region 4. 反证（把累计读成当前等级 → 断言必须判红）
const brokenSrc = helperSrc.replace("const total = Math.max(level, nonNegativeInt(parts.totalLevel));", "const total = level;");
check(brokenSrc !== helperSrc, "反证脚本真的改到了 helper（替换点存在）");
const broken = compile(brokenSrc);
check(
  broken.roleLevelText({ reborn: 3, level: 300, totalLevel: 1000 }) === "3转300级[300级]",
  "反证：累计被读成当前等级时，格式不再是「[1000级]」（证明断言读的是真实计算）",
);
//#endregion

console.log(`\n${fail === 0 ? "✓" : "✗"} 角色等级显示：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
