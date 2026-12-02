import { Node } from "cc";
import { Role } from "../../../entities/Role";
import { T } from "../../../configs/hudLayout";
import { getText } from "../../../configs/texts";
import RoleOrbView from "./RoleOrbView";

/**
 * 角色魔法值显示（#1813：不再 new Node / instantiate —— 外观就是 BottomBar.prefab 里
 * MpOrb 锚点下的那颗 RoleOrb 嵌套实例（液面两端色与小标题已在生成器 override 成
 * 蓝球那套），本类只对它的 View 调数据接口 `setValues(text, rate)`。
 *
 * 液面色与小标题在构造时（节点进场景 / onLoad 画球之前）再交一次 —— 血球蓝球共用
 * 一份 prefab，颜色必须挂在画球前生效（挂载前赋值口径，#1632 批 2）。
 */
export default class RoleMpOrb {
  /** prefab 里的实例节点 */
  public readonly node: Node;
  /** 外观数据接口（缺件时是 null） */
  private view: RoleOrbView | null;

  constructor(node: Node) {
    this.node = node;
    const view = node.getComponent(RoleOrbView);
    if (view && view.isComplete()) {
      view.setColors(T.mpHi, T.frostDeep);
      view.setCaption(getText("role_orb_mp_caption"));
      this.view = view;
    } else {
      console.warn("[role-mp-orb] 实例缺 RoleOrbView 或零件未绑，数值不再刷新");
      this.view = null;
    }
  }

  /** 数据变更后刷新魔法值显示 */
  update(role: Role) {
    const text = `${role.mp} / ${role.maxMp}`;
    this.view?.setValues(text, role.mp / role.maxMp);
  }
}
