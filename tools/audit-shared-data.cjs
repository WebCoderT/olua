#!/usr/bin/env node
/**
 * 守卫：数据权威与跨端约定（#655 起「代码里没有第二份数据」）
 *
 * ===========================================================================
 * 这个审计守什么（#655 之前它守的是「生成物与客户端 configs 逐字节一致」）
 * ===========================================================================
 * 那时三端共用的数据是 `server/src/shared/game-data.generated.ts` —— 从客户端 configs
 * 扫描出来的快照。于是必须有守卫盯着「改了客户端配置、忘了重新生成」。
 *
 * #655 删掉了整条生成链：**数据只在库里**（#1520 起仓库里连快照都不存）。
 * 文件名还叫 shared-data（三端共用的这份数据），守的东西换成了四条：
 *
 *   1. **枚举仍然只有一份**：职业 / 性别 / 装备部位 / 引导位与事件 / 怪物定位这几个
 *      **枚举**（加一个值就要改代码的那类）手写在 `common/constants/game-enums.ts`，
 *      客户端 `assets/types/*` 各有一份**同名同值**的声明 —— 这里逐值比对。
 *      「两份声明」没法消掉（一端 TS 编译、一端 Cocos 编译），所以至少要机械对齐。
 *   2. **不许把枚举抄进业务代码**：把 `["1","2","3","4"]` 或 `"1": "战士"` 这类东西写进
 *      页面 / DTO / 配置表，是「第二份数据」最常见的复活方式（#122 就是这么来的）。
 *      判据要精确（只认那几组已知键），宁可漏也不许误报 —— 误报的守卫活不过一个季度。
 *   3. **跨端常量**：实时通道关闭码（#111）两端各有一份，对不上不会报错，
 *      只会让行为悄悄变错（把 4000 当成普通掉线去抢连 = 两个客户端互相踢）。
 *      组队等级门槛（#497）已按用户口径取消，这里是**反向守卫**：两端都不许再长回来。
 *
 * 不查什么：库里的配置是否完整（那由管理端导出/导入与运营自查负责）；
 * 客户端 configs 自身的完整性（那是 `audit-equip-align-catalog` 与客户端单测的活）。
 *
 * 用法：node tools/audit-shared-data.cjs
 * 退出码：全部通过 = 0；任一问题 = 1（`make audit` 据此判定 FAIL）
 */

const fs = require("node:fs");
const path = require("node:path");


/**
 * 允许在配置快照里一行都没有的表（空 = 一张图都没单独配过规则，语义就是「全默认」）
 *
 * 正常情况下空表几乎一定是导出前就空着（或表名写错），所以默认判红；这份名单只放
 * **设计上就该为空**的表，加一条就要在注释里写清「空了也不会让使用方看到一页空白」。
 */
// `map_rules`（#809）**允许整张空**，而且是常态：这张表的语义是「一行不存在 = 全默认」，
// 绝大多数图不单独配规则。空快照导过去不会让界面空白，只会让那张图的规则回到出厂值 ——
// 「每张图都插一行」反而会把「调过」与「没调过」在库里弄得一样。
// `quests` / `map_spawn_areas`（#1177 全清）出厂就是空的：任务线与刷怪区由运营在管理端
// 重建，快照带出厂环带反而会在空库自启时把清掉的布局原样灌回来。
// `world_map_nodes` / `world_map_edges`（#1470）**设计上就是空**：世界地图画布是运营
// 在管理端编辑器里画出来的 —— 没画 = 客户端弹窗一块空画布（拍板口径），出厂预置摆位
// 反而会把一套不属于新服的世界灌回去。
const EMPTY_ALLOWED = new Set(["map_rules", "quests", "map_spawn_areas", "world_map_nodes", "world_map_edges"]);

const ROOT = path.resolve(__dirname, "..");
const SERVER_SRC = path.join(ROOT, "server", "src");
const ASSETS = path.join(ROOT, "client", "assets");
const ADMIN_SRC = path.join(ROOT, "admin", "src");

/** 枚举的唯一手写处 */
const GAME_ENUMS = path.join(SERVER_SRC, "common", "constants", "game-enums.ts");
/** 客户端枚举声明（逐值比对的对象） */
const CLIENT_TYPES = {
  role: path.join(ASSETS, "types", "role.ts"),
  good: path.join(ASSETS, "types", "good.ts"),
  guide: path.join(ASSETS, "types", "guide.ts"),
  monster: path.join(ASSETS, "types", "monster.ts"),
};
const SERVER_CONFIG = path.join(SERVER_SRC, "config", "configuration.ts");
const SOCIAL_CONSTANTS = path.join(SERVER_SRC, "common", "constants", "social.ts");
const PARTY_SERVICE = path.join(SERVER_SRC, "modules", "party", "party.service.ts");
const CLIENT_NAV = path.join(ASSETS, "configs", "bottomNav.ts");
const REALTIME_PROTOCOL = path.join(SERVER_SRC, "modules", "realtime", "realtime.protocol.ts");
const CLIENT_API_CODES = path.join(ASSETS, "ui", "utils", "net", "ApiCodes.ts");

const problems = [];
const fail = (message) => problems.push(message);

/** 读文件（不存在直接报问题，别静默跳过） */
function read(file, label) {
  if (!fs.existsSync(file)) {
    fail(`找不到 ${label}（${path.relative(ROOT, file)}）—— 判据被删了就等于没有守点`);
    return "";
  }
  return fs.readFileSync(file, "utf8");
}

/** 剥注释（守卫判据一律读「代码」，不读注释里的例子） */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

//#region 2. 枚举逐值比对

/** 从 `export const NAME: Record<string,string> = { "1": "战士", … }` 里取键（键是码） */
function readLabelKeys(source, name) {
  const start = source.indexOf(`export const ${name}`);
  if (start < 0) return null;
  const open = source.indexOf("{", start);
  const close = source.indexOf("};", open);
  if (open < 0 || close < 0) return null;
  return [...stripComments(source.slice(open, close)).matchAll(/"([^"]+)"\s*:/g)].map((match) => match[1]);
}

/** 从 `export const NAME: string[] = [ "a", "b" ]`（可带 as const）里取值 */
function readStringArray(source, name) {
  const start = source.indexOf(`export const ${name}`);
  if (start < 0) return null;
  // 从 `=` 之后找 `[`：类型标注里的 `string[]` 会先命中一个方括号
  const equals = source.indexOf("=", start);
  const open = source.indexOf("[", equals < 0 ? start : equals);
  const close = source.indexOf("]", open);
  if (open < 0 || close < 0) return null;
  return [...stripComments(source.slice(open, close)).matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

/** 从 `export const NAME = { A: "x", … } as const` 里取值（客户端那份引导白名单是对象形式） */
function readObjectValues(source, name) {
  const start = source.indexOf(`export const ${name}`);
  if (start < 0) return null;
  const open = source.indexOf("{", start);
  const close = source.indexOf("}", open);
  if (open < 0 || close < 0) return null;
  return [...stripComments(source.slice(open, close)).matchAll(/:\s*"([^"]+)"/g)].map((match) => match[1]);
}

/** 从 `export enum NAME { A = "x", … }` 里取值 */
function readStringEnum(source, name) {
  const start = source.indexOf(`export enum ${name} {`);
  if (start < 0) return null;
  const close = source.indexOf("}", start);
  if (close < 0) return null;
  return [...stripComments(source.slice(start, close)).matchAll(/=\s*"([^"]+)"/g)].map((match) => match[1]);
}

/** 从 `export type NAME = "a" | "b"` 里取值 */
function readStringUnion(source, name) {
  const matched = new RegExp(`export type ${name}\\s*=([^;]+);`).exec(source);
  if (!matched) return null;
  return [...matched[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

/** 两组值必须完全相同（不看顺序，但看数量） */
function compareValues(label, server, client, serverFile, clientFile) {
  if (!server || server.length === 0) {
    fail(`${path.relative(ROOT, serverFile)} 里解析不出 ${label}（写法变了？改了就同步改本审计的判据）`);
    return;
  }
  if (!client || client.length === 0) {
    fail(`${path.relative(ROOT, clientFile)} 里解析不出 ${label} 的对应声明（写法变了？）`);
    return;
  }
  const serverSet = new Set(server);
  const clientSet = new Set(client);
  const onlyServer = [...serverSet].filter((value) => !clientSet.has(value));
  const onlyClient = [...clientSet].filter((value) => !serverSet.has(value));
  if (onlyServer.length || onlyClient.length) {
    fail(
      `${label} 两端不一致：\n` +
        `  ${path.relative(ROOT, serverFile)} 多出 ${onlyServer.join(", ") || "（无）"}\n` +
        `  ${path.relative(ROOT, clientFile)} 多出 ${onlyClient.join(", ") || "（无）"}\n` +
        `  枚举加一个值意味着客户端也要认识它（否则界面打不开、服务端保存被拒）。`,
    );
  }
}

function checkEnums() {
  const enums = read(GAME_ENUMS, "common/constants/game-enums.ts");
  if (!enums) return;

  const roleTypes = read(CLIENT_TYPES.role, "types/role.ts");
  const goodTypes = read(CLIENT_TYPES.good, "types/good.ts");
  const guideTypes = read(CLIENT_TYPES.guide, "types/guide.ts");
  const monsterTypes = read(CLIENT_TYPES.monster, "types/monster.ts");

  compareValues("职业码", readLabelKeys(enums, "OCCUPATION_LABELS"), readStringEnum(roleTypes, "OECCUPATION"), GAME_ENUMS, CLIENT_TYPES.role);
  compareValues("性别码", readLabelKeys(enums, "SEX_LABELS"), readStringEnum(roleTypes, "SEX"), GAME_ENUMS, CLIENT_TYPES.role);
  compareValues("装备部位", readStringArray(enums, "EQUIPMENT_SLOT_KEYS"), readStringEnum(goodTypes, "EQUIPMENT_TYPE"), GAME_ENUMS, CLIENT_TYPES.good);
  compareValues("引导高亮位", readStringArray(enums, "GUIDE_SPOTS"), readObjectValues(guideTypes, "GUIDE_SPOT"), GAME_ENUMS, CLIENT_TYPES.guide);
  compareValues("引导推进事件", readStringArray(enums, "GUIDE_EVENTS"), readObjectValues(guideTypes, "GUIDE_EVENT"), GAME_ENUMS, CLIENT_TYPES.guide);
  compareValues("怪物定位", readStringArray(enums, "MONSTER_TIERS"), readStringUnion(monsterTypes, "MonsterTier"), GAME_ENUMS, CLIENT_TYPES.monster);
}

//#endregion

//#region 3. 不许把枚举抄进业务代码

/** 允许出现「完整键清单」的地方：枚举的唯一手写处（这份文件本身就是权威） */
const ENUM_HOME = path.relative(ROOT, GAME_ENUMS);

/** 递归列出目录下的 .ts / .tsx */
function listSources(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        stack.push(full);
        continue;
      }
      if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(full);
    }
  }
  return out;
}

function checkNoCopies() {
  const enums = read(GAME_ENUMS, "common/constants/game-enums.ts");
  if (!enums) return;

  /** 要防的几组：完整键清单被写成数组字面量、或者码 → 名被写成字典 */
  const groups = [
    { name: "职业码", values: readLabelKeys(enums, "OCCUPATION_LABELS") ?? [], labelled: true },
    { name: "性别码", values: readLabelKeys(enums, "SEX_LABELS") ?? [], labelled: true },
    { name: "装备部位", values: readStringArray(enums, "EQUIPMENT_SLOT_KEYS") ?? [], labelled: false },
  ].filter((group) => group.values.length >= 3);

  const targets = [
    ...listSources(SERVER_SRC),
    ...listSources(ADMIN_SRC),
    ...listSources(path.join(ASSETS, "configs")),
  ];
  for (const file of targets) {
    const rel = path.relative(ROOT, file);
    if (rel === ENUM_HOME) continue;
    const source = stripComments(fs.readFileSync(file, "utf8"));
    for (const group of groups) {
      // 完整键清单：`["1", "2", "3", "4"]`（顺序无关，只要全都出现且没有别的）
      for (const matched of source.matchAll(/\[([^\]\n]{10,400})\]/g)) {
        const values = [...matched[1].matchAll(/"([^"]+)"/g)].map((item) => item[1]);
        if (values.length !== group.values.length) continue;
        if (group.values.every((value) => values.includes(value))) {
          fail(
            `${rel} 里手抄了${group.name}的完整清单（${values.join(", ")}）—— ` +
              `从 common/constants/game-enums 取，别维护第二份`,
          );
        }
      }
      // 码 → 名字典：必须**键集完全等于**这组码才算抄（`{"0":"主动","1":"被动",…}` 这类
      // 技能分类字典里有 1/2/3，但它们不是职业码 —— 宽松判据会把它误报成抄职业名）
      if (group.labelled) {
        for (const matched of source.matchAll(/\{[^{}]{10,800}\}/g)) {
          const keys = [...matched[0].matchAll(/"([^"]+)"\s*:\s*"/g)].map((item) => item[1]);
          if (keys.length !== group.values.length) continue;
          const keySet = new Set(keys);
          if (group.values.every((value) => keySet.has(value))) {
            fail(
              `${rel} 里手抄了${group.name} → 名字的字典（${keys.join(", ")}）—— ` +
                `名字也在 game-enums，别另写一份`,
            );
          }
        }
      }
    }
  }
}

//#endregion

//#region 4. 跨端常量

/** 从 `export const NAME = { A: 4000, … }`（或 `} as const;`）里取「键 → 数字」 */
function readNumericEnum(source, name) {
  const start = source.indexOf(`export const ${name} = {`);
  if (start === -1) return null;
  const rest = source.slice(start);
  const close = /}\s*(?:as\s+const\s*)?;/.exec(rest);
  if (!close) return null;
  const out = new Map();
  for (const match of stripComments(rest.slice(0, close.index)).matchAll(/([A-Za-z_]\w*)\s*:\s*(\d+)\s*,/g)) {
    out.set(match[1], Number(match[2]));
  }
  return out;
}

/** 实时通道关闭码：服务端定义，客户端 `ApiCodes.ts` 是手写镜像，逐键比对 */
function checkRealtimeClose() {
  const server = readNumericEnum(read(REALTIME_PROTOCOL, "realtime.protocol.ts"), "REALTIME_CLOSE");
  const client = readNumericEnum(read(CLIENT_API_CODES, "ui/utils/net/ApiCodes.ts"), "REALTIME_CLOSE");
  if (!server || server.size === 0) {
    fail("realtime.protocol.ts 里解析不出 REALTIME_CLOSE（写法变了？改了就同步改本审计）");
    return;
  }
  if (!client || client.size === 0) {
    fail("ApiCodes.ts 里解析不出 REALTIME_CLOSE（客户端那份手写镜像没了？两个客户端互相踢的 bug 会回来）");
    return;
  }
  for (const [key, value] of server) {
    if (!client.has(key)) {
      fail(`ApiCodes.ts 的 REALTIME_CLOSE 少了 ${key}（服务端是 ${value}）`);
      continue;
    }
    if (client.get(key) !== value) {
      fail(`REALTIME_CLOSE.${key} 两端不一致：服务端 ${value}、客户端 ${client.get(key)}`);
    }
  }
  for (const key of client.keys()) {
    if (!server.has(key)) fail(`ApiCodes.ts 的 REALTIME_CLOSE 多了 ${key} —— 服务端没有这个码，客户端在判一个不存在的东西`);
  }
}

/**
 * 组队不分等级（#497 作废，用户口径：功能没有等级限制）
 *
 * 早先这里核对「服务端 PARTY_MIN_LEVEL_DEFAULT ↔ 客户端组队入口 openLevel 相等」。
 * 现在两端都拆掉了：客户端底栏不再有 openLevel，服务端 invite 不再有 minLevel 判定。
 * 这条守点反过来守 —— 任何一端把等级门槛长回来都算回潮：
 *   - 客户端 `configs/bottomNav.ts` 不许出现 openLevel
 *   - 服务端不许再有 PARTY_MIN_LEVEL_DEFAULT / partyMinLevel / minLevel()
 *
 * 为什么盯服务端：门槛只删客户端等于没删，改包的低级号照样能邀请、而服务端还在拒，
 * 两边说法不一致比两边都拦更难查。
 */
function checkPartyNoLevelGate() {
  const navSrc = read(CLIENT_NAV, "configs/bottomNav.ts");
  if (/openLevel\s*:/.test(navSrc)) {
    fail("configs/bottomNav.ts 又出现了 openLevel —— 底栏入口不做等级门槛，功能一视同仁开放");
  }
  const social = read(SOCIAL_CONSTANTS, "common/constants/social.ts");
  if (/PARTY_MIN_LEVEL_DEFAULT/.test(social)) {
    fail("common/constants/social.ts 又出现了 PARTY_MIN_LEVEL_DEFAULT —— 组队已不分等级");
  }
  const config = read(SERVER_CONFIG, "config/configuration.ts");
  if (/partyMinLevel/.test(config)) {
    fail("config/configuration.ts 又出现了 partyMinLevel —— 组队已不分等级，配置项应一并下线");
  }
  const party = read(PARTY_SERVICE, "modules/party/party.service.ts");
  // 只认真实调用/取值：注释里提「已下线的 PARTY_LEVEL_TOO_LOW」是说明，不该算回潮
  if (/\bthis\.minLevel\s*\(\s*\)/.test(party) || /BizCode\.PARTY_LEVEL_TOO_LOW/.test(party)) {
    fail("modules/party/party.service.ts 又在按等级拦组队 —— 邀请 / 入队都不许看 level");
  }
}

//#endregion

//#region 5. 裸模出厂几何（管理端对齐清单 ↔ 客户端 role.ts）

/**
 * 裸模的两个「出厂值」副本必须逐值一致（#1656）
 *
 * 裸模的**当前**几何在库里（`equip_aligns` 的 `role:1|2`，对齐工作台保存，运行时覆盖出厂值）；
 * 出厂值本身在客户端 `configs/role.ts` 的 `roleDefaultCloths`。管理端要能画「没调过时的裸模」，
 * 又不能 import Cocos 工程里的那个文件，于是 `admin/src/data/equip-align.catalog.json` 的
 * `role` 段是它的同价副本 —— 这份副本没有生成器（`gen-equip-align-catalog.cjs` 早就不在了），
 * 只能靠这条守点盯着：改了 role.ts 没同步 catalog，症状是「没调过裸模的服上，管理端参考物
 * 比游戏里高/偏十几像素」，而且画面上看不出谁错了。
 *
 * 同时守一个更根本的错法：**工作台不许再抄一份坐标**（#1656 修的就是这个）。两个以裸模为
 * 参考物的预览必须走 `useRoleAlign()`（库里优先、catalog 兜底），抄死的副本不会跟着调整变。
 */
function checkRoleDefaultGeometry() {
  const roleSource = read(path.join(ASSETS, "configs", "role.ts"), "configs/role.ts");
  const catalogFile = path.join(ADMIN_SRC, "data", "equip-align.catalog.json");
  let catalog;
  try {
    catalog = JSON.parse(fs.readFileSync(catalogFile, "utf8"));
  } catch (error) {
    fail(`读不了管理端对齐清单 admin/src/data/equip-align.catalog.json（${error.message}）`);
    return;
  }

  /** 从 `roleDefaultCloths.set(SEX.X, { … outPositions: roleGroundPositions([ … ]) … })` 里取 8 组坐标 */
  function readRolePositions(sex) {
    const anchor = roleSource.indexOf(`roleDefaultCloths.set(SEX.${sex}`);
    if (anchor < 0) return null;
    const call = roleSource.indexOf("roleGroundPositions([", anchor);
    if (call < 0) return null;
    const close = roleSource.indexOf("])", call);
    if (close < 0) return null;
    const points = [...stripComments(roleSource.slice(call, close)).matchAll(/\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]/g)].map(
      (match) => [Number(match[1]), Number(match[2])],
    );
    return points.length ? points : null;
  }

  const rows = Array.isArray(catalog?.role) ? catalog.role : null;
  if (!rows || rows.length === 0) {
    fail("admin/src/data/equip-align.catalog.json 里没有 role 段 —— 管理端裸模参考物失去出厂值");
    return;
  }

  for (const [sex, id, label] of [
    ["BOY", "1", "男"],
    ["GRIL", "2", "女"],
  ]) {
    const client = readRolePositions(sex);
    if (!client) {
      fail(`configs/role.ts 里解析不出 roleDefaultCloths 的 ${sex} outPositions（写法变了？改了就同步改本审计）`);
      continue;
    }
    const row = rows.find((entry) => String(entry?.id) === id);
    if (!row || !Array.isArray(row.outPositions)) {
      fail(`equip-align.catalog.json 的 role 段缺 ${label}裸模（id = "${id}"）—— 对齐工作台会少一格基准`);
      continue;
    }
    const admin = row.outPositions.map((point) => [Number(point?.[0]), Number(point?.[1])]);
    if (admin.length !== client.length) {
      fail(
        `裸模出厂几何方向数不一致（${label}）：role.ts ${client.length} 项、catalog.json ${admin.length} 项` +
          " —— 少一个方向那个朝向的裸模会整体歪掉",
      );
      continue;
    }
    client.forEach((point, index) => {
      const [cx, cy] = point;
      const [ax, ay] = admin[index] ?? [];
      if (cx !== ax || cy !== ay) {
        fail(
          `裸模出厂几何漂了（${label} · 方向下标 ${index}）：role.ts [${cx}, ${cy}] vs catalog.json [${ax}, ${ay}]` +
            " —— 改 role.ts 之后要同步 admin/src/data/equip-align.catalog.json",
        );
      }
    });
  }

  // 抄死的坐标 = 下一次漂移的起点（#1656：工作台抄了出厂值，库里调成 x=16 后参考物差 15px）
  for (const [file, label] of [
    ["components/EffectWorkbench.tsx", "技能特效工作台"],
  ]) {
    const source = read(path.join(ADMIN_SRC, file), `admin/src/${file}`);
    if (!source.includes("useRoleAlign(")) {
      fail(
        `${label}（admin/src/${file}）没有读 useRoleAlign() —— 裸模位置必须取库里的对齐几何，` +
          "抄一份出厂值会让参考物与游戏错位（#1656）",
      );
    }
  }
}

//#endregion

//#region 6. 动画资源的预览必须播起来（管理端 ↔ 素材约定）

/**
 * 动画资源在管理端只许有一种呈现：`FrameAnimation` 循环播（#1664 / #1700）
 *
 * 首帧判断不了「动起来长什么样」—— 这条从 #732 起就在列表 / 卡片上执行，但资源选择器
 * （`ImagePicker` 的 atlas 网格、`IconField` 字段预览）曾一直停在首帧，同一个「动画资源」
 * 两处待遇不同。修完若没有守点，下一次「照旧代码抄一遍」就会把它们改回去。
 *
 * #1700 起称号 / 战魂的动画资源也只能走这套选择器（`IconField` 的 atlas 网格）：
 * 原来是一个原生 `<Select>` + 当前值 36px 预览 —— 下拉里看不到别的套数动起来什么样，
 * 只能一个个选过去试。这里同时钉住「不许退回 `<Select value={animation}>`」。
 *
 * 同时守「解析只有一份」：`FrameAnimation` 原来自己写了一份 plist 解析，只认 format 2 的
 * `spriteSourceSize`，特效的 Cocos format 3（`sourceColorRect` + `offset`）会被它当成
 * 无偏移 —— 帧间内容错乱，播了也是花屏。现在统一走 `effectAtlas.loadPlacedAnimation`，
 * 这里断言它没有把 `DOMParser` 加回来。
 */
function checkAnimationPreview() {
  const targets = [["components/ImagePicker.tsx", "动画资源选择器 / 字段预览", 2]];
  for (const [file, label, least] of targets) {
    const source = read(path.join(ADMIN_SRC, file), `admin/src/${file}`);
    const plays = (source.match(/<FrameAnimation\b/g) ?? []).length;
    if (plays < least) {
      fail(
        `${label}（admin/src/${file}）里只有 ${plays} 处 <FrameAnimation —— 动画资源必须循环播；` +
          "只画首帧等于让运营盲选（#1664）",
      );
    }
    if (/<GameFrame\b/.test(source)) {
      fail(
        `${label}（admin/src/${file}）还在用 <GameFrame> 画静态首帧 —— 动画资源一律 <FrameAnimation>；` +
          "单张 PNG 用 <GameIcon>（#1664）",
      );
    }
  }

  // 称号 / 战魂：动画资源必须走 IconField 的 atlas 网格，候选必须是服务端现扫的那份（#1700）
  const growthDialog = read(
    path.join(ADMIN_SRC, "components", "GameConfigDialog.tsx"),
    "admin/src/components/GameConfigDialog.tsx",
  );
  if (!/<IconField\b/.test(growthDialog) || !/mode="atlas"/.test(growthDialog) || !/atlasKeys=/.test(growthDialog)) {
    fail(
      "称号 / 战魂的动画资源没有走 IconField 的 atlas 网格（mode=\"atlas\" + atlasKeys）—— " +
        "选择器里每套都要能看动画，候选要来自服务端现扫清单（#1700）",
    );
  }
  if (/<Select\b[^>]*value=\{animation\}/.test(growthDialog)) {
    fail(
      "称号 / 战魂的动画资源又退回原生 <Select> 了 —— 下拉里只有当前选中项在动，" +
        "其余套数动起来什么样看不到（#1700）",
    );
  }

  const player = read(path.join(ADMIN_SRC, "components", "FrameAnimation.tsx"), "admin/src/components/FrameAnimation.tsx");
  if (!player.includes("loadPlacedAnimation(")) {
    fail(
      "FrameAnimation 没有走 effectAtlas 的几何解析 —— 特效是 Cocos format 3（sourceColorRect + offset），" +
        "自己解析会把 trim 偏移当 0（#1664）",
    );
  }
  if (player.includes("DOMParser")) {
    fail(
      "FrameAnimation 又自己解析 plist 了 —— 图集几何只能有一份（effectAtlas.parsePlacedFrames），" +
        "两份解析就会有两种播放效果（#1664）",
    );
  }
}

//#endregion

//#region 7. 角色 / 怪物动作键与中文名的唯一权威（#2428）

/**
 * 动作键与中文名在服务端 `role-actions.ts` / `monster-actions.ts` 各有一份唯一权威，
 * 随快照 `speedSettings.roleActionLabels` / `monsterActionLabels` 下发两端消费。
 * 角色 11 段与怪物 5 段是两套独立资源（键集、中文名、帧段顺序都可能不同），
 * 这里逐值比对服务端权威 ↔ 客户端枚举/键集 ↔ 管理端首屏镜像，防止出现第二份定义。
 */
function checkActionAuthority() {
  const norm = (source) => source.replace(/\r\n/g, "\n");
  const roleSrc = norm(read(path.join(SERVER_SRC, "common", "constants", "role-actions.ts"), "role-actions.ts"));
  const monsterSrc = norm(read(path.join(SERVER_SRC, "common", "constants", "monster-actions.ts"), "monster-actions.ts"));
  const parseActions = (src, label) => {
    const items = [...src.matchAll(/\{\s*key:\s*"([a-z0-9_]+)",\s*label:\s*"([^"]+)"/g)].map((m) => ({ key: m[1], label: m[2] }));
    if (items.length === 0) fail(`${label} 解析不出动作键表（写法变了？改了就同步改本审计）`);
    return items;
  };
  const role = parseActions(roleSrc, "role-actions.ts");
  const monster = parseActions(monsterSrc, "monster-actions.ts");
  const roleKeys = role.map((item) => item.key);
  const monsterKeys = monster.map((item) => item.key);

  const clientSpeed = norm(read(path.join(ASSETS, "configs", "speed.ts"), "configs/speed.ts"));
  const parseClientKeys = (name) => {
    const body = new RegExp(`export const ${name}: ACTION\\[\\] = \\[([\\s\\S]*?)\\];`).exec(clientSpeed)?.[1] ?? "";
    return [...body.matchAll(/ACTION\.([A-Z0-9_]+)/g)].map((m) => m[1].toLowerCase());
  };
  const clientRoleKeys = parseClientKeys("ROLE_ACTION_KEYS");
  const clientMonsterKeys = parseClientKeys("MONSTER_ACTION_KEYS");
  if (clientRoleKeys.join(",") !== roleKeys.join(",")) {
    fail(`客户端 ROLE_ACTION_KEYS 与服务端 role-actions.ts 不同序：客户端 ${clientRoleKeys.join(",")} / 服务端 ${roleKeys.join(",")}`);
  }
  if (clientMonsterKeys.join(",") !== monsterKeys.join(",")) {
    fail(`客户端 MONSTER_ACTION_KEYS 与服务端 monster-actions.ts 不同序：客户端 ${clientMonsterKeys.join(",")} / 服务端 ${monsterKeys.join(",")}`);
  }

  const actionEnum = /export enum ACTION \{([\s\S]*?)\n\}/.exec(norm(read(path.join(ASSETS, "types", "animation.ts"), "types/animation.ts")))?.[1] ?? "";
  const enumKeys = [...actionEnum.matchAll(/=\s*"([a-z0-9_]+)"/g)].map((m) => m[1]);
  const expectedEnum = [...roleKeys, ...monsterKeys.filter((key) => !roleKeys.includes(key))];
  if (enumKeys.join(",") !== expectedEnum.join(",")) {
    fail(`客户端 ACTION 枚举与角色 / 怪物两套权威不一致：客户端 ${enumKeys.join(",")} / 期望 ${expectedEnum.join(",")}`);
  }

  // 中文名不许在客户端 speed.ts 里写死（只能由快照下发）
  const serverLabels = [...role, ...monster].map((item) => item.label);
  const hardcoded = serverLabels.filter((label) => stripComments(clientSpeed).includes(label));
  if (hardcoded.length > 0) {
    fail(`客户端 configs/speed.ts 写死了动作中文名 ${hardcoded.join("、")} —— 唯一权威在服务端，由快照下发`);
  }

  // 管理端首屏镜像必须与服务端权威逐值一致（登录拉快照后由 applyActionLabels 原地覆写）
  const adminTypes = norm(read(path.join(ADMIN_SRC, "api", "types.ts"), "admin/src/api/types.ts"));
  const parseAdminLabels = (name) => {
    const body = new RegExp(`export const ${name}: Record<string, string> = \\{([\\s\\S]*?)\\n\\};`).exec(adminTypes)?.[1] ?? "";
    const map = new Map();
    for (const m of body.matchAll(/"?([a-z0-9_]+)"?\s*:\s*"([^"]+)"/g)) map.set(m[1], m[2]);
    return map;
  };
  for (const [name, items] of [["ROLE_ACTION_LABELS", role], ["MONSTER_ACTION_LABELS", monster]]) {
    const map = parseAdminLabels(name);
    for (const item of items) {
      if (map.get(item.key) !== item.label) {
        fail(`管理端 ${name}.${item.key} 与服务端权威不一致：管理端 ${JSON.stringify(map.get(item.key))} / 服务端 ${JSON.stringify(item.label)}`);
      }
    }
  }
  if (!/applyActionLabels\(data\.speedSettings\?\.roleActionLabels/.test(norm(read(path.join(ADMIN_SRC, "api", "gameData.ts"), "admin/src/api/gameData.ts")))) {
    fail("管理端 gameData.ts 没有用快照下发的服务端动作中文名覆写首屏镜像");
  }
  const speedService = norm(read(path.join(SERVER_SRC, "modules", "game-config", "speed-settings.service.ts"), "speed-settings.service.ts"));
  if (!speedService.includes("...ROLE_ACTION_LABELS") || !speedService.includes("...MONSTER_ACTION_LABELS")) {
    fail("服务端 speed-settings.service.ts 的角色 / 怪物中文名没有从两份权威常量派生并随快照下发");
  }

  // 技能一次性演出动作集合：客户端必须完整覆盖服务端角色演出键（含 attack_remote），否则技能动作速度不生效
  const clientAnim = norm(read(path.join(ASSETS, "configs", "animation.ts"), "configs/animation.ts"));
  const playBlock = /const SKILL_PLAY_ACTIONS: readonly ACTION\[\] = \[([\s\S]*?)\];/.exec(clientAnim)?.[1] ?? "";
  const clientPlay = [...playBlock.matchAll(/ACTION\.([A-Z0-9_]+)/g)].map((m) => m[1].toLowerCase());
  const rolePlayKeys = roleKeys.filter((key) => key.startsWith("attack") || key === "other" || key === "crouch");
  for (const key of [...rolePlayKeys, ...monsterKeys.filter((key) => key === "attack")]) {
    if (!clientPlay.includes(key)) {
      fail(`客户端 SKILL_PLAY_ACTIONS 漏了 ${key} —— 技能演出不会硬切重播，动作速度也不生效（#2428）`);
    }
  }
  if (!/isAttackActionName\(animationName: string\): boolean/.test(clientAnim)) {
    fail("客户端 animation.ts 缺 isAttackActionName —— FINISHED 回调解不开攻击锁");
  }
}

/**
 * 商城：列表按售价升序 + 终生限购与每日限购互斥（全链路）
 *
 * 互斥由服务端兜底（管理端表单会自动把另一个清零，但直接调接口不能绕过），
 * 终生计数必须在独立运行时表（每日计数会被 purgeSalesBefore 清掉，不能拿来累加）。
 */
function checkMallLifetimeLimit() {
  const norm = (source) => source.replace(/\r\n/g, "\n");
  const db = norm(read(path.join(SERVER_SRC, "database", "database.service.ts"), "database.service.ts"));
  if (!/CREATE TABLE IF NOT EXISTS mall_goods \([\s\S]*?lifetime_limit INTEGER NOT NULL DEFAULT 0/.test(db)) {
    fail("mall_goods 建表缺 lifetime_limit 列");
  }
  if (!db.includes("CREATE TABLE IF NOT EXISTS mall_lifetime_sales")) {
    fail("缺 mall_lifetime_sales 运行时表（终生限购计数不能被每日清理抹掉）");
  }
  const tables = norm(read(path.join(ROOT, "server", "scripts", "lib", "config-tables.cjs"), "scripts/lib/config-tables.cjs"));
  if (!/"mall_lifetime_sales"/.test(tables)) {
    fail("mall_lifetime_sales 没登记进 config-tables.cjs 的 RUNTIME_TABLES");
  }
  const service = norm(read(path.join(SERVER_SRC, "modules", "game-config", "mall-pricing.service.ts"), "mall-pricing.service.ts"));
  if (!/ensureLimitsCompatible\(dailyLimit, lifetimeLimit\)/.test(service)) {
    fail("mall-pricing.service.ts 没做每日限购与终生限购互斥校验");
  }
  if (!/a\.price - b\.price \|\|/.test(service)) {
    fail("管理端商品列表排序主轴不是售价升序（a.price - b.price）");
  }
  const roles = norm(read(path.join(SERVER_SRC, "modules", "roles", "roles.service.ts"), "roles.service.ts"));
  if (!roles.includes("reserveLifetime(roleId, dto.goodId, lifetimeLimit)")) {
    fail("购买结算没占终生限购名额（reserveLifetime）");
  }
  const admin = norm(read(path.join(ADMIN_SRC, "pages", "MallPricingPage.tsx"), "MallPricingPage.tsx"));
  if (!admin.includes('label="终生限购"') || !admin.includes("limitsExclusive(")) {
    fail("管理端商城页缺终生限购输入或互斥校验");
  }
  const clientConfig = norm(read(path.join(ASSETS, "configs", "game-config.ts"), "configs/game-config.ts"));
  const clientDialog = norm(read(path.join(ASSETS, "ui", "features", "mall", "MallDialog.ts"), "MallDialog.ts"));
  const texts = norm(read(path.join(ASSETS, "configs", "texts.ts"), "configs/texts.ts"));
  if (!clientConfig.includes("export function getMallLifetimeLimit")) {
    fail("客户端 game-config.ts 缺 getMallLifetimeLimit");
  }
  if (!clientDialog.includes("lifetimeFull") || !clientDialog.includes("mall_lifetime_bought")) {
    fail("客户端 MallDialog.ts 没显示终生限购或没按终生买满置灰");
  }
  if (
    !/function sortMallGoodsByPrice[\s\S]*?getMallPrice\(a, 0\) - getMallPrice\(b, 0\)/.test(clientDialog) ||
    !clientDialog.includes("this.goods = sortMallGoodsByPrice(") ||
    /sortFashionGoodsByPrice|firstFashion/.test(clientDialog)
  ) {
    fail("客户端商城上架清单不是全量按售价升序（sortMallGoodsByPrice，与管理端一致）");
  }
  if (!texts.includes("mall_lifetime_bought:") || !texts.includes("mall_lifetime_full:")) {
    fail("客户端 texts.ts 缺终生限购文案");
  }
}

/** 商城可上架升级卷轴：目录（服务端）→ 管理端分类下拉 → 客户端陈列与类别文案，一条链不能断 */
function checkMallLevelScrollCatalog() {
  const norm = (source) => source.replace(/\r\n/g, "\n");
  const dto = norm(read(path.join(SERVER_SRC, "modules", "game-config", "dto", "mall.dto.ts"), "dto/mall.dto.ts"));
  if (!dto.includes('MALL_CATEGORY_LEVEL_SCROLL = "level_scroll"')) {
    fail("mall.dto.ts 缺 MALL_CATEGORY_LEVEL_SCROLL 常量");
  }
  if (!/MALL_GOOD_KINDS\s*=\s*\[[^\]]*"level_scroll"/.test(dto)) {
    fail("MALL_GOOD_KINDS 没登记 level_scroll");
  }
  if (!dto.includes("MALL_CATEGORY_LEVEL_SCROLL,")) {
    fail("MallCatalogQueryDto.category 白名单没放行 level_scroll");
  }
  const service = norm(read(path.join(SERVER_SRC, "modules", "game-config", "mall-pricing.service.ts"), "mall-pricing.service.ts"));
  if (!service.includes("private readonly levelScrolls: LevelScrollRepository")) {
    fail("MallPricingService 没注入 LevelScrollRepository");
  }
  if (!service.includes("query.category === MALL_CATEGORY_LEVEL_SCROLL")) {
    fail("MallPricingService.listCatalog 的非装备分类筛选漏了 level_scroll");
  }
  const admin = norm(read(path.join(ADMIN_SRC, "pages", "MallPricingPage.tsx"), "MallPricingPage.tsx"));
  if (!admin.includes('LEVEL_SCROLL_CATEGORY = "level_scroll"') || !admin.includes("value={LEVEL_SCROLL_CATEGORY}>升级卷轴")) {
    fail("管理端上架弹窗缺升级卷轴分类选项");
  }
  const clientItems = norm(read(path.join(ASSETS, "configs", "items.ts"), "configs/items.ts"));
  if (!clientItems.includes(".forEach((scroll) => result.push(scroll))")) {
    fail("客户端 getSellableGoods 没把升级卷轴纳入商城陈列");
  }
  const clientDialog = norm(read(path.join(ASSETS, "ui", "features", "mall", "MallDialog.ts"), "MallDialog.ts"));
  const texts = norm(read(path.join(ASSETS, "configs", "texts.ts"), "configs/texts.ts"));
  if (!clientDialog.includes('"mall_good_kind_scroll"') || !texts.includes('mall_good_kind_scroll: "升级卷轴"')) {
    fail("客户端商城卡片缺升级卷轴类别文案");
  }
}

/** 成就条件类型：服务端白名单 / 现算口径 / 客户端生成契约 / 管理端选项必须同源 */
function checkAchievementConditionTypes() {
  const norm = (source) => source.replace(/\r\n/g, "\n");
  const expected = ["kill", "quest", "level", "combat", "collect", "rebirth"];
  const dto = norm(read(path.join(SERVER_SRC, "modules", "game-config", "dto", "achievement.dto.ts"), "achievement.dto.ts"));
  const matched = /export const ACHIEVEMENT_CONDITION_TYPES = \[([^\]]+)\] as const;/.exec(dto);
  const values = matched ? [...matched[1].matchAll(/"([^"]+)"/g)].map((item) => item[1]) : [];
  if (values.join(",") !== expected.join(",")) {
    fail(`服务端成就条件类型白名单不是 kill/quest/level/combat/collect/rebirth（实际：${values.join(",")}）`);
  }
  const view = norm(read(path.join(SERVER_SRC, "modules", "achievement", "dto", "achievement.dto.ts"), "achievement.dto.ts"));
  if (!/enum: \["kill", "quest", "level", "combat", "collect", "rebirth"\]/.test(view)) {
    fail("AchievementViewDto.conditionType 的枚举漏了 rebirth");
  }
  const service = norm(read(path.join(SERVER_SRC, "modules", "achievement", "achievement.service.ts"), "achievement.service.ts"));
  if (!/case "level":[\s\S]*?role\.totalLevel/.test(service)) {
    fail("AchievementService 的 level 成就没按累计等级 totalLevel 现算");
  }
  if (!/case "rebirth":[\s\S]*?role\.reborn/.test(service)) {
    fail("AchievementService 缺 rebirth 条件类型的现算分支");
  }
  const admin = norm(read(path.join(ADMIN_SRC, "pages", "AchievementsPage.tsx"), "AchievementsPage.tsx"));
  if (!admin.includes('rebirth: "转生次数"') || !admin.includes('<option value="rebirth">')) {
    fail("管理端成就表单缺转生次数条件类型选项");
  }
  const apiModels = norm(read(path.join(ASSETS, "ui", "utils", "net", "ApiModels.ts"), "ApiModels.ts"));
  if (!/"rebirth"/.test(apiModels)) {
    fail("客户端生成类型 ApiModels.ts 未同步 rebirth 枚举");
  }
}

/** 成就分类细分：服务端唯一权威 → DTO / 管理端 / 生成类型 / 客户端默认选中，全链路同四项 */
function checkAchievementCategories() {
  const norm = (source) => source.replace(/\r\n/g, "\n");
  const constants = norm(read(path.join(SERVER_SRC, "common", "constants", "achievement.ts"), "achievement.ts"));
  if (!/ACHIEVEMENT_CATEGORY_KEYS = \["level", "rebirth", "combat", "kill"\] as const;/.test(constants)) {
    fail("服务端成就分类键集不是 level/rebirth/combat/kill");
  }
  if (!/level: "等级",\s*rebirth: "转生",\s*combat: "战斗力",\s*kill: "击杀"/.test(constants)) {
    fail("服务端成就分类中文名不是 等级/转生/战斗力/击杀");
  }
  if (/key: "all"/.test(constants) || !/ACHIEVEMENT_CATEGORY_OPTIONS:[\s\S]*?ACHIEVEMENT_CATEGORY_KEYS\.map/.test(constants)) {
    fail("服务端成就分类列表含「全部」或没从唯一键集派生");
  }
  const viewDto = norm(read(path.join(SERVER_SRC, "modules", "achievement", "dto", "achievement.dto.ts"), "achievement.dto.ts"));
  if (!/enum: \["level", "rebirth", "combat", "kill"\]/.test(viewDto)) {
    fail("玩家侧 AchievementViewDto.category 枚举未同步四项分类");
  }
  const adminDto = norm(read(path.join(SERVER_SRC, "modules", "game-config", "dto", "achievement.dto.ts"), "achievement.dto.ts"));
  if (!/分类只能是 level \/ rebirth \/ combat \/ kill/.test(adminDto)) {
    fail("管理端成就分类 @IsIn 提示未同步四项分类");
  }
  const adminPage = norm(read(path.join(ADMIN_SRC, "pages", "AchievementsPage.tsx"), "AchievementsPage.tsx"));
  if (
    !/type Category = "level" \| "rebirth" \| "combat" \| "kill";/.test(adminPage) ||
    !/level: "等级",\s*rebirth: "转生",\s*combat: "战斗力",\s*kill: "击杀"/.test(adminPage) ||
    // 筛选栏 + 编辑弹窗两处下拉，各四项
    (adminPage.match(/<option value="(level|rebirth|combat|kill)">(等级|转生|战斗力|击杀)<\/option>/g) || []).length !== 8
  ) {
    fail("管理端成就页面的分类联合类型 / 中文名 / 两处下拉选项未同步四项分类");
  }
  for (const [file, label] of [
    [path.join(ASSETS, "ui", "utils", "net", "ApiModels.ts"), "客户端生成类型"],
    [path.join(ADMIN_SRC, "api", "models.ts"), "管理端生成类型"],
  ]) {
    const generated = norm(read(file, label));
    if (!/category: "level" \| "rebirth" \| "combat" \| "kill";/.test(generated)) {
      fail(`${label} 的成就分类枚举未同步四项分类`);
    }
  }
  const dialog = norm(read(path.join(ASSETS, "ui", "features", "growth-wardrobe", "AchievementDialog.ts"), "客户端成就弹窗"));
  if (!/private activeCategory = "";/.test(dialog) || !/this\.activeCategory = categories\[0\]\.key;/.test(dialog) || /activeCategory !== "all"|activeCategory = "all"/.test(dialog)) {
    fail("客户端成就弹窗未去掉「全部」分支或未默认选中服务端首项");
  }
}

function checkAchievementRewardTitle() {
  const norm = (source) => source.replace(/\r\n/g, "\n");
  const readFile = (file, label) => norm(read(file, label));

  const channels = readFile(path.join(SERVER_SRC, "common", "constants", "game-config.ts"), "渠道权威");
  if (!/ACHIEVEMENT: "achievement"/.test(channels) || !/\[AcquireChannel\.ACHIEVEMENT\]: "通过成就领取"/.test(channels)) {
    fail("服务端称号渠道缺少 achievement=通过成就领取");
  }
  const adminTypes = readFile(path.join(ADMIN_SRC, "api", "types.ts"), "管理端渠道镜像");
  if (!/ACHIEVEMENT: "achievement"/.test(adminTypes) || !/\[ACQUIRE_CHANNEL\.ACHIEVEMENT\]: "通过成就领取"/.test(adminTypes)) {
    fail("管理端渠道镜像缺少 achievement=通过成就领取");
  }
  const clientTitle = readFile(path.join(ASSETS, "types", "title.ts"), "客户端称号类型");
  if (!/"upgrade" \| "grant" \| "noble" \| "achievement" \| "unavailable"/.test(clientTitle)) {
    fail("客户端 TitleAcquireChannel 未同步 achievement");
  }

  const db = readFile(path.join(SERVER_SRC, "database", "database.service.ts"), "建表与迁移");
  if (
    !/reward_title_id\s+TEXT\s+NOT NULL DEFAULT ''/.test(db) ||
    !/ensureColumn\("achievements", "reward_title_id"/.test(db) ||
    !/\{ table: "achievements", column: "reward_title_id", domain: "titles" \}/.test(db) ||
    !/Array\.isArray\(data\.achievementTitles\)/.test(db)
  ) {
    fail("数据库未建/迁移 achievements.reward_title_id 或角色 achievementTitles 映射");
  }
  const roleAuthority = readFile(path.join(SERVER_SRC, "modules", "roles", "role-authority.ts"), "权威边界");
  if (!/"fashionsOwned", "achievementTitles"/.test(roleAuthority) || !/field === "achievementTitles"\) return \[\]/.test(roleAuthority)) {
    fail("角色存档 achievementTitles 未进服务端独占字段或空值回填不是空数组");
  }

  const configService = readFile(path.join(SERVER_SRC, "modules", "game-config", "game-config.service.ts"), "成就配置服务");
  if (
    !/reward_title_id: \(rewards\.titleId \?\? existing\.reward_title_id \?\? ""\)\.trim\(\)/.test(configService) ||
    !/title\.acquire_channel !== AcquireChannel\.ACHIEVEMENT/.test(configService) ||
    /syncAchievementRewardTitleChannel|this\.titles\.update\(\{[\s\S]*?acquire_channel: AcquireChannel\.ACHIEVEMENT/.test(configService)
  ) {
    fail("成就保存未校验称号渠道为 achievement，或仍替运营自动改称号获取途径");
  }
  const adminDto = readFile(path.join(SERVER_SRC, "modules", "game-config", "dto", "achievement.dto.ts"), "管理端成就 DTO");
  if (!/titleId: string;/.test(adminDto) || !/titleId\?: string;/.test(adminDto)) {
    fail("管理端成就奖励 DTO 缺 titleId");
  }

  const achievementService = readFile(path.join(SERVER_SRC, "modules", "achievement", "achievement.service.ts"), "成就服务");
  if (
    !/const rewardTitleId = String\(row\.reward_title_id \?\? ""\)\.trim\(\)/.test(achievementService) ||
    !/grantAchievementTitle\(role\.id, rewardTitleId\)/.test(achievementService) ||
    !/titleIds: string\[\]/.test(achievementService)
  ) {
    fail("成就领取未把 reward_title_id 写入角色称号清单或回执缺 titleIds");
  }
  const rolesService = readFile(path.join(SERVER_SRC, "modules", "roles", "roles.service.ts"), "角色服务");
  if (
    !/appendAchievementTitle\(data, rewardTitleId\)/.test(rolesService) ||
    !/private bonusTitleKeys\(row: RoleRow\)/.test(rolesService) ||
    !/data\.achievementTitles/.test(rolesService)
  ) {
    fail("角色服务未把成就称号写入存档或链外已获得合法域未合并 achievementTitles");
  }
  const realtime = readFile(path.join(SERVER_SRC, "modules", "realtime", "realtime.service.ts"), "实时帧");
  if (!/Array\.isArray\(data\.achievementTitles\)/.test(realtime)) {
    fail("实时帧未透传角色 achievementTitles");
  }

  const catalog = readFile(path.join(ADMIN_SRC, "components", "entity", "catalog.ts"), "实体目录");
  if (
    !/export function rewardTitleOptions\(\)[\s\S]*?titleAcquireChannel\(option\.id\) === ACQUIRE_CHANNEL\.ACHIEVEMENT/.test(catalog) ||
    !/export function useRewardTitleOptions\(\)/.test(catalog)
  ) {
    fail("管理端奖励称号候选未按 achievement 渠道过滤");
  }
  const adminPage = readFile(path.join(ADMIN_SRC, "pages", "AchievementsPage.tsx"), "成就管理页");
  if (!/useRewardTitleOptions\(\)/.test(adminPage) || !/options=\{rewardTitleOptions\}/.test(adminPage) || !/titleId: form\.rewardTitleId/.test(adminPage)) {
    fail("管理端成就页未用过滤后的奖励称号候选或未提交 rewards.titleId");
  }

  const roleEntity = readFile(path.join(ASSETS, "entities", "Role.ts"), "客户端角色实体");
  const titleWardrobe = readFile(path.join(ASSETS, "ui", "features", "growth-title", "TitleWardrobeDialog.ts"), "称号总览");
  if (!/achievementTitles: string\[\] = \[\]/.test(roleEntity) || !/role\.achievementTitles \?\? \[\]/.test(titleWardrobe)) {
    fail("客户端 Role / 称号总览未识别 achievementTitles");
  }
  for (const [file, label] of [
    [path.join(ASSETS, "ui", "utils", "net", "ApiModels.ts"), "客户端生成类型"],
    [path.join(ADMIN_SRC, "api", "models.ts"), "管理端生成类型"],
  ]) {
    const generated = readFile(file, label);
    if (!/"achievement"/.test(generated) || !/rewardTitleId/.test(generated) || !/titleIds/.test(generated)) {
      fail(`${label} 未同步 achievement 渠道 / rewardTitleId / titleIds`);
    }
  }
}

function checkLeaderboardAppearance() {
  const norm = (source) => source.replace(/\r\n/g, "\n");
  const readFile = (file, label) => norm(read(file, label));
  const dto = readFile(path.join(SERVER_SRC, "modules", "leaderboard", "dto", "leaderboard.dto.ts"), "排行榜 DTO");
  const service = readFile(path.join(SERVER_SRC, "modules", "leaderboard", "leaderboard.service.ts"), "排行榜服务");
  const presence = readFile(path.join(SERVER_SRC, "modules", "realtime", "player-presence.service.ts"), "互见外观");
  const dialog = readFile(path.join(ASSETS, "ui", "features", "social", "LeaderboardDialog.ts"), "排行榜弹窗");
  const frame = readFile(path.join(ASSETS, "ui", "features", "social", "LeaderboardFrame.ts"), "排行榜骨架");
  const inShow = readFile(path.join(ASSETS, "ui", "features", "role", "RoleInShowView.ts"), "角色内观");
  const roleDialog = readFile(path.join(ASSETS, "ui", "features", "role", "RoleInfoDialog.ts"), "角色弹窗");
  const roleBody = readFile(path.join(ASSETS, "ui", "features", "role", "RoleInfoBody.ts"), "角色弹窗骨架");
  if (!/class LeaderboardAppearanceDto/.test(dto) || !/appearance: LeaderboardAppearanceDto/.test(dto)) {
    fail("排行榜 DTO 未下发公开内观 appearance");
  }
  if (!/inShowAppearanceOf\(/.test(service) || !/wornId\("cloth"\)/.test(service) || !/wornId\("weapon"\)/.test(service)) {
    fail("排行榜服务未按存档提取公开内观外观 sex / cloth / weapon");
  }
  if (!/c: wornId\("cloth"\)/.test(presence) || !/w: wornId\("weapon"\)/.test(presence)) {
    fail("互见外观的 sx / c / w 口径变化，需同步排行榜 appearance");
  }
  if (!/RoleInShowView\.mountInto\(slot, subject\)/.test(dialog) || !/entry\.appearance/.test(dialog) || !/name: entry\.name/.test(dialog) || !/renderTopInShows/.test(dialog)) {
    fail("排行榜前三名未复用 RoleInShowView.mountInto 或外观/名字未读服务端 appearance / name");
  }
  if (!/openStaticRoot\(\(\) => this\.build\(\)\)/.test(dialog) || !/bindRootCloseButton\(frame\.closeButton, node\)/.test(dialog) || /this\.openFrame\(/.test(dialog)) {
    fail("排行榜弹窗未切到整窗形态（openStaticRoot + bindRootCloseButton）");
  }
  if (!/LEADERBOARD_BOARD\.COMBAT/.test(dialog) || !/战力榜 · 你的排名 \{rank\}/.test(dialog) || /LEADERBOARD_BOARD\.LEVEL/.test(dialog)) {
    fail("排行榜弹窗未收口为只显示战力榜自己排名（等级榜另做弹窗）");
  }
  if (!/top1InShowSlot/.test(frame) || !/top2InShowSlot/.test(frame) || !/top3InShowSlot/.test(frame) || !/closeButtonNode/.test(frame) || !/selfLabelNode/.test(frame)) {
    fail("排行榜骨架未提供三个 in_show_slot、closeButtonNode 与 selfLabelNode @property");
  }
  if (!/export interface RoleInShowSubject/.test(inShow) || !/public static partsOf\(slot: Node\)/.test(inShow) ||
      !/public static mountInto\(slot: Node, subject: RoleInShowSubject\)/.test(inShow) ||
      !/getChildByName\("name"\)/.test(inShow) || !/label\.string = name/.test(inShow)) {
    fail("角色内观未导出 RoleInShowSubject / partsOf / mountInto，或 name Label 未接线");
  }
  if (!/RoleInShowView\.mountInto\(slot, role\)/.test(roleDialog)) {
    fail("角色弹窗未与排行榜统一走 mountInto 口径");
  }
  if (/bodyInShowNode|clothInShowNode|weaponInShowNode/.test(roleBody)) {
    fail("角色弹窗骨架仍保留旧的逐件内观 @property");
  }
  for (const [file, label] of [
    [path.join(ASSETS, "ui", "utils", "net", "ApiModels.ts"), "客户端生成类型"],
    [path.join(ADMIN_SRC, "api", "models.ts"), "管理端生成类型"],
  ]) {
    const generated = readFile(file, label);
    if (!/export type LeaderboardAppearance = \{/.test(generated) || !/appearance: LeaderboardAppearance;/.test(generated)) {
      fail(`${label} 未同步 LeaderboardAppearance`);
    }
  }
}

function checkGainBroadcast() {
  const norm = (source) => source.replace(/\r\n/g, "\n");
  const readFile = (file, label) => norm(read(file, label));
  const paths = [
    "monster_drop", "gift_pack", "mall", "quest",
    "achievement", "lottery", "mail", "admin_grant",
  ];
  const tables = [
    "equipments", "drugs", "items", "money_items", "gift_packs",
    "level_scrolls", "skill_books", "return_stones", "red_packets",
  ];
  const constants = readFile(path.join(SERVER_SRC, "common", "constants", "announcement-template.ts"), "播报模板常量");
  for (const key of paths) {
    if (!constants.includes(`"${key}"`)) fail(`物品获取播报途径常量缺少 ${key}`);
  }
  if (!/GAIN_BROADCAST_SOURCE = "gain_broadcast"/.test(constants) || !/gainBroadcastTemplateConfigOf\(/.test(constants)) {
    fail("播报模板常量缺少 gain_broadcast source 或默认模板兜底");
  }
  if (!constants.includes('GAIN_BROADCAST_MONSTER_DROP_TEMPLATE = "恭喜{role}通过击杀怪物{monster}，获取到了掉落{item}×{count}！"') ||
      !/GAIN_BROADCAST_PLACEHOLDERS = \[.*"\{monster\}"/.test(constants) ||
      !/gainBroadcastDefaultTemplateOf\(path\)/.test(constants)) {
    fail("怪物掉落默认模板未使用 {monster} 专用文案或 {monster} 未登记到占位符");
  }
  const dropService = readFile(path.join(SERVER_SRC, "modules", "realtime", "drop.service.ts"), "掉落服务");
  if (!/monsterName: entity\.source\.label/.test(dropService)) {
    fail("拾取掉落时未把掉落账本里的怪物名 entity.source.label 透传给播报");
  }
  const rolesService = readFile(path.join(SERVER_SRC, "modules", "roles", "roles.service.ts"), "角色服务");
  if (!/monsterName\?: string/.test(rolesService) || !/monsterName: meta\.monsterName/.test(rolesService) ||
      !/monsterName: gain\.monsterName/.test(rolesService)) {
    fail("角色服务拾取元数据 / broadcastGains 未透传怪物名");
  }
  const database = readFile(path.join(SERVER_SRC, "database", "database.service.ts"), "建表迁移");
  if (!/CREATE TABLE IF NOT EXISTS announcement_templates/.test(database)) {
    fail("数据库未建 announcement_templates 表");
  }
  const migration = database.match(/for \(const table of \[([\s\S]*?)\]\) \{\s*this\.ensureColumn\(table, "broadcast_on_gain"/);
  if (!migration) {
    fail("数据库存量迁移缺少 broadcast_on_gain 补列循环");
  } else {
    for (const table of tables) {
      if (!migration[1].includes(`"${table}"`)) fail(`数据库存量迁移的九类物品清单缺少 ${table}`);
    }
  }
  const configTables = readFile(path.join(ROOT, "server", "scripts", "lib", "config-tables.cjs"), "配置快照表清单");
  const [configPart, runtimePart = ""] = configTables.split("const RUNTIME_TABLES");
  if (!/"announcement_templates"/.test(configPart) || !/"announcement_playbacks"/.test(runtimePart)) {
    fail("配置快照表清单未把 announcement_templates 纳入配置表 / announcement_playbacks 留在运行时表");
  }
  const service = readFile(path.join(SERVER_SRC, "modules", "announcement", "gain-broadcast.service.ts"), "播报服务");
  if (!/broadcastOnGainOf\(/.test(service) || !/gainBroadcastTemplateConfigOf\(/.test(service) || !/GAIN_BROADCAST_SOURCE/.test(service)) {
    fail("统一入包播报服务未接物品开关 / 默认模板兜底 / gain_broadcast source");
  }
  const realtime = readFile(path.join(SERVER_SRC, "modules", "realtime", "realtime.service.ts"), "实时进程");
  if (!/row\.source === GAIN_BROADCAST_SOURCE/.test(realtime) || !/announcementMarquee/.test(realtime) ||
      !/username: "系统"/.test(realtime) || !/system: true/.test(realtime)) {
    fail("实时进程未把 gain_broadcast 指令同时发成跑马灯与系统聊天帧");
  }
  const marqueeConstants = readFile(path.join(SERVER_SRC, "common", "constants", "announcement.ts"), "公告常量");
  const marqueeProtocol = readFile(path.join(SERVER_SRC, "modules", "realtime", "realtime.protocol.ts"), "实时协议");
  const marqueeView = readFile(path.join(ASSETS, "ui", "features", "hud", "AnnouncementMarquee.ts"), "跑马灯组件");
  if (!/export function announcementMarqueePriorityOf\(/.test(marqueeConstants) ||
      !/priority: announcementMarqueePriorityOf\(row\.source\)/.test(realtime) ||
      !/priority: "high" \| "normal"/.test(marqueeProtocol) ||
      !/priority !== "high" && this\.rolling/.test(marqueeView)) {
    fail("跑马灯优先级未贯穿公告常量 / 实时帧 / 客户端滚动调度");
  }
  const chatDialog = readFile(path.join(ASSETS, "ui", "features", "social", "ChatDialog.ts"), "聊天弹窗");
  const chatBubbles = readFile(path.join(ASSETS, "ui", "core", "ChatBubbles.ts"), "聊天气泡");
  if (!/entry\.from\.system === true/.test(chatDialog) || !/entry\.from\.system === true/.test(chatBubbles)) {
    fail("客户端聊天弹窗 / 气泡未识别系统消息");
  }
  const adminPages = [
    "DrugsPage.tsx", "EquipmentsPage.tsx", "GiftPacksPage.tsx", "ItemsPage.tsx",
    "LevelScrollsPage.tsx", "MoneyItemsPage.tsx", "RedPacketsPage.tsx",
    "ReturnStonesPage.tsx", "SkillBooksPage.tsx",
  ];
  for (const page of adminPages) {
    const source = readFile(path.join(ADMIN_SRC, "pages", page), page);
    if (!/GainBroadcastField/.test(source) || !/GainBroadcastBadge/.test(source)) {
      fail(`管理端 ${page} 未接入获取时播报开关与徽标`);
    }
  }
  const announcements = readFile(path.join(ADMIN_SRC, "pages", "AnnouncementsPage.tsx"), "公告页");
  if (!/GainBroadcastTemplates/.test(announcements)) {
    fail("管理端公告页未接入物品获取播报模板配置区");
  }
  const templateComponent = readFile(path.join(ADMIN_SRC, "components", "GainBroadcastTemplates.tsx"), "播报模板配置组件");
  if (!templateComponent.includes('{"{monster}"}')) {
    fail("管理端播报模板配置区未提示 {monster} 占位符");
  }
}

function checkActivityEntries() {
  const norm = (source) => source.replace(/\r\n/g, "\n");
  const readFile = (file, label) => norm(read(file, label));
  const configTables = readFile(path.join(ROOT, "server", "scripts", "lib", "config-tables.cjs"), "配置快照表清单");
  const [configPart, runtimePart = ""] = configTables.split("const RUNTIME_TABLES");
  if (!/"activity_entries"/.test(configPart) || /"activity_entries"/.test(runtimePart)) {
    fail("配置快照表清单未把 activity_entries 归入配置表");
  }
  const constants = readFile(path.join(SERVER_SRC, "common", "constants", "activity.ts"), "活动常量");
  if (!/ACTIVITY_KEY_PATTERN/.test(constants)) {
    fail("服务端活动固定 key 格式常量缺失");
  }
  const adminController = readFile(path.join(SERVER_SRC, "modules", "game-config", "admin-activity.controller.ts"), "管理端活动控制器");
  const rolesController = readFile(path.join(SERVER_SRC, "modules", "roles", "roles.controller.ts"), "玩家侧角色控制器");
  const rolesService = readFile(path.join(SERVER_SRC, "modules", "roles", "roles.service.ts"), "角色服务");
  if (!/operationId: "adminActivity\.list"/.test(adminController) || !/operationId: "role\.activities"/.test(rolesController)) {
    fail("活动入口管理端 / 玩家侧接口 operationId 未登记");
  }
  if (!/this\.activity\.listEnabled\(\)/.test(rolesService)) {
    fail("玩家侧开启活动未现读 activity_entries.enabled=1");
  }
  const api = readFile(path.join(ASSETS, "ui", "utils", "net", "Api.ts"), "客户端 Api");
  const models = readFile(path.join(ASSETS, "ui", "utils", "net", "ApiModels.ts"), "客户端生成类型");
  if (!/activities: \(id: string/.test(api) || !/export type ActivityEntryView = \{/.test(models)) {
    fail("客户端活动入口接口 / 生成类型未同步");
  }
  const button = readFile(path.join(ASSETS, "ui", "features", "activity", "ActivityEntryButton.ts"), "活动入口按钮脚本");
  const manager = readFile(path.join(ASSETS, "ui", "features", "activity", "ActivityEntryManager.ts"), "活动入口控制器");
  const game = readFile(path.join(ASSETS, "ui", "Game.ts"), "Game.ts");
  if (!/openWithActivity\(/.test(button) || !/ActivityService\.loadActivities\(\)/.test(manager) ||
      !/activityEntryButtons/.test(game)) {
    fail("客户端活动入口按钮 / 控制器 / Game 接线不完整");
  }
  const adminPage = readFile(path.join(ADMIN_SRC, "pages", "ActivitiesPage.tsx"), "管理端活动页");
  const lotteryPage = readFile(path.join(ADMIN_SRC, "pages", "LotteryPoolsPage.tsx"), "管理端奖池页");
  if (!/activitiesApi\.create/.test(adminPage) || !/activitiesApi\.list/.test(lotteryPage)) {
    fail("管理端活动页 / 奖池页未接入活动入口接口");
  }
  const pkg = readFile(path.join(ROOT, "server", "package.json"), "server/package.json");
  if (!/"test:e2e:activity-entries"/.test(pkg) || !fs.existsSync(path.join(ROOT, "server", "test", "e2e-activity-entries.cjs"))) {
    fail("活动入口专项 e2e 缺失或未登记");
  }
}

//#endregion

console.log("检查数据权威与跨端约定…");
checkEnums();
checkNoCopies();
checkRealtimeClose();
checkPartyNoLevelGate();
checkRoleDefaultGeometry();
checkAnimationPreview();
checkActionAuthority();
checkMallLifetimeLimit();
checkMallLevelScrollCatalog();
checkAchievementConditionTypes();
checkAchievementCategories();
checkAchievementRewardTitle();
checkLeaderboardAppearance();
checkGainBroadcast();
checkActivityEntries();

if (problems.length === 0) {
  console.log(
    "✓ 枚举与客户端逐值一致、业务代码里没有第二份枚举、跨端常量（关闭码）对齐、" +
      "组队两端都不再有等级门槛、" +
      "裸模出厂几何（role.ts ↔ 对齐清单）一致且预览读的是库里值、" +
      "动画资源预览统一走帧动画（称号 / 战魂走 atlas 网格，不许退回下拉）且只有一份 plist 解析、" +
      "角色 / 怪物动作键与中文名同源（服务端两份权威 → 快照下发）、" +
      "商城商品按售价升序、终生限购与每日限购互斥、升级卷轴可上架（全链路）",
  );
  process.exit(0);
}

console.error(`\n✗ 数据权威守卫有 ${problems.length} 处问题：\n`);
problems.forEach((item, index) => console.error(`  ${index + 1}. ${item}`));
console.error("");
process.exit(1);
