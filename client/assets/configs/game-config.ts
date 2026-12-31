import { Size, Vec2, Vec3 } from "cc";
import type { BattleAttributes, LevelConfig } from "../types/common";
import { ACTION } from "../types/animation";
import type { TitleAcquireChannel, TitleAttributes, TitleLevelConfig } from "../types/title";
import type { SoulAttributes, SoulLevelConfig } from "../types/soul";
import type { RankAttributes, RankLevelConfig } from "../types/rank";
import type { RebirthStageConfig } from "../types/rebirth";
import type { NobleEffectRecord, NobleProgress, NobleTitleBrief, NobleTierConfig } from "../types/noble";
import type { StatusConfig, StatusId, StatusSource } from "../types/status";
import type { Drug, DrugEffect, GiftPackGood, Goods, LevelScroll, Material, MoneyCurrency, MoneyItem, RedPacket, ReturnStone, SkillBook as SkillBookGood } from "../types/good";
import { GOOD_TYPE } from "../types/good";
import type { MapConfig, MapId, NpcData } from "../types/map";
import { OECCUPATION } from "../types/role";
import { directions } from "./animation";
import { collectSpeedSettingsProblems, speedSettings } from "./speed";
import type { DamageCoefficient, SkillBehavior, SkillData, SkillEffectConfig, SkillId } from "../types/skill";
import { SkillTargetType, SkillType } from "../types/skill";
import { applySkillDetailRows } from "./skill-detail";
import { parseAppearanceEffect } from "./appearance";
import type { MonsterPresentation, MonsterRuntimeStats } from "../types/monster";
import type {
  AudioConfig as AudioConfigRow,
  Drug as DrugRow,
  Dungeon as DungeonRow,
  Fashion as FashionRow,
  GameConfigSnapshot,
  Item as ItemRow,
  LevelCurve as LevelCurveRow,
  MapConfig as MapConfigRow,
  MapTypeGroup as MapTypeGroupRow,
  LevelScroll as LevelScrollRow,
  SkillBook as SkillBookRow,
  MoneyItem as MoneyItemRow,
  GiftPack as GiftPackRow,
  ReturnStone as ReturnStoneRow,
  RedPacket as RedPacketRow,
  Monster as MonsterRow,
  MonsterPresentation as MonsterPresentationRow,
  Npc as NpcRow,
  Noble as NobleRow,
  Quest as QuestRow,
  Rank as RankRow,
  Rebirth as RebirthRow,
  Skill as SkillRow,
  Soul as SoulRow,
  Status as StatusRow,
  Title as TitleRow,
  UiEffectConfig,
  WorldMapEdge as WorldMapEdgeRow,
  WorldMapNode as WorldMapNodeRow,
} from "../ui/utils/net/ApiModels";

/**
 * 服务端配置快照的**客户端一半**（#626 合并；原 21 个文件）
 *
 * ## 这个文件是什么
 * 管理端能改的一切 —— 称号 / 战魂 / 军衔 / 等级 / 战斗力权重 / 装备规则 / 状态 / 药品 /
 * 材料 / NPC / 任务 / 技能 / 时装 / 怪物 / 商城定价 / 地图 / 界面特效 —— 在客户端的
 * **运行时表 + 落库方法 + 读取函数 + 契约**，全部住在这里，按 `//#region` 分域。
 *
 * 为什么合成一个文件（#626）：#603 把出厂数据逐域搬到服务端之后，每个域只剩
 * 「一张空表 + 一个 `apply*` + 一两个读取函数」，平均 80 行 —— 改一个快照段要在
 * 二十个文件之间跳，而这些文件之间除了「同属一份快照」没有任何内聚关系。
 * **它们本来就是一份数据的 21 段**，分散只是 #603 之前的历史形态。
 *
 * ## 依赖纪律（三条，违反任何一条都会静默出问题）
 * 1. **只许引** `cc` 的四个纯数据类（Vec2 / Vec3 / Size / Color）、`../types/*`、
 *    以及 `../ui/utils/net/ApiModels` 的**类型**（`import type`，编译期擦除）。
 *    本文件处在客户端单测的 Node 垫片链上（`client/tools/lib/configs-sandbox.cjs`
 *    只实现这四个类的构造函数），引一个 UI 组件或引擎行为，整条配置层单测就加载不起来。
 * 2. **不许反向 import** `items` / `equipments` / `skill` / `apply-snapshot`。
 *    依赖方向永远是 `apply-snapshot → game-config → types`：`items` 要读药品 / 材料表、
 *    `equipments` 要读装备规则与战斗力权重，反过来引就成环。
 *    （`getMallGoods` 因此住在 `configs/equipments` —— 它要遍历装备的全部位索引。）
 * 3. **加载期这些表都是空的**（唯一书写处是数据库，出厂那份由管理端导入的配置快照带进来）。
 *    填充只有一条路：`Loading` 场景 `await loadGameConfig()` → 契约校验 →
 *    `applyConfigSnapshot`（见 `configs/apply-snapshot`）。**没有本地兜底数据**。
 *
 * ## 三条落库口径（每个 `apply*` 都遵守）
 * - **整表重建**：先 clear 再按行填。快照里没有的行客户端就不该有 —— 管理端删一条，
 *   客户端少一条；「按 id 覆写已有行」会让删掉的行变成捡不起来、用不掉的幽灵。
 * - **行对象是新建的**：所以派生 Map（`quests` / `items` / `skills`）必须跟着重建，
 *   否则表换了一批、映射还指着旧对象。
 * - **不覆写资源路径与几何**（唯一例外是装备外观 / 内观几何，见 `apply-snapshot`）：
 *   让服务端下发路径就能把客户端指到一张不存在的图上。
 *
 * ## 分区索引（本文件内按 region 编号；`audit-world-authority` 等守点按编号取区）
 * | # | 区 | 快照段 | 落库方法 |
 * |---|---|---|---|
 * | 0 | 契约 | —（客户端自己的要求） | `checkSnapshotContract` |
 * | 1 | 称号 | `titles` | `applyTitleRows` |
 * | 2 | 战魂 | `souls` | `applySoulRows` |
 * | 3 | 军衔 | `ranks` | `applyRankRows` |
 * | 3b | 转生（#1787） | `rebirths` | `applyRebirthRows` |
 * | 3c | 贵族档位（#1803） | `nobles` | `applyNobleRows` |
 * | 4 | 等级 | `levels` | `applyLevelRows` |
 * | 5 | 战斗力权重 | `combatWeights` | `applyCombatWeights` |
 * | 6 | 装备规则与成长 | `equipmentMeta` / `growthScalars` | `applyEquipmentRules` |
 * | 7 | 状态 | `statuses` | `applyStatusRows` |
 * | 8 | 药品 | `drugs` | `applyDrugRows` → `applyDrugData` |
 * | 8b | 货币道具 | `moneyItems` | `applyMoneyItemRows` → `applyMoneyItemData` |
 * | 8d | 礼包 | `giftPacks` | `applyGiftPackRows` |
 * | 8c | 升级卷轴 | `levelScrolls` | `applyLevelScrollRows` → `applyLevelScrollData` |
 * | 8d | 回城石 | `returnStones` | `applyReturnStoneRows` → `applyReturnStoneData` |
 * | 8e | 红包 | `redPackets` | `applyRedPacketRows` → `applyRedPacketData` |
 * | 9 | 材料与其它物品 | `items` | `applyItemRows` → `applyItemBaseData` |
 * | 10 | NPC | `npcs` | `applyNpcRows` |
 * | 11 | 任务数据 | `quests` | `applyQuestRows` |
 * | 12 | 任务注册表 | —（11 区派生） | `rebuildQuests` |
 * | 13 | 技能数据 | `skills` | `applySkillRows` → `applySkillData` |
 * | 14 | 时装 | `fashions` | `applyFashionRows` → `applyFashionData` |
 * | 15 | 怪物表现参数 | —（**纯演出**：动作速度倍率的兜底已移到全局 `speed_settings`，#2391；行为参数已上服务端，见 #670） | —（常量） |
 * | 16 | 怪物运行时表 | `monsters` / `monsterPresentations` | `applyMonsterRows` / `applyMonsterPresentations` |
 * | 17 | 商城分类与上架商品 | `mallCategories` / `mallGoods` | `applyMallCatalog` |
 * | 18 | 地图 | `maps` / `mapTypes` | `applyMapRows` |
 * | 18b | 世界地图（节点 + 连线，#1470） | `worldMapNodes` / `worldMapEdges` | `applyWorldMapRows` |
 * | 19 | 界面特效（升级特效 + 掉落光效） | `uiEffects` | `applyUiEffectRows` |
 * | 20 | 装备几何锚点 | `equip-align` / `equip-in-align`（另两个接口） | `applyEquipAlignRows`（在 apply-snapshot） |
 * | 21 | 音效 | `audio` | `applyAudioRows` |
 * | 22 | 装备边框与详情背景 | `equipmentAppearance` | `applyEquipmentAppearance` / `applyEquipmentDetailBackgrounds`（在 configs/border + configs/background） |
 * | 23 | 副本配置（dungeons） | `dungeons` | `applyDungeonRows` |
 *
 * 守点：`tools/audit-snapshot-contract.cjs` —— 分区 0 的清单 == 服务端 `GameConfigSnapshotDto`
 * == `client-config.service.snapshot()` 实际下发的键。加一段配置要三处一起改。
 */
//#region 0 · 契约：段清单与校验（原 configs/snapshot-contract.ts）

/**
 * 配置快照的**显式契约**（#604）
 *
 * ## 为什么要有这个文件
 *
 * #294 时代快照的每一段都是「可选」的：`if (snapshot.skills) {...}` 缺段静默跳过，
 * 客户端继续用内置出厂表。那是**容错设计** —— 代价是客户端里活着一份影子数据：
 * 平时被快照盖住，快照缺段 / 缺行时悄悄顶上，表现为「运营在管理端改了，游戏里没变」，
 * 而且日志里一个字都没有。
 *
 * #603 把出厂数据的书写处逐域搬到服务端之后，客户端那几份影子数据**已经退场**：
 * `configs/` 里相应表是空的，回落 = 回落到空表 = 一个空着却看不出来的游戏。
 * 所以这里改成**显式契约**：段必须存在、形状必须正确，缺了就当场抛错。
 *
 * 判据的分界线（很重要，别把两者混起来）：
 * - **契约破坏**（段缺失 / 不是数组 / 关键段空表）→ 服务端代码有 bug，应该炸在 CI 或登录时，
 *   而不是被客户端兜住 —— 所以这里报错，`ConfigLoader` 把玩家挡在 Loading 界面并给重试；
 * - **合法数据状态**（运营把某张表清空 / 下架全部药品）→ 不是契约问题，`minRows` 只给
 *   那些「空 = 客户端立刻算不出来」的段留着。
 *
 * #1523：**空库本身也是合法状态**（#1518 起配置以库为唯一权威，运营可以先清空再逐域重建），
 * 所以「空 = 立刻算不出来」要按「算不出来会不会崩」重新掂量 —— 等级曲线缺了客户端连等级
 * 都推不出来（留 `minRows`），槽位表空只是没有穿戴格（能进图、别的照常），不该把人挡在 Loading。
 *
 * ## 与哪些地方联动（改这里的清单要一起过一遍）
 * - `tools/audit-snapshot-contract.cjs`：本清单 == 服务端 `GameConfigSnapshotDto` 的字段
 *   == `client-config.service.snapshot()` 实际返回的键。**这条是「服务端少发一段」的守点**。
 * - `configs/apply-snapshot.ts`：`applyConfigSnapshot` 第一句就调 `checkSnapshotContract`，
 *   校验不过直接抛 —— 所以函数体里不再有「缺段跳过」的分支。
 * - `ui/utils/net/ConfigLoader.ts`：把失败分成 network / contract 两类，都**不置「已加载」**，
 *   下次进图重试（一次抖动不该永久退化成空表）。
 */

/** 段形状：数组表 / 单值对象 */
export type SnapshotSectionKind = "array" | "object";

/** 契约里的一段 */
export interface SnapshotSectionSpec {
  /** 快照字段名（= 服务端 DTO 属性名 = `apply*` 消费的键） */
  key: keyof GameConfigSnapshot;
  /** 中文名（报错时给人看，别让玩家对着 `monsterPresentations` 猜） */
  label: string;
  /** 数组表还是单值对象 */
  kind: SnapshotSectionKind;
  /** 至少几行/几个键（缺省 0 = 允许空表）。**只给「空 = 客户端立刻算不出来」的段** */
  minRows?: number;
}

/**
 * 契约清单（**唯一书写处**）
 *
 * 顺序与 `server/src/modules/game-config/client-config.service.ts` 的返回顺序一致，
 * 便于两边对读；`tools/audit-snapshot-contract.cjs` 按下面的字面量形式解析，
 * 加段时保持「一段一行、key/label/kind 按此顺序」。
 */
export const SNAPSHOT_SECTIONS: SnapshotSectionSpec[] = [
  { key: "titles", label: "称号配置", kind: "array" },
  { key: "iconDisplay", label: "图标展示配置", kind: "array" },
  { key: "souls", label: "战魂配置", kind: "array" },
  { key: "ranks", label: "军衔配置", kind: "array" },
  { key: "rebirths", label: "转生配置", kind: "array" },
  // 六道轮回（#2148）：客户端本批不消费，但照样列进契约 —— 少发这段说明 snapshot() 被人动过
  { key: "samsaraPaths", label: "六道轮回配置", kind: "array" },
  { key: "nobles", label: "贵族档位", kind: "array" },
  { key: "equipments", label: "装备基础件", kind: "array" },
  { key: "drugs", label: "药品配置", kind: "array" },
  { key: "moneyItems", label: "货币道具", kind: "array" },
  { key: "giftPacks", label: "礼包", kind: "array" },
  { key: "levelScrolls", label: "升级卷轴", kind: "array" },
  { key: "skillBooks", label: "技能书", kind: "array" },
  { key: "returnStones", label: "回城石", kind: "array" },
  // 副本配置（后台「副本配置」页）：客户端按这段画副本入口列表，
  // 能不能进 / 扣次数 / 通关结算都在服务端（WS `dungeonEnter`）
  { key: "dungeons", label: "副本配置", kind: "array" },
  { key: "redPackets", label: "红包", kind: "array" },
  { key: "items", label: "物品与材料", kind: "array" },
  { key: "monsters", label: "怪物基础数据", kind: "array" },
  { key: "monsterCards", label: "怪物卡片配置", kind: "array" },
  { key: "monsterCardStars", label: "卡片星级合成规则", kind: "array" },
  { key: "cardLevels", label: "卡片数量升级门槛", kind: "array" },
  { key: "monsterPresentations", label: "怪物资源与表现", kind: "array" },
  { key: "npcs", label: "NPC 数据", kind: "array" },
  { key: "fashions", label: "时装配置", kind: "array" },
  { key: "levelCurves", label: "等级曲线", kind: "array", minRows: 1 },
  { key: "growthScalars", label: "成长标量", kind: "array" },
  { key: "combatWeights", label: "战斗力权重", kind: "object" },
  { key: "mallCategories", label: "商城分类", kind: "array" },
  { key: "mallGoods", label: "商城上架商品", kind: "array" },
  // 下面三段客户端**不消费**（掉落结算在服务端、成就进度走 /achievements/me），
  // 但照样列进契约：它们少发说明 `snapshot()` 的 return 被人动过 ——
  // 那是「所有段都可能缺」的早期信号，比事后追某一段为什么没到便宜得多。
  { key: "dropTables", label: "具名掉落表", kind: "array" },
  { key: "monsterDrops", label: "每怪掉落配置", kind: "array" },
  { key: "skills", label: "技能配置", kind: "array" },
  { key: "statuses", label: "状态配置", kind: "array" },
  { key: "quests", label: "任务配置", kind: "array" },
  { key: "achievements", label: "成就配置", kind: "array" },
  { key: "maps", label: "地图玩法配置", kind: "array" },
  { key: "mapTypes", label: "地图类型分组", kind: "array" },
  { key: "worldMapNodes", label: "世界地图节点", kind: "array" },
  { key: "worldMapEdges", label: "世界地图连线", kind: "array" },
  { key: "uiEffects", label: "界面特效参数", kind: "array" },
  { key: "equipmentSlots", label: "装备槽位表", kind: "array" },
  { key: "equipmentMeta", label: "装备规则", kind: "object" },
  { key: "runtimeParams", label: "运行时参数", kind: "object" },
  { key: "guideSteps", label: "新手引导步骤", kind: "array" },
  // #2391：动作速度与走跑速度（全局兜底默认；技能等级 / 逐怪覆盖优先）
  { key: "speedSettings", label: "动作速度与移动速度", kind: "object" },
  { key: "audio", label: "音效配置", kind: "array" },
  { key: "equipmentAppearance", label: "装备边框与详情背景", kind: "object" },
];

/** 一处契约问题（key + 中文名 + 原因，直接拼进日志与界面） */
export interface SnapshotProblem {
  key: string;
  label: string;
  reason: string;
}

/**
 * 校验快照是否符合契约，返回**全部**问题（空数组 = 通过）
 *
 * 一次列全而不是遇到第一个就抛：服务端漏发往往是「某次改动把 return 里几行一起删了」，
 * 只报第一条会让人改一轮跑一轮。
 */
export function checkSnapshotContract(snapshot: unknown): SnapshotProblem[] {
  const problems: SnapshotProblem[] = [];
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    return [{ key: "snapshot", label: "配置快照", reason: `不是一个对象（拿到的是 ${describeValue(snapshot)}）` }];
  }
  const source = snapshot as Record<string, unknown>;
  for (const spec of SNAPSHOT_SECTIONS) {
    const raw = source[spec.key as string];
    if (raw === undefined || raw === null) {
      problems.push({ key: spec.key as string, label: spec.label, reason: "整段缺失" });
      continue;
    }
    if (spec.kind === "array") {
      if (!Array.isArray(raw)) {
        problems.push({ key: spec.key as string, label: spec.label, reason: `应该是数组，拿到的是 ${describeValue(raw)}` });
        continue;
      }
      if (spec.minRows && raw.length < spec.minRows) {
        problems.push({ key: spec.key as string, label: spec.label, reason: `至少要有 ${spec.minRows} 行，实际 ${raw.length} 行` });
      }
      continue;
    }
    if (Array.isArray(raw) || typeof raw !== "object") {
      problems.push({ key: spec.key as string, label: spec.label, reason: `应该是对象，拿到的是 ${describeValue(raw)}` });
      continue;
    }
    // 单值对象各段各自的形状要求写在这里（比泛型写法好读）
    if (spec.key === "equipmentMeta") collectEquipmentMetaProblems(raw as Record<string, unknown>, problems);
    if (spec.key === "equipmentAppearance") collectEquipmentAppearanceProblems(raw as Record<string, unknown>, problems);
    // #2391：动作速度与走跑速度（各项上下限与 server common/constants/speed-settings 同值）
    if (spec.key === "speedSettings") collectSpeedSettingsProblems(raw as Record<string, unknown>, problems);
  }
  return problems;
}

/**
 * 装备规则的形状检查（#603 第九域踩过的坑）
 *
 * 倍率数组是**展开档数**的依据：空了客户端一件变体都展开不出来，装备表整个是空的，
 * 而且不报错 —— 正是「必须由契约拦住」的那一类。文案数组必须与倍率同长，
 * 否则某一档的品质名会取到 undefined（背包里显示成空字符串）。
 */
function collectEquipmentMetaProblems(meta: Record<string, unknown>, problems: SnapshotProblem[]): void {
  const pairs: Array<[string, string]> = [
    ["prefixRates", "prefixLabels"],
    ["suffixRates", "suffixLabels"],
  ];
  for (const [ratesKey, labelsKey] of pairs) {
    const rates = meta[ratesKey] as unknown;
    const labels = meta[labelsKey] as unknown;
    if (!Array.isArray(rates) || rates.length === 0) {
      problems.push({ key: "equipmentMeta", label: "装备规则", reason: `${ratesKey} 为空（倍率决定展开档数，空了一件变体都出不来）` });
      continue;
    }
    // 落库时 <= 0 的倍率会被 filter 掉（见 growth.applyEquipmentRules）——
    // 全 0 的倍率数组在契约层看着「有值」，落完却仍是空表，属于同一类静默失败
    if (rates.some((rate) => typeof rate !== "number" || !(rate > 0))) {
      problems.push({ key: "equipmentMeta", label: "装备规则", reason: `${ratesKey} 里有非正数（落库时会被滤掉，变成空倍率）` });
      continue;
    }
    if (!Array.isArray(labels) || labels.length !== rates.length) {
      problems.push({
        key: "equipmentMeta",
        label: "装备规则",
        reason: `${labelsKey} 与 ${ratesKey} 长度不一致（${Array.isArray(labels) ? labels.length : "非数组"} vs ${rates.length}）`,
      });
    }
  }
  // 文字颜色（#720 / #724）：可空（= 客户端不染色，无本地兜底色）；给了就得与文案等长，
  // 否则多出来的档会渲染成「不染色」的白字
  for (const [colorsKey, labelsKey] of [["prefixColors", "prefixLabels"], ["suffixColors", "suffixLabels"]] as const) {
    const colors = meta[colorsKey] as unknown;
    if (colors === undefined || colors === null) continue; // 老快照没这一段 = 不染色
    const labels = meta[labelsKey];
    if (Array.isArray(colors) && colors.length > 0 && Array.isArray(labels) && colors.length !== labels.length) {
      problems.push({
        key: "equipmentMeta",
        label: "装备规则",
        reason: `${colorsKey}（${colors.length} 项）与 ${labelsKey}（${labels.length} 项）长度不一致 —— 颜色要与文案同下标`,
      });
    }
  }
}

/**
 * 装备外观的形状检查（#695）
 *
 * 四组映射数组必须在：`borders` / `backgrounds` 是前后缀组合表（缺了对应品质整个没光效），
 * `customBorders` / `customBackgrounds` 是自定义表（允许为空）。条目级的合法性
 * （key 格式 / 组合覆盖度）由服务端 DTO 保证，客户端 apply 层还会再卡一遍 ——
 * 这里只拦「整段形状不对」的服务端 bug。
 */
function collectEquipmentAppearanceProblems(appearance: Record<string, unknown>, problems: SnapshotProblem[]): void {
  const pairs: Array<[string, string]> = [
    ["borders", "边框映射"],
    ["backgrounds", "详情背景映射"],
    ["customBorders", "边框自定义表"],
    ["customBackgrounds", "详情背景自定义表"],
  ];
  for (const [key, label] of pairs) {
    if (!Array.isArray(appearance[key])) {
      problems.push({ key: "equipmentAppearance", label: "装备边框与详情背景", reason: `${key} 不是数组（${label}没法重建）` });
    }
  }
}

/** 值的人话描述（报错用：区分 undefined / null / 字符串 / 数字） */
function describeValue(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (Array.isArray(value)) return `数组(${value.length})`;
  return typeof value;
}

/**
 * 把问题拼成一行行可读文本（日志与界面共用同一份措辞）
 *
 * 每行形如 `缺少「技能配置」（skills）：整段缺失` —— 报错里带 key 与中文名两样，
 * 服务端开发按 key 找代码、运营 / 玩家按中文名知道是哪块内容。
 */
export function snapshotContractMessage(problems: SnapshotProblem[]): string {
  if (problems.length === 0) return "";
  return problems
    .map((problem) => `${problem.reason === "整段缺失" ? "缺少" : "异常"}「${problem.label}」（${problem.key}）：${problem.reason}`)
    .join("；");
}
//#endregion

//#region 1 · 称号（原 configs/title.ts）

/**
 * 称号运行时表（#590 起客户端**零本地数据**）
 *
 * 数据唯一来源是服务端 `titles` 表（书写处 = 数据库，
 * 管理端可改），进游戏时随快照 `titles` 段整表下发 —— 这里只剩运行时容器与取值函数，
 * 不再有任何称号数据或派生公式（等效等级映射搬去了服务端种子）。
 *
 * 口径与怪物（#588）、地图（#573）一致：
 * - **整表重建**（先清空再按行填，数组引用不变）：快照里没有的阶就是服务端没有的阶，
 *   留着本地旧行会让「管理端删了一阶」在客户端变成幽灵卡片；
 * - **快照先于预载必到**（`Loading` 场景里 `loadGameConfig()` 在 `PreloadManager` 之前，#604），
 *   称号弹窗 / 头顶名牌 / 预加载全部在进游戏后才读这张表，空表窗口玩家看不到。
 */

/**
 * 升级链的一步（**三条成长线共用**：称号 / 战魂 / 军衔）
 *
 * - `next`   → 链上的下一档（升级按钮、价格预检、下一级增量都按它走）
 * - `maxed`  → 已在链尾（真的没有下一档了）
 * - `locked` → 当前档不在链上（运营把玩家已有的称号切出了 upgrade 渠道，或把这一档从链上删了）
 * - `closed` → 链本身是空的（运营一档都没开放）
 *
 * 这四种必须分开，别为了少写一个分支把它们并成「不能升了」：
 * 满级是玩家的进度、断链是运营改了配置、未开放是功能还没上线 —— 玩家看到的提示完全不同。
 * 服务端同一口径见 `roles.service.resolveGrowthTarget`（GROWTH_CHANNEL_LOCKED / 链尾 null）。
 */
export type GrowthStep<T> =
  | { kind: "next"; config: T }
  | { kind: "maxed" }
  | { kind: "locked" }
  | { kind: "closed" };

/**
 * 在一条升级链上找当前档的下一步
 *
 * `chain` 必须**已经排好序**（称号传按 `upgrade_order` 排的 `titleUpgradeChain`；
 * 战魂与军衔传按阶升序的 `soulUpgradeChain` / `rankLevels`）。`current = 0` 表示还没开始（返回链首）；
 * 当前档在链上找不到 = 断链（locked），不是满级；链为空 = 未开放（closed）。
 *
 * `keyOf` 是「这一档的身份」：称号取 `id`（#1727 起没有等级号）、战魂 / 军衔取 `level`。
 * 默认按 `level` 取，老调用点不用改。
 */
export function growthStepOf<T>(
  chain: readonly T[],
  current: string | number,
  keyOf: (item: T) => string | number = (item) => (item as { level: number }).level,
): GrowthStep<T> {
  if (chain.length === 0) return { kind: "closed" };
  // 空白档位：称号是空串（没有「第 0 档」），战魂 / 军衔是 0
  if (current === 0 || current === "") return { kind: "next", config: chain[0] };
  const index = chain.findIndex((config) => keyOf(config) === current);
  if (index < 0) return { kind: "locked" };
  const next = chain[index + 1];
  return next ? { kind: "next", config: next } : { kind: "maxed" };
}

/** 称号档位序列（按行 id 排；快照到达前为空表） */
export const titleLevels: TitleLevelConfig[] = [];

/**
 * 称号升级链（**只含 `acquireChannel === "upgrade"` 的行**，按 `upgradeOrder` 升序）
 *
 * 判据只看渠道（与服务端 `listUpgrade` 同口径）；链序缺失的行排最前（= SQLite NULL 在前）。
 * 与 `titleLevels` 一样整表重建、数组引用不变（消费方存的引用不会失效）。
 * 称号弹窗的左列表、升级按钮、「下一级增量」全部按这条链走 ——
 * **运营没放出的等级不会出现在弹窗里**（以前是全量 34 阶都画出来，
 * 玩家会看到一串点不动的空档，与后台配置对不上）。
 *
 * 管理端口径：称号列表里把渠道改成「称号升级」→ 服务端分配链尾序号 → 这里多一行；
 * 在「称号成长列表」里拖动 → 这里顺序跟着变；改价 → `bindGold` 跟着变（同一个快照）。
 */
export const titleUpgradeChain: TitleLevelConfig[] = [];

/** 从 titleLevels 重建升级链（applyTitleRows 末尾调用；**不要**在别处 push，链只能由表派生） */
function rebuildTitleUpgradeChain(): void {
  titleUpgradeChain.length = 0;
  for (const config of titleLevels) {
    // 判据只看渠道，与服务端 `title.repository.listUpgrade`（`WHERE acquire_channel = 'upgrade'`）保持同一口径：
    // 客户端多一条「必须有 upgradeOrder」会让手工改库 / 老数据在后台看得见、游戏里却没有
    if (config.acquireChannel !== "upgrade") continue;
    titleUpgradeChain.push(config);
  }
  // 链序缺失的行排最前（SQLite 的 `ORDER BY upgrade_order ASC` 也是 NULL 在前）—— 两端顺序一致
  titleUpgradeChain.sort((a, b) => (a.upgradeOrder ?? -1) - (b.upgradeOrder ?? -1));
  rebuildTitleWardrobeCatalog();
}

/**
 * 称号总览「全部」页签的展示清单（#1428）：titles 表**全量**，不只升级链
 *
 * 排序：升级链在前（链序），grant（运营发放）/ unavailable（未放出）渠道按等级号在后。
 * 非升级链档目前没有获得途径（发放流程未做、佩戴校验也只认升级链），
 * 总览里按「未获得」压暗展示 —— 只做展示，渠道语义与获得途径以后另开。
 * 与 `titleUpgradeChain` 一样整表重建、数组引用不变。
 */
export const titleWardrobeCatalog: TitleLevelConfig[] = [];

/** 从 titleLevels 重建总览全量清单（rebuildTitleUpgradeChain 末尾调用；**不要**在别处 push） */
function rebuildTitleWardrobeCatalog(): void {
  titleWardrobeCatalog.length = 0;
  titleWardrobeCatalog.push(...titleUpgradeChain);
  // 非升级链档按服务端下发顺序排在后面（行 id 是 UUID，没有可比的数值顺序）
  const rest = titleLevels.filter((config) => config.acquireChannel !== "upgrade");
  titleWardrobeCatalog.push(...rest);
}

/**
 * 快照 `titles` 段 → 运行时表（**整表重建**；消费方拿到的 `titleLevels` 引用不变）
 *
 * 快照行属性是 {min,max} 区间对象，这里转回客户端一直用的元组 `[min, max]`。
 */
export function applyTitleRows(rows: TitleRow[]): void {
  titleLevels.length = 0;
  for (const row of rows) {
    if (!row || typeof row.id !== "string") continue;
    const range = (source: { min: number; max: number }): [number, number] => [source.min, source.max];
    // 管理端配的升级所需道具清单（服务端已收口；这里只做形状防御，不派生任何数据）
    const costs = Array.isArray(row.costs) ? row.costs.filter((cost) => cost && cost.kind === "item") : [];
    titleLevels.push({
      id: row.id,
      label: String(row.label ?? ""),
      description: String(row.description ?? ""),
      bindGold: Number(row.bindGold) || 0,
      costs,
      animation: String(row.animation ?? ""),
      animationFrameRate: Number(row.animationFrameRate) || 10,
      // 渠道与链序原样保留：链的可见范围与顺序都由运营在管理端决定，客户端不做二次判断
      acquireChannel: (row.acquireChannel ?? "unavailable") as TitleAcquireChannel,
      upgradeOrder: typeof row.upgradeOrder === "number" ? row.upgradeOrder : null,
      attributes: {
        maxHp: Number(row.attributes?.maxHp) || 0,
        hpRecover: Number(row.attributes?.hpRecover) || 0,
        physicalAttack: range(row.attributes?.physicalAttack ?? { min: 0, max: 0 }),
        magicAttack: range(row.attributes?.magicAttack ?? { min: 0, max: 0 }),
        taoistAttack: range(row.attributes?.taoistAttack ?? { min: 0, max: 0 }),
        physicalDefense: range(row.attributes?.physicalDefense ?? { min: 0, max: 0 }),
        magicDefense: range(row.attributes?.magicDefense ?? { min: 0, max: 0 }),
        taoistDefense: range(row.attributes?.taoistDefense ?? { min: 0, max: 0 }),
      } satisfies TitleAttributes,
    });
  }
  rebuildTitleUpgradeChain();
}


/**
 * 称号属性列表的显示名与顺序（称号弹窗右侧面板，与战魂同一套短名）
 * 数组即顺序，key 为 TitleAttributes 的字段名
 */
export const titleAttributeLabels: { key: keyof TitleAttributes; label: string }[] = [
  { key: "maxHp", label: "生命" },
  { key: "physicalAttack", label: "物攻" },
  { key: "magicAttack", label: "魔攻" },
  { key: "taoistAttack", label: "道攻" },
  { key: "physicalDefense", label: "物防" },
  { key: "magicDefense", label: "魔防" },
  { key: "taoistDefense", label: "道防" },
  { key: "hpRecover", label: "回血" },
];

/**
 * 取某个称号（按行 id）
 * @param id 称号行 id（空串返回 null，表示尚未激活称号；快照未到时也返回 null）
 */
export function getTitleLevel(id: string): TitleLevelConfig | null {
  if (!id) return null;
  return titleLevels.find((config) => config.id === id) ?? null;
}

/**
 * 称号的下一步：链上下一档 / 已到链尾 / 断链
 *
 * 弹窗、价格预检、服务端请求的 `targetLevel` 全部走这里 ——
 * **不要写 `role.title + 1`**：行 id 只是身份，运营拖过顺序或没放出中间档时，
 * `id + 1` 会指向一个不在链上的档，服务端会以「目标档位不合法」拒绝。
 */
export function nextTitleUpgrade(current: string): GrowthStep<TitleLevelConfig> {
  return growthStepOf(titleUpgradeChain, current, (item) => item.id);
}
//#endregion

//#region 2 · 战魂（原 configs/soul.ts）

/**
 * 战魂运行时表（#590 起客户端**零本地数据**）
 *
 * 数据唯一来源是服务端 `souls` 表（书写处 = 数据库，
 * 逐级明文表在服务端；管理端可改），进游戏时随快照 `souls` 段整表下发。
 * 这里只剩运行时容器与取值函数，不再有任何战魂数据。
 *
 * 口径与称号（#590）一致：整表重建、快照先于预载必到、空表窗口玩家看不到。
 */

/** 战魂等级序列（level 从 1 开始连续；快照到达前为空表） */
export const soulLevels: SoulLevelConfig[] = [];

/**
 * 战魂升级链（全量，按阶数升序 —— 与军衔同口径）
 *
 * 战魂没有「获得渠道」概念，每一阶都在链上；管理端 起没有成长列表（不能拖序），
 * 升级链就是阶数顺序。弹窗列表、升级按钮、下一阶增量都按这条链走。
 * 与 `soulLevels` 一样整表重建、数组引用不变。
 */
export const soulUpgradeChain: SoulLevelConfig[] = [];

/** 从 soulLevels 重建升级链（applySoulRows 末尾调用；链只能由表派生） */
function rebuildSoulUpgradeChain(): void {
  soulUpgradeChain.length = 0;
  for (const config of soulLevels) soulUpgradeChain.push(config);
  soulUpgradeChain.sort((a, b) => a.level - b.level);
}

/**
 * 快照 `souls` 段 → 运行时表（**整表重建**；消费方拿到的 `soulLevels` 引用不变）
 */
export function applySoulRows(rows: SoulRow[]): void {
  soulLevels.length = 0;
  for (const row of rows) {
    if (!row || typeof row.level !== "number") continue;
    const range = (source: { min: number; max: number }): [number, number] => [source.min, source.max];
    // 管理端配的升级所需道具清单（服务端已收口；这里只做形状防御，不派生任何数据）
    const costs = Array.isArray(row.costs) ? row.costs.filter((cost) => cost && cost.kind === "item") : [];
    soulLevels.push({
      level: row.level,
      label: String(row.label ?? ""),
      description: String(row.description ?? ""),
      bindGold: Number(row.bindGold) || 0,
      costs,
      animation: String(row.animation ?? ""),
      animationFrameRate: Number(row.animationFrameRate) || 10,
      attributes: {
        maxHp: Number(row.attributes?.maxHp) || 0,
        hpRecover: Number(row.attributes?.hpRecover) || 0,
        physicalAttack: range(row.attributes?.physicalAttack ?? { min: 0, max: 0 }),
        magicAttack: range(row.attributes?.magicAttack ?? { min: 0, max: 0 }),
        taoistAttack: range(row.attributes?.taoistAttack ?? { min: 0, max: 0 }),
        physicalDefense: range(row.attributes?.physicalDefense ?? { min: 0, max: 0 }),
        magicDefense: range(row.attributes?.magicDefense ?? { min: 0, max: 0 }),
        taoistDefense: range(row.attributes?.taoistDefense ?? { min: 0, max: 0 }),
      } satisfies SoulAttributes,
    });
  }
  soulLevels.sort((a, b) => a.level - b.level);
  rebuildSoulUpgradeChain();
}


/**
 * 战魂属性列表的显示名与顺序（战魂弹窗右侧面板）
 * 用短名（生命/物攻…）：面板窄，且与角色信息弹窗的属性列表（configs/good.goodShowAttributesLabel 全名）互不干扰
 */
export const soulAttributeLabels: { key: keyof SoulAttributes; label: string }[] = [
  { key: "maxHp", label: "生命" },
  { key: "physicalAttack", label: "物攻" },
  { key: "magicAttack", label: "魔攻" },
  { key: "taoistAttack", label: "道攻" },
  { key: "physicalDefense", label: "物防" },
  { key: "magicDefense", label: "魔防" },
  { key: "taoistDefense", label: "道防" },
  { key: "hpRecover", label: "回血" },
];

/**
 * 取某等级的战魂配置
 * @param level 战魂等级（0 或负数返回 null，表示尚未激活战魂；快照未到时也返回 null）
 */
export function getSoulLevel(level: number): SoulLevelConfig | null {
  if (level < 1) return null;
  return soulLevels.find((config) => config.level === level) ?? null;
}

/**
 * 战魂的下一步：链上下一阶 / 已到链尾 / 断链（断链 = 当前阶被运营从链上挪走了）
 *
 * 与称号同一口径，**不要写 `role.soulOfWar + 1`**。
 */
export function nextSoulUpgrade(current: number): GrowthStep<SoulLevelConfig> {
  return growthStepOf(soulUpgradeChain, current);
}
//#endregion

//#region 3 · 军衔（原 configs/rank.ts）

/**
 * 军衔运行时表（#590 起客户端**零本地数据**）
 *
 * 数据唯一来源是服务端 `ranks` 表（书写处 = 数据库，
 * 10 大段 × 10 阶与等效等级插值公式都在服务端；管理端可改文案与价格），
 * 进游戏时随快照 `ranks` 段整表下发（含 `tier` 大段名）。
 * 这里只剩运行时容器与取值函数，不再有任何军衔数据或插值公式。
 *
 * 口径与称号 / 战魂（#590）一致：整表重建、快照先于预载必到、空表窗口玩家看不到。
 */

/** 军衔阶数序列（level 从 1 连续到 100；快照到达前为空表） */
export const rankLevels: RankLevelConfig[] = [];

/**
 * 快照 `ranks` 段 → 运行时表（**整表重建**；消费方拿到的 `rankLevels` 引用不变）
 */
export function applyRankRows(rows: RankRow[]): void {
  rankLevels.length = 0;
  for (const row of rows) {
    if (!row || typeof row.level !== "number") continue;
    const range = (source: { min: number; max: number }): [number, number] => [source.min, source.max];
    // 管理端配的晋升所需道具清单（服务端已收口；这里只做形状防御，不派生任何数据）
    const costs = Array.isArray(row.costs)
      ? row.costs.filter((cost) => cost && cost.kind === "item")
      : [];
    rankLevels.push({
      level: row.level,
      label: String(row.label ?? ""),
      tier: String(row.tier ?? ""),
      description: String(row.description ?? ""),
      bindGold: Number(row.bindGold) || 0,
      costs,
      attributes: {
        maxHp: Number(row.attributes?.maxHp) || 0,
        hpRecover: Number(row.attributes?.hpRecover) || 0,
        physicalAttack: range(row.attributes?.physicalAttack ?? { min: 0, max: 0 }),
        magicAttack: range(row.attributes?.magicAttack ?? { min: 0, max: 0 }),
        taoistAttack: range(row.attributes?.taoistAttack ?? { min: 0, max: 0 }),
        physicalDefense: range(row.attributes?.physicalDefense ?? { min: 0, max: 0 }),
        magicDefense: range(row.attributes?.magicDefense ?? { min: 0, max: 0 }),
        taoistDefense: range(row.attributes?.taoistDefense ?? { min: 0, max: 0 }),
      } satisfies RankAttributes,
    });
  }
  rankLevels.sort((a, b) => a.level - b.level);
}

/** 军衔表内的最大阶数（快照到达前为 0；「还能不能进」问 nextRankUpgrade） */
export function rankMaxLevel(): number {
  return rankLevels.length;
}

/**
 * 军衔属性列表的显示名与顺序（军衔弹窗右侧面板，与战魂/称号同一套短名）
 * 数组即顺序，key 为 RankAttributes 的字段名
 */
export const rankAttributeLabels: { key: keyof RankAttributes; label: string }[] = [
  { key: "maxHp", label: "生命" },
  { key: "physicalAttack", label: "物攻" },
  { key: "magicAttack", label: "魔攻" },
  { key: "taoistAttack", label: "道攻" },
  { key: "physicalDefense", label: "物防" },
  { key: "magicDefense", label: "魔防" },
  { key: "taoistDefense", label: "道防" },
  { key: "hpRecover", label: "回血" },
];

/**
 * 取某阶的军衔配置
 * @param level 军衔阶数（0 或负数返回 null，表示尚未授衔；快照未到时也返回 null）
 */
export function getRankLevel(level: number): RankLevelConfig | null {
  if (level < 1) return null;
  return rankLevels.find((config) => config.level === level) ?? null;
}

/**
 * 军衔的下一步：下一阶 / 已到链尾 / 断链
 *
 * 军衔**没有** `upgradeOrder`（100 阶天然按阶就是链，管理端也不让拖动），
 * 但走同一个三态口径 —— 三条成长线的调用形态保持一致，以后再加一条线不用另起一套。
 */
export function nextRankUpgrade(current: number): GrowthStep<RankLevelConfig> {
  return growthStepOf(rankLevels, current);
}
//#endregion

//#region 3b · 转生（#1781 服务端 / #1787 弹窗）

/**
 * 转生阶段表（一行 = 一转；快照到达前为空表）
 *
 * 数据唯一来源是服务端 `rebirths` 表，随快照 `rebirths` 段整表下发（按 `times` 升序）。
 * 客户端只用它画转生弹窗：左侧各转卡片、中栏这一转的条件、右栏倍率与门槛。
 * **「能不能转」的最终判据不在这里** —— 角色快照带 `role.nextRebirth`（服务端算好的
 * 下一转门槛 / 倍率）与 `role.level`，点「转生」时服务端还会再判一次（乐观锁 + 等级）。
 *
 * 为什么不像称号那样在客户端推「下一转」：转生次数是玩家存档里的 `reborn`，
 * 它 +1 才是下一转；而门槛在管理端随时能改 —— 客户端本地再算一遍就是第二个真相。
 */
export const rebirthStages: RebirthStageConfig[] = [];

/**
 * 快照 `rebirths` 段 → 运行时表（**整表重建**，数组引用不变）
 *
 * 空表 = 运营一转都没配（合法状态）：弹窗会显示空列表占位，`role.nextRebirth` 为 null，
 * 转生按钮置灰 —— 与「空表 = 没配」的全局口径一致，不回落任何出厂值。
 */
export function applyRebirthRows(rows: RebirthRow[]): void {
  rebirthStages.length = 0;
  for (const row of rows) {
    if (!row || typeof row.times !== "number") continue;
    // 管理端配的转生材料清单（服务端已收口；这里只做形状防御，不派生任何数据）
    const costs = Array.isArray(row.costs)
      ? row.costs.filter((cost) => cost && cost.kind === "item")
      : [];
    rebirthStages.push({
      times: row.times,
      label: String(row.label ?? ""),
      levelNeed: Number(row.levelNeed) || 0,
      bindGoldCost: Math.max(0, Math.floor(Number(row.bindGoldCost) || 0)),
      costs,
    });
  }
  // 服务端已按 times 升序下发；这里再排一次，只防手工改库把顺序写乱
  rebirthStages.sort((a, b) => a.times - b.times);
}

/**
 * 取某一转的配置
 * @param times 第几转（1 起；0 / 负数返回 null，表示还没转过）
 */
export function getRebirthStage(times: number): RebirthStageConfig | null {
  if (times < 1) return null;
  return rebirthStages.find((stage) => stage.times === times) ?? null;
}

/**
 * 下一转（玩家已转 `reborn` 次 → 找 `reborn + 1`）
 *
 * 没有下一转返回 null（转到头 / 运营还没配这一转）。**不按数组下标推**：
 * 手工改库或删行之后号段可能不连续，按下标会让「第 3 转」变成第 2 行。
 */
export function nextRebirthStage(reborn: number): RebirthStageConfig | null {
  return getRebirthStage(Math.max(0, Math.floor(reborn || 0)) + 1);
}
//#endregion

//#region 3c · 贵族档位（#1798 服务端 / #1803 客户端显示）

/**
 * 贵族档位表（一行 = 一档；快照到达前为空表）
 *
 * 数据唯一来源是服务端 `nobles` 表，随快照 `nobles` 段整表下发（按 threshold 升序）。
 * 客户端只用它画角色信息弹窗与 HUD 的「当前档 / 下一档 / 充值进度」；
 * **特权激活不在这里** —— 服务端 `NobleRepository.highestAtOrBelow` 读时现算
 * （`threshold <= rechargeTotal` 取最高档，同阈值按 id 取大），改阈值下一次读就换档。
 * 这里照同一套口径算「显示档」，改完两端不会对不上。
 */
export const nobleTiers: NobleTierConfig[] = [];

/** 快照里的称号关联 → 展示简介（缺字段兜底；服务端没展开 / 已删 = null） */
function normalizeNobleTitle(raw: NobleTitleBrief | null | undefined): NobleTitleBrief | null {
  if (!raw || typeof raw !== "object") return null;
  return {
    id: String(raw.id ?? ""),
    label: String(raw.label ?? ""),
    description: String(raw.description ?? ""),
    animation: String(raw.animation ?? ""),
  };
}

/** 快照里的特效关联 → 展示记录（缺字段兜底；服务端没展开 / 已删 = null） */
function normalizeNobleEffect(raw: NobleEffectRecord | null | undefined): NobleEffectRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const resource = String(raw.resource ?? "");
  if (!resource) return null;
  return {
    id: String(raw.id ?? ""),
    name: String(raw.name ?? ""),
    resource,
    action: String(raw.action ?? ""),
    playMode: String(raw.playMode ?? "loop"),
    duration: Math.max(0, Number(raw.duration) || 0),
    layer: String(raw.layer ?? "over"),
    offsets: Array.isArray(raw.offsets)
      ? raw.offsets.map((item) => ({ x: Number(item?.x) || 0, y: Number(item?.y) || 0 }))
      : [],
    scale: Number(raw.scale) > 0 ? Number(raw.scale) : 1,
  };
}

/**
 * 快照 `nobles` 段 → 运行时表（**整表重建**，数组引用不变）
 *
 * 空表 = 运营一档都没配（合法状态）：显示「贵族暂未开放」、进度条置灰，
 * 不回落任何出厂档位（与全局「空表 = 没配」口径一致）。
 */
export function applyNobleRows(rows: NobleRow[]): void {
  nobleTiers.length = 0;
  for (const row of rows) {
    if (!row || typeof row.threshold !== "number") continue;
    nobleTiers.push({
      id: String(row.id ?? ""),
      label: String(row.label ?? ""),
      description: String(row.description ?? ""),
      icon: String(row.icon ?? ""),
      threshold: Math.max(0, Math.floor(row.threshold)),
      statusIds: Array.isArray(row.statusIds) ? row.statusIds.map(String) : [],
      // 折扣倍率（#1957）：0.9 = 9 折；坏值按 0（不打折），文案由 nobleDiscountLabel 现算
      discount: Number(row.discount) > 0 ? Number(row.discount) : 0,
      titleId: String(row.titleId ?? ""),
      effectId: String(row.effectId ?? ""),
      title: normalizeNobleTitle(row.title as unknown as NobleTitleBrief | null | undefined),
      effect: normalizeNobleEffect(row.effect as unknown as NobleEffectRecord | null | undefined),
    });
  }
  // 服务端已按 threshold, id 升序下发；这里再排一次，只防手工改库把顺序写乱
  nobleTiers.sort((a, b) => a.threshold - b.threshold || a.id.localeCompare(b.id));
}

/**
 * 当前档：与服务端 `highestAtOrBelow` 同一口径 —— `threshold <= 额度` 里最大的一档，
 * 同阈值并列按 id 取大。额度没到任何档 / 空表返回 null。
 */
export function nobleTierAt(rechargeTotal: number): NobleTierConfig | null {
  const value = Math.max(0, Math.floor(Number(rechargeTotal) || 0));
  let found: NobleTierConfig | null = null;
  for (const tier of nobleTiers) {
    if (tier.threshold > value) continue;
    if (!found || tier.threshold > found.threshold || (tier.threshold === found.threshold && tier.id.localeCompare(found.id) > 0)) found = tier;
  }
  return found;
}

/**
 * 额度已达的**全部**贵族档配的称号 id（#1993：达过就永久拥有，升档不回收低档）
 *
 * 与服务端 `nobleTiersAtOrBelow` + `nobleGrantOf` 同一判据（阈值 <= 额度、`titleId != ""`、
 * 去重、从低到高），客户端称号总览按它标「已获得」—— 与服务端佩戴校验同口径，
 * 不会再出现「总览亮着、佩戴却被 409」。特效 / 折扣仍只认最高档（`nobleTierAt`）。
 */
export function nobleTitlesAt(rechargeTotal: number): string[] {
  const value = Math.max(0, Math.floor(Number(rechargeTotal) || 0));
  const titles: string[] = [];
  for (const tier of nobleTiers) {
    if (tier.threshold > value) continue;
    const id = String(tier.titleId ?? "");
    // 与 `nobleGrantOf` 同一判据：只认 title_id（关联记录是否还在由称号清单自己判 ——
    // 被删的 id 在总览里根本匹配不到任何条目）
    if (!id || titles.indexOf(id) >= 0) continue;
    titles.push(id);
  }
  return titles;
}

/**
 * 下一档：阈值严格大于「当前档阈值」的第一档（已按 threshold, id 升序）。
 *
 * 当前档为 null（额度还没到最低档）时返回第一档；已是最高档返回 null。
 * 同阈值的并列档不算「下一档」（它们给出的是同一档位，只是 id 不同）。
 */
export function nextNobleTier(current: NobleTierConfig | null): NobleTierConfig | null {
  if (nobleTiers.length === 0) return null;
  if (!current) return nobleTiers[0];
  return nobleTiers.find((tier) => tier.threshold > current.threshold) ?? null;
}

/**
 * 充值进度（本档 → 下一档）：`start = 当前档阈值`，`end = 下一档阈值`。
 *
 * - 额度没到最低档：start = 0，end = 第一档阈值，按已充值比例推进
 * - 已是最高档：start = 当前档阈值，end = value（保证 ratio = 1，显示「已达最高档」）
 * - 运营没配档：start = end = 0，ratio = 1，由 UI 分支显示「暂未开放」而不是一条满条
 */
export function nobleProgress(rechargeTotal: number): NobleProgress {
  const value = Math.max(0, Math.floor(Number(rechargeTotal) || 0));
  const current = nobleTierAt(value);
  const next = nextNobleTier(current);
  const start = current ? current.threshold : 0;
  const end = next ? next.threshold : value;
  const ratio = end > start ? Math.min(1, Math.max(0, (value - start) / (end - start))) : 1;
  return { current, next, start, end, value, ratio, remain: next ? Math.max(0, next.threshold - value) : 0 };
}
//#endregion

//#region 4 · 等级（原 configs/level.ts）

/**
 * 等级（#786：**曲线参数下发，客户端按需求值**）
 *
 * 客户端本地**一个数字都不存**：快照 `levelCurves` 段给 4 条曲线 × 6 段的参数，
 * `levelConfigOf(level)` 现算 —— 100 万级也不可能整表塞进内存。
 * 快照先于预载必到（`Loading` 场景里 `loadGameConfig()` 在 `PreloadManager` 之前，#604），
 * 消费方（`entities/Role`、经验条、`HpHelper`）全部在进游戏后才读。
 */

/** 等级曲线段（快照 `levelCurves` 段原样存；4 条 × 6 段 = 24 行，`levelConfigOf` 按需算） */
export const levelCurves: LevelCurveRow[] = [];

/**
 * 快照 `levelCurves` 段 → 运行时曲线表（**整表重建**）
 *
 * #786：等级不再是「一级一行」，而是 4 条曲线（经验 / 生命 / 物攻上限 / 物防上限）各若干段。
 * 100 万级整表下发要 250MB，客户端也不可能存 100 万个对象 —— 所以快照只发 24 行段参数，
 * 具体某一级的数值由 `levelConfigOf()` 现算，公式与服务端
 * `common/constants/role-level-curve.ts` **一字不差**（改了要两边一起改，
 * `test-level-curve` 逐年比对守着）。
 *
 * 坏行（缺 curve / 等级非正）整条丢弃：留下的半截段会让某个等级区间算出 0 属性，
 * 比「这一级没配」更难排查（与货币道具丢弃坏币种同一条口径）。
 */
export function applyLevelCurves(rows: LevelCurveRow[]): void {
  levelCurves.length = 0;
  levelCurveMemo.clear();
  for (const row of rows) {
    if (!row || typeof row.curve !== "string" || !row.curve) continue;
    const fromLevel = Number(row.fromLevel);
    if (!Number.isFinite(fromLevel) || fromLevel < 1) continue;
    levelCurves.push({
      curve: row.curve,
      seq: Number(row.seq) || 0,
      fromLevel,
      toLevel: Number(row.toLevel) || 0,
      startValue: Number(row.startValue) || 0,
      perLevel: Number(row.perLevel) || 0,
      accel: Number(row.accel) || 0,
      updatedAt: Number(row.updatedAt) || 0,
    });
  }
  levelCurves.sort((a, b) => a.curve.localeCompare(b.curve) || a.fromLevel - b.fromLevel || a.seq - b.seq);
}

/** 求值 memo（同一级在一次界面刷新里会被问好几次；封顶 4096，超了整体清空） */
const levelCurveMemo = new Map<number, LevelConfig | null>();

/** 派生比例（与服务端 `ROLE_LEVEL_RATIOS` 同值：蓝 = 血/2、回血 = 血/100、下限 = 上限×0.7） */
const LEVEL_RATIO_MP_OF_HP = 0.5;
const LEVEL_RATIO_HP_RECOVER_OF_HP = 0.01;
const LEVEL_RATIO_FLOOR_OF_MAX = 0.7;

/**
 * 某条曲线在某一级的值
 *
 * 取「`fromLevel` 不超过该级的最后一段」：段与段之间允许跳变（原数据每 10 级跳一次），
 * 超出最后一段按该段公式继续外推（等级上限调大不用改曲线）。
 */
function curveValueOf(curve: string, level: number): number | null {
  let picked: LevelCurveRow | null = null;
  for (const row of levelCurves) {
    if (row.curve !== curve) continue;
    if (row.fromLevel > level) continue;
    if (!picked || row.fromLevel > picked.fromLevel) picked = row;
  }
  if (!picked) return null;
  const k = level - picked.fromLevel;
  return Math.round(picked.startValue + picked.perLevel * k + (picked.accel * k * (k - 1)) / 2);
}

/**
 * 某一级的等级配置（**客户端唯一的等级取值入口**）
 *
 * 四个基础值都来自曲线，其余全是派生的；四条曲线里任一缺了这一级就返回 null
 * （半截属性比「没配」更难查）。快照没到时也是 null —— 调用方按「这一级没配」处理，
 * 与 #724「客户端零兜底」一致。
 */
export function levelConfigOf(level: number): LevelConfig | null {
  const target = Math.trunc(Number(level));
  if (!Number.isFinite(target) || target < 1) return null;
  if (levelCurveMemo.has(target)) return levelCurveMemo.get(target) ?? null;
  const exp = curveValueOf("exp", target);
  const hp = curveValueOf("hp", target);
  const attackMax = curveValueOf("attack_max", target);
  const defenseMax = curveValueOf("defense_max", target);
  let config: LevelConfig | null = null;
  if (exp !== null && hp !== null && attackMax !== null && defenseMax !== null) {
    const attackMin = Math.round(attackMax * LEVEL_RATIO_FLOOR_OF_MAX);
    const defenseMin = Math.round(defenseMax * LEVEL_RATIO_FLOOR_OF_MAX);
    config = {
      exp,
      maxHp: hp,
      maxMp: Math.round(hp * LEVEL_RATIO_MP_OF_HP),
      hpRecover: Math.round(hp * LEVEL_RATIO_HP_RECOVER_OF_HP),
      physicalAttack: [attackMin, attackMax],
      magicAttack: [attackMin, attackMax],
      taoistAttack: [attackMin, attackMax],
      physicalDefense: [defenseMin, defenseMax],
      magicDefense: [defenseMin, defenseMax],
      taoistDefense: [defenseMin, defenseMax],
    };
  }
  if (levelCurveMemo.size >= 4096) levelCurveMemo.clear();
  levelCurveMemo.set(target, config);
  return config;
}

/** 当前等级的经验进度 0-1（这一级没配经验时返回 0，不抛错 —— 面板显示 0% 比崩好） */
export function getCurrentLevelExpRate(level: number, exp: number): number {
  const need = levelConfigOf(level)?.exp ?? 0;
  if (need <= 0) return 0;
  return Math.max(0, Math.min(1, exp / need));
}
//#endregion

//#region 5 · 战斗力权重（原 configs/battle.ts）

/**
 * 战斗力权重（#603 起**客户端不再存数值**）
 *
 * 唯一书写处是服务端数据库：服务端用它算角色战斗力
 * （`modules/combat/role-attributes.ts`），客户端只用它算「这件装备是不是更好」
 * （`configs/equipments.equipmentCombatValue`）。进游戏拉配置快照时，
 * `configs/apply-snapshot` 用快照的 `combatWeights` 段把这张表填满。
 *
 * 表为空时 `equipmentCombatValue` 返回 0 → 「更好装备」提示会把所有候选判成不更好
 * （不崩，但等于该功能失效），所以表缺行属配置问题，不该再在本地兜底一份倍率。
 *
 * 2026-12-04 Q2 起所有属性全部计入（11 项）：生命 / 回血 / 魔法 / 六项攻防 / 暴击率 /
 * 暴击倍率。装备对比（`equipmentCombatValue`）只消费装备身上有的那 8 项；maxMp /
 * critRate / critDamage 装备不提供，权重表里有这些键时直接跳过（贡献恒 0）。
 * 2026-12-15 起客户端也用这张表**本地自算整角色战力**（`configs/combat-power`），
 * 那时 11 项全用上 —— 所以类型覆盖 11 项，不再只是 `keyof BattleAttributes` 的 8 项。
 */
export type CombatCalcAttribute = keyof BattleAttributes | "maxMp" | "critRate" | "critDamage";

/** 战斗力计算权重（属性名 → 倍率；区间型属性取上下限之和）—— 数值由快照 `combatWeights` 填 */
export const combatCalc = new Map<string, number>();

/**
 * 用快照下发的权重整表重建（`configs/apply-snapshot` 调用）
 *
 * **先 clear 再填**：权重表由服务端决定，客户端没有「本地兜底行」可言 ——
 * 留着旧行会让「运营删掉某个权重」在客户端变成幽灵倍率。
 */
export function applyCombatWeights(weights: Record<string, number> | undefined): void {
  combatCalc.clear();
  if (!weights) return;
  // 用 for..in 而不是 Object.entries：客户端 tsconfig 的 lib 不含 ES2017，
  // 且打包器（babel loose）对 entries 这类新 API 不做垫片（`[...map.values()]` 同理，见 mall.ts 的教训）
  for (const key in weights) {
    if (!Object.prototype.hasOwnProperty.call(weights, key)) continue;
    const weight = Number(weights[key]);
    if (!Number.isFinite(weight) || weight <= 0) continue;
    combatCalc.set(key as CombatCalcAttribute, weight);
  }
}
//#endregion

//#region 6 · 装备规则与成长（原 configs/growth.ts）
/**
 * 成长底座（#603 第九域起只剩「运行时表 + 取样函数」）
 *
 * 这个文件历史上换过两次主人：
 * - #361 时代它是全角色数值的唯一来源（曲线 / 标量 / 属性派生全手写在客户端）；
 * - #590 起曲线、标量、等级表、三条成长线搬去服务端，客户端只剩「装备前后缀倍率 +
 *   回收价曲线 + roleMaxLevel」三样常量；
 * - **#603 起连那三样也不在客户端了**：唯一书写处是数据库，进游戏由配置快照下发。
 * - **#655 起回收价曲线也下架**：每件变体的 `recyclePrice` 是 `equipment_variants` 行里的一列
 *   （服务端 `sellPriceOf` 读同一列）。本文件只剩「倍率 + 品质文案 + roleMaxLevel」三样运行时值，
 *   加一段只给工具链用的装备展开。
 *
 * 所以这里**一个数字都不许再写**：想调倍率 / 回收价 / 等级上限，改库（管理端）。
 */

/**
 * 角色等级上限（**可变**：快照 growthScalars 的 roleMaxLevel 覆写）
 *
 * 用 `let` 而不是 getter，是为了让消费方的 `if (role.level >= roleMaxLevel)` 这类写法一行都不用改。
 * #590 起等级表本身由快照 `levels` 段整表下发，这里的值只影响「读表的边界判断」；
 * **无本地兜底**（#724）：初始 0 = 快照没到，上限由快照 `growthScalars.roleMaxLevel` 唯一决定
 * （进游戏前契约已保证快照到达，0 只在加载期存在）。
 */
export let roleMaxLevel = 0;

/**
 * 改等级上限（**唯一写入口**）
 *
 * ESM 的导入绑定是只读的，`apply-snapshot` 不能直接给 `roleMaxLevel` 赋值 ——
 * 收一个函数在这里，写入点就还是「只有 growth.ts 自己能改这个数」。
 */
export function setRoleMaxLevel(level: number): void {
  roleMaxLevel = Math.max(1, Math.floor(level));
}

/**
 * 泡点活动：服务端每拍给在线角色发的经验（**可变**：快照 growthScalars 覆写，#722）
 *
 * 客户端**只读它决定要不要飘「活动已开启」提示**：经验由服务端定时入账，
 * 走 roleUpdate 帧回来 —— 这里没有任何本地加经验的路径（#550 的纪律不破）。
 * 0 = 活动关闭（出厂默认），快照没到时也是 0（不误飘提示）。
 */
export let soakExpPerTick = 0;

/** 改泡点每拍经验（**唯一写入口**，`apply-snapshot` 调；理由同 setRoleMaxLevel） */
export function setSoakExpPerTick(value: number): void {
  soakExpPerTick = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * 装备前缀属性倍率（下标 = EQUIPMENT_PREFIX 序号）
 *
 * **空数组 = 快照还没到**：此时 `buildEquipmentMap` 展开不出任何变体（装备表整个是空的）。
 * 正常路径上 `Loading` 场景的 `loadGameConfig()` 在进场景前 await 过（#604 起拿不到就不让进图），玩家看不到空表。
 */
export let equipmentPrefixRates: number[] = [];

/** 装备后缀属性倍率（下标 = EQUIPMENT_SUFFIX 序号）；空数组的含义同上 */
export let equipmentSuffixRates: number[] = [];

/**
 * 装载装备规则（`configs/apply-snapshot` 调；快照 `equipmentMeta` 段）
 *
 * 只收正数倍率（≤ 0 或非数字会让变体属性变成 0 或负数，比「没升级」更糟）。
 * **回收价不在这里**：每件变体的 `recyclePrice` 在 `equipment_variants` 行里逐条写好了
 * （#655，服务端 `sellPriceOf` 读的也是那一列），客户端不再有「按等级取曲线价」这条路。
 */
export function applyEquipmentRules(prefixRates: number[], suffixRates: number[]): void {
  equipmentPrefixRates = (prefixRates || []).map((rate) => Number(rate)).filter((rate) => Number.isFinite(rate) && rate > 0);
  equipmentSuffixRates = (suffixRates || []).map((rate) => Number(rate)).filter((rate) => Number.isFinite(rate) && rate > 0);
}
//#endregion

//#region 7 · 状态（原 configs/status.ts）

/**
 * 状态运行时表（#603 起客户端**不存任何状态数据**）
 *
 * 状态表（名称 / 图标 / 时长 / 来源 / 特效 / 战斗数值）的唯一书写处是服务端
 * 数据库：出厂行由配置快照带进 statuses 表 → 管理端可改 →
 * 随 `GET /game-config` 快照的 `statuses` 段下发，由 `apply-snapshot.applyStatusRows`
 * 灌进这张表（角色与怪物同表，owner 由服务端行带下来）。
 *
 * 用法不变：消费方（StatusManager / HoverTipManager / MonsterManager / NobleDialog）
 * 照旧 `statuses.get(id)`。快照到达前表是空的 —— 与怪物数据同一口径
 * （登录时 `loadGameConfig()` 是必经 await，进游戏前快照一定已灌好）。
 */
export const statuses = new Map<StatusId, StatusConfig>();

/** 状态行（服务端快照）→ 客户端状态配置 */
function statusRowToConfig(row: StatusRow): StatusConfig {
  return {
    label: row.label,
    icon: row.icon,
    duration: row.duration,
    source: row.source as StatusSource,
    description: row.description,
    // 身上特效（#1685）：服务端下发的是「关联的那条 skill_effects 记录」，与技能的动作伴随特效
    // 同一个库。资源 / 8 方向偏移 / 缩放 / 播放形态都在记录里，客户端不再自己拼一套
    effectId: String(row.effectId ?? ""),
    effect: toSkillEffect(row.effect),
    // 控制标记（#826 第三批）：眩晕 / 麻痹 / 定身 → 本地停输入（服务端同时丢弃 pos 帧）
    control: {
      stun: row.controlFlags?.stun,
      root: row.controlFlags?.root,
      silence: row.controlFlags?.silence,
    },
  };
}

/**
 * 状态配置装载（#367 / #372 / #603 第三域；#604 起整表重建）
 *
 * 覆写的是**注册表本身**（`statuses` 这个 Map），所以已经在身上生效的状态
 * 时长与图标也会跟着变（`StatusManager` 只记到期时间戳，读的仍是这份配置）。
 *
 * 客户端 `configs/status` 只有一张空 Map（数据在服务端 `status-seed.ts` → `statuses` 表），
 * 所以这里先 clear 再按快照填：快照里没有的状态客户端就不该有。
 * 角色与怪物同表（`owner` 由服务端行带下来，这里不区分）—— 角色技能的 `casts` 帧只带
 * statusId，查不到配置就表现不出来，所以缺行必须由契约拦住而不是「补一半」。
 */
export function applyStatusRows(rows: StatusRow[]): void {
  statuses.clear();
  for (const row of rows) statuses.set(row.id, statusRowToConfig(row));
}

//#endregion

//#region 8 · 药品（原 configs/drug.ts）

/**
 * 药品配置（物品大类 GOOD_TYPE.DRUG）—— **客户端没有出厂数据**（#603 第十域）
 *
 * 名称 / 描述 / 图标 / 使用等级 / 售价 / 叠加 / 冷却 / 四段回复量的唯一书写处是
 * 服务端数据库（出厂行由配置快照带进 `drugs` 表；管理端「药品配置」可改）→
 * `GET /game-config` 快照的 `drugs` 段 → 这里整表重建（`applyDrugData`）。
 *
 * 以前这里是 8 条写死的行 + 「回复量按成长曲线定标」的注释；那些数字现在只在种子里，
 * 改一次药不用重打客户端包。**客户端加载期这张表是空的** —— 进游戏前查不到药品不是 bug。
 *
 * 回复量的**算法**仍在本文件之外：`configs/items.resolveDrugRecovery` 按 effects 逐项累加
 * （固定值与百分比各自相加），与种子里「同类求和」的拍平口径等价。
 */

/** 服务端药品行（快照 `drugs` 段；与 `item-seed.ts` 的 `DrugSeedRow` 同形） */
export interface DrugSeedLike {
  id: string;
  label: string;
  description: string;
  icon: string;
  level: number;
  sellPrice: number;
  maxStack: number;
  cooldown: number;
  effectHp: number;
  effectMp: number;
  effectHpPercent: number;
  effectMpPercent: number;
}

/** 药品运行时表（内容全部来自服务端；加载期为空） */
export const drugs: Drug[] = [];

/**
 * 服务端把效果拍平成四个单值（同类效果求和），客户端用的是 effects 数组 ——
 * 两者语义等价（resolveDrugRecovery 也是逐项累加），这里还原成**一条**合并效果即可。
 * 全为 0 时给空数组（0 = 没有该效果，不是「回 0 点」）。
 */
function toDrugEffects(row: DrugSeedLike): DrugEffect[] {
  const effect: DrugEffect = {};
  if (row.effectHp > 0) effect.hp = row.effectHp;
  if (row.effectMp > 0) effect.mp = row.effectMp;
  if (row.effectHpPercent > 0) effect.hpPercent = row.effectHpPercent;
  if (row.effectMpPercent > 0) effect.mpPercent = row.effectMpPercent;
  return Object.keys(effect).length ? [effect] : [];
}

/**
 * 整表重建药品（#603 第十域）
 *
 * **整表重建而不是覆写已有行**：客户端已经没有出厂行了，快照里没有的 id 客户端就不该有
 * （「管理端下架一种药」会如实反映）。数组是同一个引用（`drugs` 只 clear + push），
 * 消费方拿着的引用不变 —— 但 `items` 总表要重新登记（见 `configs/items.rebuildItemIndex`）。
 */
export function applyDrugData(rows: DrugSeedLike[]): void {
  drugs.length = 0;
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id) continue;
    drugs.push({
      id: row.id,
      type: GOOD_TYPE.DRUG,
      label: String(row.label ?? ""),
      description: String(row.description ?? ""),
      icon: String(row.icon ?? ""),
      level: Number(row.level) || 1,
      sellPirce: Number(row.sellPrice) || 0,
      // 药品全部可叠加（结构约定，不是运营数据）：单格上限由服务端下发的 maxStack 决定
      stackable: true,
      maxStack: Number(row.maxStack) || 99,
      effects: toDrugEffects(row),
      cooldown: Number(row.cooldown) || 0,
    });
  }
}

/**
 * 覆写药品（#603 第十域：**整表重建**）
 *
 * 客户端 `configs/drug` 已经没有出厂行了（数据在服务端 `item-seed.ts` → `drugs` 表），
 * 所以这里是「清空再按快照填」而不是「按 id 覆写已有行」—— 管理端下架一种药,
 * 客户端就该少一种（留着旧行会让它变成捡不起来、用不掉的幽灵物品）。
 *
 * 效果值的还原（四段拍平 → effects 数组）在 `configs/drug.toDrugEffects` 里,
 * 与 `resolveDrugRecovery` 的累加口径一致，这里只做直传。
 */
export function applyDrugRows(rows: DrugRow[]): void {
  applyDrugData(rows);
}

//#endregion

//#region 8b · 货币道具（#785）

/**
 * 货币道具（物品大类 GOOD_TYPE.MONEY）—— **客户端没有出厂数据**
 *
 * 名称 / 描述 / 图标 / 币种 / 面值的唯一书写处是服务端 `money_items` 表
 * （管理端「货币物品」页可增删改）→ `GET /game-config` 快照的 `moneyItems` 段 →
 * 这里整表重建。客户端只负责**陈列与「用哪一格」**：入账金额一律由服务端读库结算，
 * 改这里的一个数字不会凭空多出钱。
 */

/** 服务端货币道具行（快照 `moneyItems` 段） */
export interface MoneyItemSeedLike {
  id: string;
  label: string;
  description: string;
  icon: string;
  currency: string;
  amount: number;
  maxStack: number;
  sellPrice: number;
}

/** 货币道具运行时表（内容全部来自服务端；加载期为空） */
export const moneyItems: MoneyItem[] = [];

/** 账本币种（收敛后只有 bindGold 一种，#843/#844；不认识的币种走不了账，见下面的丢弃分支） */
const MONEY_CURRENCIES: MoneyCurrency[] = ["bindGold"];

/**
 * 整表重建货币道具
 *
 * 币种不在三种之内的行**直接丢弃**：服务端结算会拒用（20023），留在背包里只是
 * 「点了没反应」的幽灵道具 —— 与「管理端删了一个面值」同一口径（客户端少一条）。
 */
export function applyMoneyItemData(rows: MoneyItemSeedLike[]): void {
  moneyItems.length = 0;
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id) continue;
    const currency = MONEY_CURRENCIES.find((kind) => kind === row.currency);
    if (!currency) continue;
    moneyItems.push({
      id: row.id,
      type: GOOD_TYPE.MONEY,
      label: String(row.label ?? ""),
      description: String(row.description ?? ""),
      icon: String(row.icon ?? ""),
      // 货币道具没有使用等级（等级只影响背包排序，这里统一按 1 排在最前）
      level: 1,
      sellPirce: Number(row.sellPrice) || 0,
      // 货币道具全部可叠加：单格上限由服务端下发的 maxStack 决定
      stackable: true,
      maxStack: Number(row.maxStack) || 999,
      currency,
      amount: Math.max(0, Math.floor(Number(row.amount) || 0)),
    });
  }
}

/** 覆写货币道具（快照段落库入口；整表重建，理由与药品相同） */
export function applyMoneyItemRows(rows: MoneyItemRow[]): void {
  applyMoneyItemData(rows);
}

//#endregion

//#region 8d · 礼包（#2170）

/**
 * 礼包（物品大类 GOOD_TYPE.GIFT）—— **客户端没有出厂数据**
 *
 * id / 名称 / 图标 / 内容清单的唯一书写处是服务端 `gift_packs` 表
 * （管理端「礼包管理」页可增删改）→ `GET /game-config` 快照的 `giftPacks` 段 →
 * 这里整表重建。客户端只负责**陈列与「用哪一格」**：用后发什么由服务端
 * `role.giftUse` 读库裁决，改这里的清单不会凭空多出物品。
 */

/** 礼包运行时表（内容全部来自服务端；加载期为空） */
export const giftPacks: GiftPackGood[] = [];

/** 整表重建礼包（快照段落库入口） */
export function applyGiftPackRows(rows: GiftPackRow[]): void {
  giftPacks.length = 0;
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id) continue;
    giftPacks.push({
      id: row.id,
      type: GOOD_TYPE.GIFT,
      label: String(row.label ?? ""),
      description: String(row.description ?? ""),
      icon: String(row.icon ?? ""),
      level: 1,
      sellPirce: Number(row.sellPrice) || 0,
      stackable: true,
      maxStack: Number(row.maxStack) || 99,
      borderKey: String(row.borderKey ?? ""),
      borderEffect: row.borderEffect && typeof row.borderEffect === "object"
        ? {
            x: Number((row.borderEffect as { x?: number }).x) || 0,
            y: Number((row.borderEffect as { y?: number }).y) || 0,
            scale: Number((row.borderEffect as { scale?: number }).scale) || 1,
          }
        : undefined,
    });
  }
}

//#endregion

//#region 8c · 升级卷轴（#787）

/**
 * 升级卷轴（物品大类 GOOD_TYPE.SCROLL）—— **客户端没有出厂数据**
 *
 * 名称 / 描述 / 图标 / 等级区间的唯一书写处是服务端 `level_scrolls` 表
 * （管理端「升级卷轴」页可增删改）→ `GET /game-config` 快照的 `levelScrolls` 段 →
 * 这里整表重建。
 *
 * 客户端只用区间做**本地预检与详情展示**（这一段该用哪卷、现在能不能用），
 * 真正的 +1 与区间判定在服务端（`role.levelScrollUse`，读库）—— 改包跳不过去。
 */
export interface LevelScrollSeedLike {
  id: string;
  label: string;
  description: string;
  icon: string;
  minLevel: number;
  maxLevel: number;
  maxStack: number;
  sellPrice: number;
}

/** 升级卷轴运行时表（内容全部来自服务端；加载期为空） */
export const levelScrolls: LevelScroll[] = [];

/**
 * 整表重建升级卷轴
 *
 * 区间坏掉的行（`minLevel < 1` 或 `maxLevel < minLevel`）**整条丢弃**：
 * 服务端会拒用（20024），留在背包里只是「点了没反应」的幽灵道具 ——
 * 与「管理端删了一卷」同一口径（客户端少一条）。
 */
export function applyLevelScrollData(rows: LevelScrollSeedLike[]): void {
  levelScrolls.length = 0;
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id) continue;
    const minLevel = Math.floor(Number(row.minLevel) || 0);
    const maxLevel = Math.floor(Number(row.maxLevel) || 0);
    if (minLevel < 1 || maxLevel < minLevel) continue;
    levelScrolls.push({
      id: row.id,
      type: GOOD_TYPE.SCROLL,
      label: String(row.label ?? ""),
      description: String(row.description ?? ""),
      icon: String(row.icon ?? ""),
      // 卷轴自己没有「使用等级」（规则是区间）；`level` 只给背包排序用，取下限
      level: minLevel,
      sellPirce: Number(row.sellPrice) || 0,
      stackable: true,
      maxStack: Number(row.maxStack) || 999,
      minLevel,
      maxLevel,
    });
  }
}

/** 覆写升级卷轴（快照段落库入口；整表重建，理由与药品 / 货币道具相同） */
export function applyLevelScrollRows(rows: LevelScrollRow[]): void {
  applyLevelScrollData(rows);
}

//#endregion

//#region 8c2 · 技能书（#2164）

/** 技能书运行时表（内容全部来自服务端；加载期为空） */
export const skillBooks: SkillBookGood[] = [];

/** 整表重建技能书：教会哪个技能由服务端使用接口权威判，这里只做背包陈列与使用分发 */
export function applySkillBookRows(rows: SkillBookRow[]): void {
  skillBooks.length = 0;
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id) continue;
    skillBooks.push({
      id: row.id,
      type: GOOD_TYPE.SKILL_BOOK,
      label: String(row.label ?? ""),
      description: String(row.description ?? ""),
      icon: String(row.icon ?? ""),
      skillId: String(row.skillId ?? ""),
      occupation: String(row.occupation ?? "4"),
      level: 1,
      sellPirce: Number(row.sellPrice) || 0,
      stackable: true,
      maxStack: Number(row.maxStack) || 999,
    });
  }
}

//#endregion

//#region 8d · 回城石（#1780）

/**
 * 回城石（物品大类 GOOD_TYPE.RETURN_STONE）—— **客户端没有出厂数据**
 *
 * 名称 / 描述 / 图标 / 目标图的唯一书写处是服务端 `return_stones` 表
 * （管理端「回城石」页可增删改）→ `GET /game-config` 快照的 `returnStones` 段 →
 * 这里整表重建。客户端只用目标图做**陈列与提示**（「使用后回到 XX」），
 * 目标图 / 扣减 / `mapAt` 全在服务端（`role.returnStoneUse`，读库）—— 改包跳不过去。
 */
export interface ReturnStoneSeedLike {
  id: string;
  label: string;
  description: string;
  icon: string;
  targetMapId: string;
  maxStack: number;
  sellPrice: number;
}

/** 回城石运行时表（内容全部来自服务端；加载期为空） */
export const returnStones: ReturnStone[] = [];

/**
 * 整表重建回城石
 *
 * 没有目标图的行**整条丢弃**：服务端会拒用（20035），留在背包里只是「点了没反应」的
 * 幽灵道具 —— 与「管理端删了一颗石头」同一口径（客户端少一条）。
 */
export function applyReturnStoneData(rows: ReturnStoneSeedLike[]): void {
  returnStones.length = 0;
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id) continue;
    const targetMapId = String(row.targetMapId ?? "").trim();
    if (!targetMapId) continue;
    returnStones.push({
      id: row.id,
      type: GOOD_TYPE.RETURN_STONE,
      label: String(row.label ?? ""),
      description: String(row.description ?? ""),
      icon: String(row.icon ?? ""),
      // 回城石没有「使用等级」（目标图是安全图，本来就没有等级门槛）；
      // `level` 只给背包排序用，统一按 1 排在最前
      level: 1,
      sellPirce: Number(row.sellPrice) || 0,
      stackable: true,
      // 服务端封顶 9999；缺省也按 9999（与 `RETURN_STONE_STACK_DEFAULT` 同口径）
      maxStack: Number(row.maxStack) || 9999,
      targetMapId,
    });
  }
}

/** 覆写回城石（快照段落库入口；整表重建，理由与药品 / 货币道具 / 卷轴相同） */
export function applyReturnStoneRows(rows: ReturnStoneRow[]): void {
  applyReturnStoneData(rows);
}

//#endregion

//#region 8e · 红包（#1798）

/**
 * 红包（物品大类 GOOD_TYPE.RED_PACKET）—— **客户端没有出厂数据**
 *
 * 名称 / 描述 / 图标 / 额度（元）的唯一书写处是服务端 `red_packets` 表
 * （管理端「红包配置」页可增删改）→ `GET /game-config` 快照的 `redPackets` 段 →
 * 这里整表重建。客户端只用额度做**陈列与详情展示**（「X 元红包」），
 * 兑换比例 / 换算 / 双账入账 / 扣减全在服务端（`role.redPacketUse`，现读库）—— 改包跳不过去。
 */
export interface RedPacketSeedLike {
  id: string;
  label: string;
  description: string;
  icon: string;
  amountYuan: number;
  maxStack: number;
  sellPrice: number;
}

/** 红包运行时表（内容全部来自服务端；加载期为空） */
export const redPackets: RedPacket[] = [];

/**
 * 整表重建红包
 *
 * 没有额度（或额度 ≤ 0）的行**整条丢弃**：服务端会拒用（20043），留在背包里
 * 只是「点了没反应」的幽灵道具 —— 与「管理端删了一张红包」同一口径（客户端少一条）。
 */
export function applyRedPacketData(rows: RedPacketSeedLike[]): void {
  redPackets.length = 0;
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id) continue;
    const amountYuan = Math.floor(Number(row.amountYuan) || 0);
    if (amountYuan < 1) continue;
    redPackets.push({
      id: row.id,
      type: GOOD_TYPE.RED_PACKET,
      label: String(row.label ?? ""),
      description: String(row.description ?? ""),
      icon: String(row.icon ?? ""),
      // 红包没有「使用等级」；`level` 只给背包排序用，统一按 1 排在最前（与回城石同口径）
      level: 1,
      sellPirce: Number(row.sellPrice) || 0,
      stackable: true,
      // 服务端封顶 9999；缺省也按 9999（与回城石同一档）
      maxStack: Number(row.maxStack) || 9999,
      amountYuan,
    });
  }
}

/** 覆写红包（快照段落库入口；整表重建，理由与药品 / 货币道具 / 卷轴 / 回城石相同） */
export function applyRedPacketRows(rows: RedPacketRow[]): void {
  applyRedPacketData(rows);
}

//#endregion

//#region 9 · 材料与其它物品（原 configs/material.ts）

/**
 * 材料配置（物品大类 GOOD_TYPE.MATERIAL）—— **客户端没有出厂数据**（#603 第十域）
 *
 * 名称 / 描述 / 图标 / 等级 / 售价 / 叠加上限的唯一书写处是服务端
 * 数据库（出厂行由配置快照带进 `items` 表；管理端「物品配置」可改）→
 * `GET /game-config` 快照的 `items` 段 → 这里整表重建（`applyItemBaseData`）。
 *
 * 这张表收的是 **MATERIAL / OTHER** 大类：装备在 `configs/equipments`（服务端 equipments 表）、
 * 药品在药品区（服务端 drugs 表），三张表字段形态不同，各自一张。
 */

/** 服务端物品行（快照 `items` 段；与 `item-seed.ts` 的 `ItemBaseSeedRow` 同形） */
export interface ItemBaseSeedLike {
  id: string;
  type: string;
  label: string;
  description: string;
  icon: string;
  level: number;
  sellPrice: number;
  maxStack: number;
  /** 动态边框 key（#2358，与礼包同口径；空 = 无边框） */
  borderKey?: string;
  /** 边框显示效果（由服务端快照按 borderKey 取边框清单自己的配置；生成物口径同礼包为 unknown） */
  borderEffect?: unknown;
}

/** 材料运行时表（内容全部来自服务端；加载期为空） */
export const materials: Material[] = [];

/**
 * 整表重建材料 / 其它物品（#603 第十域）
 *
 * 与药品同款：客户端没有出厂行，快照里没有的 id 客户端就不该有。
 * `type` 取服务端下发的原值（`material` / `other`；缺省按 material），
 * 因此未来加 OTHER 大类不用改客户端。
 */
export function applyItemBaseData(rows: ItemBaseSeedLike[]): void {
  materials.length = 0;
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id) continue;
    const material: Material = {
      id: row.id,
      type: ((row.type as GOOD_TYPE) || GOOD_TYPE.MATERIAL) as Material["type"],
      label: String(row.label ?? ""),
      description: String(row.description ?? ""),
      icon: String(row.icon ?? ""),
      level: Number(row.level) || 1,
      sellPirce: Number(row.sellPrice) || 0,
      stackable: true,
      maxStack: Number(row.maxStack) || 99,
    };
    // 只在配了边框时补字段：无边框物品的对象形状与加功能前完全一致；effect 收口同礼包段
    if (row.borderKey) {
      material.borderKey = String(row.borderKey);
      if (row.borderEffect && typeof row.borderEffect === "object") {
        material.borderEffect = {
          x: Number((row.borderEffect as { x?: number }).x) || 0,
          y: Number((row.borderEffect as { y?: number }).y) || 0,
          scale: Number((row.borderEffect as { scale?: number }).scale) || 1,
        };
      }
    }
    materials.push(material);
  }
}

/**
 * 覆写物品与材料（#603 第十域：**整表重建**）
 *
 * 与药品同款：客户端 `configs/material` 只剩空数组，这里按快照清空重建。
 * 只收 MATERIAL / OTHER 大类（装备与药品各有自己的段与表）—— 快照的 `items` 段
 * 按表内容下发，不会混进装备行。
 */
export function applyItemRows(rows: ItemRow[]): void {
  applyItemBaseData(rows);
}

//#endregion

//#region 10 · NPC（原 configs/npc.ts）

/**
 * NPC 运行时表（id → 配置）与点击注册表
 *
 * **#603 第七域起客户端不存任何 NPC 数据**（此前是 `configs/npc-data.ts` 的 21 条）：
 * 名称 / 素材目录 / 缩放 / 偏移都在服务端 `npcs` 表（出厂 = 管理端导入的配置快照），
 * 进游戏时由 `GET /game-config` 快照的 `npcs` 段**整表重建**（`applyNpcRows`，先 clear）。
 * 运营在管理端改完，下次进游戏生效 —— 客户端不用重打包。
 *
 * **本文件不许引 UI 组件**：`configs/apply-snapshot` 会引它，而客户端单测要在
 * Node 垫片里加载那条链（`client/tools/*.cjs`）。原来
 * `npc-data.ts` 与 `npc.ts` 分家（#258）就是为了这件事，现在数据搬去服务端，剩下的
 * 点击接线继续留在 `configs/npcClicks.ts`（那边才引弹窗），本文件只放一个注册表。
 *
 * ⚠ 快照到达前这张表是**空的**（不是 bug）：`MapObjectSpawner` 建节点时查不到会跳过该 NPC，
 * `PreloadManager` 也不会预载它的素材。**#604 起这条时序已经钉死**：`Loading` 场景先
 * `await loadGameConfig()` 再 `preloadGame`（拿不到配置就停在 Loading 重试），
 * 所以预载那一趟读到的就是完整表 —— 以前「Loading 先预载、Game 再补一趟」的缺口没有了。
 */
export const npcs = new Map<string, NpcData>();

/**
 * NPC 点击功能 → 弹窗工厂（#1369 起源，/#1454 扩成 22 个动作）
 *
 * 服务端 `npcs.feature` 存 key，玩家点 NPC 就开对应窗；**空串 = 默认对话**（由
 * `QuestTalk` 弹底部对话条，不在这里）。点一下**只做一件事**：配了功能就不弹默认对话条，
 * 但 `talk` 型任务进度照旧上报（见 `MapObjectSpawner.interactNpc`）。
 *
 * 与 `npcClicks` 同一取向：注册表在本文件（不引 UI），工厂在 `npcClicks.ts`（那边才引弹窗）。
 * 完整性由类型守点保证：`npcClicks.ts` 里的表是 `Record<NpcFeatureKey, () => void>`，
 * 服务端加值 → `gen:api` 后这里联合类型变宽 → 那边漏补直接编译不过。
 */
export type NpcFeatureKey = Exclude<NpcRow["feature"], "">;
export const npcFeatureHandlers: Partial<Record<NpcFeatureKey, (npcId: string) => void>> = {};

/**
 * 快照 npcs 段 → 运行时表（**整表重建**，先 clear）
 *
 * 整表重建而不是「覆写已有行」：客户端已经没有兜底数据，覆写等于「快照缺行就静默少一个 NPC」。
 * 缩放 / 偏移在库里是 NOT NULL（默认 1 / 0），所以这里无条件赋值 —— 与原先把
 * `scale` / `position` 当可选字段时渲染结果一致（等比缩放 1 / 位移 0 就是原样）。
 */
export function applyNpcRows(rows: NpcRow[]): void {
  npcs.clear();
  rows.forEach((row) => {
    npcs.set(row.id, {
      id: row.id,
      label: row.label,
      dialog: row.dialog ?? "",
      src: row.src,
      feature: row.feature ?? "",
      dungeonId: row.dungeonId ?? "",
      scale: Vec3.ZERO.clone().set(row.scaleX, row.scaleY),
      position: Vec3.ZERO.clone().set(row.posX, row.posY),
      // 延迟解析：行为在 npcClicks 里，那个文件可能比快照晚加载；
      // #1454 起**只按 feature 路由**（没配功能 = 默认对话，由 QuestTalk 负责，
      // 原来 0002 / 9002 的 id 硬编码一并退场）
      onClick: () => {
        npcFeatureHandlers[row.feature]?.(row.id);
      },
    });
  });
}
//#endregion

//#region 11 · 任务数据（原 configs/quest-data.ts）
/**
 * 任务数据类型与运行时表（#396；#603 起客户端**不存任何任务数据**）
 *
 * 这里只剩类型定义与一张空数组：任务的唯一书写处是服务端
 * 数据库 —— 出厂行由配置快照带进 quests 表 → 管理端可改 →
 * 随 `GET /game-config` 快照的 `quests` 段下发，由 `apply-snapshot.applyQuestRows`
 * 灌进这张表（快照里新出现的任务会追加，`quests` Map 由 `rebuildQuests()` 重建）。
 *
 * 保留类型是因为消费方（任务区、`apply-snapshot`、任务面板）都按它取值；
 * 数组本身在快照到达前是空的 —— 与怪物 / 状态同口径（登录 `loadGameConfig()` 是必经 await）。
 *
 * 字段口径（服务端种子与这里同构）：
 * - `kind`：main = 主线（一次性，`prevQuestId` 线性链门控）；daily = 日常（**每日 05:00 后可重接**）；
 *   weekly = 周常（**周一 05:00 后可重接**）。轮次判定全在服务端（`reset_day`），客户端只按返回的状态显示；
 * - `npcId`：发布 NPC（客户端头顶 `!` 标记与对话入口的依据）；
 * - `objective`：**单目标**（v1 边界）——kill = 击杀怪物 key、
 *   collect = 交付时背包持有物品 id ×count（会扣走）；talk 目标 #2183 起删除；
 * - `rewards.items`：奖励物品（goodId 必须存在于物品总表）。
 *
 * 新增 / 改任务走管理端「任务配置」页；要让别人也有这些行，
 * 改完库在管理端「系统信息」页导出配置快照、对方同页导入（#1520 起仓库里不存快照）。
 */
export interface QuestObjective {
  /** kill = 击杀怪物（target = monster key）/ collect = 收集物品（target = 物品 id）；talk #2183 起删除 */
  type: "kill" | "collect";
  target: string;
  count: number;
}

export interface QuestRewards {
  bindGold: number;
  exp: number;
  items: Array<{ goodId: string; count: number }>;
}

export interface QuestData {
  id: string;
  kind: "main" | "daily" | "weekly";
  label: string;
  description: string;
  /** 主线链门控：上一环的任务 id（空串 = 无前置） */
  prevQuestId: string;
  /** 接取最低等级 */
  minLevel: number;
  /** 发布 NPC（服务端 npc-seed 的 id） */
  npcId: string;
  objective: QuestObjective;
  rewards: QuestRewards;
}

/** 任务类型首字（#2199：kind 来自任务链快照，不另配 quest.kind —— 这里只做展示映射） */
export const QUEST_KIND_CHARS: Record<QuestData["kind"], string> = {
  main: "主",
  daily: "日",
  weekly: "周",
};

/**
 * 任务运行时表（空数组起步，内容全部来自服务端快照）
 *
 * 追加/覆写都由 `applyQuestRows` 负责：它按 id 对齐，本地没有的**追加**，
 * 本地有的原地覆写 —— 所以运营在管理端新建任务，客户端不需要改代码就能接。
 */
export const questData: QuestData[] = [];

/** 任务行（服务端快照）→ 客户端任务配置（奖励物品只认 goodId / count） */
function questRowToConfig(row: QuestRow): QuestData {
  const objective = row.objective ?? { type: "kill", target: "", count: 1 };
  // #2183 talk 目标已删除：只认 kill / collect，其余（含历史 talk 快照）一律归 kill
  const type = objective.type === "collect" ? "collect" : "kill";
  return {
    id: row.id,
    // 认不出的 kind 一律按主线处理：宁可少一个「日常」分类，也不要让任务在面板里消失
    kind: row.kind === "daily" || row.kind === "weekly" ? row.kind : "main",
    label: row.label,
    description: row.description,
    prevQuestId: row.prevQuestId ?? "",
    minLevel: Math.max(1, Math.floor(row.minLevel || 1)),
    npcId: row.npcId ?? "",
    objective: { type, target: `${objective.target ?? ""}`, count: Math.max(1, Math.floor(objective.count || 1)) },
    rewards: {
      bindGold: Math.max(0, Math.floor(row.rewards?.bindGold ?? 0)),
      exp: Math.max(0, Math.floor(row.rewards?.exp ?? 0)),
      items: (row.rewards?.items ?? []).map((entry) => ({ goodId: `${entry.goodId ?? ""}`, count: Math.max(1, Math.floor(entry.count || 1)) })),
    },
  };
}

/**
 * 覆写任务配置（#396；#603 第六域起**整表重建**）
 *
 * 客户端 `configs/quest-data` 早在 #603 就没有出厂行了，所以这里与技能 / 状态 / 时装同口径：
 * 先清空再按快照填 —— 管理端删掉一条任务，客户端就该少一条（留着旧行会变成
 * 「追踪栏还挂着、点开却是空任务」的幽灵）。`quests` Map 由 `rebuildQuests()` 重建。
 *
 * 行转换（`questRowToConfig`）仍保留钳制：目标类型只认 kill / talk / collect，
 * 数量至少 1，等级至少 1 —— 这些是**消费方的前提**（`Progress` 除以 count），
 * 不是「兜底数据」，坏行宁可钳到 1 也不该让任务追踪栏崩掉。
 *
 * 奖励物品只认 `goodId / count` 两个字段：物品名与图标由物品总表解析，任务表不复制一份。
 */
export function applyQuestRows(rows: QuestRow[]): void {
  questData.length = 0;
  for (const row of rows) questData.push(questRowToConfig(row));
  rebuildQuests();
}

//#endregion

//#region 12 · 任务注册表（原 configs/quest.ts）


/**
 * 任务注册表（#396）
 *
 * 由 `quest-data` 的纯数据构建，消费方统一 `quests.get(id)`（同 `npc` / `skill` 的形态）。
 * 数据与行为分家：数据在 `quest-data`（要进三端生成物，不能引 UI），
 * 本文件只做注册表 + 覆写后的重建入口。
 *
 * 覆写来源是服务端配置快照的 `quests` 表（管理端「任务配置」页可增删改），
 * 覆写逻辑在 `configs/apply-snapshot` 的 `applyQuestRows`，改完必须调 `rebuildQuests()`
 * —— 消费方读的是这个 Map，不是 `questData` 数组。
 */
export const quests = new Map<string, QuestData>();

/** 用当前 questData 重建注册表（快照覆写后调用；行对象引用保持不变） */
export function rebuildQuests(): void {
  quests.clear();
  for (const quest of questData) quests.set(quest.id, quest);
}

rebuildQuests();

/** 全部任务（配置顺序：主线 8000 段在前、日常 8100 段在后） */
export function allQuests(): QuestData[] {
  // Array.from 而不是 `[...quests.values()]`：web 包走 babel loose，展开迭代器只剩迭代器本身，
  // 调用方拿到的每一条都不是任务（#471）。守卫：tools/audit-iterator-spread.cjs
  return Array.from(quests.values());
}

/** 目标的中文名（talk #2183 起删除；配置里出现未知类型时原样显示） */
export const QUEST_OBJECTIVE_LABELS: Record<string, string> = {
  kill: "击杀怪物",
  collect: "收集物品",
};


//#endregion

//#region 13 · 技能数据（原 configs/skill-data.ts）
/**
 * 技能数值数据表（#31 从 configs/skill 拆出；#603 第十一域起**客户端零出厂数据**）
 *
 * 定位：**纯数据模块** —— 只放数值 / 文案 / 映射，零引擎 import（不 import skills/warrior，
 * 也不 import 任何 ui/ 运行时），可被 Node 沙箱直接 require 跑断言（见 client/tools/test-skill-decouple.cjs）。
 * 释放实现不在这里：configs/skill.ts 的 roleSkillHandlers 按 id 接上，合成消费方要的 skills Map。
 *
 * ===========================================================================
 * #603 第十一域：数据搬走，算法留下
 * ===========================================================================
 * 名称 / 图标 / 分类 / 目标类型 / 动作 / 特效 / 冷却 / 魔法消耗 / 施法距离 / 学习等级 /
 * 描述 / 伤害倍率 / 挂载状态 / 施法锁 / 释放限制 / **职业归属 / 击退距离** 的唯一书写处是
 * 服务端数据库（出厂行由配置快照带进 `skills` 表；管理端「技能配置」可改）→
 * `GET /game-config` 快照的 `skills` 段 → 这里整表重建（`applySkillData`）。
 *
 * 留在本文件的是**对枚举值的翻译**（技能类型 / 目标类型文案）与**派生规则**（职业 → 技能 id），
 * 它们不是运营数据：改一次数值不该要重打客户端包，而改一句「主动」的措辞本来就该改代码。
 *
 * **客户端加载期 `skillData` 是空的** —— 进游戏前 `skills` Map 里一个技能都没有不是 bug，
 * 那只是快照还没到。
 */

/** 升级需角色累计等级的单档上限（与服务端 common/constants/skill-upgrade-level-req 同值） */
const SKILL_UPGRADE_LEVEL_REQ_MAX = 999;

/** 快照里嵌在技能行上的一条特效记录（服务端 `SkillEffectDto`；#1656 / #1742） */
export interface SkillEffectSeedLike {
  id: string;
  name: string;
  /** 图集路径（resources 下 plist，不含扩展名） */
  resource: string;
  /** 动作分组（#1726）：帧路径中间那段（casting / loop …）；空串 = 整包（旧快照没有这个键） */
  action?: string;
  /** once / loop / hold_last */
  playMode: string;
  /** 驻留时长（秒；0 = 跟施法动作） */
  duration: number;
  /** over / under */
  layer: string;
  /** 8 方向偏移（全 0 时服务端存空数组；快照类型里 x / y 可选，读侧补 0） */
  offsets: Array<{ x?: number; y?: number }>;
  scale: number;
}

/** 服务端技能行（快照 `skills` 段；与 `skill-seed.ts` 的 `SkillSeedRow` 同形） */
export interface SkillSeedLike {
  id: string;
  /** 归属：role | monster（同一张表，靠它区分技能栏里的技能与怪物 AI 放的技能） */
  owner: string;
  label: string;
  icon: string;
  /** 客户端 SkillType 原值（"0" 主动 / "1" 被动 / "2" 状态 / "3" 回复） */
  category: string;
  /** 客户端 SkillTargetType 原值（"0" 区域 / "1" 单体 / "2" 群体 / "3" 自身） */
  targetType: string;
  /** 客户端动画动作键（如 attack_crit） */
  action: string;
  /** 按等级的冷却（秒；#1674。旧快照缺这一项时按空数组兜底 = 0，不限制） */
  cooldowns?: number[];
  /** 按等级的蓝耗（点法力；#1684。旧快照缺这一项时按空数组兜底 = 0，不消耗） */
  mpCosts?: number[];
  /** 按等级的动作速度（轮/秒；#2389。0 = 继承角色基础倍率；旧快照缺这一项时按空数组兜底 = 全部继承） */
  actionSpeeds?: number[];
  /** 按等级的升级等级条件（2026-12-26；0 / 缺项 = 不限，按角色累计等级判；旧快照按空数组兜底） */
  upgradeLevelReqs?: number[];
  /** 施法距离：角色到落点的最大距离，超出无法释放（0 = 不限）。不是伤害半径 */
  distance: number;
  /** 伤害半径（区域/群体技能，以落点为中心；0 = 沿用施法距离，旧快照按 0 兜底） */
  aoeRadius?: number;
  /** 一次最多命中几个目标（0 = 沿用默认 8，旧快照按 0 兜底） */
  maxTargets?: number;
  /** 学习 / 开启等级（客户端字段名是 level） */
  levelReq: number;
  description: string;
  damageCoefficients: Array<{ baseType: string; baseTypeRate: number }>;
  /** 挂载的状态 id（空串 = 不挂） */
  statusId: string;
  requireTarget: boolean;
  canAuto: boolean;
  /** 客户端右键允许自动释放后快捷栏显示的边框 key（border-<编号>，空串 = 不显示） */
  autoBorderKey?: string;
  /** 自动释放边框效果（随快照按 autoBorderKey 从边框清单取） */
  autoBorderEffect?: unknown;
  /** 职业归属（"1" 战士 / "2" 法师 / "3" 道士 / "4" 全职业） */
  occupation: string;
  /** 击退距离（像素；0 = 不击退）。#1711：玩法表仍不收这个字段，只在详情展示表里留一份 */
  pushDistance: number;
  /**
   * 以下六个是服务端结算用的战斗特效字段（#1711）：
   * 详情弹窗要「后台配了什么就显示什么」，所以快照行里必须收下；它们**不会**被带进
   * `toSkillData()` 的玩法表 —— 展示与结算各走一张表，避免 #670 那条本地推动的路回来。
   */
  pushChance?: number;
  critRate?: number;
  critDamage?: number;
  defIgnore?: number;
  secondHitRatio?: number;
  pullDistance?: number;
  /** 释放行为（#1166：attack | status | dash；旧快照缺这列时按 attack 兜底） */
  behavior: string;
  /** 是否为基础攻击技能（#1743；旧快照没有这个键 —— 按 false，行为与改动前一致） */
  isBasicAttack?: boolean;
  /** 动作伴随特效（#1742）：服务端把 id 展开成完整记录；旧快照没有这个键（状态特效走 statuses.effect，#1670） */
  effect?: SkillEffectSeedLike | null;
  /**
   * 目标伴随特效（#1752）：单体贴被打的那只怪、区域 / 群体贴落点。
   * 旧快照没有这个键 —— 按「不播」处理，行为与改动前一致
   */
  targetEffect?: SkillEffectSeedLike | null;
  /**
   * 释放音效（#1767）：`audio/` 下的资源相对路径（带扩展名），空串 = 不播。
   * 旧快照没有这个键 —— 按不播处理，行为与改动前一致
   */
  castAudio?: string;
}

/** 技能数值表（内容全部来自服务端；加载期为空） */
export const skillData: Array<SkillData & { id: SkillId }> = [];

/** 技能栏的三种职业（`OECCUPATION.ALL` 的技能进全部三栏，见 `rebuildOccupationSkills`） */
const SKILL_BAR_OCCUPATIONS: OECCUPATION[] = [OECCUPATION.ZHAN, OECCUPATION.FA, OECCUPATION.DAO];

/**
 * 职业技能映射（职业 → 技能 id，技能栏 / 技能列表面板按它列条目）
 *
 * #603 第十一域起不再手写：它是 `skillData` 的**派生视图**，由 `rebuildOccupationSkills()`
 * 在每次整表重建后重算。以前这份清单与技能行分开维护，新增一个技能要改两处，
 * 漏一处就是「技能学了不显示」。
 */
export const oeccupationSkills = new Map<OECCUPATION, SkillId[]>();

/**
 * 普通攻击的**回落 id**（#1743）
 *
 * 一个职业都没配「基础攻击」时左键点怪放哪个技能。改动前写死就是 `1000`（基础剑术），
 * 这里保留同一个数 —— 老库 / 空配置（#1523 空库也是合法状态）下的行为与改动前逐帧一致，
 * 不会因为「还没人勾标记」变成左键没反应。
 */
export const FALLBACK_BASIC_ATTACK_ID: SkillId = "1000";

/**
 * 基础攻击技能表（#1743）：`occupation → 技能 id` + 全部 id 的集合
 *
 * 来源是 `skillData` 里 `isBasicAttack === true` 的行（服务端已把这类行的身份字段锁死，
 * 数值按等级可配、可升级）。
 * 每职业**至多一条**（服务端写入时拦第二条），所以这里是 Map 而不是数组；
 * 同一 id 排序取最小，纯为「万一库里真出现两条」时行为可预期（不会随装载顺序抖动）。
 *
 * `全职业(4)` 那条会补齐到没单独配的职业 —— 但具体职业的那条永远优先，
 * 与 `rebuildOccupationSkills` 的「具体职业 / ALL」是同一个优先级方向。
 */
const basicAttackByOccupation = new Map<OECCUPATION, SkillId>();
const basicAttackIds = new Set<SkillId>();

/**
 * 某职业的普通攻击技能 id（#1743）
 *
 * 解析顺序：该职业自己的那条 → `全职业` 那条 → `FALLBACK_BASIC_ATTACK_ID`。
 * 调用方只拿 id，不关心来源（左键点怪 / 自动战斗都走同一个 SkillManager 入口）。
 */
export function basicAttackSkillOf(occupation: OECCUPATION): SkillId {
  return basicAttackByOccupation.get(occupation) ?? FALLBACK_BASIC_ATTACK_ID;
}

/** 这个技能是不是「基础攻击」（#1743）：客户端据此不出升级按钮、不允许放快捷键 */
export function isBasicAttackSkill(id: SkillId): boolean {
  return basicAttackIds.has(id);
}

/** 按当前 `skillData` 重建基础攻击表（`applySkillData` 每次整表重建后调一次） */
export function rebuildBasicAttacks(): void {
  basicAttackByOccupation.clear();
  basicAttackIds.clear();
  const rows = skillData
    .filter((skill) => skill.owner !== "monster" && skill.isBasicAttack === true)
    // 稳定序而不是字典序：id 是 UUID，没有大小含义；这里只为同职业多条时行为不随装载顺序抖动
    .sort((a, b) => a.id.localeCompare(b.id));
  for (const skill of rows) {
    basicAttackIds.add(skill.id);
    if (!basicAttackByOccupation.has(skill.oeccupation)) basicAttackByOccupation.set(skill.oeccupation, skill.id);
  }
  const all = basicAttackByOccupation.get(OECCUPATION.ALL);
  if (all) {
    for (const code of SKILL_BAR_OCCUPATIONS) {
      if (!basicAttackByOccupation.has(code)) basicAttackByOccupation.set(code, all);
    }
  }
}

/** 技能类型文案（技能详情弹窗用，见 ui/helpers/parts/dialog-builder.buildSkillDetail 与 SkillDetailDialog） */
export const skillTypeLabels: Record<SkillType, string> = {
  [SkillType.PROACTIVE]: "主动",
  [SkillType.PASSIVE]: "被动",
  [SkillType.STATUS]: "状态",
  [SkillType.REPLY]: "回复",
};

/** 技能目标类型文案（技能详情弹窗用） */
export const skillTargetTypeLabels: Record<SkillTargetType, string> = {
  [SkillTargetType.PLACE]: "区域",
  [SkillTargetType.SINGLE]: "单体",
  [SkillTargetType.MUTIPLE]: "群体",
  [SkillTargetType.SELF]: "自身",
};

/**
 * 快照里的一条特效记录 → 客户端演出配置（#1656）
 *
 * 三件事都在这里做完，EffectManager 只照着演：
 * - **定长补 0**：服务端「全 0 存空数组」省体积，读侧一律补成 8 项，
 *   否则某个方向配过偏移、其它方向全空时下标会整体错位；
 * - **枚举兜底**：不认识的 playMode / layer 落到 once / over（= #1652 之前的老行为），
 *   坏配置演得不对可以接受，演不出来或者播不停不行；
 * - **空资源返回 undefined**：引用的记录被删 / 资源清空时当作没配。
 */
export function toSkillEffect(row: SkillEffectSeedLike | null | undefined): SkillEffectConfig | undefined {
  const resource = String(row?.resource ?? "").trim();
  if (!resource) return undefined;
  const raw = Array.isArray(row?.offsets) ? row!.offsets : [];
  const offsets = directions.map((_, index) => {
    const item = raw[index];
    return { x: Number(item?.x) || 0, y: Number(item?.y) || 0 };
  });
  const scale = Number(row?.scale);
  const depth = row?.layer !== "under" ? "over" : "under";
  return {
    resource,
    action: String(row?.action ?? "").trim(),
    playMode: row?.playMode === "loop" || row?.playMode === "hold_last" ? row.playMode : "once",
    duration: Math.max(0, Number(row?.duration) || 0),
    layer: depth,
    offsets,
    scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
  };
}

/** 服务端行 → 客户端数值行（不含 onClick：释放实现由 configs/skill 按 id 接上） */
function toSkillData(row: SkillSeedLike): SkillData & { id: SkillId } {
  return {
    id: row.id as SkillId,
    // 归属缺省 role：绝大多数技能是角色技能，只有怪物 AI 放的才显式写 monster
    owner: row.owner === "monster" ? "monster" : "role",
    label: String(row.label ?? ""),
    icon: String(row.icon ?? ""),
    // 按等级冷却与蓝耗（#1674 / #1684）：只留合法的非负数，与服务端
    // parseCooldownsJson / parseMpCostsJson 同一套夹取（单值已下线）
    cooldowns: Array.isArray(row.cooldowns)
      ? row.cooldowns.map((value) => Number(value)).filter((value) => Number.isFinite(value) && value >= 0)
      : [],
    mpCosts: Array.isArray(row.mpCosts)
      ? row.mpCosts.map((value) => Number(value)).filter((value) => Number.isFinite(value) && value >= 0)
      : [],
    // 按等级动作速度（#2389）：坏值 / 0 / 负数 → 0（该级继承角色基础倍率），保留下标不错位；
    // 上限夹取在 skillActionSpeedOf（与服务端同值）；旧快照缺这一项 → 空数组 = 全部继承
    actionSpeeds: Array.isArray(row.actionSpeeds)
      ? row.actionSpeeds.map((value) => {
          const speed = Number(value);
          return Number.isFinite(speed) && speed > 0 ? speed : 0;
        })
      : [],
    // 按等级升级等级条件（2026-12-26）：只留 0~SKILL_UPGRADE_LEVEL_REQ_MAX 的整数，
    // 坏值补 0（不限），保留下标不错位；与服务端 common/constants/skill-upgrade-level-req 同值
    upgradeLevelReqs: Array.isArray(row.upgradeLevelReqs)
      ? row.upgradeLevelReqs.map((value) => {
          const num = Number(value);
          return Number.isInteger(num) && num >= 0 && num <= SKILL_UPGRADE_LEVEL_REQ_MAX ? num : 0;
        })
      : [],
    targetType: row.targetType as SkillTargetType,
    oeccupation: (row.occupation || OECCUPATION.ALL) as OECCUPATION,
    level: Number(row.levelReq) || 1,
    description: String(row.description ?? ""),
    type: row.category as SkillType,
    damageCoefficients: (row.damageCoefficients || []).map(
      (entry): DamageCoefficient => ({
        baseType: entry.baseType as DamageCoefficient["baseType"],
        baseTypeRate: Number(entry.baseTypeRate) || 0,
      }),
    ),
    // #2319：结算字段随快照下发，只用于 combat-parity 区间对账；客户端不据此结算。
    critRate: Number(row.critRate) || 0,
    critDamage: Number(row.critDamage) || 0,
    defIgnore: Number(row.defIgnore) || 0,
    distance: Number(row.distance) || 0,
    // #2216：伤害半径 / 命中上限（0 = 旧口径，由服务端判回退；客户端只用于详情展示）
    aoeRadius: Number(row.aoeRadius) || 0,
    maxTargets: Number(row.maxTargets) || 0,
    action: row.action as ACTION,
    // 击退（row.pushDistance）**不在客户端**：#670 起位移由服务端模拟并广播，
    // 客户端连字段都不需要 —— 留着它就等于给本地再开一条推动怪物的路
    canAuto: row.canAuto === true,
    // 自动释放边框 key（2026-12-26）：只收合法形状，坏值 / 缺项 = 不显示
    autoBorderKey: typeof row.autoBorderKey === "string" && /^border-\d+$/.test(row.autoBorderKey.trim())
      ? row.autoBorderKey.trim()
      : "",
    autoBorderEffect: parseAppearanceEffect(row.autoBorderEffect, (message) =>
      console.warn(`[skill] ${message}`),
    ),
    // 动作伴随特效（#1742）：技能特效的**唯一**口径（#1680 起旧版单特效不再随快照下发，
    // 客户端也不回落它）；没配 = 这次施法只播动作
    effect: toSkillEffect(row.effect),
    statusId: row.statusId || undefined,
    // 缺省 true：绝大多数技能都要有目标才能放；自身 / 状态型技能在表里显式写 false
    requireTarget: row.requireTarget !== false,
    // 释放行为（#1166）：客户端按它分发释放实现。旧快照没有这列时按 attack 兜底
    // （= #1166 之前所有单体技能的老行为，与状态型的区分仍有 type=2 可查）
    behavior: (row.behavior || "attack") as SkillBehavior,
    // 基础攻击技能（#1743）：旧快照没有这个键 → false（= 改动前「1000 硬编码为普攻」的行为）
    isBasicAttack: row.isBasicAttack === true,
    // 目标伴随特效（#1752）：与上面 effect 同一套展开。两条互不影响 ——
    // 没配这条就只播动作那条；旧快照没有这个键 → 不播
    targetEffect: toSkillEffect(row.targetEffect),
    // 释放音效（#1767）：只留路径本身（播放由 SkillManager / MonsterManager 负责）。
    // 旧快照没有这个键 → 空串 = 不播，行为与改动前一致
    castAudio: String(row.castAudio ?? "").trim(),
  };
}

/**
 * 整表重建技能（#603 第十一域）
 *
 * **整表重建而不是覆写已有行**：客户端已经没有出厂行了，快照里没有的 id 客户端就不该有
 * （管理端下架/删掉的技能会如实消失）。数组是同一个引用（`skillData` 只 clear + push）。
 *
 * 重建后必须让 `configs/skill` 重算 `skills` Map（那里有 onClick）—— 快照链路里由
 * ConfigLoader 调 `rebuildSkills()`，本函数只负责数值表与职业技能映射。
 */
export function applySkillData(rows: SkillSeedLike[]): void {
  skillData.length = 0;
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id) continue;
    skillData.push(toSkillData(row));
  }
  // #1711：详情展示表与玩法表同批重建。它是**只读**的那一份 —— 玩法字段一个都不从这里读，
  // 于是「后台的全量配置能看见」与「客户端不本地结算」两件事可以同时成立。
  applySkillDetailRows(rows);
  rebuildOccupationSkills();
  // 基础攻击表（#1743）：与技能表同批重建 —— 它是左键普攻 / 升级按钮 / 快捷键三处的判据，
  // 落后一拍就是「运营刚勾上标记，客户端还把它当普通技能」
  rebuildBasicAttacks();
}

/**
 * 按当前 `skillData` 重建「职业 → 技能 id」
 *
 * - 怪物技能不进技能栏（它们由服务端 AI 释放，客户端只演）；
 * - `OECCUPATION.ALL` 的技能进全部三种职业；
 * - 每个职业的键**总是存在**（哪怕是空数组）：技能列表面板 `oeccupationSkills.get(职业)`
 *   拿到 undefined 会直接抛错，空数组才是「这个职业还没技能」。
 */
export function rebuildOccupationSkills(): void {
  oeccupationSkills.clear();
  for (const code of SKILL_BAR_OCCUPATIONS) oeccupationSkills.set(code, []);
  for (const skill of skillData) {
    if (skill.owner === "monster") continue;
    const codes = skill.oeccupation === OECCUPATION.ALL ? SKILL_BAR_OCCUPATIONS : [skill.oeccupation];
    for (const code of codes) {
      const list = oeccupationSkills.get(code);
      if (list && list.indexOf(skill.id) < 0) list.push(skill.id);
    }
  }
}

/**
 * 技能配置装载（#367 / #372 / #603）
 *
 * #603 第十一域起客户端**没有任何技能出厂行**（`configs/skill-data` 只剩空数组 + 派生规则），
 * 所以这里一律整表重建：快照里有什么就是什么，角色技能与怪物技能同表（`owner` 区分）。
 *
 * **不动 onClick**：技能释放实现是代码（configs/skill 按 id 接上），数据只描述
 * 「冷却 / 倍率 / 动作 / 特效 / 释放限制 / 职业归属 / 击退」。重建后必须调 `rebuildSkills()`
 * （见 ConfigLoader），否则 `skills` Map 里还是旧对象 —— 消费方读的是 Map，不是这个数组。
 */
export function applySkillRows(rows: SkillRow[]): void {
  applySkillData(rows);
}

//#endregion

//#region 14 · 时装（原 configs/fashionClothes.ts）
/**
 * 时装配置表（#257 启用；#603 第十二域起**客户端零出厂数据**）
 *
 * ===========================================================================
 * #603 第十二域：数据搬走，取源规则留下
 * ===========================================================================
 * 名称 / 文案 / 图标 / 内观资源 / 外观资源 / 售卖价 / 八项属性加成的唯一书写处是
 * 服务端数据库（出厂行由配置快照带进 `fashions` 表；管理端「时装配置」可改）→
 * `GET /game-config` 快照的 `fashions` 段 → 这里整表重建（`applyFashionData`）。
 *
 * 留在本文件的是**取源规则**（外观优先时装、其次装备衣服、最后性别默认外观）与
 * 按 id 查询的几个函数 —— 那是玩法逻辑，不是运营数据。
 *
 * **客户端加载期 `fashionData` 是空的** —— 进游戏前时装弹窗里一套都没有不是 bug，
 * 那只是快照还没到。
 *
 * 资源路径为什么跟着行走：cloth_2 与 equipment/clothes/out/001 之间没有可推导的约定
 * （编号与 id 不连续，cloth_13 连内观图都没有），所以路径必须入库；
 * 而地图 `<id>/<id>`、特效 `effect/<key>/<key>.plist` 能按 id 推导，就不入库。
 */
export interface FashionDataEntry {
  /** 时装 id（如 cloth_2；fashions 表主键，序列固定不可增删） */
  id: string;
  label: string;
  description: string;
  /** 图标资源路径（resources 相对路径，如 equipment/clothes/icon/001） */
  icon: string;
  /** 内观资源路径（空串 = 无） */
  in?: string;
  /** 外观资源路径（空串 = 无） */
  out?: string;
  /** 展示顺序（升序；越小越前，与服务端 fashions.sort 同源） */
  sort?: number;
  /** 售卖价（原配置字段名 sellPirce，这里用正确拼写；缺省 0） */
  sellPrice?: number;
  /** 获得渠道（upgrade = 可购买 / grant = 运营发放 / unavailable = 未开放；#596） */
  acquireChannel: string;
  /**
   * 外观对齐几何（人眼调参类，不进快照；#2088）
   *
   * 缺省 = 沿用「该性别默认身体」的 8 向几何；只有工作台保存过这一套才写进来。
   * 与装备的 `outScale/outPositions/outManual` 同语义，工作台 id 前缀为 `fashion:`。
   */
  outScale?: number;
  outPositions?: Vec2[];
  outManual?: boolean;
  /** 内观对齐几何（弹窗圆盘上的位置与两轴缩放；缺省 = 画布中心 / 不缩放） */
  inScaleX?: number;
  inScaleY?: number;
  inPosition?: Vec2;
  inManual?: boolean;
  /** 战斗属性加成（缺省全 0） */
  attributes?: {
    maxHp?: number;
    hpRecover?: number;
    physicalAttack?: [number, number];
    magicAttack?: [number, number];
    taoistAttack?: [number, number];
    physicalDefense?: [number, number];
    magicDefense?: [number, number];
    taoistDefense?: [number, number];
  };
}

/** 协议里的区间是 `{min,max}` 对象（与装备 / 称号同一形状），客户端内部用 [min,max] 元组 */
export interface FashionRangeLike {
  min: number;
  max: number;
}

/** 服务端时装行（快照 `fashions` 段；与 `fashion-seed.ts` 的 `FashionSeedRow` 同源） */
export interface FashionSeedLike {
  id: string;
  label: string;
  description: string;
  icon: string;
  /** 注意服务端字段名带 Res 后缀（inRes / outRes），客户端沿用 in / out */
  inRes: string;
  outRes: string;
  sellPrice: number;
  /** 展示顺序（升序；越小越前，缺省 0） */
  sort?: number;
  /** 获得渠道（upgrade = 可购买 / grant = 运营发放 / unavailable = 未开放；#596 起弹窗用它算「能不能买」） */
  acquireChannel?: string;
  attributes: {
    maxHp?: number;
    hpRecover?: number;
    physicalAttack?: FashionRangeLike;
    magicAttack?: FashionRangeLike;
    taoistAttack?: FashionRangeLike;
    physicalDefense?: FashionRangeLike;
    magicDefense?: FashionRangeLike;
    taoistDefense?: FashionRangeLike;
  };
}

/** 时装运行时表（内容全部来自服务端；加载期为空） */
export const fashionData: FashionDataEntry[] = [];

/** 协议区间 → 客户端元组（缺省 = [0,0]；全 0 也要照写，运营可能就是把加成清零） */
function toRange(range: FashionRangeLike | undefined): [number, number] {
  return range ? [Number(range.min) || 0, Number(range.max) || 0] : [0, 0];
}

/**
 * 整表重建时装（#603 第十二域）
 *
 * **整表重建而不是覆写已有行**：客户端已经没有出厂行了，快照里没有的 id 客户端就不该有。
 * 数组是同一个引用（只 clear + push），弹窗 / 预载拿着的引用不变。
 */
export function applyFashionData(rows: FashionSeedLike[]): void {
  fashionData.length = 0;
  const ordered = (rows ?? [])
    .filter((row): row is FashionSeedLike => Boolean(row && typeof row.id === "string" && row.id))
    .slice()
    .sort((a, b) => {
      // 与服务端 FASHION_SORT 同口径：按 sort 升序，同值按 id 升序（列表稳定）
      const bySort = (Number(a.sort) || 0) - (Number(b.sort) || 0);
      if (bySort !== 0) return bySort;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  for (const row of ordered) {
    const source = row.attributes ?? {};
    fashionData.push({
      id: row.id,
      label: String(row.label ?? ""),
      description: String(row.description ?? ""),
      icon: String(row.icon ?? ""),
      in: String(row.inRes ?? ""),
      out: String(row.outRes ?? ""),
      sort: Number(row.sort) || 0,
      sellPrice: Number(row.sellPrice) || 0,
      acquireChannel: String(row.acquireChannel ?? "unavailable"),
      attributes: {
        maxHp: Number(source.maxHp) || 0,
        hpRecover: Number(source.hpRecover) || 0,
        physicalAttack: toRange(source.physicalAttack),
        magicAttack: toRange(source.magicAttack),
        taoistAttack: toRange(source.taoistAttack),
        physicalDefense: toRange(source.physicalDefense),
        magicDefense: toRange(source.magicDefense),
        taoistDefense: toRange(source.taoistDefense),
      },
    });
  }
}

//#region 读取（#377 穿戴系统：外观取源规则只在这里写一遍）

/** 按 id 取时装（无此 id 返回 null） */
export function getFashion(id: string | null | undefined): FashionDataEntry | null {
  if (!id) return null;
  return fashionData.find((fashion) => fashion.id === id) ?? null;
}

/**
 * 时装的**外观**帧目录（没穿时装 / 该时装没有外观资源 → null）
 *
 * 取源优先级：**时装 > 装备衣服 > 该性别默认外观**。场景里的主角（RoleAppearance）、
 * 进图预载（PreloadManager）都走这一条，别各自判一遍 —— 三处口径不一致会变成
 * 「弹窗里换了衣服、地图上还是旧的」或者「预载漏了、进图第一帧空着」。
 */
export function getFashionOut(id: string | null | undefined): string | null {
  return getFashion(id)?.out || null;
}

/** 时装的内观资源（没穿 / 该时装没有内观 → null，调用方回落到装备内观） */
export function getFashionIn(id: string | null | undefined): string | null {
  return getFashion(id)?.in || null;
}


/**
 * 时装装载（#257 / #603 第十二域）
 *
 * #603 起客户端**没有任何时装出厂行**（`configs/fashionClothes` 只剩空数组 + 取源规则），
 * 所以这里一律整表重建：快照里有什么就是什么。
 *
 * **icon / in / out 也来自快照**（与地图那套相反）：时装 id 与资源目录编号之间没有可推导的
 * 约定（cloth_13 甚至没有内观图），路径只能入库跟着行走。属性全 0 时也要照写
 * （运营可能就是把加成清零）。
 */
export function applyFashionRows(rows: FashionRow[]): void {
  applyFashionData(rows);
}

//#endregion
//#endregion

//#region 15 · 怪物表现参数（原 configs/monster.ts）

/**
 * 怪物表现参数（本区只剩「客户端怎么演」：没有怪物条目，也没有任何行为参数）
 *
 * ## 数据在哪（#588 数据归属收口）
 * 怪物的数据客户端一份都不存：
 * - **数值**（label / level / tier / maxHp / 六项攻防）唯一来源 = 服务端 `monsters` 表
 *   （出厂 = 配置快照里 `monsters` 那批行，逐只配好，管理端可改），随 `GET /game-config`
 *   快照的 `monsters` 段下发，进本文件下面的怪物运行时表；
 * - **资源与表现**（icon / out / 几何 / 移动 / AI 参数）唯一来源 = 服务端
 *   `monster-presentation.generated.ts`（生成器从图集实测），随同一份快照的
 *   `monsterPresentations` 段下发，进同一张运行时表；
 * - 怪物的「有没有数据」由快照决定：快照失败时场上**没有怪**（生成需要资源行），
 *   不像旧口径那样回落本地出厂值演 —— 断网时服务端也不发怪，两边一致。
 *
 * ## 行为参数不在这里了（#670）
 * 出手间隔 / 攻击距离 / 施法硬直 / 待机游走的间隔与半径 / 击退时长这些原本叫 `monsterAI`
 * 的常量，已随「怪物 AI 整体上移服务端」一起搬走：唯一来源是库里 `runtime_params.monster_ai`
 * 那一行（管理端「运行时参数」页可改），服务端 tick 直接读。
 *
 * 为什么不留在客户端：客户端现在**不跑** AI（位置 / 追击 / 出手由服务端广播），这些常量在
 * 这里一个字也不会影响服务端；更要紧的是，留着它们就等于默许本地再长出一套行为 ——
 * 那正是「同图两个人屏幕上同一只怪在两个地方打架」的成因。
 *
 * 动作速度倍率也搬走了（#2391）：全局兜底默认在服务端 `speed_settings`（管理端「动作速度」页，
 * 随快照 `speedSettings` 段下发 → `configs/speed`），逐怪 `speed_rate` 仍随怪物表现行下发、
 * 落表时合成；本区不再留本地出厂倍率表。
 */


//#endregion

//#region 16 · 怪物运行时表（原 configs/monsterRuntime.ts）

/**
 * 怪物运行时表（#588 数据归属收口）—— **客户端唯一的怪物数据持有处**
 *
 * 两半都来自 `GET /game-config` 快照（客户端没有怪物数据文件）：
 * - `monsterResource`：资源与表现（快照 `monsterPresentations` 段 ← 服务端
 *   `monster-presentation.generated.ts`，图集实测的几何与素材路径）；
 * - `monsterRuntime`：数值（快照 `monsters` 段 ← 服务端 `monsters` 表，出厂 =
 *   `monster-seed.ts` 曲线展开，管理端可改）。
 *
 * 此前数值在客户端本地有一份、快照来了逐字段覆写 —— 那要求「覆写一个不漏」
 * 才不静默回退到出厂值（靠审计钉着）；现在本地根本没有，漏发/缺行直接表现为
 * 「名字是 key、怪不落场」，warn 一条，想看不见都难。
 */
export const monsterResource = new Map<string, MonsterPresentation>();
export const monsterRuntime = new Map<string, MonsterRuntimeStats>();

/** 已经 warn 过的缺行 key（每会话每 key 只 warn 一次，别刷屏） */
const warned = new Set<string>();

function warnMissingOnce(key: string, what: string): void {
  const mark = `${what}:${key}`;
  if (warned.has(mark)) return;
  warned.add(mark);
  console.warn(`[monsterRuntime] 怪物 ${key} 没有运行时${what}（GET /game-config 快照未到或服务端缺行），相关表现按退化口径处理`);
}

/** 落表：资源与表现行（快照 DTO → 运行时形状；speedRate 在这里与全局怪物默认合成，消费方直接用） */
export function applyMonsterPresentation(
  key: string,
  row: {
    icon: string;
    out: string;
    outOffset: { x: number; y: number };
    contentSize: { width: number; height: number };
    selectSize?: { width: number; height: number };
    selectSizes?: Array<{ width: number; height: number }>;
    scaleX?: number;
    scaleY?: number;
    positions?: Array<{ x: number; y: number }>;
    moveSpeed: number;
    aggressive: boolean;
    detectRange: number;
    speedRate?: Record<string, number> | null;
  },
): void {
  monsterResource.set(key, {
    icon: row.icon,
    out: row.out,
    outOffset: Vec2.ZERO.clone().set(row.outOffset.x, row.outOffset.y),
    contentSize: Size.ZERO.clone().set(row.contentSize.width, row.contentSize.height),
    selectSize: Size.ZERO.clone().set(row.selectSize?.width ?? row.contentSize.width, row.selectSize?.height ?? row.contentSize.height),
    // 每向尺寸：老快照没带时用单一 selectSize 铺满 8 项
    selectSizes: Array.from({ length: 8 }, (_, index) => {
      const size = row.selectSizes?.[index];
      return Size.ZERO.clone().set(
        size?.width ?? row.selectSize?.width ?? row.contentSize.width,
        size?.height ?? row.selectSize?.height ?? row.contentSize.height,
      );
    }),
    scaleX: row.scaleX ?? 1,
    scaleY: row.scaleY ?? 1,
    positions: Array.from({ length: 8 }, (_, index) => {
      const point = row.positions?.[index];
      return Vec2.ZERO.clone().set(point?.x ?? 0, point?.y ?? 0);
    }),
    // #2391：快照只带「要改的动作」，其余动作走全局怪物默认（`speed_settings.monsterSpeedRate`，
    // 管理端「动作速度」页；必须已先 applySpeedSettings —— applyConfigSnapshot 里排在
    // applyContentSnapshot 之前），逐怪覆盖键优先
    speedRate: { ...speedSettings.monsterSpeedRate, ...(row.speedRate ?? {}) },
    moveSpeed: row.moveSpeed,
    aggressive: row.aggressive,
    detectRange: row.detectRange,
  });
}

/** 落表：数值行（快照 DTO → 运行时形状） */
export function applyMonsterRuntimeStats(key: string, stats: MonsterRuntimeStats): void {
  monsterRuntime.set(key, stats);
}

/**
 * 取资源与表现；缺行返回 undefined（**调用方要处理**：没有资源 = 没法渲染，
 * 生成直接跳过并 warn —— 数值可以退化演，一只看不见的怪没法退化）
 */
export function monsterResourceOf(key: string): MonsterPresentation | undefined {
  const row = monsterResource.get(key);
  if (!row) warnMissingOnce(key, "资源行");
  return row;
}

/**
 * 取运行时数值；缺行时返回**退化值**而不是 undefined：
 * 名字 = key、等级/定位归零、六项攻防全 [0,0]、maxHp = 调用方给的兜底（场上实例用当前血）——
 * 这样 Monster 实例的字段永远是全的，消费点（血条 / 名牌 / 双跑对账）不用到处判空；
 * 「数据断了」这件事由 warn 负责，不靠 undefined 炸调用栈。
 */
export function monsterStatsOrDefault(key: string, fallbackMaxHp: number): MonsterRuntimeStats {
  const stats = monsterRuntime.get(key);
  if (stats) return stats;
  warnMissingOnce(key, "数值行");
  return {
    label: key,
    level: 0,
    tier: "normal",
    maxHp: Math.max(1, fallbackMaxHp),
    trainingDummy: false,
    physicalAttack: [0, 0],
    magicAttack: [0, 0],
    taoistAttack: [0, 0],
    physicalDefense: [0, 0],
    magicDefense: [0, 0],
    taoistDefense: [0, 0],
  };
}

/** 显示名：快照没到或缺行时退回 key（warn 一次）——地图预览 / 任务文案等「只要个名字」的场景用 */
export function monsterLabelOf(key: string): string {
  const stats = monsterRuntime.get(key);
  if (!stats) warnMissingOnce(key, "数值行");
  return stats?.label ?? key;
}

/**
 * 怪物数值落表（#588：**不再覆写本地副本** —— 客户端 configs/monster 没有怪物数据了）
 *
 * 数值唯一来源是服务端 monsters 表，快照整段写入 configs/monsterRuntime 的运行时数值表；
 * 消费点（MonsterManager / 血条 / 名牌 / 地图预览 / 任务文案）从那里取。
 * 表里没有的 key 不落行 —— 缺行的退化口径（名字 = key、攻防 [0,0]）由 monsterRuntime 统一给。
 */
export function applyMonsterRows(rows: MonsterRow[]): void {
  rows.forEach((row) => {
    const range = (source: { min: number; max: number }): [number, number] => [source.min, source.max];
    applyMonsterRuntimeStats(row.id, {
      label: row.label,
      level: row.level,
      tier: (row.tier ?? "normal") as MonsterRuntimeStats["tier"],
      maxHp: row.maxHp,
      trainingDummy: row.trainingDummy === true,
      physicalAttack: range(row.attributes.physicalAttack),
      magicAttack: range(row.attributes.magicAttack),
      taoistAttack: range(row.attributes.taoistAttack),
      physicalDefense: range(row.attributes.physicalDefense),
      magicDefense: range(row.attributes.magicDefense),
      taoistDefense: range(row.attributes.taoistDefense),
    });
  });
}

/**
 * 怪物资源与表现落表（#588 新增）：快照 monsterPresentations 段 → 运行时资源表。
 * 与数值一一对应（同一份 key 清单，服务端生成器双向对账过）；speedRate 覆盖在这里
 * 与客户端默认表合成（见 monsterRuntime.applyMonsterPresentation）。
 */
export function applyMonsterPresentations(rows: MonsterPresentationRow[]): void {
  rows.forEach((row) => applyMonsterPresentation(row.id, row));
}

//#endregion

//#region 17 · 商城（分类 + 上架商品）

/**
 * 商城分类与上架商品（#758）
 *
 * **客户端不存任何商城数据**：分类与商品都由服务端 `mall_categories` / `mall_goods`
 * 两张表经快照下发，管理端「商城」页可改（建分类 → 在分类下上架装备变体 → 改售价与
 * 购买等级）。商品本体（名称 / 图标 / 部位）是装备数据 —— 这份查询在 `configs/equipments`
 * （`getMallGoods` 等按 id 解析装备配置），本区只落**分类、售价、购买等级**三样。
 *
 * 旧模型（全装备自动陈列 + 统一价/特殊价两层）已随 #758 退场：不在上架清单里的
 * 装备不在商城售卖。
 */

/** 上架商品（快照 `mallGoods` 段整表重建）：id → 分类、售价、购买等级、每日/终生限购与全服库存 */
let mallGoods = new Map<
  string,
  { categoryId: string; price: number; requiredLevel: number; dailyLimit: number; lifetimeLimit: number; stock: number }
>();

/** 分类（快照 `mallCategories` 段整表重建，服务端已按 sort_order 排好）；null = 快照还没到 */
let mallCategories: Array<{ id: string; label: string; sortOrder: number }> | null = null;

/** 只 warn 一次：快照没到就问商城数据，说明调用时序错了（正常路径 `Game.start` 已 await 过配置） */
let warnedMissing = false;

/**
 * 接入服务端商城（`configs/apply-snapshot` 调用）：分类整表 + 上架商品整表
 */
export function applyMallCatalog(
  categories: Array<{ id: string; label: string; sortOrder: number }>,
  goods: Array<{
    id: string;
    categoryId: string;
    price: number;
    requiredLevel: number;
    dailyLimit: number;
    lifetimeLimit?: number;
    stock: number;
  }>,
): void {
  const map = new Map<
    string,
    { categoryId: string; price: number; requiredLevel: number; dailyLimit: number; lifetimeLimit: number; stock: number }
  >();
  goods.forEach((entry) =>
    map.set(entry.id, {
      categoryId: entry.categoryId,
      price: entry.price,
      requiredLevel: entry.requiredLevel,
      dailyLimit: entry.dailyLimit ?? 0,
      lifetimeLimit: entry.lifetimeLimit ?? 0,
      stock: entry.stock ?? -1,
    }),
  );
  mallGoods = map;
  mallCategories = Array.from(categories).sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : 1));
}

/** 商城分类（页签陈列用；快照没到返回空数组） */
export function getMallCategories(): Array<{ id: string; label: string; sortOrder: number }> {
  return mallCategories ?? [];
}

/** 某件商品是否已上架（不在上架清单里的装备不在商城陈列/售卖） */
export function isMallGoodListed(id: string): boolean {
  return mallGoods.has(id);
}

/** 某件商品属于哪个分类（未上架返回 null） */
export function mallGoodCategoryOf(id: string): string | null {
  return mallGoods.get(id)?.categoryId ?? null;
}

/**
 * 大额数字的可读格式（#2088）：上万写成 `w`，例如 10000 → `1w`、10000000 → `1000w`。
 *
 * 只用于展示，绝不能拿格式化后的字符串去算钱；小数最多两位且去掉尾随 0
 * （12345 → `1.23w`、15000 → `1.5w`），不到一万的原样输出整数。
 */
export function formatGameAmount(value: number): string {
  const amount = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  if (amount < 10000) return String(amount);
  const folded = Number((amount / 10000).toFixed(2));
  return `${String(folded)}w`;
}

/**
 * 取某件商品的售价（绑定元宝 / 件）
 *
 * 与服务端成交口径一致（扣款用的就是上架时的 `price`）。快照没到返回 0 并 warn 一次 ——
 * 不在这里兜一个「出厂价」，那等于又在客户端存一份价格。
 *
 * `nobleDiscount`（#1957）：当前贵族档的折扣倍率（0.9 = 9 折），由调用方从角色档传入
 * （角色 `nobleDiscount` 来自服务端注入，本模块不反向依赖存储层）。**展示价 = 实扣价**：
 * 服务端结算同一条 `floor(price × discount)`，两边不会对不上；不打折传 0。
 */
export function getMallPrice(good: Goods, nobleDiscount = 0): number {
  const row = mallGoods.get(good.id ?? "");
  if (!row) {
    if (!warnedMissing) {
      warnedMissing = true;
      console.warn("[mall] 商城快照还没到（或商品未上架）就取价了（返回 0）：检查调用时序，正常应在 Loading 场景的 loadGameConfig（#604）之后");
    }
    return 0;
  }
  if (!(nobleDiscount > 0 && nobleDiscount < 1)) return row.price;
  return Math.max(1, Math.floor(row.price * nobleDiscount));
}

/** 取某件商品的购买等级（0 = 不限；未上架返回 Number.MAX_SAFE_INTEGER 让调用方按「禁购」处理） */
export function getMallRequiredLevel(id: string): number {
  return mallGoods.get(id)?.requiredLevel ?? Number.MAX_SAFE_INTEGER;
}

/**
 * 取某件商品的每日限购（#846）：`0` = 不限购（未上架也返回 0 —— 未上架另有 404 兜着，
 * 这里不该再表达第二层含义）
 *
 * **只有配置**。「今天已经买了几件」是运行时数字，走 `StorageManager.loadMallLimits`
 * （`GET /roles/:id/mall-limits`），不能进快照。
 */
export function getMallDailyLimit(id: string): number {
  return mallGoods.get(id)?.dailyLimit ?? 0;
}

/** 取某件商品的终生限购（与每日限购互斥；`0` = 不限购，已买件数走 `mall-limits`） */
export function getMallLifetimeLimit(id: string): number {
  return mallGoods.get(id)?.lifetimeLimit ?? 0;
}

/** 取某件商品的全服库存（#846）：`-1` = 不限量，`0` = 售罄（未上架返回 -1，理由同上） */
export function getMallStock(id: string): number {
  return mallGoods.get(id)?.stock ?? -1;
}

//#endregion

//#region 18 · 地图（原 configs/map.ts）

/**
 * 地图（#573：客户端只留**资源约定**，玩法配置全在服务端）
 *
 * ## 这里为什么空了
 *
 * 以前这张文件里是一张 `mapData` 表：11 张图的名称 / 类型 / 进入等级 / 进入战斗力 /
 * 进入战魂阶。那些是**玩法配置**，不是资源 —— 改一个进入等级要重打整个客户端包（3G），
 * 而它们本来就该由运营在管理端改。
 *
 * 现在的地图分两半：
 *
 * | 数据 | 在哪 | 谁能改 |
 * |---|---|---|
 * | TMX / 底图 / 预览图 / 碰撞盒 | 客户端资源包 `resources/map/<id>/` | 美术（随包发布） |
 * | 名称 / 类型 / 进入条件 / NPC 点位 / 复活点 / 刷怪区 | 服务端（`maps` / `map_npcs` / `map_spawn_areas`） | 运营（管理端「地图管理」，保存即生效） |
 *
 * **TMX 里只剩瓦片与碰撞**（#667 刷怪区、#672 NPC 与复活点先后搬到后台）：点位这类
 * 「运维天天要调」的东西留在资源包里，等于每改一次都要重打 3G 的包。
 *
 * 客户端要做的只有两件事：**按快照 src 加载资源**（`mapSrcOf`，#1401 起出厂图 = 自身 id、
 * 派生图 = 来源 TMX 目录）、**进游戏时把服务端那份配置接住**（`applyMapRows`）。
 *
 * ⚠ 所以 `maps` 在配置拉回来之前是**空的**，这不是 bug：
 * - 资源预加载 / 进图都在 `loadGameConfig()` **之后**发生（Loading 与 Game 都先 await 再预加载），
 *   所以 `mapSrcOf` 查得到 src；老服务端不带 src 字段时回退 id 拼路径，行为不变；
 * - 显示层（小地图 / 传送弹窗）读空时用 `mapLabelOf` 的兜底文案，并随快照到达自动更新；
 * - NPC / 复活点 / 刷怪区标签**必须**有它（没有就一个都不摆，见 `MapObjectSpawner`）。
 */

/**
 * 地图文件里已经没有对象组了（#676）
 *
 * 以前这里有一份「Tiled 对象组名 → 客户端消费方」的约定（`collision` 是最后一个消费方）。
 * 碰撞盒搬进 `map_collisions` 之后，TMX 里**一个对象组都不存在**：地图 = 瓦片 + 图层，
 * 只负责显示；点位 / 刷怪区 / 碰撞盒全部来自配置快照。
 *
 * 这条不是建议而是边界：谁要是又想在客户端读 TMX 的对象组，先回答「为什么这份数据不能
 * 在管理端改」—— 那正是 `tools/strip-map-objects.cjs` 存在的理由。
 */

/**
 * 地图资源路径（#1401：以服务端下发的 src 为准）
 *
 * 出厂图：`src_map_id` 为空，服务端下发 `map/<id>/<id>` —— 与旧口径逐字一致；
 * 派生图：id 没有同名 TMX 目录，服务端下发来源图的目录，客户端照它加载（否则黑屏）。
 *
 * 快照还没到（直接从 Game 场景启动、或老服务端不带 src 字段）时回退到 id 拼路径 ——
 * 老行 / 老服务端行为不变，新图在快照 ready 后才按 src 走。调用方不需要改：
 * PreloadManager 与 GameMap 都在这之后才加载地图（Game.start 里 `await loadGameConfig()`）。
 */
export function mapSrcOf(id: MapId): string {
  const src = maps.get(id)?.src;
  if (src) return src;
  return `map/${id}/${id}`;
}

/**
 * 运行时地图表（id → 玩法配置）
 *
 * 内容由服务端配置快照填充（`applyMapRows`，进游戏时一次）。**不要往这里写死数据** ——
 * 那等于把配置又搬回了客户端，`audit-shared-data` 与代码评审都盯着这一点。
 */
export const maps = new Map<MapId, MapConfig>();

/**
 * 地图类型分组（顺序 + 文案都由服务端下发）
 *
 * 传送弹窗按这个数组分桶展示；空数组表示「配置还没到」，那时弹窗不渲染分组。
 * 以前这份顺序与文案在客户端写死（`mapTypeGroups`），搬迁后归服务端 ——
 * 新增一种地图类型只改服务端，客户端跟着下发走。
 */
export const mapTypeGroups: Array<{ type: string; label: string }> = [];

/**
 * 世界地图运行时表（#1470）：节点（哪张图摆在画布哪）与连线（图与图之间的一条线）
 *
 * 画布逻辑坐标 **660×380、原点左上、y 轴向上** —— 与地图世界坐标同一惯例；
 * 弹窗绘制时翻到引擎口径（y′ = 560 − y，原点改画布中心）。节点样式按 `maps` 的
 * 图类型派生（安全图 = 主城金点、野外 = 骨白、Boss = 朱红），线分实线 / 虚线两种
 * （`style` = `solid` / `dashed`）。连线 = 传送关系的**占位**（#1470 拍板先留线，
 * 触发传送的判定归地图模块，后续接）—— 客户端只照画，不做任何寻路 / 换图联想。
 *
 * **没摆上画布的图不进世界地图**；两表都空 = 弹窗画一块空画布（#1470 拍板，
 * 不兜底旧布局 —— 摆没摆是运营的明确表达，客户端替他兜底反而说不清）。
 * 内容由快照填充（`applyWorldMapRows`），加载期是空的，**不要往这里写死数据**。
 */
export const worldMapNodes: WorldMapNodeRow[] = [];
export const worldMapEdges: WorldMapEdgeRow[] = [];

/** 覆写世界地图（#1470，整表重建）：行形状不对就丢行（老服务端 / 脏数据宁可少画不炸快照） */
export function applyWorldMapRows(nodeRows: WorldMapNodeRow[], edgeRows: WorldMapEdgeRow[]): void {
  worldMapNodes.length = 0;
  for (const row of nodeRows ?? []) {
    if (!row || typeof row.mapId !== "string") continue;
    worldMapNodes.push({
      mapId: row.mapId,
      x: Number(row.x) || 0,
      y: Number(row.y) || 0,
      updatedAt: Number(row.updatedAt) || 0,
    });
  }
  worldMapEdges.length = 0;
  for (const row of edgeRows ?? []) {
    if (!row || typeof row.fromMapId !== "string" || typeof row.toMapId !== "string") continue;
    worldMapEdges.push({
      id: String(row.id ?? ""),
      fromMapId: row.fromMapId,
      toMapId: row.toMapId,
      style: row.style === "dashed" ? "dashed" : "solid",
      // 弧度（#1495）：控制点相对中点的垂直偏移，0 = 直线；老服务端没这段就按直线画
      curve: Number(row.curve) || 0,
      updatedAt: Number(row.updatedAt) || 0,
    });
  }
}

/** 地图名（没拉到配置时给一个能看懂的兜底，不显示空白按钮） */
export function mapLabelOf(id: MapId): string {
  const config = maps.get(id);
  return config && config.label ? config.label : `地图 ${id}`;
}

/**
 * 这张图的等级门槛对当前角色是否**没达到**（#1205，传送弹窗 / 世界地图据此置灰）
 *
 * 三档口径，缺一档都会误伤：
 * - `required <= 0` = 不限等级（服务端 `maps.level` 的 0 口径），永不挡；
 * - `roleLevel <= 0` = 角色等级未知（角色数据还没到 / 未登录），**不做判断**——
 *   宁可放行让服务端拒，也不要把一张明明能进的图置灰；
 * - 否则 `roleLevel < required` 才算不够。
 *
 * `roleLevel` 必须传**累计等级**（`ui/core/level-gate` 的 `judgeLevelOf`，#2047/#2103）：
 * 门槛这一侧（服务端 `enterRejectOf` / 客户端 `getMapEnterRejectReason`）判的都是累计等级，
 * 传当前等级会出现「服务端放行、弹窗锁死」——转生角色整段被误锁。
 */
export function mapLevelLocked(required: number, roleLevel: number): boolean {
  if (!(required > 0)) return false;
  if (!(roleLevel > 0)) return false;
  return roleLevel < required;
}
/**
 * 覆写地图玩法配置（#573）
 *
 * 客户端以前把 11 张图的名称 / 类型 / 进入条件写死在 `configs/map.ts` 的 `mapData` 里 ——
 * 改一个进入等级要重打整个客户端包。现在这些值由服务端 `maps` 表下发（管理端可改），
 * 这里按 id 填进运行时表，消费方（传送弹窗 / 小地图 / 进图判定）读的引用不变。
 *
 * 三条口径：
 * - **整表重建**（先 clear 再按行填）：地图行由服务端决定，客户端没有「本地兜底行」可言。
 *   留着旧行会让「服务端没有这张图」在客户端变成幽灵按钮（点开就是黑屏）。
 * - **资源路径在 #1401 起由服务端下发**（`row.src`）：出厂图 = `map/<id>/<id>`，派生图 =
 *   来源图的 TMX 目录（新 id 没有自己的资源目录，照自己的 id 拼会黑屏）。`mapSrcOf` 读它，
 *   快照缺字段时回退 id 拼路径（老服务端兼容）。
 * - **类型分组一并替换**：类型码 → 文案的唯一来源在服务端，客户端的 `mapTypeGroups`
 *   只是它的容器（以前这里也存着一份，改一次文案要改两个仓库里的同一个意思）。
 */
export function applyMapRows(rows: MapConfigRow[], groups: MapTypeGroupRow[]): void {
  maps.clear();
  for (const row of rows) {
    if (!row || typeof row.id !== "string") continue;
    maps.set(row.id, {
      // #1401：资源路径以服务端下发为准（老服务端不带 src 时留空，mapSrcOf 回退 id 拼路径）
      src: String(row.src ?? ""),
      label: String(row.label ?? ""),
      type: String(row.type ?? ""),
      typeLabel: String(row.typeLabel ?? row.type ?? ""),
      // 进入门槛只剩等级一项（#1177）：战斗力 / 战魂阶已删
      level: Number(row.level) || 0,
      // 传送弹窗可见开关：老服务端不带该字段时按 true（照旧显示），运营取消勾选才隐藏
      allowTeleport: row.allowTeleport !== false,
      // 点位（#672）：坐标已经是世界坐标，客户端不再换算；缺段当「没有点位」而不是报错 ——
      // 老服务端配新客户端时少几个 NPC 比整个快照加载失败好
      npcs: (row.npcs ?? [])
        .filter((point) => point && typeof point.npcId === "string")
        .map((point) => ({ npcId: point.npcId, x: Number(point.x) || 0, y: Number(point.y) || 0 })),
      revive: row.revive ? { x: Number(row.revive.x) || 0, y: Number(row.revive.y) || 0 } : null,
      // 刷怪区（#1778）：名字与宽高一起进来 —— 地图弹窗要画四角框与「区域名 / 等级」两行字。
      // 缺名字的老服务端按空串收，显示侧用怪物名兜底；宽高缺省 0 = 画不出框，但那一行字照旧画
      spawnAreas: (row.spawnAreas ?? [])
        .filter((area) => area && typeof area.monsterKey === "string")
        .map((area) => ({
          monsterKey: area.monsterKey,
          name: String(area.name ?? ""),
          cx: Number(area.cx) || 0,
          cy: Number(area.cy) || 0,
          w: Number(area.w) || 0,
          h: Number(area.h) || 0,
        })),
      // 传送点（#1502）：外观已经在服务端摊平（模板的素材 / 光效 / 缩放偏移跟着放置行走），
      // 客户端不需要也不该读「传送点管理」那张模板表 —— 这里只做「缺字段当没有」的清洗。
      // `src` 为空的行照样进表：服务端允许「先放一个门、素材以后再配」，画不画由渲染侧决定
      teleports: (row.teleports ?? [])
        .filter((point) => point && typeof point.id === "string" && typeof point.src === "string")
        .map((point) => ({
          id: point.id,
          label: String(point.label ?? ""),
          x: Number(point.x) || 0,
          y: Number(point.y) || 0,
          toMapId: String(point.toMapId ?? ""),
          toX: Number(point.toX) || 0,
          toY: Number(point.toY) || 0,
          src: point.src,
          effect: String(point.effect ?? ""),
          // 缩放 0 会让节点整个消失，兜底成 1（服务端下限是 0.1，这里只防字段缺失）
          scaleX: Number(point.scaleX) || 1,
          scaleY: Number(point.scaleY) || 1,
          posX: Number(point.posX) || 0,
          posY: Number(point.posY) || 0,
        })),
      // 碰撞多边形（#676 / #1190）：顶点必须 ≥3 —— 封闭不了的多边形在客户端建出来
      // 是个「点了没反应的空形状」，直接丢掉比留着让人以为「这里明明有碰撞」好
      collisions: (row.collisions ?? [])
        .filter((poly) => poly && Array.isArray(poly.points) && poly.points.length >= 3)
        .map((poly) =>
          poly.points
            .filter((p) => Array.isArray(p) && p.length === 2)
            .map((p) => [Number(p[0]) || 0, Number(p[1]) || 0] as [number, number]),
        )
        .filter((points) => points.length >= 3)
        .map((points) => ({ points })),
      // 房间形状与传送费（#812）：只进「客户端要预判」的三项，倍率不进快照。
      // 服务端**总是**带这三项（`map.configs()` 对没配过的图也给出厂默认），所以这里的
      // `|| 0` 只防「字段是 undefined」这种版本错位，不构成第二套默认值 —— 数值口径
      // 的唯一来源仍是 `DEFAULT_MAP_RULES`
      maxPlayersPerRoom: Math.max(0, Number(row.maxPlayersPerRoom) || 0),
      maxChannels: Math.max(1, Number(row.maxChannels) || 1),
      transferCostMoney: Math.max(0, Number(row.transferCostMoney) || 0),
    });
  }
  mapTypeGroups.length = 0;
  for (const group of groups) {
    if (!group || typeof group.type !== "string") continue;
    mapTypeGroups.push({ type: group.type, label: String(group.label ?? group.type) });
  }
}

//#endregion

//#region 19 · 界面特效（升级特效 + 掉落光效；原 configs/effect.ts）

/**
 * 特效配置
 * 技能特效的资源路径、播放形态与 8 方向偏移见「技能特效」表的记录（技能行只引用一条
 * 「动作伴随特效」，#1742），这里只放**统一的挂点口径**：特效节点与角色外观节点同一套规则
 * （锚点居中、原始尺寸），因此特效与角色美术天然对齐，通常不需要偏移；
 * 需要整体上下/左右微调时改下面的偏移量。
 *
 * **单条特效的微调不写在这里**：那是 `skill_effects.offsets` 那八组方向偏移；
 * 这里那份是「贴施法者」的全局基准，与记录的偏移**叠加**。
 * （#1742 起技能特效只贴施法者，原来那份 `targetOffset` 已随「目标槽位」一起下线。）
 */
export const skillEffect = {
  /** 挂在释放者身上时的世界坐标偏移（角色 / 怪物锚点都在脚底，#1758，正数向上/向右） */
  selfOffset: Vec2.ZERO.clone().set(0, 0),
};

/**
 * 状态特效的统一口径（进行中的状态在角色身上循环播放的特效，见 core/StatusManager）
 * 各状态用哪张图集在状态区的 effect 配置，这里只放共用的挂点偏移与播放帧率
 *
 * **单条状态的微调不写在这里**（#1652）：状态行的 `effectOffsetX/Y` 与 `effectScale`
 * 与这里的偏移**叠加**，管理端「特效挂点工作台」拖出来的值落那一份。
 */
export const statusEffect = {
  /** 相对锚点（脚底；角色与怪物同口径，#1758）的世界坐标偏移 */
  offset: Vec2.ZERO.clone().set(0, 0),
  /** 循环播放帧率（每秒帧数） */
  frameRate: 12,
};

/**
 * 选中怪物指示器的统一口径（选中怪物脚下循环播放的光圈，见 ui/features/map-world/MonsterSelectIndicator）
 * 选中时创建、取消选中/目标失效即销毁，生命周期与怪物信息面板一致（见 core/RoleUIManager）
 */
export const selectIndicator = {
  /** 光圈图集（resources 路径，不含扩展名；TexturePacker 图集 plist + png 同名） */
  atlas: "effect/select/monster@0",
  /**
   * 相对怪物锚点的世界坐标偏移。
   *
   * #1758 起怪物锚点在**脚底**（与角色 / NPC 同口径），所以这里恒为 0：光圈压在脚下，
   * 不随体型补偿。此前的 `-40` 是「锚点在身体中心」时按 80 高的怪凑出来的数 ——
   * 矮怪会漏到地下、高怪会浮到半腰，换素材还要重对。
   */
  offset: Vec2.ZERO.clone().set(0, 0),
  /** 循环播放帧率（每秒帧数） */
  frameRate: 10,
};

//#region 界面特效运行时表（#594 升级特效 / #634 掉落光效）

/**
 * 运行时界面特效表（key → 表现参数，#594 / #634）
 *
 * 内容由服务端配置快照的 `uiEffects` 段填充（`applyUiEffectRows`，进游戏时一次，
 * **整表重建**）。**不要往这里写死数据** —— 那等于把配置又搬回了客户端。
 * key 的取值域由客户端的消费代码决定（`upgrade` + 掉落光效六档之外加特效 = 写消费代码 +
 * 服务端 `UI_EFFECT_KEYS` 登记，两端对上才有东西可演）。
 *
 * **无本地兜底**（#724）：表里没有的 key 一律不演（返回 null）—— 哪些 key 有特效、
 * 参数是什么，唯一来源都是服务端 `ui_effects` 表（出厂那份在配置快照里）。
 * 以前客户端还留着一份「出厂参数」当快照缺行时的回落，#724 起删掉：回落会让
 * 「运营删了一行 / 改了没生效」变成一个看不出来的静默状态。
 */
export const uiEffects = new Map<string, UiEffectConfig>();

/**
 * 取升级特效的表现参数（摆位与缩放都归服务端，见 GameUiHelper.createUpgradeEffect）
 *
 * 表里没有 `upgrade` 行返回 null = 不演（调用方直接不建节点）。
 */
export function upgradeEffectConfig(): UiEffectConfig | null {
  return uiEffects.get("upgrade") ?? null;
}

/**
 * 取某个掉落光柱的表现参数（#634：摆位 / 缩放 / 旋转 / 时长 / 开关都归服务端）
 *
 * 参数语义与升级特效同一套，只有**挂点**不同：偏移是相对**掉落物图标中心**的
 * （客户端把它加到 item-parts `DROP_ITEM.iconOffsetY` 上，所以 (0,0) = 与图标同心，与 #634 之前一致）。
 *
 * @param lightKey 光柱 key（`light-1`…`light-6`，来自 configs/light 的前缀表 / 自定义表）
 * @returns `uiEffects` 表里没有这一行返回 null（不演 —— 服务端没配 / 配置写错了，
 *          都不该拿客户端编的参数演）；`enabled = false` 由调用方判断，与升级特效同一个口径
 */
export function dropLightEffectConfig(lightKey: string): UiEffectConfig | null {
  return uiEffects.get(lightKey) ?? null;
}

/**
 * 覆写界面特效的表现参数（#594）
 *
 * 特效的摆位 / 缩放 / 旋转 / 时长 / 开关以前写死在 `GameUiHelper.createUpgradeEffect` 里 ——
 * 调一次摆位要重打 3G 的客户端包。现在这些值由服务端 `ui_effects` 表下发（管理端「特效管理」
 * 可改，与武器外观同一套取向），这里按 key 填进运行时表，消费方读 `upgradeEffectConfig()` /
 * `dropLightEffectConfig()`。
 *
 * 三条口径：
 * - **整表重建**（先 clear 再按行填）：特效行由服务端 seed 决定，客户端没有「本地兜底行」可言；
 * - **图集路径不在这里**（`upgrade` = `effect/<key>/<key>.plist`、掉落光效 = `effect/light/<key>.plist`，
 *   都是两端约定）：下发方永远改不到「客户端加载哪张图」—— 与这个文件开头那条「资源路径一律不覆写」完全一致；
 * - **坏行整条跳过**：缺 key / 数值不是数的行直接丢 —— 该特效这轮不演（#724 起没有出厂参数可回落，
 *   宁可少演一个也不演一半错位的）。
 */
export function applyUiEffectRows(rows: UiEffectConfig[]): void {
  uiEffects.clear();
  for (const row of rows ?? []) {
    if (!row || typeof row.key !== "string" || !row.key) continue;
    const numeric = (value: unknown): number | null => {
      const n = Number(value);
      return Number.isFinite(n) ? n : null;
    };
    const offsetX = numeric(row.offsetX);
    const offsetY = numeric(row.offsetY);
    const scaleX = numeric(row.scaleX);
    const scaleY = numeric(row.scaleY);
    const rotate = numeric(row.rotate);
    const durationMs = numeric(row.durationMs);
    if (offsetX === null || offsetY === null || scaleX === null || scaleY === null || rotate === null || durationMs === null) continue;
    uiEffects.set(row.key, {
      key: row.key,
      offsetX,
      offsetY,
      scaleX,
      scaleY,
      rotate,
      durationMs,
      enabled: row.enabled === true,
    });
  }
}

//#endregion
//#endregion

//#region 20 · 装备几何锚点（原 configs/equipAlign.ts）
/**
 * 装备对齐口径（**唯一实现**：角色内观从这里取几何）
 *
 * ===========================================================================
 * #541：**外观已不再「算」—— 场景里的衣服与武器一律摆绝对位置**
 * ===========================================================================
 * 外观（场景里跟角色走的那套）的几何只认数据：管理端「装备对齐」工作台调好的
 * 8 向绝对位置经服务端 `game-config/equip-align` 每次进图下发（configs/apply-snapshot），
 * 客户端 `RoleAppearance.applyOutTransform` 原样摆上去 —— 曾经的「按身体帧内容 bbox
 * 自动贴握持点」算法（#505）已删除，因为它现场算出来的位置与工作台/服务端数据对不上，
 * 用户无法用工作台表达最终效果。本文件保留的纯函数仅供**内观**（RoleInShowView）
 * 与单测使用。
 *
 * ===========================================================================
 * 内观为什么仍要「算」（历史背景，即原外观算法的出处）
 * ===========================================================================
 * 素材的画布与裁剪留白每件都不一样（武器外观画布 245×234 ~ 570×608，身体 142×112 ~ 480×480），
 * 写死一个 inPosition / outPositions 只能对上一件身体：换一件衣服，武器就飘到脚底或头顶。
 * 内观仍由**运行时读到的帧几何**推导（武器缩放到身体高度的固定倍数、贴握持点），
 * 手调过的武器用 `inManual = true` 走绝对值（#523）。
 *
 * 帧几何一律用**内容 bbox**（`SpriteFrame.rect` + `SpriteFrame.offset`，见
 * GameUiHelper.spriteContentBox）—— 用节点框会随着裁剪留白漂移，正是原来的病根。
 */

/** 对齐口径的比例系数（改这里就同时改了场景与内观，别在调用方另写一份） */
export const EQUIP_ALIGN = {
  /** 握持点横向：相对身体半宽的比例（0.5 = 恰在身体边缘，>0.5 略向外） */
  handSideRatio: 0.52,
  /** 握持点纵向：相对身体高度的比例（0 = 脚底，1 = 头顶），0.52 约在胯部略上 */
  handHeightRatio: 0.52,
  /** 内观里武器的高度 = 身体高度 × 该倍数（展示口径，长短武器统一「规格」） */
  inWeaponHeightRatio: 1.15,
  /** 素材未就绪时的重试间隔（毫秒）：帧是异步落到 Sprite 上的，「就绪」回调里常常还读不到 */
  alignRetryDelayMs: 50,
  /** 重试次数上限（约 1 秒）：素材真的缺帧时就停手，不做无意义的重排 */
  alignRetryTimes: 20,
};

/** 精灵当前帧的内容 bbox（节点本地坐标，y 向上；由 GameUiHelper.spriteContentBox 给出） */
export interface ContentBox {
  /** 内容中心相对节点中心的横向偏移 */
  cx: number;
  /** 内容中心相对节点中心的纵向偏移 */
  cy: number;
  w: number;
  h: number;
}

/**
 * 握持点（宿主坐标）
 * @param body 身体内容 bbox（**已加上衣服节点的位置**，即宿主坐标系下的中心）
 * @param onLeft 武器是否在观众左侧（角色右手持械；面朝下时右手在观众左边）
 */
export function handAnchor(body: ContentBox, onLeft: boolean): { x: number; y: number } {
  const side = onLeft ? -1 : 1;
  return {
    x: body.cx + side * (body.w / 2) * EQUIP_ALIGN.handSideRatio,
    y: body.cy - body.h / 2 + body.h * EQUIP_ALIGN.handHeightRatio,
  };
}

/**
 * 武器节点位置（宿主坐标，内观用）
 *
 * 武器节点被摆到 `手部锚点 − 武器内容中心 × 缩放`，于是**武器的内容中心**正好落在握持点上。
 * 内容中心不等于节点中心（裁剪留白），所以必须减去 `weapon.cx/cy`，否则留白越多偏得越远。
 *
 * @param scale 武器缩放
 */
export function placeWeaponOnHand(body: ContentBox, weapon: ContentBox, scale: number, onLeft: boolean): { x: number; y: number } {
  const hand = handAnchor(body, onLeft);
  return { x: hand.x - weapon.cx * scale, y: hand.y - weapon.cy * scale };
}

/**
 * 内观：武器节点的缩放与位置
 *
 * 缩放让**武器内容高度**等于身体内容高度的固定倍数；位置同样把武器内容中心对到握持点。
 */
export function placeInShowWeapon(body: ContentBox, weapon: ContentBox, onLeft = true): { x: number; y: number; scale: number } {
  const scale = (body.h * EQUIP_ALIGN.inWeaponHeightRatio) / weapon.h;
  const pos = placeWeaponOnHand(body, weapon, scale, onLeft);
  return { x: pos.x, y: pos.y, scale };
}
//#endregion

//#region 21 · 音效（原 configs/audio.ts，#683）
/**
 * 音效配置表（key → 用哪个文件 / 多大声 / 循环不循环 / 开不开）
 *
 * ## 为什么这一段的资源路径可以覆写
 *
 * 本文件开头那条纪律是「资源路径与几何一律不覆写」—— 让服务端下发路径就能把客户端指到
 * 一张不存在的图上。音效是**唯一的例外**，而这条例外正是它存在的理由：
 * 图集 / 帧动画的路径按 id 拼（`effect/<key>/<key>.plist`、`map/<id>/<id>`），换美术必须重打包；
 * 音效文件是运营挑的，换一首登录曲只要新文件已经在资源包里。
 * 所以 `filePath` 进库、随快照下发。除它之外，这里没有任何路径字段。
 *
 * ## 没有本地兜底
 *
 * 快照没到之前这张表是空的，`audioConfigOf()` 返回 null = **不播**。
 * 写一份客户端默认值等于给「运营改了没生效」准备一个看不出来的解释。
 *
 * ## 「不播」的三种情况（判据都在 `audioConfigOf` 里，调用方不用各判一遍）
 * - 表里没有这个 key（服务端没下发 / 清单没登记）
 * - `enabled === false`（连文件都不读）
 * - `filePath` 为空（这一项还没配文件）
 */
export const audioConfigs = new Map<string, AudioConfigRow>();

/**
 * 取一个音效的播放配置（null = 不播）
 *
 * 刻意不返回「兜底参数」：调用方拿到 null 就该什么都不做。
 */
export function audioConfigOf(key: string): AudioConfigRow | null {
  const row = audioConfigs.get(key);
  if (!row || !row.enabled) return null;
  if (!row.filePath) return null;
  return row;
}

/**
 * 音效路径 → Cocos 资源路径（**去掉扩展名**）
 *
 * `audio/login-bgm.wav` → `audio/login-bgm`：服务端存的是带扩展名的文件路径（audio/ 下，kebab 命名）（管理端要能直接拼
 * 试听地址、要和文件系统一一对应），而 `resources.load` 认的是不带扩展名的资源路径。
 * 转换只在这里做一次 —— 别让每个播放点自己 `split(".")`。
 */
export function audioResPathOf(filePath: string): string {
  const slash = filePath.lastIndexOf("/");
  const dot = filePath.lastIndexOf(".");
  return dot > slash ? filePath.slice(0, dot) : filePath;
}

/**
 * 覆写音效配置（#683，进游戏时一次 + 登录页拉一次公开接口）
 *
 * 三条口径与其它段一致：
 * - **整表重建**（先 clear 再按行填）：表里没有的 key 客户端就不该有；
 * - **坏行整条跳过**（缺 key / 音量不是数）：宁可这一项不响，也不要拿错参数播一次；
 * - **不校验路径合法性**：那是服务端的活（`audioPathProblem`），客户端只负责「路径给了就去 load，
 *   load 不到就不出声」—— 两处都判会让「为什么没声音」多一个可信度更低的原因。
 */
export function applyAudioRows(rows: AudioConfigRow[]): void {
  audioConfigs.clear();
  for (const row of rows ?? []) {
    if (!row || typeof row.key !== "string" || !row.key) continue;
    const volume = Number(row.volume);
    if (!Number.isFinite(volume)) continue;
    audioConfigs.set(row.key, {
      key: row.key,
      filePath: typeof row.filePath === "string" ? row.filePath.trim() : "",
      volume: Math.min(100, Math.max(0, Math.round(volume))),
      loop: row.loop === true,
      enabled: row.enabled === true,
    });
  }
}
//#endregion

//#region 23 · 副本配置（dungeons）

/**
 * 副本入口配置（`dungeons` 表）—— **客户端没有出厂数据**
 *
 * 名称 / 描述 / 模式（单人 / 组队）/ 人数 / 时限 / 等级门槛 / 每日次数 / 通关要求与奖励的
 * 唯一书写处是服务端 `dungeons` 表（管理端「副本配置」页可增删改）→ `GET /game-config`
 * 快照的 `dungeons` 段 → 这里整表重建。
 *
 * 客户端只用这段画**入口列表与详情**（「今日次数 0/3」「2 人组队」这类陈列）；
 * 能不能进、扣次数、开哪一场、通关判定与发奖全在服务端（WS `dungeonEnter` /
 * `dungeonEnterResult` / `dungeonResult`，见 realtime.protocol.ts）—— 改包跳不过去。
 */
export interface DungeonEntry {
  /** 服务端分配的副本定义 id（UUID） */
  id: string;
  label: string;
  description: string;
  sort: number;
  /** 是否上架（false = 不显示入口） */
  enabled: boolean;
  /** 模式：solo 单人 / party 组队 */
  mode: "solo" | "party";
  /** 副本底图 id */
  mapId: string;
  /** 进本落点坐标（null = 用底图出生点） */
  entryX: number | null;
  entryY: number | null;
  /** 散场回哪张图（空串 = 进本前那张图） */
  originMapId: string;
  ttlMs: number;
  minLevel: number;
  /** 每人每日次数（0 = 不限） */
  dailyLimit: number;
  minPlayers: number;
  maxPlayers: number;
  /** 通关要求（当前只有 `clear_all` 清光全场；怪物等读副本地图自身配置） */
  clearConditions: Array<{ type: string }>;
  clearRewards: { bindGold: number; exp: number; items: Array<{ goodId: string; count: number }> };
  updatedAt: number;
}

/** 副本配置运行时表（内容全部来自服务端；加载期为空） */
export const dungeons: DungeonEntry[] = [];

/** 整表重建副本配置（服务端已按 sort 升序下发，客户端不再排） */
export function applyDungeonRows(rows: DungeonRow[]): void {
  dungeons.length = 0;
  for (const row of rows ?? []) {
    // 副本 id 是服务端分配的 UUID：空串 / 非字符串的行跳过
    if (!row || typeof row.id !== "string" || !row.id) continue;
    if (typeof row.mapId !== "string" || !row.mapId) continue;
    dungeons.push({
      id: row.id,
      label: String(row.label ?? ""),
      description: String(row.description ?? ""),
      sort: Number(row.sort) || 0,
      enabled: row.enabled !== false,
      mode: row.mode === "party" ? "party" : "solo",
      mapId: row.mapId,
      entryX: typeof row.entryX === "number" ? row.entryX : null,
      entryY: typeof row.entryY === "number" ? row.entryY : null,
      originMapId: String(row.originMapId ?? ""),
      ttlMs: Number(row.ttlMs) || 0,
      minLevel: Number(row.minLevel) || 0,
      dailyLimit: Number(row.dailyLimit) || 0,
      minPlayers: Math.max(1, Number(row.minPlayers) || 1),
      maxPlayers: Math.max(1, Number(row.maxPlayers) || 1),
      clearConditions: Array.isArray(row.clearConditions) ? row.clearConditions.map((c) => ({ ...c })) : [],
      clearRewards: {
        bindGold: Number(row.clearRewards?.bindGold) || 0,
        exp: Number(row.clearRewards?.exp) || 0,
        items: Array.isArray(row.clearRewards?.items)
          ? row.clearRewards.items.map((item) => ({ goodId: String(item.goodId ?? ""), count: Number(item.count) || 1 }))
          : [],
      },
      updatedAt: Number(row.updatedAt) || 0,
    });
  }
}

/** 按 id 取一个副本配置（null = 没有 / 已下架） */
export function dungeonConfigOf(id: string): DungeonEntry | null {
  if (!id) return null;
  const found = dungeons.find((entry) => entry.id === id);
  return found && found.enabled ? found : null;
}

//#endregion
