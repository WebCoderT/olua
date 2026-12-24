import type { RebirthCost } from "../ui/utils/net/ApiModels";

/**
 * 转生阶段配置（#1781 服务端 / #1787 客户端弹窗）
 *
 * 服务端 `rebirths` 表一行 = 一转，`times` 从 1 连续、门槛严格递增（管理端新建时保证）。
 * 客户端**不做任何派生**：门槛就是运营在管理端填的**累计等级**，
 * 「能不能转」由服务端算（角色快照带 `reborn` / `totalLevel` / `nextRebirth`）。
 */
export interface RebirthStageConfig {
  /** 第几转（1 起连续；就是这一行的身份） */
  times: number;
  /** 展示名（管理端可改，缺省「第 N 转」） */
  label: string;
  /** 这一转要求的**累计等级**（当前等级 + 最后一转门槛；转生后当前等级回到 1 级） */
  levelNeed: number;
  /** 这一转额外消耗的道具清单（管理端 `rebirths.costs`；空 = 只按累计等级门槛转） */
  costs: RebirthCost[];
}
