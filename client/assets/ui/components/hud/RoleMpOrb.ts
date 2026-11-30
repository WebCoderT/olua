import { Label, Node, Vec2 } from "cc";
import { Role } from "../../../entities/Role";
import { bottomBarLayout, T } from "../../../configs/hudLayout";
import GameUiHelper from "../../helpers/GameUiHelper";
import RoleOrbView, { mountRoleOrb } from "./RoleOrbView";

/**
 * 角色魔法值显示组件（矢量圆形魔法球 + 魔法值文字 + 「法力」小标题）
 *
 * 显示逻辑与血量显示（RoleHpOrb）一致：**同一份 prefab** `ui/prefabs/hud/RoleOrb.prefab`，
 * 只有液面两端色（frost）与「法力」文案不同 —— 两者在挂载前由 `mountRoleOrb` 交给视图组件。
 * 本节点（role_mp_orb）自身位置即魔法球在底部栏里的位置（见 hudLayout.bottomBar.mpOrb.position，
 * 固定值直接手调，改它整球一起动）。
 */
export default class RoleMpOrb extends Node {
  /** prefab 路径的外观零件（缺注入时是 null） */
  private view: RoleOrbView | null = null;
  /** 旧路径的外观零件（prefab 未注入 / 缺件时兜底） */
  private parts: { setProgress: (p: number) => void; mpText: Label } | null = null;

  constructor(role: Role) {
    super("role_mp_orb");
    const layout = bottomBarLayout.mpOrb;
    this.view = mountRoleOrb(this, layout.caption.text, T.mpHi, T.frostDeep);
    if (!this.view) this.mountLegacy(layout);
    this.update(role);
  }

  /**
   * 旧路径：矢量球 + 魔法值文字 + 小标题现拼
   *
   * **先挂球体**：液面是 Graphics，会把后挂的兄弟节点盖住，文字必须排在球之后才看得见。
   */
  private mountLegacy(layout: typeof bottomBarLayout.mpOrb) {
    const orb = GameUiHelper.createRoundOrb(0, new Vec2(), layout.size, T.mpHi, T.frostDeep);
    this.addChild(orb.node);
    // 魔法值文字（复用血量文字零件，居中在球心）
    const mpText = GameUiHelper.createHpText("", layout.text.position, layout.text.size, "mp_text", layout.text.fontSize).getComponent(Label)!;
    this.addChild(mpText.node);
    // 球下小标题（稿 .orb-cap：10px、字距拉开、text-3）
    const caption = GameUiHelper.createText("mp_caption", layout.caption.text, layout.caption.fontSize, layout.caption.position, layout.caption.size, layout.caption.color);
    const captionLabel = caption.getComponent(Label);
    if (captionLabel) captionLabel.spacingX = layout.caption.spacingX;
    this.addChild(caption);
    this.parts = { setProgress: orb.setProgress, mpText };
  }

  /** 数据变更后刷新魔法值显示 */
  update(role: Role) {
    const text = `${role.mp} / ${role.maxMp}`;
    const rate = role.mp / role.maxMp;
    if (this.view) {
      this.view.setValues(text, rate);
      return;
    }
    const parts = this.parts;
    if (!parts) return;
    parts.mpText.string = text;
    parts.setProgress(rate);
  }
}
