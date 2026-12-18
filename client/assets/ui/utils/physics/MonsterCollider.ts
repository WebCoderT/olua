import { plainPoint, engineVec2 } from "../map/MapPointMath";
import { BoxCollider2D, ERigidBody2DType, Node, RigidBody2D, UITransform } from "cc";

/**
 * 怪物碰撞体
 * 怪物要能被 AI 驱动位移（追击玩家、原地随机走动、被技能击退），因此做成运动学刚体（Kinematic）：
 * - 由线速度驱动移动（与主角同一套做法，见 RoleDisplay），不会像静态体那样"挪不动"
 * - 碰撞盒一律是传感器（sensor = true）：只保留形状，不产生任何碰撞响应。
 *   这样怪撞上角色时不会把角色顶开，角色也推不动怪 —— 谁都不会推动谁走
 * - 形状本身仍有两处用途：攻击距离/朝向判定读 worldAABB（见 BattleMath）、调试范围显示读 size
 * - 怪与角色之间"不可穿越"由 MoveBlocking 手动补上（只取消移动，不挤开对方）；
 *   #670 起没有任何东西能推动怪物（位置只由服务端 AI 广播决定，见 core/MonsterAI）
 * 碰撞范围与节点尺寸一致，与静态障碍（addObstacleCollider）区分开
 *
 * **盒子从脚下铺到头顶**（#1758）：怪物节点锚点在脚底（见 GameUiHelper.createMonsterBody），
 * 碰撞体的 offset 是「相对节点原点」的，所以必须抬半高 —— 留在 0 就是以脚底为中心，
 * 半个盒子在地下、头顶那半截点不中（开着调试框一眼就能看出来）。
 */
export function addMonsterCollider(node: Node) {
  const rigidBody = node["addComponent"](RigidBody2D);
  rigidBody.type = ERigidBody2DType.Kinematic;
  const collider = node["addComponent"](BoxCollider2D);
  const size = node.getComponent(UITransform).contentSize;
  collider.size = size;
  collider.offset = engineVec2(plainPoint(0, size.height / 2));
  collider.sensor = true;
}
