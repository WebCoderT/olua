import type { Node } from "cc";
import { statuses } from "../../configs/game-config";
import { StatusBadge, StatusId } from "../../types/status";
import type { SkillEffectConfig } from "../../types/skill";
import RoleUIManager from "./RoleUIManager";
import StatusEffectLayer from "./StatusEffectLayer";

/**
 * 状态管理器（静态类）
 * 状态 = 角色身上的一段持续效果，来源不限（技能/装备/VIP 等增值属性），添加入口统一是 apply：
 * - 同一状态重复获得时只刷新持续时间（到期时间 = 获得时刻 + 配置的 duration），不叠加层数
 * - 到期由 tick 自动移除（移除时同步销毁身上特效、刷新图标栏）
 * - 身上特效：状态关联一条「技能特效」记录（#1685），**资源 / 8 方向偏移 / 缩放 / 播放形态
 *   全部读记录**，这里只负责「按角色当前朝向取哪一组偏移」与跟随。挂点仍叠加
 *   `configs/effect` 的 `statusEffect.offset` 这一份全局基准；播放帧率取 `statusEffect.frameRate`
 *   （记录里没有帧率这一列，不为状态单独加）
 * - 图标：头像下方的状态图标条（见 ui/components/hud/StatusIconBar，经 RoleUIManager 刷新）
 * - 身上特效的装载 / 跟随 / 朝向偏移在 `StatusEffectLayer`（#1978 抽出）—— 远端玩家的
 *   同一套外显与主角共用那一层，本类只管「哪些状态在生效」与图标栏
 *
 * **数据来源（#822 起）：技能状态以服务端为准**。放技能只发 `cast` 帧，状态由服务端落库后
 * 随 `settle` 回执的 `statuses` 整份下发，这里用 `applyFromServer` 整表重建 ——
 * 客户端不再自己决定「我有没有 buff」（以前本地 `apply` 就亮图标，服务端完全不知道，
 * 护体神盾既没生效也变成了 300% 核弹）。本地 `apply` 只留给没有服务端来源的状态
 * （装备 / VIP 这类，目前还没接）。
 */
export default class StatusManager {
  /** 进行中的状态（状态编号 -> 到期时间戳，毫秒） */
  private static expireAt = new Map<StatusId, number>();
  /**
   * 身上特效挂载层（#1978 抽出）：装载 / 跟随 / 朝向偏移全在它那里，
   * 本类只喂「槽位 -> 记录」。远端玩家的同一套外显是各自一份实例（OtherPlayerManager）。
   */
  private static readonly layer = new StatusEffectLayer();

  /** 注入状态归属的角色节点（组合根在创建主角后调用） */
  static setOwner(node: Node | null) {
    this.layer.setOwner(node);
  }

  /** 注入「当前朝向」的读取器（参数是 `configs/animation.directions` 的下标） */
  static setFacingProvider(getter: (() => number) | null) {
    this.layer.setFacingProvider(getter ?? (() => 0));
  }

  /**
   * 贵族常驻特效（#1957 自动生效）：占一个保留槽位，借状态身上特效的同一套挂点 / 跟随 / 朝向机制
   *
   * 它**不是状态**：不进 `expireAt`（没有图标、没有倒计时、不会被死亡 / 下线的
   * `clearOfRole` 清掉 —— 服务端读时现算，配置变了下一帧自动换）。`record = null`
   * 就是摘掉（降档 / 配置删了 / 还不是贵族）。
   *
   * 数据来自角色帧 `nobleEffect`（服务端 `nobleGrantOf` 与 HTTP 详情同源注入），
   * 播放形态与 8 方向偏移全读记录，与技能伴随 / 状态身上光同一套口径。
   */
  static applyNoble(record: SkillEffectConfig | null) {
    this.layer.apply(this.NOBLE_SLOT, record);
  }

  /** 贵族特效的保留槽位键（不与任何状态 id 相撞：真实 id 是数字串） */
  private static readonly NOBLE_SLOT: StatusId = "__noble_effect";

  /**
   * 添加或刷新一个状态
   * 已存在时只刷新持续时间（从现在起重新计时），特效与图标保持不变
   */
  static apply(statusId: StatusId) {
    const config = statuses.get(statusId);
    if (!config) {
      console.error(`状态 ${statusId} 未在 configs/status 注册`);
      return;
    }
    this.expireAt.set(statusId, Date.now() + config.duration * 1000);
    this.layer.apply(statusId, config.effect ?? null);
    this.refreshIconBar();
  }

  /**
   * 按服务端快照整表重建（#822：settle 回执里的 `statuses`）
   *
   * **整表替换而不是增量**：快照里没有的状态就是没了（到期 / 被清）。增量协议漏一条的后果是
   * 图标永远不消失，而整表重建最多错一次、下一帧就纠正。
   *
   * `remainingMs` 是服务端算好的剩余时间，这里按本地当前时刻往后推 —— 客户端与服务端时钟
   * 不共享，只有「还剩多久」是可用的量。代价是每次回执都会把到期时刻往后推一个单程延迟
   * （几十毫秒），换来的是不掉图标、不提前消失。
   *
   * 配置里查不到的状态直接忽略（运营删了状态 / 老客户端拿到新 id）：画不出来，
   * 也不该让图标栏出现一个空图标。
   */
  static applyFromServer(entries: readonly { id: string; remainingMs: number; permanent?: boolean }[]) {
    const now = Date.now();
    const next = new Map<StatusId, number>();
    for (const entry of entries) {
      const statusId = entry.id as StatusId;
      if (!statuses.get(statusId)) continue;
      // 永久状态（#1798 贵族特权）：到期记成 Infinity，`tick()` 的 `now >= expire` 永远不成立。
      // 不另开一份「永久清单」—— 状态集合仍只有 expireAt 这一份真相，整表重建的语义不变。
      next.set(
        statusId,
        entry.permanent ? Number.POSITIVE_INFINITY : now + Math.max(0, Math.floor(entry.remainingMs)),
      );
    }
    // 先摘掉快照里没有的（remove 会改 expireAt，先取键快照再遍历）
    for (const statusId of Array.from(this.expireAt.keys())) {
      if (!next.has(statusId)) this.remove(statusId);
    }
    // 再摆上快照里的（已存在只改到期时刻，特效与图标不重建）
    for (const [statusId, expire] of next) {
      this.expireAt.set(statusId, expire);
      this.layer.apply(statusId, statuses.get(statusId)!.effect ?? null);
    }
    this.refreshIconBar();
  }

  /** 立即移除一个状态（销毁身上特效并刷新图标栏） */
  static remove(statusId: StatusId) {
    if (!this.expireAt.has(statusId)) return;
    this.expireAt.delete(statusId);
    this.layer.apply(statusId, null);
    this.refreshIconBar();
  }

  /** 角色是否拥有某状态（控制判定与图标栏刷新用它查询；#1713 起不再参与减伤结算） */
  static has(statusId: StatusId): boolean {
    return this.expireAt.has(statusId);
  }

  /** 当前进行中的状态编号列表（图标栏与控制判定用；#1713 起不再汇总防御修正） */
  static getActiveIds(): StatusId[] {
    return Array.from(this.expireAt.keys());
  }

  /**
   * 此刻被控制成什么样（#826 第三批）
   *
   * 口径与服务端 `RoleStatusService.controlOf` 逐字一致：`stun` 既禁移动也禁出手，
   * `root` 只禁移动，`silence` 只禁出手 —— 两者各写一份必然有一边漏判。
   *
   * 客户端拿它做**表现层**的双保险（停输入）；权威判据在服务端：眩晕期间上报的 `pos` 帧
   * 会被整帧丢弃（`PlayerPresenceService.movementLocked`），出手会被 `rejected: "stunned"` 拒。
   */
  static controlOf(): { stunned: boolean; rooted: boolean; silenced: boolean } {
    let stunned = false;
    let rooted = false;
    let silenced = false;
    for (const statusId of this.expireAt.keys()) {
      const control = statuses.get(statusId)?.control;
      if (!control) continue;
      if (control.stun) stunned = true;
      if (control.root) rooted = true;
      if (control.silence) silenced = true;
    }
    // stun 包含 root 与 silence 的全部含义
    return { stunned, rooted: rooted || stunned, silenced: silenced || stunned };
  }

  /**
   * 能不能移动（眩晕 / 麻痹 / 定身都不行）
   *
   * 不做 `silence` 的判断：沉默的人照样能走，把它算进来会让「沉默」变成「定身」。
   */
  static isMoveLocked(): boolean {
    return this.controlOf().rooted;
  }

  /** 状态剩余秒数（没有该状态返回 0） */
  static getRemainingSeconds(statusId: StatusId): number {
    const expire = this.expireAt.get(statusId);
    if (expire === undefined) return 0;
    return Math.max(0, (expire - Date.now()) / 1000);
  }

  /** 每帧驱动（组合根 update 调用）：到期移除 + 身上特效跟随角色 */
  static tick() {
    if (this.expireAt.size) {
      const now = Date.now();
      for (const [statusId, expire] of this.expireAt) {
        if (now >= expire) this.remove(statusId);
      }
    }
    // 特效跟随角色移动（跟随 / 朝向偏移在 StatusEffectLayer，#1978）
    this.layer.tick();
  }

  /** 当前进行中的状态徽标列表（图标栏刷新的数据来源，按获得顺序排列） */
  static getBadges(): StatusBadge[] {
    const badges: StatusBadge[] = [];
    for (const [statusId] of this.expireAt) {
      const config = statuses.get(statusId);
      if (config) badges.push({ id: statusId, label: config.label, icon: config.icon });
    }
    return badges;
  }

  /** 场景卸载（组合根 onDestroy 调用）：清空全部状态与特效节点（状态不跨场景保留） */
  static reset() {
    this.expireAt.clear();
    // 全部身上特效（含贵族常驻，#1957）一并摘掉：新场景由角色帧 / 读档重新挂
    this.layer.destroyAll();
    this.layer.setOwner(null);
  }

  /** 状态增删后刷新头像下方的图标栏 */
  private static refreshIconBar() {
    RoleUIManager.updateStatuses(this.getBadges());
  }
}
