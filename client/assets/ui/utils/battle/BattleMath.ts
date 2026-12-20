import { plainPoint, engineVec2 } from "../map/MapPointMath";
import { Collider2D, Node, Vec2 } from "cc";
import { DIRECTION } from "../../../types/animation";
import { BattleAttributes } from "../../../types/common";

/**
 * 战斗数值与判定（纯函数模块）
 * 只负责「算」：攻击距离判定、朝向判定、伤害公式；
 * 扣血、飘字、死亡移除等流程由调用方（MonsterManager、技能实现）编排
 */

/** 攻击属性名（取自 BattleAttributes） */
type AttackAttribute = "physicalAttack" | "magicAttack" | "taoistAttack";
/** 防御属性名（与攻击属性一一对应） */
type DefenseAttribute = "physicalDefense" | "magicDefense" | "taoistDefense";

/** 攻击属性 -> 对应的防御属性 */
const defenseAttributeByAttack: Record<AttackAttribute, DefenseAttribute> = {
  physicalAttack: "physicalDefense",
  magicAttack: "magicDefense",
  taoistAttack: "taoistDefense",
};

/** 八分象限 -> 八方向（索引 = atan2 角度 / 45°，0 为 +x 方向） */
const directionByOctant: DIRECTION[] = [DIRECTION.RIGHT, DIRECTION.RIGHT_UP, DIRECTION.UP, DIRECTION.LEFT_UP, DIRECTION.LEFT, DIRECTION.LEFT_DOWN, DIRECTION.DOWN, DIRECTION.RIGHT_DOWN];

/** 取节点碰撞体的世界包围盒（无碰撞体返回 null）；用基类 `Collider2D`，圆的 `worldAABB` 是外接方框（#1583） */
function getWorldBounds(node: Node) {
  return node.getComponent(Collider2D)?.worldAABB ?? null;
}

/** 在属性区间内随机取整数（区间上下限颠倒时自动纠正） */
function rollAttributeRange(range: [number, number]): number {
  const minimum = Math.ceil(Math.min(range[0], range[1]));
  const maximum = Math.floor(Math.max(range[0], range[1]));
  return minimum + Math.floor(Math.random() * (maximum - minimum + 1));
}

/**
 * 判断 target 是否在 self 的攻击范围内
 * 按两个碰撞盒的边缘间距判定，attackRange 为允许的边缘间距，缺省 1 表示接触或重叠即可命中
 */
export function canAttackTarget(target: Node, self: Node, attackRange: number = 1): boolean {
  const targetBounds = getWorldBounds(target);
  const selfBounds = getWorldBounds(self);
  if (!targetBounds || !selfBounds) return false;

  const horizontalGap = Math.max(targetBounds.x - (selfBounds.x + selfBounds.width), selfBounds.x - (targetBounds.x + targetBounds.width), 0);
  const verticalGap = Math.max(targetBounds.y - (selfBounds.y + selfBounds.height), selfBounds.y - (targetBounds.y + targetBounds.height), 0);
  return Math.hypot(horizontalGap, verticalGap) <= Math.max(1, attackRange);
}

/** 取向量对应的八方向（按 45° 分八瓣，零向量返回朝下） */
export function getDirectionByVector(vector: Vec2): DIRECTION {
  if (vector.x === 0 && vector.y === 0) return DIRECTION.DOWN;
  const octant = (Math.round(Math.atan2(vector.y, vector.x) / (Math.PI / 4)) + 8) % 8;
  return directionByOctant[octant];
}

/** 取八方向对应的单位向量（getDirectionByVector 的反函数；斜向与键盘斜按的归一化向量一致） */
export function getVectorByDirection(direction: DIRECTION): Vec2 {
  const angle = directionByOctant.indexOf(direction) * (Math.PI / 4);
  return engineVec2(plainPoint(Math.cos(angle), Math.sin(angle)));
}

/** 取得 self 朝向 target 的八方向（按两个碰撞盒中心的相对位置，取不到碰撞盒时返回朝下） */
export function getDirectionToTarget(target: Node, self: Node): DIRECTION {
  const targetBounds = getWorldBounds(target);
  const selfBounds = getWorldBounds(self);
  if (!targetBounds || !selfBounds) return DIRECTION.DOWN;

  const deltaX = targetBounds.x + targetBounds.width / 2 - (selfBounds.x + selfBounds.width / 2);
  const deltaY = targetBounds.y + targetBounds.height / 2 - (selfBounds.y + selfBounds.height / 2);
  return getDirectionByVector(engineVec2(plainPoint(deltaX, deltaY)));
}

/**
 * 计算一次技能伤害（只算不扣血，扣血统一交给 hurt 流程，避免重复扣血）
 * 公式：攻击区间随机值 × 技能倍率 − 防御区间随机值
 */
export function calcSkillDamage(attacker: BattleAttributes, victim: BattleAttributes, attackAttribute: AttackAttribute = "physicalAttack", rate: number = 1): number {
  const attack = rollAttributeRange(attacker[attackAttribute]) * rate;
  const defense = rollAttributeRange(victim[defenseAttributeByAttack[attackAttribute]]);
  return Math.max(0, Math.round(attack - defense));
}

/**
 * 一次技能伤害的**合法区间**（#34 双跑对账用）
 *
 * 伤害上移服务端后，两端各掷各的随机数 —— 逐次比较必然对不上（这不是 bug，是公式带随机）。
 * 能比的是「服务端算的值是否落在客户端口径允许的带内」：
 *   防御 = round(掷防 × (1 − 破防))，基础 = max(0, round(掷攻 × 压制 × rate − 防御))，
 *   上限再乘暴击倍率。破防 / 暴击 / 压制与服务端 rollCastDamage 同口径（#2319）。
 * 服务端伤害越界说明两端的表或公式漂了，调用方要把它当**可观测的异常**记下来（见 CombatChannel）。
 */
export function skillDamageBand(
  attacker: BattleAttributes,
  victim: BattleAttributes,
  attackAttribute: AttackAttribute = "physicalAttack",
  rate: number = 1,
  opts: { defIgnore?: number; critMultiplier?: number; suppression?: number } = {},
): [number, number] {
  const attack = attacker[attackAttribute];
  const defense = victim[defenseAttributeByAttack[attackAttribute]];
  const lowestAttack = Math.min(attack[0], attack[1]);
  const highestAttack = Math.max(attack[0], attack[1]);
  const lowestDefense = Math.min(defense[0], defense[1]);
  const highestDefense = Math.max(defense[0], defense[1]);
  // 与服务端 rollCastDamage 同口径：先破防削防御、再乘等级压制扣防，最后暴击乘在结果上。
  const ignore = Math.max(0, Math.min(1, opts.defIgnore ?? 0));
  const suppression = Math.max(0, Math.min(1, opts.suppression ?? 1));
  const crit = Math.max(1, opts.critMultiplier ?? 1);
  const lowDef = Math.round(highestDefense * (1 - ignore));
  const highDef = Math.round(lowestDefense * (1 - ignore));
  const low = Math.max(0, Math.round(lowestAttack * suppression * rate - lowDef));
  const highBase = Math.max(0, Math.round(highestAttack * suppression * rate - highDef));
  return [low, Math.round(highBase * crit)];
}
