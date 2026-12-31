import { isValid } from "cc";
import type { Role } from "../../entities/Role";
import { basicAttackSkillOf, mpCostOf, oeccupationSkills, skills } from "../../configs/skill";
import { skillActionSpeedOf } from "../../configs/animation";
import { SkillConfig, SkillContext, SkillContextInput, SkillId } from "../../types/skill";
import { getText } from "../../configs/texts";
import GameUiHelper from "../helpers/GameUiHelper";
import { inSkillRange, needsSelectedTarget } from "../utils/battle/skill-target";
import MpHelper from "../utils/battle/MpHelper";
import ServerClock from "../utils/net/ServerClock";
import AutoBattle from "./AutoBattle";
import EffectManager from "./EffectManager";
import { orderAutoSkillCandidates, pickReadyAutoSkill } from "./skill-rotation";
import SoundManager from "./SoundManager";
import StorageManager from "./StorageManager";
import { isSkillAutoAllowed } from "./storage/skill-auto-cast";
import { isSelectableTargetAlive } from "./target-validity";

/** 自动战斗的候选技能条目（排序前的原始清单：#2049） */
interface AutoSkillEntry {
  id: SkillId;
  config: SkillConfig;
  /** 已学等级（> 0） */
  level: number;
}

/**
 * 技能管理器
 * 技能触发的统一入口：学习校验 → 冷却校验 → 单体目标补全/距离校验 → 记录冷却 → 调用技能实现（动画与结算由技能实现自行处理）
 * 玩家手动释放（release）时，客户端已开启自动释放的技能没有可打目标/目标超出距离会委托
 * AutoBattle 自动接战（快速攻击）；自动战斗出手（releaseAuto）则不再委托，避免互相递归
 * 施法上下文由组合根（Game）通过 setContextProvider 注入（来源为 RoleDisplay，天然持有角色/目标/怪物容器）
 *
 * 客户端**不做**任何位移与伤害：怪物的位置归服务端 AI（#670），伤害归服务端结算（#34/#541）。
 * 技能击退（`push_distance`）也由服务端模拟：结算侧算出伤害后让怪物 AI 位移并广播，
 * 客户端只按广播的位置趋近 —— 本地推一下只在本机生效，同图其他人看到的怪还在原地。
 */
export default class SkillManager {
  /** 施法上下文提供者（由组合根注入） */
  private static contextProvider: (() => SkillContextInput) | null = null;
  /**
   * 技能冷却表（skillId -> 就绪时刻，本地毫秒轴）
   *
   * **只写服务端给来的值**（#1137 批次 2）：settle-ok 的 `cooldownUntilMs`（ServerClock
   * 换算本地轴）、roleUpdate 快照的 `cooldowns` 表、冷却拒绝帧的 `remainMs`。
   * 本地不再 `Date.now()` 起钟 —— 本地钟与服务端 lastCastAt 漂移正是 #1133 蓝量弹回的推手；
   * 放了技能、settle-ok 还没回来的空窗里表是空的，连点会多出几发注定被服务端冷却闸拒掉的
   * cast 帧，被拒帧会立刻把表对齐（表现上只是多一两条 warn 日志，不会重复出效果）。
   */
  private static cooldowns = new Map<SkillId, number>();

  /**
   * 注入施法上下文提供者
   *
   * 顺带把快捷键释放的注入回调注册好（幂等）：`StorageManager.changeShortcutKey` 给槽位装的
   * 回调是 `() => StorageManager.shortcutReleaseHandler?.(id)`，而那个 handler 原先只在
   * `release()` 里惰性注册 —— 新号快捷栏全空、本次会话从没触发过 `release`（左键普攻走
   * `releaseBasicAttack`，不注册）时，刚拖进来的技能按下去是个空调用：图标换了、技能不放，
   * **必须切一次图**（重建快捷栏时回调直连 `SkillManager.release`）才恢复（#2129）。
   *
   * 放在这里而不是模块顶层：#1917 的循环（SkillManager → StorageManager → configs/skill →
   * skills/* → AutoBattle → SkillManager）在打包 chunk 求值顺序下会让顶层注册拿到 undefined；
   * `setContextProvider` 由组合根在进图时调用一次，晚于所有模块求值、早于任何玩家操作。
   */
  static setContextProvider(provider: () => SkillContextInput) {
    this.contextProvider = provider;
    ensureShortcutHandlerRegistered();
  }

  /**
   * 释放技能（玩家手动触发的统一入口：快捷键/技能图标）
   * canAuto 技能没有可打目标或目标超出施法距离时，委托 AutoBattle 自动选取最近怪物并走位到范围后再出手
   */
  static release(skillId: SkillId): boolean {
    ensureShortcutHandlerRegistered();
    return this.tryCast(skillId, false);
  }

  /**
   * 释放当前角色的**普通攻击**（#1743）
   *
   * 左键点怪走这里，而不是在输入层写死一个技能 id：普通攻击是「该职业的基础攻击技能」，
   * 由配置决定（`skills.is_basic_attack`），三个职业可以是三条不同的技能。
   * 没配时 `basicAttackSkillOf` 回落 `1000`（= 改动前的行为）。
   *
   * 职业从**施法上下文**里取（与 tryCast 同一个来源），不另读一份角色数据 ——
   * 两处各读一次的话，换角色 / 重连的空窗里可能拿到不是同一个角色。
   */
  static releaseBasicAttack(): boolean {
    const role = this.contextProvider?.()?.role;
    if (!role) return false;
    return this.tryCast(basicAttackSkillOf(role.occupation), false);
  }

  /** 释放技能（自动战斗出手专用：AutoBattle 已保证目标与距离，静默失败且不再触发自动接近） */
  static releaseAuto(skillId: SkillId): boolean {
    return this.tryCast(skillId, true);
  }

  /**
   * 本职业「已学习 + 服务端允许（canAuto）+ 客户端右键允许」的技能条目，按配置顺序（**排序前**的原始清单，#2049）
   *
   * 候选来源必须是 `oeccupationSkills.get(职业)`，不能扫整张 `skills` 表（#1774）：
   * 建号把「`owner = role` 的全部技能」发成 1 级（`initial-role.buildInitialSkills`，不看职业），
   * 而 #1748 把三条基础攻击的 `can_auto` 都锁成 1 —— 整表扫描会一直命中 id 最小的
   * `1000 基础剑术`（`action = attack_crit`），于是法师 / 道士挂机也在近身砍怪，
   * 本职的 `1014 基础法术` / `1013 基础道术` 永远轮不到。
   *
   * 判据与技能列表面板（`SkillListDialog`）、左键普攻（`basicAttackSkillOf`）同一个来源，
   * 三处都按职业收口；`OECCUPATION.ALL` 的技能由 `rebuildOccupationSkills` 进三栏，不必另判。
   */
  private static autoSkillEntries(role: Role): AutoSkillEntry[] {
    const entries: AutoSkillEntry[] = [];
    for (const skillId of oeccupationSkills.get(role.occupation) ?? []) {
      const config = skills.get(skillId);
      const level = role.skills[skillId];
      // 双闸：服务端 canAuto 与客户端右键开关都允许（isSkillAutoAllowed 内部已校验 config.canAuto）
      if (!config || !isSkillAutoAllowed(skillId, role.id) || !level) continue;
      entries.push({ id: skillId, config, level });
    }
    return entries;
  }

  /**
   * 自动挂机的候选技能 id（本职业 + 已学 + `canAuto`），**基础攻击排最后**
   *
   * 排序交给 `ui/core/skill-rotation.orderAutoSkillCandidates`（纯函数，守点真编译它）：
   * 普攻冷却只有 1 秒、永远就绪，排前面会把其它技能全饿死（#2049）。
   * 这里只负责「谁是候选」，不管此刻放不放得出（那是 `findReadyAutoSkill`）。
   */
  static autoSkillCandidates(): SkillId[] {
    const role = StorageManager.findOnlineRole();
    if (!role) return [];
    return orderAutoSkillCandidates(
      this.autoSkillEntries(role).map((entry) => ({ id: entry.id, basic: entry.config.isBasicAttack === true })),
    ).map((entry) => entry.id as SkillId);
  }

  /**
   * 取挂机**此刻**该放的技能（#2049）：候选里第一个「冷却好了 + 蓝够」的
   *
   * 「哪个好了用哪个」—— 每帧现算，某个技能冷却结束的下一帧就轮到它。
   * 早先的 `findAutoSkill` 认死配置里的第一个：那个技能一进冷却（火雨 8 秒）挂机就干站着，
   * 其它已勾自动释放的技能永远轮不到。
   *
   * 全部不可用返回 null：调用方（`AutoBattle.tick`）原地等冷却，不要拿一个放不出的技能去走位。
   */
  static findReadyAutoSkill(): SkillId | null {
    const role = StorageManager.findOnlineRole();
    if (!role) return null;
    const picked = pickReadyAutoSkill(
      this.autoSkillEntries(role).map((entry) => ({
        id: entry.id,
        basic: entry.config.isBasicAttack === true,
        cooling: this.inCooldown(entry.id),
        affordable: MpHelper.hasEnough(role, mpCostOf(entry.config, entry.level)),
      })),
    );
    return (picked?.id as SkillId | undefined) ?? null;
  }

  /**
   * 「有没有可自动释放的技能」（挂机开关的唯一校验，`AutoBattle.setHangEnabled`）
   *
   * 与「此刻放不放得出」是两个问题：#2049 起出手已改走 `findReadyAutoSkill`（按冷却 / 蓝量
   * 轮转），而这里仍只判「存在已学且 canAuto 的技能」—— 技能全在冷却、蓝空时也允许开挂机，
   * 冷却好了自然会出手。保留它，避免开关校验被冷却状态绑架。
   */
  static findAutoSkill(): SkillId | null {
    return this.autoSkillCandidates()[0] ?? null;
  }

  /**
   * 尝试释放一次技能
   * @param skillId 技能编号
   * @param fromAutoBattle 是否来自自动战斗（AutoBattle 调用）：失败不弹提示，也不会再委托自动接战
   */
  private static tryCast(skillId: SkillId, fromAutoBattle: boolean): boolean {
    const context = this.contextProvider?.();
    const config = skills.get(skillId);
    if (!context || !config) return false;
    // 死亡闸（#2127）：躺尸期间任何入口都不出手 —— `die()` 的注释早就写着「技能与普攻被 dead 拦住」，
    // 但此前只有各输入层在拦，施法唯一出口这里反而漏了。漏了的表现：挂机每帧发一发
    // 注定被服务端 `dead` 闸拒掉的 cast（音效 / 特效在拒绝回执到达前已经每帧播出去）。
    // 服务端那道闸不能取代这道：它拒得掉伤害，拒不掉已经播了的动画与声音
    if (context.caster.isDead()) return false;
    // 攻击/技能锁：正在攻击（动画未播放完成）时按下不产生任何反应
    if (context.caster.isAttacking()) return false;
    // 未学习不可释放
    const level = context.role.skills[skillId];
    if (!level) {
      if (!fromAutoBattle) GameUiHelper.createTip("skill_not_learned_tip", { skill: config.label });
      return false;
    }
    // 本次出手的动作速度（#2389）：按技能等级取档，0 = 继承角色基础倍率。
    // 技能实现里 playSkillAttack 用的是同一个 skillActionSpeedOf(config, level)，特效时长也读它
    const actionSpeed = skillActionSpeedOf(config, level);
    // 冷却校验
    if (this.inCooldown(skillId)) {
      if (!fromAutoBattle) GameUiHelper.createTip("skill_cooldown_tip", { skill: config.label });
      return false;
    }
    // 魔法值校验（按技能等级取档，见 configs/skill.mpCostOf）：不足则本次不释放，手动释放时给出提示。
    // 这里只是「先拦一下别白播动作」，**真正的扣除与拒绝在服务端耗蓝闸门**
    const mpCost = mpCostOf(config, level);
    if (!MpHelper.hasEnough(context.role, mpCost)) {
      if (!fromAutoBattle) GameUiHelper.createErrorTip("skill_mp_tip", { mp: context.role.mp, cost: mpCost });
      return false;
    }
    // 目标校验（管理端「要求有合法目标」= requireTarget；口径见 ui/utils/battle/skill-target）：
    // - 自身 / 状态 / 突进、区域技能（恒跟随鼠标位置释放，不允许自动释放）、或 requireTarget === false：
    //   不需要选中目标；
    // - 单体 / 群体且要求目标：**必须有已选中的存活目标**。非挂机时不再偷偷找最近怪，
    //   没选中就明确提示「无目标无法攻击」；挂机自动选中的目标由 AutoBattle.setTarget 同步到主角，
    //   刚开挂机还没选上时静默等下一 tick；
    // - 目标已死或消失：判据走 target-validity（与选中光圈、信息面板同源），失去目标即无法攻击；
    // - 有目标但距离不够：交给 AutoBattle 自动寻路到射程内，到位后再释放本次技能
    //   （不再受 canAuto / 右键自动释放开关限制 —— 那是「挂机自动选怪」的闸，不是「追击已选目标」的闸）。
    let target = context.target;
    if (needsSelectedTarget(config)) {
      if (!target || !isValid(target) || !isSelectableTargetAlive(target)) target = null;
      if (!target) {
        if (!fromAutoBattle && !AutoBattle.isHangEnabled()) {
          GameUiHelper.createTip("skill_no_target_tip", { skill: config.label });
        }
        return false;
      }
      if (!inSkillRange(config, target, context.caster.node)) {
        if (fromAutoBattle) return false;
        if (AutoBattle.requestSkill(skillId, target)) return true;
        GameUiHelper.createErrorTip("skill_distance_tip");
        return false;
      }
    }
    // 冷却表只写服务端给来的值（#1137 批次 2）：settle-ok 带回权威 cooldownUntilMs，
    // 被拒帧按 remainMs 对齐 —— 本地不预起钟。蓝量同样在服务端（#1133）：耗蓝由 cast 帧的
    // 服务端施法闸（#813 spendCastMp）扣，权威值经 roleUpdate 帧回传刷蓝条。
    // 上面的 hasEnough 只是快捷预判（省一次注定失败的出手），判准以服务端为准。
    // 释放飘字显示「技能名(Lv.等级)」，等级取本次实际出手用的已学等级
    GameUiHelper.showSkillTip(context.caster.node, getText("skill_cast_tip", { skill: config.label, level }));
    // 传给实现的必须是**同一个对象**：`skillAttack` 的区域 / 群体分支会把落点写回
    // `groundPoint`（#1752），下面播目标伴随特效要读它 —— 浅拷贝后丢掉就等于落点白算了，
    // 特效会退回到「没有位置、不播」
    const castContext: SkillContext = { ...context, target, config, level };
    config.onClick(castContext);
    // 区域技能落点超出施法距离（#2216）：技能实现已中止（没播动作 / 没上报），
    // 这里只补提示并退出，绝不能接着播音效与特效 —— 否则「没放出」却看着放出了
    if (castContext.groundOutOfRange) {
      if (!fromAutoBattle) GameUiHelper.createErrorTip("skill_distance_tip");
      return false;
    }
    // 动作锁闭环：成功出手必然已经由技能实现里的 `playSkillAttack` → `startAttack`
    // 置起攻击锁。实现内部提前返回的路径（如突进技能在触屏/没有指针点时）不能继续播音效、
    // 特效并返回 true —— 否则出现「没起动作、动作锁没锁住」却算放出去了的假出手
    if (!context.caster.isAttacking()) return false;
    // 释放音效（#1767）：跟着技能行走的一条路径（`skills.cast_audio`，空串 = 不播）。
    // 放在技能实现之后：动作已经起播，声音与画面同一拍；也保证「这次真的放出去了」
    // （前面所有校验都过了）才响 —— 与音效配置那些固定项「响在确认之后」同一口径。
    // 以前这里是 `skills/warrior.ts` 里写死的 `warrior_attack`（只有战士普攻响），
    // 现在由技能行决定，三个职业的普攻各配各的。
    if (config.castAudio) void SoundManager.playFile(config.castAudio);
    // 动作伴随特效（#1742）：**在技能实现之后**播 —— 实现里 `playSkillAttack` 已经把朝向
    // 定下来了（攻击面向目标 / 突进面向鼠标），8 方向偏移按「此刻面向哪」取；
    // 先播就只能拿到上一拍的朝向。特效永远贴施法者，突进也不再单播落点特效。
    EffectManager.play(config, context.caster.node, context.role, context.caster.facing, actionSpeed);
    // 目标伴随特效（#1752）：单体贴目标怪、区域 / 群体贴 `castContext.groundPoint`。
    // 放在动作特效之后：两条互不影响，但先贴自己再贴目标，目标那一条压在上面才看得见
    EffectManager.playTarget(config, castContext, actionSpeed);
    return true;
  }

  /** 技能是否处于冷却（表里只有服务端给来的就绪时刻，本地不写） */
  static inCooldown(skillId: SkillId): boolean {
    const readyAt = this.cooldowns.get(skillId);
    return readyAt !== undefined && Date.now() < readyAt;
  }

  /** 获取技能冷却剩余秒数（未冷却返回 0），供 UI 显示倒计时 */
  static getCooldownRemaining(skillId: SkillId): number {
    const readyAt = this.cooldowns.get(skillId);
    if (readyAt === undefined) return 0;
    return Math.max(0, (readyAt - Date.now()) / 1000);
  }

  /**
   * 服务端放行帧带回的权威冷却结束时刻写进冷却表（#1137 批次 2）
   *
   * `cooldownUntilMs` 是**服务端毫秒轴**的绝对时刻，换算本地轴要减去时钟偏差
   * （`ServerClock.skew` = 服务端此刻 − 本地此刻；未校准时偏差为 0，两端都是 epoch 毫秒，
   * 只差系统钟的几秒，冷却显示影响有限）。这是冷却显示的**主入口**：每次成功出手都走这里。
   * @param skillId 技能编号（settle-ok 帧的 castId 经 CombatChannel 对账回成 skillId）
   * @param cooldownUntilMs 服务端记的冷却结束时刻（<=0 / 无冷却时缺省，不写表）
   */
  static noteServerCooldown(skillId: SkillId, cooldownUntilMs?: number): void {
    if (!skills.has(skillId) || !(cooldownUntilMs && cooldownUntilMs > 0)) return;
    this.cooldowns.set(skillId, cooldownUntilMs - ServerClock.skew);
  }

  /**
   * roleUpdate 快照的冷却表整表对齐（#1137 批次 2）
   *
   * 表是**全量语义**：服务端只在仍有冷却时带（空表不带），不在表里的技能 =
   * 服务端判定已就绪 —— 本地残留的倒计时（重连前放的技能）要清掉，否则会
   * 「服务端早就转好了、本地还锁着」。进图 / 重连后靠这一帧拿到完整冷却状态。
   * @param cooldowns skillId → 剩余毫秒（帧不带 / 形状不对时整个跳过，不动本地表）
   */
  static applyServerCooldowns(cooldowns: Record<string, number> | undefined): void {
    if (!cooldowns || typeof cooldowns !== "object") return;
    const now = Date.now();
    for (const key of Array.from(this.cooldowns.keys())) {
      if (!(key in cooldowns)) this.cooldowns.delete(key);
    }
    for (const rawId of Object.keys(cooldowns)) {
      const skillId = rawId as SkillId;
      const remainMs = cooldowns[rawId];
      if (!skills.has(skillId) || !(remainMs > 0)) continue;
      this.cooldowns.set(skillId, now + remainMs);
    }
  }

  /**
   * 按服务端的权威剩余冷却对齐本地冷却表（#1133 引入；#1137 起语义 = 直接写服务端值）
   *
   * 冷却拒绝帧带权威的 `remainMs`：写回本地表，下一发就不会再撞。它与
   * `noteServerCooldown`（settle-ok）是冷却表仅有的两条写路径之外的一条——
   * 都来自服务端帧，本地依旧不自行起钟。
   * @param skillId 技能编号（settle 拒绝帧的 castId 经 CombatChannel 对账回成 skillId）
   * @param remainMs 服务端判的剩余冷却毫秒（<=0 不动）
   */
  static alignCooldown(skillId: SkillId, remainMs: number): void {
    if (!skills.has(skillId) || !(remainMs > 0)) return;
    this.cooldowns.set(skillId, Date.now() + Math.ceil(remainMs));
  }
}

// #1115 批次 6 破环：StorageManager 换快捷键时要触发技能释放，但不 import 本模块（否则
// SkillManager → StorageManager → SkillManager 成环）。
// #1917：注册不能放在模块顶层 —— SkillManager → StorageManager → configs/skill →
// skills/warrior → AutoBattle → SkillManager 是真循环（madge 实链），打包 chunk 求值顺序下
// 顶层执行时 StorageManager 可能尚未求值完（undefined），一行 TypeError 会炸掉整个 chunk 的
// 初始化 → 编辑器/预览里全部脚本类 missing。
// 注册点两处（都幂等）：`setContextProvider`（进图时，保证任何玩家操作之前就绪 —— #2129
// 修的就是「只靠 release 惰性注册 → 新设的键按下去是空调用」）+ `release`（兜底，理论上
// 已就绪，留着不增加成本）。
let shortcutHandlerRegistered = false;

/** 快捷键释放回调的惰性注册（首调幂等），`release` 入口调用 */
function ensureShortcutHandlerRegistered(): void {
  if (shortcutHandlerRegistered) return;
  shortcutHandlerRegistered = true;
  StorageManager.setShortcutReleaseHandler((skillId) => SkillManager.release(skillId));
}
