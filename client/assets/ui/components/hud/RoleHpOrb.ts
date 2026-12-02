import { Node } from "cc";
import { Role } from "../../../entities/Role";
import { T } from "../../../configs/hudLayout";
import { getText } from "../../../configs/texts";
import RoleOrbView from "./RoleOrbView";

/**
 * 角色血量显示（#1813：不再 new Node / instantiate —— 外观就是 BottomBar.prefab 里
 * HpOrb 锚点下的那颗 RoleOrb 嵌套实例（液面两端色与小标题已在生成器 override 成
 * 血球那套），本类只对它的 View 调数据接口 `setValues(text, rate)`。
 *
 * 液面色与小标题在构造时（节点进场景 / onLoad 画球之前）再交一次 —— 血球蓝球共用
 * 一份 prefab，颜色必须挂在画球前生效（挂载前赋值口径，#1632 批 2）。
 */
export default class RoleHpOrb {
  /** prefab 里的实例节点 */
  public readonly node: Node;
  /** 外观数据接口（缺件时是 null） */
  private view: RoleOrbView | null;

  constructor(node: Node) {
    this.node = node;
    const view = node.getComponent(RoleOrbView);
    if (view && view.isComplete()) {
      view.setColors(T.hpHi, T.ember[1]);
      view.setCaption(getText("role_orb_hp_caption"));
      this.view = view;
    } else {
      console.warn("[role-hp-orb] 实例缺 RoleOrbView 或零件未绑，数值不再刷新");
      this.view = null;
    }
  }

  /** 数据变更后刷新血量显示 */
  update(role: Role) {
    this.view?.setValues(`${role.hp} / ${role.maxHp}`, role.hp / role.maxHp);
  }
}
