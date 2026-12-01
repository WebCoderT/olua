import { NO_STATUS_RATIOS, StatusRatios } from "../../common/constants/status-level-ratio";

/**
 * 状态数值的结算口径（#822 / #1674 / #1713）
 *
 * #1713 起 `statuses.combat`（格挡概率 / 格挡系数 / 攻防倍率）整块下线，这里只保留
 * **按等级的属性调整倍率**：`1.1` = 面板 ×1.1，`0.9` = ×0.9；多条状态相乘。
 * 面板倍率在属性汇总时一次算清（见 `summarizeOnlineAttributes`），结算层不再另有状态分支。
 *
 * 纯函数库：不引 Nest、不引数据库、不持有状态（谁挂着什么在 `role_status`）。
 */
export interface RoleStatusModifiers {
  /** 面板属性调整倍率（#1674 / #1713；按每条状态自己的等级取档后相乘） */
  ratios: StatusRatios;
}

/** 无状态时的中性修正值（全 1 倍率，接上状态层对没 buff 的玩家零行为变化） */
export const NO_STATUS_MODIFIERS: RoleStatusModifiers = {
  ratios: { ...NO_STATUS_RATIOS },
};
