import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { accumulateStatusRatios, statusLevelRatioOf } from "../../common/constants/status-level-ratio";
import { ResolvedStatus, statusOf } from "../../common/runtime-config-cache";
import { RoleStatusModifiers } from "../combat/status-combat";
import { RoleStatusRepository } from "../../database/repositories/role-status.repository";
import { RoleRepository } from "../../database/repositories/role.repository";
import { NobleRepository } from "../../database/repositories/noble.repository";
import { RoleStatusRow } from "../../database/rows";

/** 一条生效中的状态：`row` 可能是 `role_status` 的真实行，也可能是贵族档拼出来的虚拟行（#1798） */
type ActiveEntry = { row: RoleStatusRow; config: ResolvedStatus; permanent?: boolean };

/**
 * 角色身上生效中的状态（#822 / docs/22 A4）
 *
 * ===========================================================================
 * 为什么要有这一层
 * ===========================================================================
 * 在此之前「放 buff」是**客户端的事**：`skills/warrior.ts` 的 `skill_1010` 本地
 * `StatusManager.apply()` 就完事了，服务端完全不知道 —— 后果有两头：
 *
 * - 结算不认 `category`：`1010 护体神盾`（category=2，配了 `damageCoefficients`）
 *   被当伤害技能结算，「护体神盾」变成 300% 核弹；
 * - 面板不认状态：护体神盾写着「+20% 血」，血条上根本看不见。
 *
 * 这一层把「谁此刻挂着什么、还剩多久」搬成服务端权威（表 `role_status`），
 * 属性汇总从这里读倍率；数值口径在 `common/constants/status-level-ratio`（纯函数）。
 *
 * #1713 起格挡 / 攻防倍率整块下线，这里只汇总面板倍率与控制标记。
 *
 * ===========================================================================
 * 生命周期（docs/22 §5 已定）
 * ===========================================================================
 * - **重复获得**：刷新到期（#1713 起不再叠层 —— 层数与周期效果整块下线）；
 * - **到期**：读取前惰性清理（判据绝不吃旧行），另有 5 秒一次的全表清扫兜住没人读的行；
 * - **死亡**：清空（复活不带旧 buff）—— 由 `RolesService.applyMonsterHit` 在血量归零时调；
 * - **下线**：清空（离线不保留 buff）；
 * - **换图**：保留（换图不是死亡）。
 *
 * 为什么落库而不是像怪物那样放进程内 Map：怪物状态是「这一轮表现」，丢了无所谓；
 * 角色状态会改结算，重启后凭空消失等于「登录即被白打一刀」，而且死亡清在存档进程、
 * 结算读在实时进程 —— 跨进程只能靠库。
 */
@Injectable()
export class RoleStatusService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RoleStatusService.name);

  /** 全表清扫间隔：到期判定本身是惰性的，这个只负责把「再没人读过」的行删掉 */
  private static readonly SWEEP_MS = 5_000;

  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  /**
   * 状态集合变化的订阅口（#2133）
   *
   * `apply` / `clearOfRole` 是这个表**仅有的两个写入口**（挂 / 刷新 / 死亡 / 下线），
   * 在这里发一次事件，互见那边就不用等 5 秒一次的外观懒刷新才发现「他挂上盾了」。
   * 只给 `PlayerPresenceService` 用：状态本身不进广播，它只关心「外显快照该重读了」。
   */
  onChanged: ((roleId: string) => void) | null = null;

  constructor(
    private readonly repo: RoleStatusRepository,
    private readonly roles: RoleRepository,
    private readonly nobles: NobleRepository,
  ) {}

  onModuleInit(): void {
    this.sweepTimer = setInterval(() => this.sweep(), RoleStatusService.SWEEP_MS);
    // unref：这个定时器不该拖住进程退出（e2e 起停很频繁）
    this.sweepTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  /**
   * 施加（或刷新）一个状态
   *
   * @returns 生效后的状态；`null` = 配置里没有这个状态（或 duration ≤ 0，配错了）
   *          —— 调用方据此拒绝，**不要**静默当成「已放但没效果」：那会让运营以为
   *          改了 statusId 就生效，实际什么都没发生。
   */
  apply(roleId: string, statusId: string, options?: { skillId?: string; skillLevel?: number; now?: number }): RoleStatusRow | null {
    const config = statusOf(statusId);
    if (!config) return null;
    const durationMs = Math.round(Number(config.duration) * 1000);
    if (!(durationMs > 0)) return null;

    const now = options?.now ?? Date.now();
    const skillId = options?.skillId ?? "";
    // 技能等级（#1674）：决定这一层按 `statuses.levels` 的哪一档倍率。
    // 重复获得会覆盖成这次的等级 —— 与 `source_skill` 记最后一个同一口径
    // （「高级盾盖掉低级盾」比「低级盾把高级盾刷成低级」更符合直觉）
    const skillLevel = Math.max(0, Math.floor(Number(options?.skillLevel) || 0));
    const row: RoleStatusRow = {
      role_id: roleId,
      status_id: statusId,
      stacks: 1,
      expire_at: now + durationMs,
      source_skill: skillId,
      ticked_at: 0,
      skill_level: skillLevel,
    };
    this.repo.upsert(row);
    // 挂上 / 刷新都要通知（#2133）：刷新的到期时刻变了，别人屏幕上的「还剩多久」才跟得上；
    // `st` 集合没变时互见那边只是白重读一次外观（判据是按整份外观算的，不会多发帧）
    this.onChanged?.(roleId);
    return row;
  }

  /**
   * 这个角色此刻全部生效中的状态（客户端图标栏的权威来源）
   *
   * 先删过期行再读：`expire_at <= now` 的行在判据里一天都不该出现 —— 惰性清理放在
   * 这里而不是每个读取方各删一次，是因为「读到旧行」的后果比「多一次 DELETE」重得多。
   */
  snapshotOf(
    roleId: string,
    now = Date.now(),
  ): Array<{ id: string; stacks: number; remainingMs: number; permanent?: boolean }> {
    return this.activeEntriesOf(roleId, now)
      .map(({ row, permanent }) => ({
        id: row.status_id,
        stacks: Math.max(1, Number(row.stacks) || 1),
        // 永久状态没有「还剩多久」：给 0 并打标记，客户端按标记跳过倒计时（#1798）
        remainingMs: permanent ? 0 : Math.max(0, Number(row.expire_at) - now),
        ...(permanent ? { permanent: true } : {}),
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  /**
   * 管理端实时监控用的状态明细（2026-12-16）：比 snapshotOf 多带技能等级 / 来源技能 /
   * 到期时刻 / 状态名，供管理端显示「这个 buff 是谁挂的、几级、什么时候到期」。
   *
   * 与 snapshotOf 走同一份 activeEntriesOf（同一套过期清理与贵族虚拟状态），不另起口径。
   */
  detailSnapshotOf(
    roleId: string,
    now = Date.now(),
  ): Array<{
    id: string;
    label: string;
    stacks: number;
    remainingMs: number;
    permanent?: boolean;
    skillLevel: number;
    sourceSkill: string;
    expireAt: number;
  }> {
    return this.activeEntriesOf(roleId, now)
      .map(({ row, config, permanent }) => ({
        id: row.status_id,
        label: config.label,
        stacks: Math.max(1, Number(row.stacks) || 1),
        remainingMs: permanent ? 0 : Math.max(0, Number(row.expire_at) - now),
        ...(permanent ? { permanent: true } : {}),
        skillLevel: Math.max(0, Number(row.skill_level) || 0),
        sourceSkill: typeof row.source_skill === "string" ? row.source_skill : "",
        expireAt: permanent ? 0 : Number(row.expire_at) || 0,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  /**
   * 生效中的行 + 它的配置（一次读库、一次过期清理，四个汇总口径共用）
   *
   * 之前每个汇总方法各调一次 `snapshotOf`（连带着各删一次过期行、各查一次配置），
   * #1674 又要按行读 `skill_level` —— 再各写一遍就是四份「过滤掉没有配置的 id」。
   *
   * #1798 起这里还并入**贵族特权状态**：它们是「角色充值额度 + nobles 配置」读时现算的
   * 永久虚拟状态，不写 `role_status`（见 `nobleEntriesOf`）。四个口径因此自动一致：
   * 图标栏看得到、面板倍率算得上、控制标记生效、签名变化会触发推送；而死亡 / 下线
   * 的 `clearOfRole()` 只清真实 buff 行，不会误伤贵族状态。
   */
  private activeEntriesOf(roleId: string, now: number): ActiveEntry[] {
    this.repo.deleteExpiredOfRole(roleId, now);
    const entries: ActiveEntry[] = [];
    for (const row of this.repo.listByRole(roleId)) {
      const config = statusOf(row.status_id);
      if (!config) continue;
      entries.push({ row, config });
    }
    entries.push(...this.nobleEntriesOf(roleId));
    return entries;
  }

  /**
   * 最高贵族档对应的状态（#1798）：**只取最高那一档**，低档不叠加
   *
   * 判据是纯函数：`threshold <= 角色充值额度` 里 threshold 最大的一行
   * （`NobleRepository.highestAtOrBelow`，同阈值并列按 id 取大）。配置改了 / 额度涨了，
   * 下一次读就换档 —— 不写「激活记录」、不发事件、不需要回写任何表。
   *
   * 状态 id 查不到配置（运营删了状态）安静跳过，与限时 buff 同口径；重复 id 去重。
   * 虚拟行的 `expire_at` 只是占位（永不过期），`snapshotOf` 按 `permanent` 分支不读它。
   */
  private nobleEntriesOf(roleId: string): ActiveEntry[] {
    const noble = this.nobles.highestAtOrBelow(this.roles.rechargeTotalOf(roleId));
    if (!noble) return [];
    let ids: unknown;
    try {
      ids = JSON.parse(noble.status_ids || "[]");
    } catch {
      return [];
    }
    if (!Array.isArray(ids)) return [];
    const entries: ActiveEntry[] = [];
    const seen = new Set<string>();
    for (const raw of ids) {
      const statusId = typeof raw === "string" ? raw : "";
      if (!statusId || seen.has(statusId)) continue;
      seen.add(statusId);
      const config = statusOf(statusId);
      if (!config) continue;
      entries.push({
        row: {
          role_id: roleId,
          status_id: statusId,
          stacks: 1,
          expire_at: Number.MAX_SAFE_INTEGER,
          source_skill: "",
          ticked_at: 0,
          // 贵族状态不带技能等级：按 `statuses.levels` 的第 1 档（下标 0）取倍率，
          // 与限时状态 `skill_level = 0` 的口径一致
          skill_level: 0,
        },
        config,
        permanent: true,
      });
    }
    return entries;
  }

  /**
   * 状态表的紧凑签名（#1674）：挂上 / 掉 / 叠层 / 等级变化都会让它变
   *
   * `roleUpdate` 的轮询判据是 `revision:updated_at`，而**挂状态不改角色行** ——
   * 没有这个签名，护体神盾挂上去之后面板的血量上限要等到下一次角色行变化才刷新，
   * 表现就是「盾在闪、血条不动」。
   */
  stateSignatureOf(roleId: string, now = Date.now()): string {
    return this.activeEntriesOf(roleId, now)
      .map(({ row }) => `${row.status_id}:${Math.max(1, Number(row.stacks) || 1)}:${Math.max(0, Number(row.skill_level) || 0)}`)
      .sort()
      .join("|");
  }

  /**
   * 汇总成结算用的面板倍率（口径见类注释）
   *
   * 没有状态时返回全 1 倍率 —— 与 `NO_STATUS_MODIFIERS` 一致，
   * 这样「接上状态层」对没 buff 的玩家是零行为变化。
   */
  modifiersOf(roleId: string, now = Date.now()): RoleStatusModifiers {
    const entries = this.activeEntriesOf(roleId, now);
    // 等级曲线（#1674 / #1713）：按每条状态自己的 skill_level 取档，再整体相乘
    return {
      ratios: accumulateStatusRatios(
        entries.map(({ row, config }) => statusLevelRatioOf(config.levelRatios, Number(row.skill_level) || 0)),
      ),
    };
  }

  /** 清空一个角色的全部状态（死亡 / 下线；换图不清） */
  clearOfRole(roleId: string): void {
    const { changes } = this.repo.deleteByRole(roleId);
    if (changes > 0) {
      this.logger.debug(`角色 ${roleId} 的状态已清空（${changes} 条）`);
      // 死了 / 下线了，别人屏幕上那几个身上特效要立刻摘（#2133）
      this.onChanged?.(roleId);
    }
  }

  /**
   * 控制判据（#826 第三批）：这个角色此刻能不能动 / 能不能出手
   *
   * 眩晕与麻痹在服务端是**同一条判据**（都是 `stun`）—— 用户口径：两者都禁一切，
   * 只是来源与图标不同。所以这里不区分「眩晕 / 麻痹」，只回答「被什么限制住了」。
   * 返回值给结算层与移动校验用，`reasons` 非空即被控制（用于回执文案与被谁控的复盘）。
   */
  controlOf(roleId: string, now = Date.now()): { stunned: boolean; rooted: boolean; silenced: boolean } {
    let stunned = false;
    let rooted = false;
    let silenced = false;
    for (const { config } of this.activeEntriesOf(roleId, now)) {
      const control = config.control;
      if (!control) continue;
      if (control.stun) stunned = true;
      if (control.root) rooted = true;
      if (control.silence) silenced = true;
    }
    // stun 包含 root 与 silence 的全部含义：既不能动也不能出手
    return { stunned, rooted: rooted || stunned, silenced: silenced || stunned };
  }

  /** 全表清扫过期行（定时器调用；两个进程各自扫也不会互相踩 —— 只删已过期的） */
  sweep(now = Date.now()): void {
    this.repo.deleteExpired(now);
  }
}
