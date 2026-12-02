import { Node } from "cc";
import { Role } from "../../../entities/Role";
import { getCurrentLevelExpRate } from "../../../configs/game-config";
import RoleExpBarView from "./RoleExpBarView";

/**
 * 角色经验条（#1813：不再 new Node / instantiate —— 外观就是 BottomBar.prefab 里
 * ExpBar 锚点下的那条嵌套实例（三段横排 + 矢量条画在 prefab 的槽位里），
 * 本类只对它的 View 调数据接口 `setValues(level, rate)`。
 */
export default class RoleExpBar {
  /** prefab 里的实例节点 */
  public readonly node: Node;
  /** 外观数据接口（缺件时是 null） */
  private view: RoleExpBarView | null;

  constructor(node: Node) {
    this.node = node;
    const view = node.getComponent(RoleExpBarView);
    if (view && view.isComplete()) this.view = view;
    else {
      console.warn("[role-exp-bar] 实例缺 RoleExpBarView 或零件未绑，数值不再刷新");
      this.view = null;
    }
  }

  /** 数据变更后刷新等级、经验进度与百分比 */
  update(role: Role) {
    const rate = getCurrentLevelExpRate(role.level, role.exp);
    this.view?.setValues(role.level, rate);
  }
}
