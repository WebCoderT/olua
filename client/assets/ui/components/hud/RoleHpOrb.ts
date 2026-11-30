import { Label, Node, Vec2 } from "cc";
import { Role } from "../../../entities/Role";
import { bottomBarLayout, T } from "../../../configs/hudLayout";
import GameUiHelper from "../../helpers/GameUiHelper";
import RoleOrbView, { mountRoleOrb } from "./RoleOrbView";

/**
 * 角色血量显示组件（矢量圆形血球 + 血量文字 + 「生命」小标题）
 *
 * 本节点（role_hp_orb）自身位置即血球在底部栏里的位置（见 hudLayout.bottomBar.hpOrb.position，
 * 固定值直接手调，改它整球一起动）；球体在节点原点，血量文字居中在球心（hpOrb.text），
 * 小标题挂在球下方（hpOrb.caption）。
 *
 * 版式只有一份在 `ui/prefabs/hud/RoleOrb.prefab`（#1632 批 2，与蓝球共用）：球直径 / 文字位置 /
 * 小标题样式在 prefab，球体由 `RoleOrbView` 的 onLoad 画在 prefab 的槽位里，代码只刷数值。
 * 缺注入或缺件时退回旧的「构造函数现拼」路径，不许半残打开。
 */
export default class RoleHpOrb extends Node {
  /** prefab 路径的外观零件（缺注入时是 null） */
  private view: RoleOrbView | null = null;
  /** 旧路径的外观零件（prefab 未注入 / 缺件时兜底） */
  private parts: { setProgress: (p: number) => void; hpText: Label } | null = null;

  constructor(role: Role) {
    super("role_hp_orb");
    const layout = bottomBarLayout.hpOrb;
    this.view = mountRoleOrb(this, layout.caption.text, T.hpHi, T.ember[1]);
    if (!this.view) this.mountLegacy(layout);
    this.update(role);
  }

  /**
   * 旧路径：矢量球 + 血量文字 + 小标题现拼
   *
   * **先挂球体**：矢量球的液面是 Graphics，会把后挂的兄弟节点盖住，所以文字必须排在球之后才看得见
   * （贴图时代球是 Sprite，同样按兄弟顺序绘制）
   */
  private mountLegacy(layout: typeof bottomBarLayout.hpOrb) {
    const orb = GameUiHelper.createRoundOrb(0, new Vec2(), layout.size, T.hpHi, T.ember[1]);
    this.addChild(orb.node);
    // 血量文字（居中在球心，压在液面之上）
    const hpText = GameUiHelper.createHpText("", layout.text.position, layout.text.size, "hp_text", layout.text.fontSize).getComponent(Label)!;
    this.addChild(hpText.node);
    // 球下小标题（稿 .orb-cap：10px、字距拉开、text-3）
    const caption = GameUiHelper.createText("hp_caption", layout.caption.text, layout.caption.fontSize, layout.caption.position, layout.caption.size, layout.caption.color);
    const captionLabel = caption.getComponent(Label);
    if (captionLabel) captionLabel.spacingX = layout.caption.spacingX;
    this.addChild(caption);
    this.parts = { setProgress: orb.setProgress, hpText };
  }

  /** 数据变更后刷新血量显示 */
  update(role: Role) {
    const text = `${role.hp} / ${role.maxHp}`;
    const rate = role.hp / role.maxHp;
    if (this.view) {
      this.view.setValues(text, rate);
      return;
    }
    const parts = this.parts;
    if (!parts) return;
    parts.hpText.string = text;
    parts.setProgress(rate);
  }
}
