/**
 * 物品详情弹窗的「属性行」文案与顺序（固定头部之外的全部行）
 *
 * 详情弹窗结构（见 ui/features/item/GoodDetailDialog.prefab）：
 * · 固定头部 = 图标 + 名字 + 介绍（prefab 固定，代码只填值）
 * · 属性区  = 下面每一行用一个统一「属性行 prefab」运行时动态加入，
 *            本文件给出 key → 中文文案 + 行顺序，调用方只提供 { key, value }。
 *
 * 这样做的原因：原来等级 / 职业 / 回收价 / 绑定 / 溯源 / 8 条战斗属性烘死在
 * prefab 里，物品 / 技能 / 称号 / 特效各有各的字段，扩展一次就要重做一次 prefab。
 * 现在 key 的中文与顺序集中在这里，prefab 只留一个属性行模板 + 一个容器，
 * 任何实体给一组 key-value 就能复用同一个详情弹窗。
 *
 * 与「名称/介绍」的区别：它们是头部固定件（必有），不走这张表；这里只放
 * 「有值才显示、没值整行隐藏」的属性行。
 */

/** 一条属性行的展示定义 */
export interface GoodDetailRowLabel {
  key: string;
  label: string;
}

/**
 * 所有属性行的文案与默认显示顺序（数组顺序即行顺序）。
 *
 * 分组只为可读，运行时按数组顺序逐行生成；调用方给哪些 key 就显示哪些行，
 * 没给的 key 不生成节点（不是显示空行）。
 */
export const GOOD_DETAIL_ROW_LABELS: GoodDetailRowLabel[] = [
  // —— 通用信息行 ——
  { key: "level", label: "等级" },
  { key: "slot", label: "部位" },
  { key: "occupation", label: "职业" },
  { key: "sex", label: "性别" },
  { key: "recyclePrice", label: "回收价" },
  { key: "sellPrice", label: "售价" },
  { key: "bound", label: "状态" },
  { key: "tags", label: "标签" },

  // —— 溯源行 ——
  { key: "originRole", label: "掉落者" },
  { key: "originMonster", label: "怪物" },
  { key: "originTime", label: "掉落于" },

  // —— 战斗属性（装备 / 称号 / 战魂 / 军衔 / 转生共用同一套 key） ——
  { key: "physicalAttack", label: "物理攻击" },
  { key: "magicAttack", label: "魔法攻击" },
  { key: "taoistAttack", label: "道术攻击" },
  { key: "maxHp", label: "最大血量" },
  { key: "maxMp", label: "最大魔法" },
  { key: "physicalDefense", label: "物理防御" },
  { key: "magicDefense", label: "魔法防御" },
  { key: "taoistDefense", label: "道术防御" },
  { key: "hpRecover", label: "每秒回血" },
  { key: "critRate", label: "暴击几率" },
  { key: "critDamage", label: "暴击伤害" },
  { key: "defIgnore", label: "无视防御" },
  { key: "combat", label: "战斗力" },

  // —— 技能专用 ——
  { key: "skillType", label: "类型" },
  { key: "skillLevel", label: "开启等级" },
  { key: "mpCost", label: "魔法消耗" },
  { key: "cooldown", label: "冷却时间" },
  { key: "distance", label: "使用距离" },
  { key: "mastery", label: "熟练等级" },
  { key: "autoRelease", label: "自动释放" },

  // —— 状态 / 特效专用 ——
  { key: "remaining", label: "剩余时间" },
  { key: "duration", label: "持续时间" },
  { key: "source", label: "来源" },
];

/** key → 中文文案 的查表（大写不匹配时返回 key 本身，便于运营加新 key 不崩） */
const LABEL_BY_KEY = new Map<string, string>(GOOD_DETAIL_ROW_LABELS.map((row) => [row.key, row.label]));

export function goodDetailRowLabel(key: string): string {
  return LABEL_BY_KEY.get(key) ?? key;
}

/**
 * 战斗属性词条：这些行只有在数值全为 0 时隐藏。
 * 等级 / 回收价 / 冷却时间 / 剩余时间等通用信息行不走这张表，仍照常显示。
 */
export const GOOD_DETAIL_ATTRIBUTE_KEYS = new Set([
  "physicalAttack",
  "magicAttack",
  "taoistAttack",
  "maxHp",
  "maxMp",
  "physicalDefense",
  "magicDefense",
  "taoistDefense",
  "hpRecover",
  "critRate",
  "critDamage",
  "defIgnore",
  "combat",
]);

/** 属性展示串是否为 0（单值 0 / 0% 或区间两端都是 0；0 - 5 这类仍算有值） */
export function isZeroAttributeValue(value: string): boolean {
  const text = value.trim();
  return /^0%?$/.test(text) || /^0%?\s*-\s*0%?$/.test(text);
}

/**
 * 一行属性值（key 决定文案 / 顺序；value 已是拼好的展示串）
 *
 * color 可选：装备前后缀品质色等「数据驱动的状态色」，为空则保留 prefab 默认色。
 */
export interface GoodDetailRowValue {
  key: string;
  value: string;
  color?: import("cc").Color;
}
