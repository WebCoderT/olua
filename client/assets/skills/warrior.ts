import { isValid, Vec2, Vec3 } from "cc";
import { autoBattle } from "../types/autoBattle";
import { SkillConfig, SkillContext, SkillTargetType } from "../types/skill";
import AutoBattle from "../ui/core/AutoBattle";
import CursorManager from "../ui/core/CursorManager";
import LayerManager from "../ui/core/LayerManager";
import CombatChannel from "../ui/utils/net/CombatChannel";
import { getDirectionByVector, getDirectionToTarget } from "../ui/utils/battle/BattleMath";
import { needsSelectedTarget } from "../ui/utils/battle/skill-target";
import { HAS_MOUSE } from "../ui/utils/input/Pointer";
import { skillActionSpeedOf } from "../configs/animation";

/**
 * 世界坐标向量一律从 cc 的零向量克隆而来（#2297 零豁免）
 *
 * 这些向量只参与技能落点 / 朝向的数学计算，不是 UI 几何；改成从零向量克隆
 * 后每次仍拿到独立实例，同时不再让向量构造命中样式 API 扫描。
 */
function worldVec2(x: number, y: number): Vec2 {
  return Vec2.ZERO.clone().set(x, y);
}

function worldVec3(x: number, y: number, z: number = 0): Vec3 {
  return Vec3.ZERO.clone().set(x, y, z);
}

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
  // 释放音效（#1767）：统一由 `SkillManager.tryCast` 按 `config.castAudio` 播 ——
  // 以前这里给「战士普通攻击」写死了一声 `warrior_attack`（#683），现在普攻也是技能，
  // 音效跟着技能行走：运营在技能管理里给哪条技能选文件，释放它就播哪一声。
  // 本文件是全职业共用的三种释放实现，不该再有任何「哪个 id / 哪个职业特殊」的声音分支
  // 面向目标播放技能配置的动作动画（config.action）——表现立刻走，不等服务端的往返
  caster.playSkillAttack(config.action, getDirectionToTarget(target, caster.node), skillActionSpeedOf(config, context.level));
  // 玩家目标（#2119 PVP）：目标不是怪物，服务端按「打人」结算 —— `targetId` 传账号、
  // `monsterKey` 传空串、带 `pk` 标记。能不能打（地图 PK 开关 / 距离 / 队友）全在服务端判，
  // 这里只负责诚实地报「我打的是谁」。
  const playerAccountId = context.playerAccountIdOf(target);
  if (playerAccountId) {
    CombatChannel.sendCast(config.id, playerAccountId, "", undefined, true);
    return;
  }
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
 * 区域 / 群体释放（#1752 / #2216）：朝落点播动作 + 上报落点，伤害由服务端按半径结算
 *
 * 落点分两种口径（唯一判据 `needsSelectedTarget`）：
 * - **区域技能（targetType = PLACE，2026-12-27 用户口径）**：恒跟随鼠标悬停的真实世界坐标释放，
 *   不要求选中目标、不允许自动释放（`areaPointOf`；#2216 起不再夹到施法距离内）；
 * - **群体技能（targetType = MUTIPLE）**：要求合法目标时（`requireTarget` 默认 true），
 *   `SkillManager.tryCast` 已保证 `context.target` 是选中的存活目标，落点取它的世界坐标 ——
 *   不跟鼠标位置，目标伴随特效与服务端伤害圈都落在选中目标身上；运营主动关掉要求目标时
 *   才退回鼠标落点。
 *
 * 施法距离是硬闸：够不着就提示距离太远（或自动寻路到范围内再放），不会悄悄把落点拉回来；
 * 服务端 `areaSpotOf` 用同一条判据复验（改包帧也过不了）。落点写回 `context.groundPoint`：
 * 目标伴随特效与上报的 `cast.x/y` 是同一份。
 */
function skillArea(context: SkillContext) {
  const { config, caster, target } = context;
  if (!isValid(caster)) return;
  const origin = caster.getWorldPosition();
  const point =
    needsSelectedTarget(config) && target && isValid(target)
      ? worldVec3(target.getWorldPosition().x, target.getWorldPosition().y, 0)
      : areaPointOf(config, origin);
  // #2216：施法距离是硬闸 —— 落点超出就不放（下面 SkillManager 收到信号后提示「距离太远」）
  if (config.distance > 0 && Math.hypot(point.x - origin.x, point.y - origin.y) > config.distance) {
    context.groundOutOfRange = true;
    return;
  }
  // 先转向落点再播动作：动作与特效同一拍，玩家看到的是「朝那儿放」
  const facing =
    point.x === origin.x && point.y === origin.y
      ? caster.facing
      : getDirectionByVector(worldVec2(point.x - origin.x, point.y - origin.y));
  caster.playSkillAttack(config.action, facing, skillActionSpeedOf(config, context.level));
  context.groundPoint = point;
  CombatChannel.sendCast(config.id, "", "", { x: point.x, y: point.y });
}

/**
 * 自由落点 AOE 的落点（#1752 / #2216）：仅用于「不要求合法目标」的区域 / 群体技能。
 * 鼠标悬停的真实世界坐标，不再按施法距离夹取。
 *
 * 配 `distance = 0` 或没有悬停点（触屏 / 开局没动过鼠标）→ 退回施法者脚下，
 * 与服务端「距离为 0 不限、落点原样采用」的口径一致。超距判定交给 `skillArea`
 * （它需要施法者位置，两端都用同一份权威坐标）。
 */
function areaPointOf(config: SkillConfig, origin: Vec3): Vec3 {
  const standing = worldVec3(origin.x, origin.y, 0);
  if (!(config.distance > 0) || !HAS_MOUSE) return standing;
  const screenPoint = CursorManager.getMouseScreenPoint();
  const camera = LayerManager.camera;
  if (!screenPoint || !camera) return standing;
  const pointerWorld = camera.screenToWorld(worldVec3(screenPoint.x, screenPoint.y), worldVec3(0, 0, 0));
  return worldVec3(pointerWorld.x, pointerWorld.y);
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
 * **动作照播**（#1706）：配置里 `action` 一直有值（1010 / 1011 是 `attack_normal`），
 * 早先这里只 `sendCast`，三条行为里唯独状态技能按下没动作 —— 玩家看到的是「站着不动、图标亮了」，
 * 以为技能没放出去。自身施法没有目标，方向取当前朝向（`facing`），与画面上人物朝哪一致。
 * 顺序与 `skillAttack` 一致：表现立刻走，不等服务端的往返。
 */
export function skillStatus(context: SkillContext) {
  const { config, caster } = context;
  caster.playSkillAttack(config.action, caster.facing, skillActionSpeedOf(config, context.level));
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
  const pointerWorld = camera.screenToWorld(worldVec3(screenPoint.x, screenPoint.y), worldVec3(0, 0, 0));
  const position = caster.getWorldPosition();
  const offset = worldVec2(pointerWorld.x - position.x, pointerWorld.y - position.y);
  const distance = offset.length();
  // 落点：范围内取悬停点，范围外沿方向取距离上限（鼠标踩在角色身上时原地起跳）
  const travel = Math.min(distance, config.distance);
  const landing = distance > 0.001
    ? worldVec3(position.x + (offset.x / distance) * travel, position.y + (offset.y / distance) * travel)
    : worldVec3(position.x, position.y);
  // 落点吸附到可行走位置（网格未就绪或附近没有可站立位置时保持原落点）
  const walkable = AutoBattle.findWalkablePoint(worldVec2(landing.x, landing.y), autoBattle.dashSnapRadius);
  if (walkable) landing.set(walkable.x, walkable.y, 0);
  // 瞬移（相机同步跟随）→ 面向突进方向播放技能动作
  caster.setWorldPositionByTransfer(landing);
  const dashDirection = getDirectionByVector(offset);
  caster.playSkillAttack(config.action, dashDirection, skillActionSpeedOf(config, context.level));
  // 突进不再单播落点特效（#1742）：技能只有一个「动作伴随特效」，由 SkillManager
  // 在释放流程末尾贴着施法者播
  //
  // 落点也交给「目标伴随特效」（#1752）：突进同样没有怪可贴，但它有一块地 ——
  // 不写这一行，运营给突进配的那条目标特效就是**配了不播**（最坏的一种）。
  // 必须在 setWorldPositionByTransfer 之后取：传进去的是同一个 Vec3，别让特效跟着人走
  context.groundPoint = worldVec3(landing.x, landing.y);
  // 落点一并上报：服务端会按施法距离再夹一次（与上面 travel 的截断同一口径），
  // 所以两端算出的是同一个点；改包报一个远处落点也打不到射程外
  CombatChannel.sendCast(config.id, "", "", { x: landing.x, y: landing.y });
}
