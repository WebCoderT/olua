/**
 * 怪物卡片配置的取值域（#2147）
 *
 * 管理端 DTO 的 @Min/@Max、service 的 JSON 形状校验都读这一份 —— 抄几遍必然漂，
 * 漂的表现是「后台存进去了，但合成时材料认不出」。
 */

/** 最低星级：1 星是卡片的初始态，没有「合成到 1 星」的规则 */
export const CARD_STAR_MIN = 1;
/** 最高星级：用户口径「一路向上合成，最高 10 星」 */
export const CARD_STAR_MAX = 10;
/** 品质下限（数值越大品质越高；代码不把 quality 当枚举解释） */
export const CARD_QUALITY_MIN = 1;
/** 品质上限：保护性上限，不是玩法上限（运营不会配出 1000 档品质） */
export const CARD_QUALITY_MAX = 100;
/** 名称 / 图标路径长度上限 */
export const CARD_LABEL_MAX = 40;
export const CARD_ICON_MAX = 200;
/** 一条规则里最多几种材料（防止后台填成 1000 项） */
export const CARD_MATERIAL_KINDS_MAX = 10;
/** 单项材料数量上限 */
export const CARD_MATERIAL_COUNT_MAX = 10000;
/**
 * 卡片属性白名单（#2151）：与六道轮回 samsara.ts 同一套键，口径统一。
 * 每张卡**只选一个**属性，随星级成长；这里不解释数值，只限定能选哪些键。
 */
export const CARD_SCALAR_KEYS = ["maxHp", "maxMp", "hpRecover"] as const;
export const CARD_RANGE_KEYS = [
  "physicalAttack", "magicAttack", "taoistAttack",
  "physicalDefense", "magicDefense", "taoistDefense",
] as const;
export const CARD_RATE_KEYS = ["critRate", "critDamage", "defIgnore"] as const;
/** 管理端属性下拉的全部可选项 */
export const CARD_ATTR_KEYS: readonly string[] = [...CARD_SCALAR_KEYS, ...CARD_RANGE_KEYS, ...CARD_RATE_KEYS];
/** 缺省属性：用户口径「默认给所有卡片血量 +1」 */
export const CARD_DEFAULT_ATTR = "maxHp";
/** 每星缺省加成值：1 星 +1、10 星 +10 */
export const CARD_DEFAULT_STAR_VALUE = 1;
/** 属性数值上限（加成值，负的算「降低」但不常见） */
export const CARD_ATTR_VALUE_MIN = -1_000_000;
export const CARD_ATTR_VALUE_MAX = 1_000_000;

/** 缺省 id：由怪物 id 派生，避免运营建卡时还得想一个 id */
export function defaultCardId(monsterId: string): string {
  return `card_${monsterId}`;
}
