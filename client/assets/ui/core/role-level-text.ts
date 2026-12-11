import { getText } from "../../configs/texts";

/**
 * 角色等级的统一显示串（#2097）
 *
 * 格式固定在 `configs/texts` 的 `role_level_display`：
 *
 * - `0转1级[1级]`（0 转也写出「0转」，不再省略）
 * - `3转300级[1000级]`（方括号里是**累计等级** = 当前 + 历次转生门槛和）
 *
 * ## 为什么要有这个文件
 *
 * HUD、选角页、排行榜、帮会成员 / 待审批、社交好友、队伍成员都要同一句话 —— 六处各拼一次
 * 迟早会有一处写成「只显示当前等级」或忘了方括号。这里只做**取值归一 + 取文案**，
 * 不做任何业务判断（转生门槛 / 累计怎么算都是服务端给的 `totalLevel`）。
 *
 * ## 归一的口径
 *
 * 只夹脏值，不修正业务值：
 * - `reborn` 负数 / 小数 → 0（显示层不该出现「-1转」）；
 * - `level` 至少 1（0 级不存在）；
 * - `totalLevel` 至少等于 `level` —— 累计比当前小只可能是老档 / 缺字段，
 *   与 `ui/core/level-gate.ts` 的 `judgeLevelOf` 同口径（那里也是取 max）。
 */

/** 等级显示需要的三个数（Role / RoleSummary / 各服务端条目都能凑出来） */
export interface RoleLevelParts {
  /** 转生次数（0 = 没转过） */
  reborn: number;
  /** 当前等级 */
  level: number;
  /** 累计等级（缺省按当前等级算） */
  totalLevel?: number;
}

/** 等级显示串（`0转1级[1级]`） */
export function roleLevelText(parts: RoleLevelParts): string {
  const reborn = nonNegativeInt(parts.reborn);
  const level = Math.max(1, nonNegativeInt(parts.level));
  const total = Math.max(level, nonNegativeInt(parts.totalLevel));
  return getText("role_level_display", { reborn, level, total });
}

/**
 * 非负整数（脏值一律按 0：`undefined` / NaN / 负数 / 小数）
 *
 * #2131 起对外开放：远端玩家视图（`OtherPlayerManager`）归一互见帧的等级三件套时也要
 * 同一套夹值规则 —— 面板显示串和视图字段不许各夹各的（否则 `NaN 转` 只会出现在其中一处）。
 */
export function nonNegativeInt(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
