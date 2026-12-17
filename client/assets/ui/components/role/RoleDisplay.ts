import { _decorator, CircleCollider2D, Component, isValid, Label, Node, ProgressBar, RigidBody2D, Size, Vec2, Vec3 } from "cc";
import StorageManager from "../../core/StorageManager";
import { Role } from "../../../entities/Role";
import { ACTION, DIRECTION } from "../../../types/animation";
import { actionFinishTimeoutMarginSeconds } from "../../../configs/animation";
import { PHYSICS_PTM_RATIO, roleBody, roleRigid } from "../../../configs/role";
import { SkillContextInput } from "../../../types/skill";
import { autoBattle } from "../../../configs/autoBattle";
import LayerManager from "../../core/LayerManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import { getDirectionByVector } from "../../utils/battle/BattleMath";
import { getSoulLevel } from "../../../configs/game-config";
import { resolveBlockedVelocity } from "../../utils/physics/MoveBlocking";

const { ccclass, property } = _decorator;

/** 战魂外显样式（#1861 内联，原 hud.roleShow 的 soul 段；角色锚点 (0.5,0)、内容 40×70，(26,62) 约为右上角肩侧） */
const SOUL_SHOW = { position: new Vec2(26, 62), size: new Size(72, 72), scale: 0.1 };

import MonsterManager from "../../core/MonsterManager";
import OtherPlayerManager from "../../core/OtherPlayerManager";
import RoleUIManager from "../../core/RoleUIManager";
import { isSelectableTargetAlive } from "../../core/target-validity";
import RoleAppearance from "./RoleAppearance";
import RoleKeyboardInput from "../input/RoleKeyboardInput";
import RolePointerInput from "../input/RolePointerInput";

/**
 * 服务端位置修正的瞬移阈值（像素，#811）
 *
 * issue 定的 64px：小于它的偏差是「4Hz 上报的相位差」量级（玩家看不出来），静默插值；
 * 大于等于它的偏差玩家一定看得出，索性瞬移 + 飘一句说明。
 */
const SERVER_CORRECTION_SNAP = 64;

/**
 * 插值每帧逼近的比例（#811）
 *
 * 1/3 约 6 帧走完（60fps 下 100ms）：再快就是瞬移、再慢会让玩家觉得「脚下打滑」。
 * 与帧率无关的写法（按 dt 积分）收益不大 —— 这里只在收到 `posCorrect` 后短暂生效。
 */
const SERVER_CORRECTION_RATIO = 0.34;

/**
 * 角色展示组件（自身即主角节点）
 * 负责主角节点的构建与状态机（动作/朝向）、位移、攻击锁与技能上下文组装
 * 具体职责由协作组件承担：外观动画 → RoleAppearance，键盘操控 → RoleKeyboardInput，
 * 鼠标操控 → RolePointerInput
 * 怪物查询与结算统一走 MonsterManager
 * 攻击/技能锁（attacking）：动作动画从播放到完整播完期间锁定移动，且不接受新的攻击/技能（按下无反应）
 * 怪物推不动角色、角色也推不动怪物（怪物的碰撞盒是传感器，见 addMonsterCollider），
 * 角色不会穿过怪物这一条由位移前的阻挡预测保证：撞上只取消这一步，不把怪物挤开（见 MoveBlocking）
 */
@ccclass("RoleDisplay")
export default class RoleDisplay extends Component {
  /** 外观（衣服/武器节点与动画） */
  private appearance: RoleAppearance;
  /** 键盘操控输入（init 时创建） */
  private keyboardInput: RoleKeyboardInput | null = null;
  /** 鼠标操控输入（init 时创建：左键按下走路、右键按下跑动、抬起即停） */
  private pointerInput: RolePointerInput | null = null;
  /** 当前朝向 */
  private direction: DIRECTION = DIRECTION.DOWN;
  /** 当前动作 */
  private action: ACTION = ACTION.STAND;
  /** 攻击目标 */
  private target: Node | null = null;
  /** 自动移动方向（自动战斗写入；键盘输入优先，键盘无输入时生效） */
  private autoMove: Vec2 | null = null;
  /** 自动移动是否使用跑步速度 */
  private autoRun = false;
  /**
   * 待走完的服务端位置修正（#811；null = 没有待插值的修正）
   *
   * 只承载「差得不多」的那种修正（< `SERVER_CORRECTION_SNAP`）：每帧向目标逼近一点，
   * 玩家看到的是「被轻轻推了一下」；差得多的直接瞬移（见 `applyServerCorrection`）。
   */
  private serverCorrectionTarget: Vec3 | null = null;

  /** 当前角色数据 */
  private role: Role;
  /** 外观子件引用（#2174）：全烘在 BasicRole.prefab，组件 @property 直接绑，运行时不建节点 */
  @property({ type: Node }) public nameLabel: Node | null = null;
  /**
   * 头顶栏容器（#2178 兼容两种 prefab 结构）：
   * - 老结构：`role_head` FlexCol 容器，子件在容器里；
   * - 新结构（用户手改 BasicRole.prefab）：容器已删，军衔/血条槽/血量文字/称号全平铺在根节点。
   * 为 null 时走 headHost() 回落到根节点，运行时只按名字填数据，不新建/移动任何 UI 节点。
   */
  @property({ type: Node }) public head: Node | null = null;
  @property({ type: Node }) public clothNode: Node | null = null;
  @property({ type: Node }) public weaponNode: Node | null = null;
  /** 战魂外显节点（右上角循环播放当前等级战魂动画，见 updateSoulShow；未勾选外显时为 null） */
  private soulShowNode: Node | null = null;
  /** 攻击/技能锁：动作动画播放完成前为 true */
  private attacking = false;
  /** 攻击锁期间待执行的完成回调（动画完整播放后调用） */
  private attackComplete: (() => void) | null = null;
  /** 兜底解锁定时器（FINISHED 事件未触发时按动作时长解锁） */
  private attackTimeout: ReturnType<typeof setTimeout> | null = null;
  /** 死亡标记：死亡动画播完停最后一帧，期间锁全部操控与动作切换，直到复活（见 die / revive） */
  private dead = false;
  /**
   * 被控制标记（#826 第三批：眩晕 / 麻痹 / 定身）
   *
   * 由组合根每帧按 `StatusManager.isMoveLocked()` 同步 —— 状态的真实来源是服务端下发的
   * `statuses` 快照，本组件只负责「锁住手感」。**权限不在这一层**：眩晕期间上报的 `pos` 帧
   * 会被服务端整帧丢弃，所以这里漏判也只是本地多走两步，解除时会被硬拉回
   */
  private controlLocked = false;

  /**
   * 绑定角色数据并初始化（#2174 从 constructor 改为显式 bind：Component 由 prefab 实例化，
   * 不能自定义构造参数；节点/刚体/碰撞/外观几何全烘在 BasicRole.prefab，这里只接数据与逻辑）
   */
  /**
   * 头顶栏宿主节点（#2178）：优先用 `role_head` 容器（老 prefab），容器引用为空时回落根节点
   * （新 prefab 子件平铺）。纯逻辑适配 —— 不改任何节点的位置/尺寸/结构，UI 一律以 prefab 为准。
   */
  headHost(): Node {
    return this.head && isValid(this.head) ? this.head : this.node;
  }

  bind(role: Role) {
    this.role = role;
    // head 允许为 null（#2178 新 prefab 把子件平铺到根节点，容器引用自然为空；headHost() 回落到根节点）
    if (!this.clothNode || !this.weaponNode || !this.nameLabel) {
      throw new Error("[RoleDisplay] BasicRole.prefab 子件引用没绑齐（nameLabel/clothNode/weaponNode）");
    }
    const nameLabel = this.nameLabel.getComponent(Label);
    if (nameLabel) nameLabel.string = this.role.name;
    this.buildHead();
    this.addRigid();
    // 外观图层节点来自 prefab，RoleAppearance 只填装备数据 + 播动画（不再建节点）
    this.appearance = new RoleAppearance(this.clothNode, this.weaponNode, () => this.onAttackFinished());
    this.updateOutShow(this.role);
    this.keyboardInput = new RoleKeyboardInput(this.node, () => this.refreshMotion());
    this.pointerInput = new RolePointerInput(this.node, () => this.refreshMotion());
  }

  /**
   * 填头顶栏（#2174）：容器/军衔/血量文字全在 BasicRole.prefab，这里只写 string + 插血条。
   * 血条保持运行时绘制（Graphics / ProgressBar / VectorBarBridge 是数据驱动，不进 prefab），
   * 插到 prefab 的 `hp_bar_slot` 占位处，再摘掉占位 —— 保持 Top→Bottom 的 rank/hp/hpText 顺序。
   */
  private buildHead(): void {
    const head = this.headHost();
    const rank = head.getChildByName("role_rank")?.getComponent(Label);
    if (rank) rank.string = GameUiHelper.getRankHeadText(this.role.rank);
    const hpText = head.getChildByName("role_hp_text")?.getComponent(Label);
    if (hpText) hpText.string = `${this.role.hp} / ${this.role.maxHp}`;
    // 血条：运行时绘制的数据节点，挂到 prefab 摆好的 hp_bar_slot 下（位置完全继承用户摆位，
    // 代码不 setPosition / 不 setContentSize / 不删占位节点 —— UI 一律以 prefab 为准，#2178）
    const slot = head.getChildByName("hp_bar_slot");
    const hpBar = GameUiHelper.createHpBar("role_hp_bar", this.role.maxHp > 0 ? this.role.hp / this.role.maxHp : 0, new Vec2(), new Size(80, 4));
    (slot ?? head).addChild(hpBar);
    // 内容变更后强制重排（#2175）：有 Layout 的容器需要 updateLayout；平铺结构无 Layout 时是 no-op
    GameUiHelper.reflowHead(head);
  }

  /**
   * 物理组件（#2174）：刚体/碰撞圆是运行时的**逻辑配置**（权威值在 configs/role），
   * 不烘进 prefab —— 这里 addComponent，值仍从 roleBody / roleRigid 读，不写字面量。
   */
  private addRigid(): void {
    if (this.node.getComponent(RigidBody2D)) return; // 幂等：远端禁用 display 时可能已由别处加过
    const rigidBody = this.node.addComponent(RigidBody2D);
    rigidBody.gravityScale = roleRigid.gravityScale;
    rigidBody.fixedRotation = roleRigid.fixedRotation;
    const collider = this.node.addComponent(CircleCollider2D);
    collider.radius = roleBody.colliderRadius;
    collider.offset = roleBody.colliderOffset;
    GameUiHelper.showColliderRange(this.node, this.role.name, "role");
  }

  //#region 动作与朝向状态机

  /** 操控状态变化（键盘按键/鼠标按下）：死亡/攻击/技能锁/控制期间只记录状态，不改变动作与朝向（解锁后恢复移动） */
  private refreshMotion() {
    if (this.dead || this.attacking || this.controlLocked) return;
    this.updateAction();
    this.updateDirection();
  }

  /**
   * 同步「被控制」状态（组合根每帧调；值没变直接返回）
   *
   * 锁上时立刻切回待机：不切的话动画还停在跑步帧，人物却寸步不移 —— 看起来像卡住了。
   * 解除时走 `refreshMotion()`，按当前按键状态恢复走/跑（玩家可能一直按着方向键）。
   */
  setControlLocked(locked: boolean) {
    if (this.controlLocked === locked) return;
    this.controlLocked = locked;
    if (locked) {
      this.action = ACTION.STAND;
      this.updateAnimationPlay();
    }
    this.refreshMotion();
  }

  /** 朝向更改（按当前移动意图取八方向；无输入时保持原朝向） */
  private updateDirection() {
    const intent = this.getMoveIntent();
    if (intent) this.direction = getDirectionByVector(intent.vector);
    // 动作/朝向统一在此处落地为动画播放（调用方总是成对调用 updateAction + updateDirection）
    this.updateAnimationPlay();
  }

  /** 动作更改（只计算动作，动画播放由 updateDirection 统一触发） */
  private updateAction() {
    const intent = this.getMoveIntent();
    if (!intent) {
      this.action = ACTION.STAND;
      return;
    }
    this.action = intent.run ? ACTION.RUN : ACTION.WALK;
  }

  /**
   * 玩家操控的移动意图：键盘优先（按下即接管），其次摇杆（左下角常驻，触屏的主输入手段），
   * 最后鼠标按住的八方向（方向随指针移动实时更新）；都没有输入返回 null。
   * 优先级是固定的链条，桌面端鼠标与摇杆不会同时被按住（同一个指针），所以互不干扰。
   * 走跑速度不在这里取（见 updateWorldPosition），这里只回答「往哪走、是否跑」
   */
  private getMoveIntent(): { vector: Vec2; run: boolean } | null {
    const keyboard = this.keyboardInput;
    if (keyboard?.isMoving) return { vector: keyboard.moveDirection, run: keyboard.isSprinting };
    const pointer = this.pointerInput;
    if (pointer?.isMoving) return { vector: pointer.moveDirection, run: pointer.isRunning };
    return null;
  }

  /**
   * 更改播放的动作
   * 节点已销毁（切场景收尾）、外观尚未建好（构造未完成）时直接跳过：
   * 该状态下再去操作动画组件只会报错，且动画已无意义
   */
  private updateAnimationPlay() {
    if (!isValid(this.node) || !this.appearance || this.dead) return;
    this.appearance.play(this.action, this.direction);
  }

  //#endregion

  //#region 位置更新

  /**
   * 每帧驱动：选中目标已死亡/移除/离开可视范围则取消选中，并更新角色位移
   *
   * #2174：方法名从 update 改为 tick —— Component 的 update 会被 Cocos 自动每帧调用，
   * 而主角的帧驱动由 Game.lateUpdate 统一按固定顺序调（相机/自动战斗/状态/etc.），
   * 保留 update 会被双驱动（一帧走两次位移 + 状态错乱）。改名后只由 Game 显式 tick。
   */
  tick() {
    // 选中只由三种方式结束：ESC、目标死亡/移除、目标走出相机视野。
    // 点击地面移动不再清选中（左右键都不清）——移动本身不改变"当前盯着谁"。
    if (this.target && (this.isTargetGone(this.target) || !LayerManager.isWorldPointVisible(this.target.getWorldPosition()))) {
      this.setTarget(null);
    }
    // 步进推进（鼠标点一下走一步，见 RolePointerInput.tick）
    this.pointerInput?.tick();
    this.updateWorldPosition();
  }

  /**
   * 选中目标是否已失效（死亡/移除）
   * 判据与怪物信息面板、选中光圈、自动战斗共用一处（`ui/core/target-validity`）：
   * 怪物看血量、远端玩家看互见视图存活（#2131）—— 这里曾经只认 `getMonsterData`，
   * 玩家节点恒「没有怪物数据」，于是点中人选中一帧就被清掉（右键点人没反应就是这么来的）。
   * 也不能只看 isValid(节点)：引擎的 isValid 默认只检查 Destroyed、不检查「已标记待销毁」(ToDestroy)，
   * 怪物死亡当帧节点仍然算「有效」，只看节点会让选中状态多残留一帧，进而让光圈比面板晚一帧销毁
   * （那一帧的空档正是「怪物死亡后光圈残留」的成因，见 core/RoleUIManager.selectMonster）
   */
  private isTargetGone(target: Node): boolean {
    return !isSelectableTargetAlive(target);
  }

  /** 每帧根据按键状态更新角色位移 */
  updateWorldPosition() {
    // 服务端在纠偏（#811）：插值期间不接管移动，免得刚体速度与插值互相拉扯
    if (this.advanceServerCorrection()) return;
    const rigidBody = this.node.getComponent(RigidBody2D);
    // 死亡期间原地躺尸：速度清零，不接受任何位移
    if (this.dead) {
      rigidBody.linearVelocity = Vec2.ZERO;
      return;
    }
    // 攻击/技能锁期间不可移动，立刻停住
    if (this.attacking) {
      rigidBody.linearVelocity = Vec2.ZERO;
      return;
    }
    // 被控制（眩晕 / 麻痹 / 定身）期间不可移动，立刻停住（#826 第三批）
    if (this.controlLocked) {
      rigidBody.linearVelocity = Vec2.ZERO;
      return;
    }
    // 非移动动作（待机/攻击等）立刻把速度设为 0，实现"松手即停"
    if (this.action !== ACTION.WALK && this.action !== ACTION.RUN) {
      rigidBody.linearVelocity = Vec2.ZERO;
      return;
    }
    // 玩家操控优先（键盘 > 鼠标按下，随时接管），没有玩家输入时才走自动战斗写入的自动移动方向
    const intent = this.getMoveIntent();
    // 走 / 跑两档速度是**像素/秒**（运营可配，#1564），刚体要的是物理单位（米/秒）
    let speedPx: number;
    let moveVector: Vec2;
    if (intent) {
      speedPx = intent.run ? autoBattle.runSpeed : autoBattle.walkSpeed;
      moveVector = intent.vector;
    } else if (this.autoMove && this.autoMove.lengthSqr() > 0) {
      speedPx = this.autoRun ? autoBattle.runSpeed : autoBattle.walkSpeed;
      moveVector = this.autoMove;
    } else {
      // 直接赋值速度清零，解决漂移
      rigidBody.linearVelocity = Vec2.ZERO;
      return;
    }
    // 位移前先做阻挡预测：撞上怪物只取消这一步（怪物不会因此被推动，角色也不会被怪物挤开）。
    // 传的是物理单位（÷ PTM，与 #1564 之前传 2 / 4 完全一致）：MoveBlocking 内部把速度
    // 乘 deltaTime 当像素用，两边口径本来就不一致，改它会让「贴怪停步」的位置整体前移 —— 不在本次范围
    const velocity = new Vec2(
      (moveVector.x * speedPx) / PHYSICS_PTM_RATIO,
      (moveVector.y * speedPx) / PHYSICS_PTM_RATIO,
    );
    rigidBody.linearVelocity = resolveBlockedVelocity(this.node, velocity, MonsterManager.getBlockingRects());
    LayerManager.move(this.node.getWorldPosition());
  }

  /** 设置角色世界坐标（如传送到复活点） */
  setWorldPositionByTransfer(worldPosition: Vec3) {
    this.node.setWorldPosition(worldPosition);
    LayerManager.move(this.node.getWorldPosition());
  }

  /**
   * 到步吸附（#1334）：把角色精确钉在当前步的格心上
   *
   * 调用时机是「距路点 ≤ 一帧步长」—— 位移量最大 4px，肉眼无感，但格与格之间
   * 不会因刚体速度的余量越走越歪。必须同步清刚体速度：不清的话这一帧的
   * 残余速度会把人往老方向再带一段，吸附就白做了。
   */
  snapToWorldPosition(x: number, y: number): void {
    if (!isValid(this.node)) return;
    this.stopRigidBody();
    this.setWorldPositionByTransfer(new Vec3(x, y, this.node.getWorldPosition().z));
  }

  /**
   * 服务端位置修正（#811 `posCorrect` 帧的落点）
   *
   * 分两档（issue 的口径）：
   * - 差 < `SERVER_CORRECTION_SNAP`（64px）：**静默插值** —— 记下目标点，`update` 每帧逼近
   *   一点。这种偏差玩家自己看不出来（4Hz 上报的相位差就是这个量级），弹一下反而像卡了；
   * - 差 ≥ 64px：**瞬移** + 由调用方飘一次「网络波动」（这一档玩家一定看得出来，
   *   不说一句他只会以为游戏坏了）。
   *
   * 两档都**同步刚体**：`setWorldPosition` 只改节点变换，刚体里还留着上一帧的速度，
   * 不归零的话下一次物理步进会把人往老方向再带一段（表现为「修正完又飘回去半格」）。
   */
  applyServerCorrection(x: number, y: number): void {
    if (!isValid(this.node)) return;
    const current = this.node.getWorldPosition();
    const distance = Math.hypot(x - current.x, y - current.y);
    if (distance < SERVER_CORRECTION_SNAP) {
      this.serverCorrectionTarget = new Vec3(x, y, current.z);
      return;
    }
    this.serverCorrectionTarget = null;
    this.stopRigidBody();
    this.setWorldPositionByTransfer(new Vec3(x, y, current.z));
  }

  /** 当前有没有待走完的修正（组合根据此决定要不要拦一帧输入） */
  get hasServerCorrection(): boolean {
    return this.serverCorrectionTarget !== null;
  }

  /** 把刚体速度清零（瞬移 / 死亡 / 修正时都要，否则物理步进会把人带走一段） */
  private stopRigidBody(): void {
    const rigidBody = this.node.getComponent(RigidBody2D);
    if (rigidBody) rigidBody.linearVelocity = Vec2.ZERO;
  }

  /**
   * 推进一次插值（`update` 每帧调）
   *
   * @returns true = 本帧还在修正中，正常移动逻辑应当跳过（不然刚体速度会跟插值打架）
   */
  private advanceServerCorrection(): boolean {
    const target = this.serverCorrectionTarget;
    if (!target) return false;
    const current = this.node.getWorldPosition();
    const dx = target.x - current.x;
    const dy = target.y - current.y;
    if (Math.hypot(dx, dy) <= 1) {
      this.serverCorrectionTarget = null;
      return false;
    }
    this.stopRigidBody();
    this.node.setWorldPosition(current.x + dx * SERVER_CORRECTION_RATIO, current.y + dy * SERVER_CORRECTION_RATIO, current.z);
    LayerManager.move(this.node.getWorldPosition());
    return true;
  }

  //#endregion

  //#region 外观更新

  /**
   * 头顶信息栏血量与军衔实时刷新（由 RoleUIManager.updateRoleData 统一触发，与血球/经验条同一时机）
   * 血量变更的全部来源（怪物普攻/药品/升级补满/复活）最终都会走 updateUi，覆盖即可做到实时；
   * 军衔红字（军衔的唯一外显）也在这里刷 —— 晋升走 StorageManager.upgradeRank → updateUi → 本方法
   */
  updateHead(role: Role) {
    if (!isValid(this.node)) return;
    const head = this.headHost();
    // 按名字取件：宿主下除了军衔红字/血量文字/称号，还会插进称号名牌，下标不稳定。
    // 血条 #2178 起挂在 hp_bar_slot 下（getChildByName 不递归），先从 slot 取、再兼容直接子节点。
    const hpBar = (head.getChildByName("hp_bar_slot")?.getChildByName("role_hp_bar") ?? head.getChildByName("role_hp_bar"))?.getComponent(ProgressBar);
    if (hpBar) hpBar.progress = role.maxHp > 0 ? Math.max(0, Math.min(1, role.hp / role.maxHp)) : 0;
    const hpText = head.getChildByName("role_hp_text")?.getComponent(Label);
    if (hpText) hpText.string = `${Math.max(0, Math.floor(role.hp))} / ${role.maxHp}`;
    const rankText = head.getChildByName("role_rank")?.getComponent(Label);
    if (rankText) rankText.string = GameUiHelper.getRankHeadText(role.rank);
  }

  /** 更改外观 */
  updateOutShow(role: Role) {
    this.role = role;
    // 衣服与武器外观（节点已销毁/外观未就绪时跳过，同 updateAnimationPlay）
    if (!isValid(this.node) || !this.appearance) return;
    this.appearance.updateOutShow(role, this.action, this.direction);
  }

  /**
   * 战魂外显（由元神总览佩戴后、升级后、以及进图时调用）
   * 按角色数据 role.soulWorn 重建右上角的战魂动画节点（#1406 双槽位：外显读**佩戴槽**，
   * 不再读旧的 soulShow 勾选 —— 佩戴槽归服务端 `growth-wear` 接口，0 = 不佩戴隐藏灵体）：
   * 佩戴且该档在配置表里时挂载，否则摘除；挂载的节点随主角移动（作为子节点跟随）
   * 注意：StorageManager 每次读取都是新 JSON.parse 出来的对象（见 getRoles），this.role 只是进图时的快照，
   *   弹窗改的是另一份实例并落盘，故这里必须用前重读最新数据，否则佩戴后要重进游戏才生效
   */
  updateSoulShow() {
    if (!isValid(this.node)) return;
    const role = StorageManager.findOnlineRole() ?? this.role;
    const worn = !!role.soulWorn;
    const config = worn ? getSoulLevel(role.soulWorn) : null;

    // #2179：优先复用 BasicRole.prefab 里摆好的 soul_show 节点 —— 位置/尺寸/缩放/锚点
    // 全是用户在编辑器里调好的 UI，代码只切 active 显隐 + 更新动画帧数据，一个 UI 属性都不碰。
    const prefabNode = this.node.getChildByName("soul_show");
    if (prefabNode) {
      prefabNode.active = !!config;
      if (config) GameUiHelper.applySoulShow(prefabNode, config);
      this.soulShowNode = prefabNode;
      return;
    }

    // 回退：老 prefab 没有摆好的 soul_show 节点时，维持原动态挂载（新 prefab 不会走到这）
    if (this.soulShowNode && isValid(this.soulShowNode)) this.soulShowNode.destroy();
    this.soulShowNode = null;
    if (!config) return;
    const node = GameUiHelper.createSoulAnimation(config, SOUL_SHOW.size);
    node.name = "soul_show";
    node.setScale(SOUL_SHOW.scale, SOUL_SHOW.scale);
    node.setPosition(SOUL_SHOW.position.x, SOUL_SHOW.position.y);
    this.node.addChild(node);
    this.soulShowNode = node;
  }

  /**
   * 称号外显（由称号总览佩戴后、升级后、以及进图时调用）
   * 按角色数据 role.titleWorn 重建名牌动画（#1406 双槽位：外显读**佩戴槽**，
   * 0 = 不佩戴隐藏名牌，不再是「解锁后常显」）；该档在配置表里时常显。
   * 节点挂在**头部信息栏容器**里（与角色名称/血条同一个 FlexCol），位置交给该容器的纵向布局、
   * 不手动定位也**不缩放**（按素材原始尺寸显示）；插入位置见 TITLE_SHOW.siblingIndex
   * 与 updateSoulShow 同一套「用前重读最新角色数据」的口径（见上）
   */
  updateTitleShow() {
    if (!isValid(this.node)) return;
    const head = this.headHost();
    if (!isValid(head)) return;
    const role = StorageManager.findOnlineRole() ?? this.role;
    // 装配走共享件（#1978/#2178）：与远端玩家的名牌同一份代码。共享件复用 prefab 里摆好的
    // title_show 节点、只更新动画数据，不新建/不移动 —— UI 以用户改后的 prefab 为准。
    GameUiHelper.mountTitleShow(head, role.titleWorn);
  }

  //#endregion

  //#region 攻击锁（普攻/技能通用）

  /**
   * 发起一次攻击动作（普攻/技能通用入口）
   * 正在攻击（动画未播放完成）时返回 false，按下不产生任何反应
   * 动画完整播放完成（FINISHED）后解锁并回调 onComplete；FINISHED 未触发时按动作时长兜底解锁
   */
  startAttack(action: ACTION, direction: DIRECTION, onComplete: () => void): boolean {
    if (this.dead || this.attacking) return false;
    this.attacking = true;
    this.direction = direction;
    this.action = action;
    this.attackComplete = onComplete;
    this.updateAnimationPlay();
    // 兜底解锁：`speedRate` 是「这段动画每秒循环几次」（见 configs/animation.speedRate /
    // AnimationHelper.loopRateOf），所以一段动作的时长 = `1 / speedRate`，#1769 起按这个算。
    // 旧写法把循环数直接当秒数（`(rate + 余量) × 1000`，attack_far=4 → 5 秒）—— 那段锁在
    // `SkillManager.tryCast` 里排在冷却判定**之前**、且同动作的技能共用，于是「所有技能都像
    // 有几秒冷却」。动作锁一律跟随动画（#1749 起不再有可配的 castLockMs）
    const rate = this.role.speedRate[action] ?? 1;
    const animationLockMs = (1 / (rate > 0 ? rate : 1) + actionFinishTimeoutMarginSeconds) * 1000;
    this.attackTimeout = setTimeout(() => this.onAttackFinished(), animationLockMs);
    return true;
  }

  /** 是否正在攻击/施法（供 SkillManager 释放前校验） */
  isAttacking(): boolean {
    return this.attacking;
  }

  /**
   * 当前面向（#1656）
   *
   * 技能特效的 8 方向偏移按它取值（`EffectManager.play` 的 direction 入参）。
   * 读的时机是技能实现跑完之后：那时 `startAttack` 已经把 direction 改成出手方向，
   * 「特效往哪偏」与「人物朝哪打」是同一个方向。
   */
  get facing(): DIRECTION {
    return this.direction;
  }

  /** 攻击动画播放完成：解锁、回到待机/恢复移动，并执行待结算回调 */
  private onAttackFinished() {
    if (!this.attacking) return;
    this.attacking = false;
    if (this.attackTimeout !== null) {
      clearTimeout(this.attackTimeout);
      this.attackTimeout = null;
    }
    const complete = this.attackComplete;
    this.attackComplete = null;
    // 恢复动作状态（攻击期间按下的方向键此时生效：有键则直接走/跑，无键回到待机）
    this.updateAction();
    this.updateDirection();
    complete?.();
  }

  //#endregion

  //#region 死亡与复活

  /** 是否处于死亡状态（死亡动画播完停最后一帧、操控全锁，直到 revive） */
  isDead(): boolean {
    return this.dead;
  }

  /**
   * 死亡（由组合根在角色血量归零时调用）
   * 解除攻击锁（不再恢复动作）、清目标与自动移动、停住位移，
   * 然后按当前朝向播放死亡动画——播完停最后一帧，之后一直躺尸直到复活
   * 键盘/鼠标输入、自动移动、技能与普攻在此期间全部被 dead 标记拦住（见各入口的守卫）
   */
  die() {
    if (this.dead) return;
    this.dead = true;
    // 攻击锁收尾：清兜底定时器与待结算回调，死亡期间 onAttackFinished 不再恢复动作
    if (this.attackTimeout !== null) {
      clearTimeout(this.attackTimeout);
      this.attackTimeout = null;
    }
    this.attacking = false;
    this.attackComplete = null;
    this.autoMove = null;
    this.setTarget(null);
    const rigidBody = this.node.getComponent(RigidBody2D);
    if (rigidBody) rigidBody.linearVelocity = Vec2.ZERO;
    this.appearance?.die(this.direction);
  }

  /** 复活（由组合根在补满血量、安全复活传送完成后调用）：解除死亡状态并回到待机 */
  revive() {
    if (!this.dead) return;
    this.dead = false;
    this.appearance?.revive();
    // 按当前输入恢复动作（无输入回到待机）
    this.updateAction();
    this.updateDirection();
  }

  //#endregion

  //#region 受击反馈

  /**
   * 受击动作（怪物普攻命中玩家时由组合根接线触发，见 MonsterManager.onPlayerServerHit 与 Game.start）
   *
   * 优先级规则（issue #13：受击不能随便打断玩家正在做的事）：
   * - 正在施法/普攻（attacking 锁）→ 不播：被小怪碰一下就断技能，比没有反馈更糟；
   * - 死亡 → 不播（死亡动画播完停最后一帧，期间一切动作切换冻结）；
   * - 其余情况（待机/走跑/自动战斗走位）→ 播一次性受击动作，动作与位移都不被打断
   *   （外观播完自动回到当前动作，见 RoleAppearance.playInjured）
   */
  playInjured() {
    if (this.dead || this.attacking) return;
    this.appearance?.playInjured(this.direction);
  }

  //#endregion

  //#region 选中目标与操控状态

  /** 设置攻击目标（null 表示取消选中），并刷新怪物信息面板 */
  setTarget(target: Node | null) {
    this.target = target;
    RoleUIManager.selectMonster(target);
  }

  /** 当前选中的攻击目标（自动战斗同步选中状态用） */
  getTarget(): Node | null {
    return this.target;
  }

  /** 玩家是否正在手动移动（键盘/鼠标按住；自动战斗据此让位：快速攻击结束、挂机暂停） */
  isManualMoving(): boolean {
    return !!this.keyboardInput?.isMoving || !!this.pointerInput?.isMoving;
  }

  /** 是否正在自动移动（自动战斗走位中，「自动寻路中」提示的显示依据） */
  isAutoMoving(): boolean {
    return !!this.autoMove && this.autoMove.lengthSqr() > 0;
  }

  /**
   * 设置自动移动（自动战斗走位用，见 core/AutoBattle；传 null 表示停止并按键盘状态恢复动作）
   * 键盘输入优先于自动移动（玩家随时可接管）；攻击锁期间只记录方向，解锁后由下一帧自动战斗接管
   */
  setAutoMove(direction: Vec2 | null, run: boolean = false) {
    if (this.dead) return;
    this.autoMove = direction;
    this.autoRun = run;
    if (this.attacking) return;
    if (direction && direction.lengthSqr() > 0) {
      const action = run ? ACTION.RUN : ACTION.WALK;
      const targetDirection = getDirectionByVector(direction);
      // 动作与朝向都没变时不重复触发动画：crossFade 每帧调用会不断把动画拉回开头
      if (this.action === action && this.direction === targetDirection) return;
      this.action = action;
      this.direction = targetDirection;
      this.updateAnimationPlay();
      return;
    }
    // 停止自动移动：按键盘当前状态恢复动作与朝向（无键回待机）
    this.updateAction();
    this.updateDirection();
  }

  //#endregion

  //#region 技能释放

  /** 施法者世界坐标（#2174 代理到节点，SkillCaster 接口只要求这个方法，技能实现不改） */
  getWorldPosition(): Vec3 {
    return this.node.getWorldPosition();
  }

  /** 组装技能释放上下文（由组合根注入 SkillManager，作为统一触发来源） */
  buildSkillContext(): SkillContextInput {
    return {
      // 角色数据实时读取存储，避免组件内快照过期
      role: StorageManager.findOnlineRole() ?? this.role,
      caster: this,
      target: this.target,
      monsters: MonsterManager,
      // 玩家目标反查（#2119 PVP）：技能实现只认这个回调，不直接引 OtherPlayerManager
      playerAccountIdOf: (node) => OtherPlayerManager.accountIdOfNode(node),
    };
  }

  /**
   * 面向指定方向播放技能配置的动作动画（技能表现），动画播放完成前锁定移动与再次攻击
   * @param action 技能配置的动作（config.action）
   */
  playSkillAttack(action: ACTION, direction: DIRECTION) {
    return this.startAttack(action, direction, () => {});
  }

  //#endregion
}
