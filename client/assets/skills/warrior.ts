import { isValid, Vec2, Vec3 } from "cc";
import { autoBattle } from "../configs/autoBattle";
import { SkillConfig, SkillContext, SkillTargetType } from "../types/skill";
import { OECCUPATION } from "../types/role";
import AutoBattle from "../ui/core/AutoBattle";
import CursorManager from "../ui/core/CursorManager";
import LayerManager from "../ui/core/LayerManager";
import SoundManager from "../ui/core/SoundManager";
import CombatChannel from "../ui/utils/net/CombatChannel";
import { getDirectionByVector, getDirectionToTarget } from "../ui/utils/battle/BattleMath";
import { HAS_MOUSE } from "../ui/utils/input/Pointer";

/**
 * 角色技能的三个释放实现（#1166 起按 `behavior` 分发，不再按技能 id）
 *
 * 以前这里是 `skill_1000` / `skill_1008` / `skill_1010` 一堆 id 函数、由
 * `configs/skill.roleSkillHandlers` 按 id 接上 —— 新增技能要改客户端代码，运营改不了。
 * 现在释放行为是技能配置的一个字段（`skills.behavior`：attack / status / dash），
 * 管理端把行为配好、快照下发即生效；这个文件只剩**三种行为的通用实现**。
 * 文件名保留 warrior.ts（历史起点；换名要连 Cocos 的 .meta 一起动，收益不值得）。
 */

/**
 * 攻击（behavior = "attack"）：按目标类型分两条路
 * - 单体（targetType = 1）：对选中的那只怪出手，`SkillManager` 已经补好 target；
 * - 区域 / 群体（0 / 2）：朝落点出手，见 `skillArea`（#1752）。
 *
 * 两条路都只是「演 + 上报」，伤害全在服务端算。
 */
export function skillAttack(context: SkillContext) {
  const { config, caster, target, monsters } = context;
  // 区域 / 群体（#1752）：目标是「一块地」不是一只怪，走落点分支。
  // 判据必须与 `SkillManager.tryCast` 找不找目标的判据同源（都看 targetType）——
  // 那边只在 SINGLE 才补 target，这边却按 `!target return` 的话，AOE 会整条空转：
  // 不播动作、不出手、什么都不发生（#1752 之前就是这个状态）
  if (config.targetType === SkillTargetType.PLACE || config.targetType === SkillTargetType.MUTIPLE) {
    skillArea(context);
    return;
  }
  if (!target) return;
  // 普攻音效（#683）：只有**战士的普通攻击**响这一声。
  // 判据不能只看函数：#1166 起所有单体攻击共用本实现（配置里换的是动作与数值）。
  // #1743 起「普通攻击」是配置标记（每个职业一条），可能不再是 1000 —— 所以先看标记 + 职业；
  // 老快照没有这个标记时仍按 id 1000 兜底（= 改动前的行为）。
  // 音效资源就叫 `warrior_attack`（skills/warrior.skill_1000），本来只有战士这一份
  const isWarriorBasicAttack = config.isBasicAttack
    ? config.oeccupation === OECCUPATION.ZHAN
    : config.id === "1000";
  if (isWarriorBasicAttack) void SoundManager.play("warrior_attack");
  // 面向目标播放技能配置的动作动画（config.action）——表现立刻走，不等服务端的往返
  caster.playSkillAttack(config.action, getDirectionToTarget(target, caster), config.castLockMs);
  const monster = monsters.getMonsterData(target);
  if (!monster) return;
  // 伤害结算上移服务端（#34）：出手打上去，扣血 / 飘字 / 死亡等 settle 帧回来后演
  // （MonsterManager.applyServerSettle 是结果的落点）。
  //
  // **没有本地结算分支**（#581）：怪物只在服务端生成（进图 worldJoin → 服务端播种 → world 帧），
  // 通道不在线时场上根本没有怪可打，所以「关掉开关回到纯客户端」那条路不是降级，是空转；
  // 留着它只会让人以为客户端还能自己打怪。真断线时出手会走 sendCast 的失败提示。
  CombatChannel.sendCast(config.id, monster.instanceId, monster.id);
}

/**
 * 区域 / 群体释放（#1752）：朝落点播动作 + 上报落点，伤害由服务端按半径结算
 *
 * 落点 = 鼠标悬停位置夹到 `config.distance` 内（与 `skillDash` 同一套换算，服务端
 * `areaSpotOf` 用的也是这份数学）。**夹取的原点不同**：客户端用本地位置（移动本来就是
 * 客户端演算 + 4Hz 上报，见架构不变量里那条例外），服务端用最后一次上报的位置。所以
 * - 落点在半径内（绝大多数情况）：两端都原样采用同一个坐标，**完全重合**；
 * - 落点被夹到半径上：各自沿同一条方向截到自己那侧的半径处，可能差几像素。
 *
 * 伤害圈以服务端那个点为准；特效只要「演在圈里」就够 —— 为几像素改协议（回执带落点）
 * 不值。没有悬停点（触屏 / 开局没动过鼠标）或 `distance` 配 0 时退回以施法者为中心：
 * 客户端送的落点就是脚下，服务端距离为 0 会原样采用，位置照样重合。
 *
 * 落点写回 `context.groundPoint`：目标伴随特效就从这里取位置，与上报出去的
 * `cast.x/y` 是**同一份**，特效不会演到伤害圈外面去。
 */
function skillArea(context: SkillContext) {
  const { config, caster } = context;
  if (!isValid(caster)) return;
  const origin = caster.getWorldPosition();
  const point = areaPointOf(config, origin);
  // 先转向落点再播动作：动作与特效同一拍，玩家看到的是「朝那儿放」
  const facing =
    point.x === origin.x && point.y === origin.y
      ? caster.facing
      : getDirectionByVector(new Vec2(point.x - origin.x, point.y - origin.y));
  caster.playSkillAttack(config.action, facing, config.castLockMs);
  context.groundPoint = point;
  // 落点一并上报：服务端会按施法距离再夹一次（与上面 travel 的截断同一口径）
  CombatChannel.sendCast(config.id, "", "", { x: point.x, y: point.y });
}

/**
 * AOE 落点（#1752）
 *
 * `skills.distance` 在区域 / 群体技能上同时是「半径」和「可达距离」（服务端
 * `areaSpotOf` 的 `radius` 就是它），所以夹取上限也只用它。配 0 的语义是「不限距离」，
 * 对一块地不成立 —— 两端都退回以施法者为中心（服务端按默认半径兜底，客户端特效
 * 演在脚下），位置照样重合。
 */
function areaPointOf(config: SkillConfig, origin: Vec3): Vec3 {
  const standing = new Vec3(origin.x, origin.y, 0);
  const limit = config.distance;
  if (!(limit > 0) || !HAS_MOUSE) return standing;
  const screenPoint = CursorManager.getMouseScreenPoint();
  const camera = LayerManager.camera;
  if (!screenPoint || !camera) return standing;
  const pointerWorld = camera.screenToWorld(new Vec3(screenPoint.x, screenPoint.y, 0), new Vec3());
  const dx = pointerWorld.x - origin.x;
  const dy = pointerWorld.y - origin.y;
  const distance = Math.hypot(dx, dy);
  // 鼠标踩在角色身上：没有方向可讲，落点就是脚下
  if (distance <= 0.001) return standing;
  const travel = Math.min(distance, limit);
  return new Vec3(origin.x + (dx / distance) * travel, origin.y + (dy / distance) * travel, 0);
}

/**
 * 自身状态（behavior = "status"，护体神盾 / 金刚护体等）：播一次动作 + 发一次出手，状态由服务端施加（#822）
 *
 * 以前这里是本地 `StatusManager.apply(statusId)` —— 客户端自己亮图标，服务端完全不知道，
 * 于是「护体神盾」既没真正生效（受击不吃格挡），又在结算里被当伤害技能打成了 300% 核弹。
 * 现在服务端按 `skills.category = "2"` 分流：不掷伤害，只把 `status_id` 挂到自己身上，
 * 回执里带回整份状态快照，客户端照它重建图标（`StatusManager.applyFromServer`）。
 *
 * 没有目标：`requireTarget = false` 的技能在 `SkillManager.tryCast` 里本来就不找目标，
 * 这里送空串，服务端也不按目标校验（自身施法）。
 *
 * **动作照播**（#1706）：配置里 `action` / `castLockMs` 一直有值（1010 / 1011 是 `attack_far`），
 * 早先这里只 `sendCast`，三条行为里唯独状态技能按下没动作 —— 玩家看到的是「站着不动、图标亮了」，
 * 以为技能没放出去。自身施法没有目标，方向取当前朝向（`facing`），与画面上人物朝哪一致。
 * 顺序与 `skillAttack` 一致：表现立刻走，不等服务端的往返。
 */
export function skillStatus(context: SkillContext) {
  const { config, caster } = context;
  caster.playSkillAttack(config.action, caster.facing, config.castLockMs);
  CombatChannel.sendCast(config.id, "", "");
}

/**
 * 自身突进（behavior = "dash"，十步一杀等）：朝鼠标悬停位置瞬移
 * - 悬停点在施法距离（config.distance）内：瞬移到鼠标位置
 * - 悬停点在范围外：沿「角色 → 悬停点」方向取距离上限处为落点
 * 落点先吸附到最近可行走位置（避免扎进墙/障碍），瞬移后面向突进方向播放技能动作；
 * 动作伴随特效由 SkillManager 在释放流程末尾贴着施法者播（#1742 起突进不再单播落点特效）
 *
 * **出手也要报给服务端**（#824）：突进技能 `damage_coefficients` 是空数组（纯位移、不掷伤害），
 * 但冷却与法力是服务端的账 —— 不报等于「服务端不知道他放过这一手」，改包就能无限突进。
 * 服务端按 `behavior = "dash"`（#1166）走区域那条路：不查目标、不掷伤害，只过六道闸并回 `noDamage`。
 * 位移本身仍在本地（落点校验要等 #811 位置源收口，服务端现在没有权威坐标可比）。
 */
export function skillDash(context: SkillContext) {
  const { config, caster } = context;
  // 定向依赖鼠标悬停位置：触屏环境与开局未动过鼠标时没有悬停点，放弃本次释放
  if (!HAS_MOUSE) return;
  const screenPoint = CursorManager.getMouseScreenPoint();
  const camera = LayerManager.camera;
  if (!screenPoint || !camera || !isValid(caster)) return;
  const pointerWorld = camera.screenToWorld(new Vec3(screenPoint.x, screenPoint.y, 0), new Vec3());
  const position = caster.getWorldPosition();
  const offset = new Vec2(pointerWorld.x - position.x, pointerWorld.y - position.y);
  const distance = offset.length();
  // 落点：范围内取悬停点，范围外沿方向取距离上限（鼠标踩在角色身上时原地起跳）
  const travel = Math.min(distance, config.distance);
  const landing = distance > 0.001
    ? new Vec3(position.x + (offset.x / distance) * travel, position.y + (offset.y / distance) * travel, 0)
    : new Vec3(position.x, position.y, 0);
  // 落点吸附到可行走位置（网格未就绪或附近没有可站立位置时保持原落点）
  const walkable = AutoBattle.findWalkablePoint(new Vec2(landing.x, landing.y), autoBattle.dashSnapRadius);
  if (walkable) landing.set(walkable.x, walkable.y, 0);
  // 瞬移（相机同步跟随）→ 面向突进方向播放技能动作
  caster.setWorldPositionByTransfer(landing);
  const dashDirection = getDirectionByVector(offset);
  caster.playSkillAttack(config.action, dashDirection);
  // 突进不再单播落点特效（#1742）：技能只有一个「动作伴随特效」，由 SkillManager
  // 在释放流程末尾贴着施法者播
  //
  // 落点也交给「目标伴随特效」（#1752）：突进同样没有怪可贴，但它有一块地 ——
  // 不写这一行，运营给突进配的那条目标特效就是**配了不播**（最坏的一种）。
  // 必须在 setWorldPositionByTransfer 之后取：传进去的是同一个 Vec3，别让特效跟着人走
  context.groundPoint = new Vec3(landing.x, landing.y, 0);
  // 落点一并上报：服务端会按施法距离再夹一次（与上面 travel 的截断同一口径），
  // 所以两端算出的是同一个点；改包报一个远处落点也打不到射程外
  CombatChannel.sendCast(config.id, "", "", { x: landing.x, y: landing.y });
}
