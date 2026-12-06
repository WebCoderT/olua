/**
 * 等级门槛的客户端口径（#2047）：一律读**累计等级**，不读当前等级
 *
 * ===========================================================================
 * 为什么要单独一个纯函数
 * ===========================================================================
 * 转生（#1781）之后「当前等级」会掉回去，而所有按等级判的门槛在服务端都用
 * `totalLevelOf(level, rebornOffset) = 当前 + 历次门槛和`（累计等级）—— 转生不自废武功
 * 全靠这个口径。客户端这几处**提前提示**原先各自比 `role.level`：
 *
 * - `bag-service.useLevelScroll`：升级卷轴区间（区间对不上就不发请求）；
 * - `GameHelper.getEquipmentRejectReason`：装备穿戴等级；
 * - `GameHelper.getMapEnterRejectReason`：进图等级；
 * - `MallDialog`：商品购买等级锁；
 * - `BottomNavButton`：底栏功能解锁（纯客户端规则，同样不该因转生倒退）。
 *
 * 表现就是「3 转 300 级（累计 1000）的玩家，Lv2 卷轴被本地拦下、Lv1 发出去才被拒」——
 * 两侧各算一个数，玩家按面板上的「3转300级」也看不懂服务端那句「当前 1000 级」。
 *
 * ## 口径（与服务端 `totalLevelOf` 同值）
 *
 * `累计等级 = max(当前等级, 累计等级)`：
 * - 正常档（未转生）：`totalLevel === level`，取谁都一样；
 * - 转生后：`totalLevel = level + 转生门槛和`，比 `level` 大；
 * - 脏值（老缓存缺键 / 手改 / 负数 / NaN / 字符串）：缺的那一项按 0，整体下限 1 ——
 *   与 `role-cache` 的 `ensureRoleDefaults` 兜底取向一致，绝不因为一次脏值把玩家锁在门外。
 *
 * ## 这里**不做**什么
 *
 * - 不判「能不能用」：门槛值（区间 / 需求等级）由调用方给，这里只回答「拿几级去比」。
 * - 不读角色缓存 / 不碰引擎：入参就是一份 `{ level, totalLevel }`，单测能直接跑
 *   （`client/tools/test-level-gate.cjs`）。
 * - 不包含转生自身的门槛（`rebirth` 判的是**当前**等级，口径相反，仍读 `role.level`）。
 */

/** 参与等级门槛判定的最小角色形状（`Role` 结构兼容；两项都可以脏） */
export interface LevelGateRole {
  level?: unknown;
  totalLevel?: unknown;
}

/** 非负整数收口：NaN / 负数 / 字符串 / 小数一律折成 0（与 `rebirth.util.nonNegativeInt` 同一式） */
function nonNegativeInt(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

/**
 * 拿几级去比门槛（= 服务端的累计等级）
 *
 * `max` 而不是「有 totalLevel 就用它」：`totalLevel` 比 `level` 小只可能是脏值
 * （转生只会让累计等级更大），这时按当前等级判至少不会把满足条件的人拦下来。
 */
export function judgeLevelOf(role: LevelGateRole | null | undefined): number {
  if (!role) return 1;
  return Math.max(1, nonNegativeInt(role.level), nonNegativeInt(role.totalLevel));
}
