/**
 * 游戏数据查表（管理端）：**数据来自数据库，接口拉一次，之后同步读**
 *
 * ===========================================================================
 * 这个文件解决什么
 * ===========================================================================
 * 管理端有大量「同步渲染」的查表：角色详情里背包那件装备叫什么、掉落条目引用的是
 * 哪只怪、可视化选择器的下拉有哪几个物品……这些必须在 render 里同步拿到。
 *
 * #655 之前这些名字来自**生成物**（`server/src/shared/game-data.generated.ts`）——
 * 那是「代码里躺着第二份数据」：改一个名字要重新生成，忘了重生成就与库里对不上，
 * 而且全部装备变体的名字在包里再存一遍。
 *
 * 现在唯一权威是数据库：登录后 `Layout` 调一次 `ensureGameData()`，拉
 * `GET /admin/game-data`（与客户端 `GET /game-config` 同一份快照），本文件把它索引成
 * 几张 Map，之后所有查表都是同步的。**代码里没有任何一份数据副本**。
 *
 * ## 约定
 * - 缓存没到 / 拉取失败时，名字类查表回落 **id 本身**（`itemText("1234")` → `"1234"`）——
 *   那一眼能看出「名字还没加载」，而不是显示一个假装正确的空串；
 * - 职业 / 性别 / 怪物定位的中文名**不在这里**：那三个是枚举（加一个值就要改代码），
 *   住在服务端 `common/constants/game-enums.ts`，与客户端 `assets/types/*` 逐值一致；
 * - 地图名字走 `./mapCatalog`（`maps` 表，#573），不重复拉。
 *
 * ## 什么时候会刷新
 * 管理端改完配置（改装备名 / 技能名）后，本进程的缓存还是旧的 —— 刷新页面即最新。
 * 不做「写操作后自动重拉」：**同步渲染的字典要求稳定**，随时变会让表格里的名字跳。
 */

import { MONSTER_TIER_LABELS, OCCUPATION_LABELS, SEX_LABELS, WEAPON_TYPES } from "../../../server/src/common/constants/game-enums";
import { applyActionLabels } from "./types";
import { gameDataApi } from "./endpoints";
import type {
  Drug,
  EquipmentVariant,
  Fashion,
  GameConfigSnapshot,
  GiftPack,
  Item,
  LevelScroll,
  MonsterCard,
  RedPacket,
  ReturnStone,
  MoneyItem,
  Rank,
  Skill,
  SkillBook,
  Soul,
  Status,
  Title,
} from "./models";

// 枚举（代码即真源）：与客户端 types 逐值一致，直接从服务端常量转发，不另抄一份
export { MONSTER_TIER_LABELS, OCCUPATION_LABELS, SEX_LABELS, WEAPON_TYPES };

/** 职业码 → 名（查不到原样显示码，不静静留空） */
export function occupationLabel(code: string): string {
  return OCCUPATION_LABELS[code] ?? code;
}

/** 性别码 → 名 */
export function sexLabel(code: string): string {
  return SEX_LABELS[code] ?? code;
}

//#region 缓存与索引

/** 成长线档位键：称号是行 id（UUID 字符串，没有等级号），战魂 / 军衔是阶数（数字） */
export type GrowthKey = string | number;

/** 一档养成等级的元数据（称号 / 战魂：说明文案 + 升到该级消耗 + 动画图集） */
export interface GrowthStepMeta {
  description: string;
  bindGold: number;
  animation: string;
}

/** 怪物的一行（选择器 / 任务目标 / 成就条件共用；`out` 供帧动画预览） */
export interface MonsterInfo {
  id: string;
  label: string;
  level: number;
  tier: string;
  /** 外观图集目录（`monster/out/<目录名>`，目录名不必等于 key；缺演示行的怪是空串） */
  out: string;
}

/** NPC 的一行（`src` 是图集动画目录，选择器拿它当缩略图） */
export interface NpcInfo {
  id: string;
  label: string;
  src: string;
}

/** 基础件信息（从「前缀 0 + 后缀 0」那条变体行反推：它的显示字段就是基础件的字段） */
interface BaseInfo {
  label: string;
  level: number;
  icon: string;
  slot: string;
  /** 外观图集目录（帧动画预览用；同款变体共用一套外观） */
  outAtlas: string;
}

let loaded = false;
let loading: Promise<void> | null = null;

//#region 加载信号（#1268）

/**
 * 快照版本号：每次 `index()` 落地时 +1
 *
 * 模块级缓存落地时没有 React 信号 —— 之前页面首渲时快照还没到，查表全是空串
 * （图标「无图」、名字回落 id），而且数据到了也不会重渲，要切一次页才恢复。
 * `Layout` 用 `useSyncExternalStore` 订阅这个版本号，数据一到整块重渲一次；
 * 之后版本不再变化，维持「同步渲染的字典要求稳定」的约定。
 */
let version = 0;
const listeners = new Set<() => void>();

/** 快照版本号（`useSyncExternalStore` 的 getSnapshot；只在落地时变化） */
export function gameDataVersion(): number {
  return version;
}

/** 订阅版本变化（返回退订函数） */
export function subscribeGameData(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

//#endregion

let variants = new Map<string, EquipmentVariant>();
let bases = new Map<string, BaseInfo>();
let slotLabels = new Map<string, string>();
let slotOrder: string[] = [];
let items = new Map<string, Item>();
let drugs = new Map<string, Drug>();
let moneyItems = new Map<string, MoneyItem>();
let levelScrolls = new Map<string, LevelScroll>();
// 技能书（#2164）/ 礼包（#2170）都是背包物品，与客户端 `rebuildItemIndex` 同步纳入字典
let skillBooks = new Map<string, SkillBook>();
let giftPacks = new Map<string, GiftPack>();
let returnStones = new Map<string, ReturnStone>();
// 红包（#1802）：怪物掉落可掉红包 —— 与回城石同口径进物品总表，供掉落编辑器选 / 反查显示
let redPackets = new Map<string, RedPacket>();
// 怪物卡片（掉落条目 kind=card 时 goodId 是卡片 id，不是物品 id —— #2183）
let monsterCards = new Map<string, MonsterCard>();
let skills = new Map<string, Skill>();
let statuses = new Map<string, Status>();
let fashions = new Map<string, Fashion>();
let monsterList: MonsterInfo[] = [];
let monsterIconOf = new Map<string, string>();
let monsterOutOf = new Map<string, string>();
let npcList: NpcInfo[] = [];
let titles: Title[] = [];
let souls: Soul[] = [];
let ranks: Rank[] = [];

/**
 * 保证查表数据已加载（幂等；失败静默）
 *
 * 失败静默的理由：这些数据只影响「显示出来的名字」，不该挡住后台任何页面。
 * 下次调用会再试一次（`loading` 置回 null，缓存仍空）。
 */
export function ensureGameData(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!loading) {
    loading = gameDataApi
      .snapshot()
      .then((data) => index(data))
      .catch(() => {
        // 名字拉不到就按 id 显示：这不是错误状态，只是少了个好听的名字
      })
      .finally(() => {
        loading = null;
      });
  }
  return loading;
}

/** 数据是否已加载（只用于展示兜底判断，不该拿来挡操作） */
export function gameDataLoaded(): boolean {
  return loaded;
}

/**
 * 强制重拉一份快照（#1452：地图摆 NPC 的选择弹窗每次打开都要最新的 npcs 清单）
 *
 * 与 `ensureGameData` 的分工：ensure 只保证「有」，这个保证「新」—— 用于「弹窗打开的
 * 瞬间，清单可能刚被别的页面改过」的场景（先在 NPC 配置页新增一个 NPC，再开地图摆点，
 * 字典里还没有它）。落地后版本号 +1：订阅者重渲，`entityOptions` 的缓存按版本作废重建。
 *
 * 拉取期间旧清单照常显示（不挡操作），拉完静默换新 —— 与 ensure 同样失败静默。
 */
export function refreshGameData(): Promise<void> {
  loaded = false;
  return ensureGameData();
}

/** 把快照索引成查表用的 Map / 数组（顺序一并在这一次算好，避免每处调用各排一遍） */
function index(data: GameConfigSnapshot): void {
  // 角色 / 怪物动作中文名由服务端唯一权威下发，原地覆写首屏镜像（两端读同一份）
  applyActionLabels(data.speedSettings?.roleActionLabels, data.speedSettings?.monsterActionLabels);
  variants = new Map(data.equipments.map((row) => [row.id, row]));
  bases = new Map();
  for (const row of data.equipments) {
    // 前缀 0 + 后缀 0 的行显示字段 = 基础件本身（同一次快照里一定有这一行，见 equipment-variant 展开规则）
    if (row.prefix !== 0 || row.suffix !== 0) continue;
    bases.set(row.baseId, { label: row.label, level: row.level, icon: row.icon, slot: row.slot, outAtlas: row.outAtlas });
  }

  slotLabels = new Map(data.equipmentSlots.map((row) => [row.key, row.label]));
  slotOrder = [...data.equipmentSlots].sort((a, b) => a.order - b.order).map((row) => row.key);

  items = new Map(data.items.map((row) => [row.id, row]));
  drugs = new Map(data.drugs.map((row) => [row.id, row]));
  moneyItems = new Map(data.moneyItems.map((row) => [row.id, row]));
  levelScrolls = new Map(data.levelScrolls.map((row) => [row.id, row]));
  skillBooks = new Map(data.skillBooks.map((row) => [row.id, row]));
  giftPacks = new Map(data.giftPacks.map((row) => [row.id, row]));
  returnStones = new Map(data.returnStones.map((row) => [row.id, row]));
  redPackets = new Map(data.redPackets.map((row) => [row.id, row]));
  monsterCards = new Map(data.monsterCards.map((row) => [row.id, row]));
  skills = new Map(data.skills.map((row) => [row.id, row]));
  statuses = new Map(data.statuses.map((row) => [row.id, row]));
  fashions = new Map(data.fashions.map((row) => [row.id, row]));

  // 称号的顺序由「称号成长列表」（upgrade_order）决定，快照已按该顺序给出，这里保持原序即可
  titles = [...data.titles];
  souls = [...data.souls].sort((a, b) => a.level - b.level);
  ranks = [...data.ranks].sort((a, b) => a.level - b.level);

  monsterIconOf = new Map(data.monsterPresentations.map((row) => [row.id, row.icon]));
  monsterOutOf = new Map(data.monsterPresentations.map((row) => [row.id, row.out]));
  monsterList = data.monsters
    .map((row) => ({
      id: row.id,
      label: row.label,
      level: row.level,
      tier: row.tier,
      out: monsterOutOf.get(row.id) ?? "",
    }))
    // 排序不用字典序：优先按等级排才符合「打怪的推进顺序」；同等级用 id 稳定兜底（UUID）
    .sort((a, b) => a.level - b.level || a.id.localeCompare(b.id));

  npcList = data.npcs
    .map((row) => ({ id: row.id, label: row.label, src: row.src }))
    .sort((a, b) => a.id.localeCompare(b.id));

  loaded = true;
  // 通知订阅者（#1268）：已挂载的页面这时还停在「查表为空」的首渲态，重渲一次才补上图标与名字
  version += 1;
  for (const listener of listeners) listener();
}

//#endregion

//#region 装备

/** 装备槽位 key（`cloth` / `weapon`…）→ 部位名 */
export function slotLabel(slot: string): string {
  return slotLabels.get(slot) ?? slot;
}

/** 部位清单与顺序（`equipment_slots.order`：背包一键整理的部位顺序） */
export function equipmentSlotKeys(): string[] {
  return slotOrder;
}

/**
 * 装备 id → 基础件 id（`cloth_1_p2s1` → `cloth_1`）
 *
 * 变体规则只有末尾 `_pXsY` 一段；但这里**不自己剥**——直接看快照里的 `baseId`，
 * 剥字符串的规则只在服务端一处（`parseEquipmentVariantId`）。认不出返回空串。
 */
export function equipmentBaseId(id: string): string {
  if (!id) return "";
  if (bases.has(id)) return id;
  const base = variants.get(id)?.baseId ?? "";
  return base && bases.has(base) ? base : "";
}

/** 装备 id（基础件或变体）→ 部位 key；认不出返回空串 */
export function equipmentSlot(id: string): string {
  return variants.get(id)?.slot ?? bases.get(id)?.slot ?? "";
}

/** 装备 id → 穿戴等级门槛（每行自带 level，#655 起不再「一律取基础件」） */
export function equipmentLevel(id: string): number {
  return variants.get(id)?.level ?? bases.get(id)?.level ?? 0;
}

/** 不给部位前缀的装备显示名（`equipmentText` 是「部位 · 名字」，这个只取名字） */
export function equipmentName(id: string): string {
  if (!id) return "";
  return variants.get(id)?.label ?? bases.get(id)?.label ?? items.get(id)?.label ?? drugs.get(id)?.label ?? "";
}

/** 装备 id → 「部位 · 装备显示名」 */
export function equipmentText(id: string): string {
  if (!id) return "";
  const name = equipmentName(id) || `未知装备 ${id}`;
  const slot = equipmentSlot(id);
  return slot ? `${slotLabel(slot)} · ${name}` : name;
}

/** 装备基础件 id → 图标（商城商品 = 装备，同一份） */
export function equipmentIcon(id: string): string {
  return variants.get(id)?.icon ?? bases.get(id)?.icon ?? "";
}

/**
 * 首饰盒装备的 `icon` 指向 `equipment/dynamic_jewelry/` 下的图集动画（同名 .plist + .png，12 帧拼在一张图上）。
 * 这类路径不能当单图直出（会显示整张拼图），统一交 `FrameAnimation` 按帧循环播。
 */
export function isAnimatedEquipmentIcon(icon?: string): boolean {
  return !!icon && icon.startsWith("equipment/dynamic_jewelry/");
}

/**
 * 装备 id → 外观图集目录（`equipment/clothes/0000002/out`；管理端帧动画预览用）
 *
 * 外观挂在基础件上（同款变体共用一套），变体 id 先剥回基础件再查。
 * 库里没配外观的装备返回空串 —— 调用方落回静态图标。
 */
export function equipmentOutAtlas(id: string): string {
  const base = equipmentBaseId(id);
  return variants.get(base ?? "")?.outAtlas ?? bases.get(base ?? "")?.outAtlas ?? "";
}

/**
 * 外观字段是否还是「按方向分子目录 + d0_00.png 站立帧」的老布局
 *
 * 新套装统一为 `equipment/<部位>/<套装>/{icon,in,out}`：末段固定 `in` / `out`，
 * 外观是整表 `out.plist` + `out.png`，**没有 `/stand/stand` 子目录、也没有 `d0_` 帧前缀**。
 * 列表 / 实体图鉴过去只要 `outAtlas` 非空就拼 `${outAtlas}/stand` 并筛 `d0`，
 * 新衣服因此取不到任何帧、连 `icon.png` 都不显示 —— 只有老布局才走站立动画，
 * 新布局一律退回静态 `icon`。
 */
export function hasLegacyStandAtlas(outAtlas?: string | null): boolean {
  if (!outAtlas) return false;
  const base = outAtlas.replace(/\/+$/, "");
  const leaf = base.slice(base.lastIndexOf("/") + 1);
  return leaf !== "in" && leaf !== "out";
}

/** 全部装备 id（基础件 + 全部前后缀变体，与角色身上穿的 id 同一形态） */
export function equipmentIds(): string[] {
  return [...variants.keys()];
}

//#endregion

//#region 物品 / 药品 / 时装 / 技能 / 状态

/**
 * 物品 id → 名（装备 / 药品 / 货币道具 / 升级卷轴 / 材料都在内）
 *
 * 回落顺序 = 客户端 `rebuildItemIndex` 的注册序（装备 → 药品 → 货币 → 卷轴 → 技能书 → 回城石 → 红包 → 礼包 → 材料）。
 * 背包物品总表新增一类时这里必须同步 —— 否则角色背包 / 掉落 / 邮件附件里就会出现「未知物品」。
 */
export function itemText(id: string): string {
  if (!id) return "";
  return (
    equipmentName(id) ||
    items.get(id)?.label ||
    drugs.get(id)?.label ||
    moneyItems.get(id)?.label ||
    levelScrolls.get(id)?.label ||
    skillBooks.get(id)?.label ||
    returnStones.get(id)?.label ||
    redPackets.get(id)?.label ||
    giftPacks.get(id)?.label ||
    `未知物品 ${id}`
  );
}

/** 全部可进背包的物品 id（与客户端 `items` 总表九类一致；卡片 / 时装不进背包） */
export function itemIds(): string[] {
  return [
    ...variants.keys(),
    ...items.keys(),
    ...drugs.keys(),
    ...moneyItems.keys(),
    ...levelScrolls.keys(),
    ...skillBooks.keys(),
    ...returnStones.keys(),
    ...redPackets.keys(),
    ...giftPacks.keys(),
  ];
}

/**
 * 物品 id → 图标（与 `itemText` 的回落顺序一致）
 *
 * 只吃得下一个 id 的地方（掉落流水、反查这类「只有一个 id 没有类型」的场景）用它；
 * 已经知道类型的地方直接用对应的 `equipmentIcon` / `itemIcon` / `drugIcon`。
 */
export function itemIconOf(id: string): string {
  if (!id) return "";
  return (
    equipmentIcon(id) ||
    itemIcon(id) ||
    drugIcon(id) ||
    moneyItemIcon(id) ||
    levelScrollIcon(id) ||
    skillBooks.get(id)?.icon ||
    returnStoneIcon(id) ||
    redPacketIcon(id) ||
    giftPacks.get(id)?.icon ||
    ""
  );
}

/** 物品 id → 描述（材料 / 技能书 / 礼包有，装备没有） */
export function itemDescription(id: string): string {
  return items.get(id)?.description ?? skillBooks.get(id)?.description ?? giftPacks.get(id)?.description ?? "";
}

/** 物品 id → 类型（`material` 等；装备 / 药品不在物品表里，返回空串） */
export function itemType(id: string): string {
  return items.get(id)?.type ?? "";
}

/** 物品（材料 / 其他）id → 图标 */
export function itemIcon(id: string): string {
  return items.get(id)?.icon ?? "";
}

/**
 * 卡片名（#2183）：掉落条目 kind=card 时 goodId 是卡片 id（card_xxxx），
 * 不能走 itemText（物品总表查不到会回落「未知物品 card_xxxx」）。
 * 与 itemText 同口径：查不到回落 id 本身，不假装知道名字。
 */
export function cardText(id: string): string {
  if (!id) return "";
  return monsterCards.get(id)?.label ?? id;
}

/** 卡片图标（卡面图标来自 monster_cards.icon；空串 = 未配图，由 GameIcon 显示无图占位） */
export function cardIcon(id: string): string {
  if (!id) return "";
  return monsterCards.get(id)?.icon ?? "";
}

/** 药品 id → 名（不在药品表返回空串，让调用方去试别的表） */
export function drugText(id: string): string {
  return drugs.get(id)?.label ?? "";
}

/** 药品 id → 使用等级 */
export function drugLevel(id: string): number {
  return drugs.get(id)?.level ?? 0;
}

/** 药品 id → 图标 */
export function drugIcon(id: string): string {
  return drugs.get(id)?.icon ?? "";
}

/** 全部药品 id */
export function drugIds(): string[] {
  return [...drugs.keys()];
}

/**
 * 货币道具（#785）与升级卷轴（#787）的查表访问器
 *
 * 两表都是「可使用的消耗品」，但走不同链路（货币 = 账本入账，卷轴 = 硬性 +1 级），
 * 副标题要的元数据也不同（面值 vs 可用等级区间），所以各给各的访问器；
 * 名字 / 图标 / 叠加上限的通用回落已经并进 `itemText` / `itemIconOf` / `maxStackOf`。
 */

/** 货币道具 id → 名（不在表返回空串） */
export function moneyItemText(id: string): string {
  return moneyItems.get(id)?.label ?? "";
}

/** 货币道具 id → 图标 */
export function moneyItemIcon(id: string): string {
  return moneyItems.get(id)?.icon ?? "";
}

/** 货币道具 id → 单件入账金额（查不到返回 0） */
export function moneyItemAmount(id: string): number {
  return moneyItems.get(id)?.amount ?? 0;
}

/** 全部货币道具 id */
export function moneyItemIds(): string[] {
  return [...moneyItems.keys()];
}

/** 升级卷轴 id → 名（不在表返回空串） */
export function levelScrollText(id: string): string {
  return levelScrolls.get(id)?.label ?? "";
}

/** 升级卷轴 id → 图标 */
export function levelScrollIcon(id: string): string {
  return levelScrolls.get(id)?.icon ?? "";
}

/** 升级卷轴 id → 可用等级区间 [minLevel, maxLevel]（查不到返回 null） */
export function levelScrollRange(id: string): [number, number] | null {
  const row = levelScrolls.get(id);
  return row ? [row.minLevel, row.maxLevel] : null;
}

/** 全部升级卷轴 id */
export function levelScrollIds(): string[] {
  return [...levelScrolls.keys()];
}

/** 时装 id → 名 */
export function fashionText(id: string): string {
  return fashions.get(id)?.label ?? "";
}

/** 时装 id → 描述 */
export function fashionDescription(id: string): string {
  return fashions.get(id)?.description ?? "";
}

/** 时装 id → 图标 */
export function fashionIcon(id: string): string {
  return fashions.get(id)?.icon ?? "";
}

/** 全部时装 id */
export function fashionIds(): string[] {
  return [...fashions.keys()];
}

/** 技能 id → 技能名 */
export function skillText(id: string): string {
  if (!id) return "";
  return skills.get(id)?.label ?? `未知技能 ${id}`;
}

/** 技能 id → 描述（列表里当副标题；没有就空串） */
export function skillDescription(id: string): string {
  return skills.get(id)?.description ?? "";
}

/** 技能 id → 学习 / 升级所需等级 */
export function skillLevelReq(id: string): number {
  return skills.get(id)?.levelReq ?? 0;
}

/** 技能 id → 拥有者（`role` 玩家 / `monster` 怪物），用来分组 */
export function skillOwner(id: string): string {
  return skills.get(id)?.owner ?? "";
}

/** 技能 id → 适用职业（1/2/3 指定职业，4 全职业）；技能书列表用来核对书的限制是否冲突 */
export function skillOccupation(id: string): string {
  return skills.get(id)?.occupation ?? "";
}

/** 技能 id → 图标 */
export function skillIcon(id: string): string {
  return skills.get(id)?.icon ?? "";
}

/** 全部技能 id（玩家技能 + 怪物技能） */
export function skillIds(): string[] {
  return [...skills.keys()];
}

/** 状态 id → 图标 */
export function statusIcon(id: string): string {
  return statuses.get(id)?.icon ?? "";
}

/** id 是否属于技能书 / 礼包表（背包物品分组判据，与客户端 `rebuildItemIndex` 同口径） */
export function isSkillBookId(id: string): boolean {
  return skillBooks.has(id);
}

export function isGiftPackId(id: string): boolean {
  return giftPacks.has(id);
}

export function skillBookIcon(id: string): string {
  return skillBooks.get(id)?.icon ?? "";
}

export function giftPackIcon(id: string): string {
  return giftPacks.get(id)?.icon ?? "";
}

/**
 * 单格堆叠上限
 *
 * 药品 / 材料各表自己写着 `maxStack`；装备不进堆叠（1 件 1 格）。
 * 查不到的按 1 —— 宁可让运营多摆一格，也不让界面允许一个服务端会拒的数量。
 */
export function maxStackOf(id: string): number {
  const drug = drugs.get(id)?.maxStack ?? 0;
  if (drug > 0) return drug;
  const item = items.get(id)?.maxStack ?? 0;
  if (item > 0) return item;
  // #785 货币道具 / #787 升级卷轴：各表自带 maxStack（服务端 resolveMaxStack 同一口径）
  const money = moneyItems.get(id)?.maxStack ?? 0;
  if (money > 0) return money;
  const scroll = levelScrolls.get(id)?.maxStack ?? 0;
  if (scroll > 0) return scroll;
  // #2164 技能书 / #2170 礼包：各表自带 maxStack（服务端 resolveMaxStack 同一口径）
  const book = skillBooks.get(id)?.maxStack ?? 0;
  if (book > 0) return book;
  const gift = giftPacks.get(id)?.maxStack ?? 0;
  if (gift > 0) return gift;
  // #1780 回城石：上限 9999（服务端 `RETURN_STONE_STACK_MAX` 同一口径）
  const stone = returnStones.get(id)?.maxStack ?? 0;
  if (stone > 0) return stone;
  // #1798 红包：各表自带 maxStack（服务端 resolveMaxStack 同一口径）
  const packet = redPackets.get(id)?.maxStack ?? 0;
  if (packet > 0) return packet;
  return 1;
}

/** 回城石 id → 名称 */
export function returnStoneText(id: string): string {
  return returnStones.get(id)?.label ?? "";
}

/** 回城石 id → 图标 */
export function returnStoneIcon(id: string): string {
  return returnStones.get(id)?.icon ?? "";
}

/** 回城石 id → 目标安全地图 id（陈列 / 校验提示用） */
export function returnStoneTargetMap(id: string): string {
  return returnStones.get(id)?.targetMapId ?? "";
}

/** 全部回城石 id */
export function returnStoneIds(): string[] {
  return [...returnStones.keys()];
}

/** 红包 id → 名称 */
export function redPacketText(id: string): string {
  return redPackets.get(id)?.label ?? "";
}

/** 红包 id → 图标 */
export function redPacketIcon(id: string): string {
  return redPackets.get(id)?.icon ?? "";
}

/** 红包 id → 面额（元；副标题一眼可见，与货币道具面值同一口径） */
export function redPacketAmount(id: string): number {
  return redPackets.get(id)?.amountYuan ?? 0;
}

/** 全部红包 id */
export function redPacketIds(): string[] {
  return [...redPackets.keys()];
}

//#endregion

//#region 三条成长线（称号 / 战魂 / 军衔）

/** 档位序号（1 起）→ 数组下标（越界返回 -1） */
function stepOf(list: { level: number }[], level: string | number): number {
  const value = Number(level);
  if (!Number.isFinite(value) || value < 1) return -1;
  return list.findIndex((row) => row.level === value);
}

/** 称号行 id → 数组下标（称号没有等级号，键是服务端的 UUID 行 id） */
function titleIndexOf(id: string): number {
  return titles.findIndex((row) => row.id === id);
}

function stepMeta(row: { description: string; bindGold: number; animation?: string } | undefined): GrowthStepMeta | null {
  if (!row) return null;
  return { description: row.description, bindGold: row.bindGold, animation: row.animation ?? "" };
}

/** 称号行 id → 名 */
export function titleText(id: string): string {
  const index = titleIndexOf(id);
  return index < 0 ? "" : titles[index].label;
}

/** 称号行 id → 获取途径（upgrade / noble / achievement / unavailable） */
export function titleAcquireChannel(id: string): string {
  const index = titleIndexOf(id);
  return index < 0 ? "" : titles[index].acquireChannel;
}

/** 称号行 id → 元数据（说明文案 + 升级消耗 + 动画图集） */
export function titleMeta(id: string): GrowthStepMeta | null {
  const index = titleIndexOf(id);
  return index < 0 ? null : stepMeta(titles[index]);
}

/** 战魂阶数 → 名 */
export function soulText(level: string | number): string {
  const index = stepOf(souls, level);
  return index < 0 ? "" : souls[index].label;
}

/** 战魂阶数 → 元数据 */
export function soulMeta(level: string | number): GrowthStepMeta | null {
  const index = stepOf(souls, level);
  return index < 0 ? null : stepMeta(souls[index]);
}

/** 军衔阶数 → 名（大段 + 衔名） */
export function rankText(level: string | number): string {
  const index = stepOf(ranks, level);
  return index < 0 ? "" : `${ranks[index].tier} · ${ranks[index].label}`;
}

/** 军衔阶数 → { 大段, 衔名 }；无动画（军衔只有名字） */
export function rankMeta(level: string | number): { tier: string; label: string } | null {
  const index = stepOf(ranks, level);
  return index < 0 ? null : { tier: ranks[index].tier, label: ranks[index].label };
}

/**
 * 已配置的档位（等级选择器的选项来源，不是页面写死的数字）
 *
 * 选项只能按「表里真实有的键」列，不能按 `1..行数` 遍历：那样会给出根本不存在的档，
 * 同时把真实存在的跳号档藏起来（角色详情页改档时够不着）。
 * - 称号：键是行 id（#1727 起由服务端分配，与「第几档」无关）
 * - 战魂：阶数手填，可能不连续
 * - 军衔：固定序列，走 1..行数
 */
export function growthLevels(kind: "title" | "soul" | "rank"): GrowthKey[] {
  if (kind === "title") return titles.map((row) => row.id);
  if (kind === "soul") return souls.map((row) => row.level);
  return ranks.map((row) => row.level);
}

//#endregion

//#region 怪物 / NPC

/** 全部怪物（按等级 → id 数值序；清单来自 `monsters` 表） */
export function monsterRows(): MonsterInfo[] {
  return monsterList;
}

/** 怪物 key → 一行（查不到返回 null，由调用方决定显示什么） */
export function monsterInfo(id: string): MonsterInfo | null {
  if (!id) return null;
  return monsterList.find((row) => row.id === id) ?? null;
}

/** 怪物 key → 图标（`monster_presentation` 表；数值在 `monsters` 表） */
export function monsterIcon(id: string): string {
  return monsterIconOf.get(id) ?? "";
}

/** 怪物 key → 外观图集目录（`monster/out/<key>`；管理端帧动画预览用，缺演示行返回空串） */
export function monsterOut(id: string): string {
  return monsterOutOf.get(id) ?? "";
}

/** 全部 NPC（按编号；同一批「未激活」的也照实列出来 —— 地图上引用得到就选得到） */
export function npcRows(): NpcInfo[] {
  return npcList;
}

/** NPC 编号 → 一行（查不到返回 null） */
export function npcInfo(id: string): NpcInfo | null {
  if (!id) return null;
  return npcList.find((row) => row.id === id) ?? null;
}

//#endregion

//#region 纯规则（不是数据：客户端资源路径的约定）

/**
 * 地图预览图（小地图弹窗 / 画布 / 列表卡片用的那张底图）
 *
 * 路径规则来自客户端 `configs/layout/images.ts` 的 `mapPreviewImage`：`map/<资源目录>/preview`，
 * 磁盘上是 **.jpg**（不是 png）—— 所以取图时要带扩展名，直接按默认 png 拼会 404。
 *
 * 入参**优先传资源路径**（`map/<目录>/<目录>`，即接口里的 `src`）：#1401 起资源目录不等
 * 于地图 id（派生图 id `00001`、目录 `40`，磁盘上没有 `map/00001/`）。传裸 id 时按
 * `map/<id>/preview` 兜底 —— 名录还没拉到时出厂图（id == 目录）照旧能显示。
 */
export function mapPreview(srcOrId: string): string {
  const trimmed = srcOrId.replace(/\/+$/, "");
  if (!trimmed) return "";
  const cut = trimmed.lastIndexOf("/");
  return cut > 0 ? `${trimmed.slice(0, cut)}/preview` : `map/${trimmed}/preview`;
}

/** 预览图所在目录（`map/<资源目录>`）—— 失败提示要指名道姓，别再手拼一次（#1493） */
export function mapPreviewDir(srcOrId: string): string {
  return mapPreview(srcOrId).replace(/\/preview$/, "");
}

/**
 * 角色头像：按「职业-性别」取图（`ui/avatar/<occupation>-<sex>.png`）
 *
 * 同样是客户端的取图规则（`configs/layout/images.ts` 的 `avatarImage`）。
 * 注意：角色数据里的 `avatar`（数字）是**头像编号**，不是这张图的下标 ——
 * 客户端 HUD 头像一直按职业 + 性别取，所以这里也按这两个字段取，不去索引数字。
 */
export function avatarPath(occupation: string, sex: string): string {
  if (!occupation || !sex) return "";
  return `ui/avatar/${occupation}-${sex}`;
}

//#endregion
