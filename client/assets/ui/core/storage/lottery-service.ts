import { RoleApi } from "../../utils/net/Api";
import type { LotteryInfo, LotteryDrawResponse } from "../../utils/net/ApiModels";
import RoleCache from "./role-cache";
import type { Role } from "../../../entities/Role";

/**
 * 抽奖服务（#1818）：抽奖信息读取与开奖请求
 *
 * 配置（奖池 / 奖品 / 概率）与结算（扣费 / 入包 / 限抽占位）全在服务端，
 * 客户端只读视图、发请求 —— 余额与背包以回执为准整体替换（商城购买同口径），
 * 不做本地扣减 / 入包推演。
 *
 * 失败一律返回 null：提示已由请求层弹出（余额不足 20011 / 次数用完 20047 /
 * 奖池不可用 20046 等），服务层不重复弹也不静默改数据。
 */
export default class LotteryService {
  /**
   * 抽奖信息（启用中且有奖品的奖池，服务端已排好序并算好 chancePct / drawnToday）
   *
   * **失败返回 null**：抽奖弹窗不因为一次只读请求失败打不开，只是陈列不出奖池。
   */
  static async loadLottery(): Promise<LotteryInfo | null> {
    const role = RoleCache.findOnlineRole();
    if (!role) return null;
    try {
      return await RoleApi.lotteryInfo(role.id);
    } catch {
      return null;
    }
  }

  /**
   * 开奖（当前在线角色）：单抽 count=1、十连 count=10，一次落库
   *
   * 回执带「抽中的奖品（同 id 合并）+ 扣费后余额 + 发奖后背包 + 修订号」——
   * 调用方以它为准刷新本地存档并切到结果视图。
   * @returns 开奖回执；失败返回 null（原因已由请求层弹出）
   */
  static async drawLottery(role: Role, poolId: number, count: 1 | 10): Promise<LotteryDrawResponse | null> {
    try {
      const result = await RoleApi.lotteryDraw(role.id, { poolId, count });
      role.revision = result.revision;
      return result;
    } catch {
      return null;
    }
  }
}
