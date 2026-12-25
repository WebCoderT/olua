import { Animation, Node, Vec2, isValid } from "cc";
import { OutTransform, WornItem } from "../../../types/good";
import { ACTION, DIRECTION, SpeedRate } from "../../../types/animation";
import { SEX } from "../../../types/role";
import { getAnimationName, getDirectionIndex, isAttackAction, actionSpeedFactor } from "../../../configs/animation";
import { getEquipment, wornIdOf } from "../../../configs/items";
import { getFashion, getFashionOut } from "../../../configs/game-config";
import { defaultRoleSpeedRate, getRoleDefaultCloth } from "../../../configs/role";
import GameUiHelper from "../../helpers/GameUiHelper";
import AnimationHelper from "../../helpers/AnimationHelper";
import { placeAt, scaleTo } from "../../helpers/parts/view-bindings";

/**
 * 装配一套角色外观所需的最小数据（#383）
 *
 * 主角（entities/Role，字段齐全）与远端玩家（互见帧只给这几样）都满足它 —— 于是
 * 「时装 > 装备衣服 > 性别默认身体」的取源优先级、几何变换、衣服/武器层级只在
 * 这一份代码里，不存在「主角一套、别人一套」的漂移。
 */
export type RoleOutSource = {
  /** 性别：决定没穿衣服时用哪套默认身体（未知值回落男性，见 configs/role.getRoleDefaultCloth） */
  sex: SEX;
  /**
   * 已穿戴的衣服 / 武器（#816 起槽位存 `{ id, bound?, from? }`，null = 没穿）
   *
   * 外观只关心 id：这里收整个槽位对象，取 id 统一走 `wornIdOf`（它同时认老形状的裸字符串，
   * 远端玩家的互见帧就还是一种裸 id 形状的协议，见 OtherPlayerManager.toOutSource）。
   */
  equipments: { cloth: WornItem | null; weapon: WornItem | null };
  /** 时装 id（null = 没穿；只换外观不换数值） */
  fashionCloth: string | null;
  /** 动作速度倍率（决定每帧时长；远端玩家取默认值） */
  speedRate: SpeedRate;
};

/**
 * 角色外观（衣服 + 武器）
 * 负责两个外观节点的创建、动画加载与动作切换；换装后按新装备重新加载动画
 * 只有外观资源真的变了才重新装载动画，且复用节点上已有的动画组件（不再销毁重建）：
 * 引擎的 destroy 要到帧末才真正移除组件，同帧重新 addComponent 会让节点上短暂存在两个 Animation 互相抢帧
 * 攻击类动作动画完整播放完成时通过构造注入的回调通知宿主（宿主据此解除攻击锁）
 * 动画帧由 AnimationHelper 按目录缓存、进图前已由 PreloadManager 预加载，因此装载动画基本是同步完成的
 */
export default class RoleAppearance {
  /** 衣服节点 */
  private cloth: Node;
  /** 武器节点 */
  private weapon: Node;
  /** 衣服动画组件（无衣服时回退默认外观，因此加载后必有值） */
  private clothAnimate: Animation | null = null;
  /** 武器动画组件（未装备武器或该武器没有外观时为 null —— 只是少一个跟手的图层，与身体动作无关） */
  private weaponAnimate: Animation | null = null;
  /** 衣服当前装载的外观目录（换装后先比较，没变就不重复装载） */
  private clothSrc = "";
  /** 武器当前装载的外观目录（空串表示当前没有武器外观） */
  private weaponSrc = "";
  /** 攻击类动作播放完成回调（宿主用于解锁） */
  private onAttackFinished: () => void;
  /** 当前动作（动画播完回到最新动作用） */
  private action: ACTION = ACTION.STAND;
  /** 当前朝向 */
  private direction: DIRECTION = DIRECTION.DOWN;
  /** 角色动作基础倍率（片段按它烘焙；技能动作速度 #2389 换算成 AnimationState.speed 的倍率用） */
  private speedRate: SpeedRate = { ...defaultRoleSpeedRate };
  /**
   * 当前外观变换（play 里按方向应用缩放与位置用）
   * 衣服：未穿戴时是**该性别的默认外观**（见 configs/role.roleDefaultCloths），因此恒有值；
   * 武器：未装备或该武器没有外观时为 null（回落到不缩放、不偏移）
   * 装备与默认外观都满足 OutTransform，于是两条路走的是同一套变换代码
   */
  private clothTransform: OutTransform | null = null;
  private weaponTransform: OutTransform | null = null;
  /** 死亡标记：死亡动画播完停最后一帧，期间不再响应任何动作切换与播完续播，直到复活 */
  private dead = false;

  /**
   * #2174：cloth / weapon 节点由 BasicRole.prefab 烘好并传入（不再本类代码建），
   * 本类只持有引用、按装备数据加载动画帧。固定层级「衣服在下、武器在上」由 prefab 的节点顺序保证。
   */
  constructor(cloth: Node, weapon: Node, onAttackFinished: () => void) {
    this.onAttackFinished = onAttackFinished;
    this.cloth = cloth;
    this.weapon = weapon;
  }

  /** 更新外观（换装后调用）：按当前装备重新加载衣服与武器动画 */
  updateOutShow(source: RoleOutSource, action: ACTION, direction: DIRECTION) {
    this.action = action;
    this.direction = direction;
    this.speedRate = source.speedRate;
    this.reloadClothAnimation(source);
    this.reloadWeaponAnimation(source);
    this.play(action, direction);
  }

  /**
   * 播放指定动作与朝向的动画
   *
   * **衣服（身体）动作永远照播**，武器有外观才跟着切（#1710）。
   * 早先这里有一条「需要武器的动作在未装备武器时不切换」的守卫，`!weaponAnimate` 时直接
   * `return` —— 把衣服动画也一起跳过了，于是空手角色按普攻 / 状态技能**完全看不到动作**
   * （连动画的 FINISHED 都不来，`startAttack` 的兜底解锁要等满 5 秒，那 5 秒里再按技能被
   * `isAttacking()` 拦掉，体感是「技能卡住」）。武器本来就有 `?.`，缺它只是少一个跟手的图层。
   */
  play(action: ACTION, direction: DIRECTION, actionSpeed = 0) {
    // 死亡期间动作切换全部冻结：死亡动画播完后一直停最后一帧，直到复活
    if (this.dead) return;
    this.action = action;
    this.direction = direction;
    // 外观缩放与按方向的位置：朝向变化时也要更新，因此放在 play（换装后的 updateOutShow 最终也会走到这里）
    // 衣服与武器同一套摆法（#541：外观只认数据 —— 工作台/服务端的 8 向绝对位置，武器没有独立的算法路径）
    this.applyOutTransform(this.cloth, this.clothTransform);
    this.applyOutTransform(this.weapon, this.weaponTransform);
    const animationName = getAnimationName(action, direction);
    // 攻击类动作硬切重播：动作整段只有 0.25s（attack_near / attack_far = 4 轮/秒），
    // 0.2s 的 crossFade 会把动作大半淡掉；且引擎 CrossFade 对仍在 managedStates 里的同名状态
    // 不会再 play()（时间不归零）—— 自动战斗多个技能共用 attack_near 时看起来像只播了一个动作、
    // 动作锁没生效。直接 play()（0 时长切换）保证每次出手都从第 0 帧完整重播这一段动作。
    if (isAttackAction(action)) {
      this.clothAnimate?.play(animationName);
      this.weaponAnimate?.play(animationName);
      // 技能按等级的动作速度（#2389）：不改烘焙片段，只改这段动作状态在本次播放的倍率；
      // 0 = 继承角色基础倍率 → factor = 1（与旧行为一致）
      this.applyActionSpeed(animationName, actionSpeedFactor(actionSpeed, this.speedRate[action]));
      return;
    }
    this.clothAnimate?.crossFade(animationName, 0.2);
    this.weaponAnimate?.crossFade(animationName, 0.2);
  }

  /**
   * 设置某个动作状态（衣服 + 武器两层）的播放倍率（#2389）
   *
   * 片段按角色基础 `speedRate` 烘焙（sample = 帧数 × 基础倍率），同一动作要按技能配置播不同
   * 快慢只能在播放时改 `AnimationState.speed`（倍率 = 技能速度 / 基础倍率）—— 两层必须一起设，
   * 否则武器与身体错拍。每次攻击播放都会重设，状态名按动作 + 方向区分，不会串到待机 / 走 / 跑。
   */
  private applyActionSpeed(animationName: string, factor: number) {
    for (const animate of [this.clothAnimate, this.weaponAnimate]) {
      const state = animate?.getState(animationName);
      if (state) state.speed = factor;
    }
  }

  /**
   * 播放死亡动画（由宿主在角色血量归零时调用，见 RoleDisplay.die）
   * 按当前朝向播放死亡动作，播完停最后一帧（Normal 模式播完保持末帧，播完续播被 dead 标记拦住）
   */
  die(direction: DIRECTION) {
    this.action = ACTION.DIE;
    this.direction = direction;
    this.dead = true;
    this.applyOutTransform(this.cloth, this.clothTransform);
    this.applyOutTransform(this.weapon, this.weaponTransform);
    const animationName = getAnimationName(ACTION.DIE, direction);
    this.clothAnimate?.crossFade(animationName, 0.1);
    this.weaponAnimate?.crossFade(animationName, 0.1);
  }

  /** 复活（由宿主在回血/传送完成后调用）：解除死亡状态并回到待机 */
  revive() {
    this.dead = false;
    this.play(ACTION.STAND, this.direction);
  }

  /**
   * 播放一次性受击动作（由宿主在玩家被普攻命中时调用，见 RoleDisplay.playInjured）
   *
   * **不改变** this.action / this.direction：受击动画播完由 loadAnimation 注册的 FINISHED 续播
   * 自动把画面带回到当前动作（受击 clip 不含 "attack"，不会触发攻击锁回调），
   * 宿主的动作状态机全程无感 —— 走路/待机不被打断，施法/死亡由宿主的守卫拦在外面进不来；
   * 已在受击动画中时不重启（连环挨打不至于抖成筛子）；外观没有受击帧（缺段）时静默跳过
   */
  playInjured(direction: DIRECTION) {
    if (this.dead) return;
    const animationName = getAnimationName(ACTION.INJURED, direction);
    if (!this.clothAnimate) return;
    const state = this.clothAnimate.getState(animationName);
    if (!state) return;
    if (state.isPlaying) return;
    this.clothAnimate.crossFade(animationName, 0.1);
    this.weaponAnimate?.crossFade(animationName, 0.1);
  }

  /**
   * 播放远端玩家的一次性动作（#693 互见动作：别人的攻击 / 技能动画）
   *
   * 与 playInjured 同款模式：crossFade 到目标动画但**不改** this.action / this.direction ——
   * 动画播完由 loadAnimation 注册的 FINISHED 续播自动把画面带回走 / 站（attack 命名的动画
   * 会触发 onAttackFinished，远端视图的回调是空实现，无副作用）。
   * 与 playInjured 的差别：**不跳过正在播的同名动画** —— 出手者是按攻击间隔出手的，
   * 上一段还没播完就来了下一次出手，重启动画才是对的（playInjured 的「连环挨打不重启」
   * 是防抖口径，这里恰恰相反）。外观缺这段动画（缺段）时静默跳过 —— 武器有没有外观不影响这个判断。
   */
  playRemoteAction(action: ACTION, direction: DIRECTION, actionSpeed = 0) {
    if (this.dead) return;
    const animationName = getAnimationName(action, direction);
    if (!this.clothAnimate || !this.clothAnimate.getState(animationName)) return;
    // 攻击动作同样硬切重播：crossFade 对「正在播的同名状态」不会重新 play()（时间不归零），
    // 上一段还没播完就来的下一次出手会看起来没有重新起手（与 RoleAppearance.play 同一口径）
    if (isAttackAction(action)) {
      this.clothAnimate.play(animationName);
      this.weaponAnimate?.play(animationName);
      // 远端观看也按同一份技能配置 + 技能等级取动作速度（#2389；缺等级 = 继承角色基础倍率）
      this.applyActionSpeed(animationName, actionSpeedFactor(actionSpeed, this.speedRate[action]));
      return;
    }
    this.clothAnimate.crossFade(animationName, 0.1);
    this.weaponAnimate?.crossFade(animationName, 0.1);
  }

  /** 重新加载衣服动画：无衣服时按性别回退默认外观，保证角色始终有身体 */
  private reloadClothAnimation(source: RoleOutSource) {
    const cloth = getEquipment(wornIdOf(source.equipments.cloth));
    // 未穿衣服时按性别取默认身体（男 role/boy、女 role/girl），外观变换与穿衣服同口径
    const fallback = getRoleDefaultCloth(source.sex);
    // 取源：时装 > 装备衣服 > 默认身体（#377）。穿时装时连几何一起切成默认身体那套 ——
    // 时装图自带武器与全身，不能继承原装备衣服的缩放/偏移，否则整个角色会被挪位。
    const fashion = getFashion(source.fashionCloth);
    const fashionOut = getFashionOut(source.fashionCloth);
    const src = fashionOut || cloth?.out || fallback.out;
    // 工作台调过（outPositions 有值）就按那套几何；没调过继续按性别默认身体摆，
    // 这样男 / 女角色穿同一件时装仍各自贴地。
    this.clothTransform = fashionOut && fashion?.outPositions ? fashion : (fashionOut ? fallback : (cloth ?? fallback));
    if (src === this.clothSrc) return;
    this.clothSrc = src;
    this.clothAnimate = this.loadAnimation(this.cloth, src, source);
  }

  /**
   * 重新加载武器动画：未装备武器 / 该武器没有外观 / **穿着时装**时整节点隐藏。
   *
   * 时装图自带武器（内观与外观都是全身图），此时再叠原武器会看到两把武器；
   * 所以穿时装期间 `weaponSrc` 记空串，脱下后与缓存不等会重新装载原武器。
   */
  private reloadWeaponAnimation(source: RoleOutSource) {
    const weapon = getEquipment(wornIdOf(source.equipments.weapon));
    const src = source.fashionCloth ? "" : (weapon?.out ?? "");
    this.weaponTransform = source.fashionCloth ? null : weapon;
    if (src === this.weaponSrc) {
      if (!src) this.weapon.active = false;
      return;
    }
    this.weaponSrc = src;
    // 有武器外观时显隐由 loadAnimation 管（外观帧没加载完先藏，见 loadAnimation）；
    // 这里只在「没有武器外观」时强制隐藏：Sprite 会保留上一把武器的最后一帧，不隐藏就会看到残留的旧武器
    this.weaponAnimate = src ? this.loadAnimation(this.weapon, src, source) : null;
    if (!src) this.weapon.active = false;
  }

  /**
   * 应用外观变换（outScale / outPositions）
   * 位置数组按 configs/animation 的 directions 顺序取当前朝向的下标；
   * 数组缺该项时回落第一项，变换缺省（null）时回落到不缩放、不偏移
   *
   * 衣服与武器共用这一份（#541）：外观几何只认数据、不认算法 ——
   * 管理端工作台调好、服务端 `game-config/equip-align` 每次进图下发的 8 向绝对位置
   * 就是唯一真相（离线兜底是出厂配置里烧进去的同一份坐标）。
   * 原先「按身体帧内容 bbox 自动贴握持点」的算法（#505）已整体删除：
   * 它现场算出来的位置与工作台/服务端数据对不上。没有数据行且出厂配置全 0 的武器
   * 会落在角色原点 —— 那是「未对齐」的诚实表现，去工作台调它，不要在客户端加算法兜底。
   */
  private applyOutTransform(node: Node, transform: OutTransform | null) {
    const scale = transform?.outScale ?? 1;
    const positions = transform?.outPositions;
    const offset = positions?.[getDirectionIndex(this.direction)] ?? positions?.[0] ?? Vec2.ZERO;
    scaleTo(node, scale, scale, 1);
    placeAt(node, offset.x, offset.y, 0);
  }

  /**
   * 装载一个外观节点的动画（重复调用时先清掉上一次注册的完成监听，避免重复回调）
   *
   * **加载期先藏节点**：外观未预加载时片段是异步装的（PreloadManager 只覆盖进图常驻外观，
   * 换上的新装备外观多半没预热），装载完成前节点上还挂着**旧外观的片段**继续播；
   * 而 applyOutTransform 会按新装备的 8 向偏移同步摆位 —— 旧帧被摆到新位置上就是换装瞬间
   * 的错位。所以片段没就绪先把节点藏掉（显示为空），异步装载完成且外观没有再变过才显示：
   * 加载期的画面是「空白」，而不是「错位」。
   */
  private loadAnimation(node: Node, src: string, source: RoleOutSource) {
    const ready = AnimationHelper.clipsReady(src, "role", source.speedRate);
    if (!ready) node.active = false;
    // 装载作废判断：装载期间又换了外观（clothSrc/weaponSrc 已不是这次装载的 src）
    const stale = () => (node === this.weapon ? this.weaponSrc : this.clothSrc) !== src;
    const animate = GameUiHelper.useRoleAnimation(
      getAnimationName(this.action, this.direction),
      node,
      src,
      source.speedRate,
      () => {
        // 装载完成才显示（作废的装载在 isStale 里已被丢弃，这层是双保险）
        if (!stale() && isValid(node, true)) node.active = true;
      },
      stale,
    );
    animate.targetOff(this);
    animate.on(
      Animation.EventType.FINISHED,
      (_, { name }: { name: string }) => {
        // 死亡动画播完停最后一帧：不解除攻击锁、也不续播当前动作
        if (this.dead) return;
        if (name.includes("attack")) this.onAttackFinished();
        /** 播放完成后更换当前最新动画 */
        animate.play(getAnimationName(this.action, this.direction));
      },
      this,
    );
    return animate;
  }
}
