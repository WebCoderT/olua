import { Graphics, Label, Node, Size, UITransform, Vec2 } from "cc";
import type { Role } from "../../../entities/Role";
import { nobleHudBadge } from "../../../configs/layout/hud";
import { nobleDisplayTextOf } from "../../../configs/noble-display";
import { T } from "../../../configs/layout/tokens";
import { getText } from "../../../configs/texts";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import RoleInfoDialog from "../dialogs/RoleInfoDialog";

/**
 * HUD 左上角贵族徽记 + 「N 转」小标（#1803）
 *
 * 挂在 `RoleInfoBar` 根节点下，与状态图标条一样是运行时动态件：
 * 徽记圆里是当前贵族档名首字（没档时「贵」），右边「N 转」只在转过生时出现。
 * 点徽记打开角色信息弹窗（那里有完整的充值进度 / 转生信息）。
 *
 * 数据只读角色快照：档位名来自快照 `nobles` 段（陈列），充值额度 / 转生来自角色，
 * 不做特权判定；`RoleUIManager.updateRoleData` 每次权威快照到达都刷这里。
 */
export default class NobleHudBadge extends Node {
  private glyph: Label | null = null;
  private rebirthLabel: Label | null = null;
  private rebirthNode: Node | null = null;

  constructor(role: Role) {
    super(nobleHudBadge.badge.name);
    // Node 子类自己监听指针事件，必须自带 UITransform（audit-ui-click-through 守点）
    this.addComponent(UITransform).setContentSize(nobleHudBadge.badge.size.width, nobleHudBadge.badge.size.height);
    this.setPosition(nobleHudBadge.position.x, nobleHudBadge.position.y, 0);

    const badge = UiHelper.createNode("noble_hud_badge_plate", new Vec2(0, 0), nobleHudBadge.badge.size);
    const g = badge.addComponent(Graphics);
    g.fillColor = T.gold[3];
    g.circle(0, 0, nobleHudBadge.badge.size.width / 2);
    g.fill();
    g.fillColor = T.surface[3];
    g.circle(0, 0, nobleHudBadge.badge.size.width / 2 - 2);
    g.fill();
    this.glyph = this.addLabel("noble_hud_badge_glyph", "", new Vec2(0, 0), nobleHudBadge.badge.size, nobleHudBadge.badge.fontSize, T.gold[4]);
    badge.addChild(this.glyph.node);
    this.addChild(badge);

    this.rebirthNode = UiHelper.createNode(
      nobleHudBadge.rebirth.name,
      new Vec2(nobleHudBadge.rebirth.offsetX, 0),
      nobleHudBadge.rebirth.size,
    );
    this.rebirthLabel = this.addLabel("noble_hud_rebirth_label", "", new Vec2(0, 0), nobleHudBadge.rebirth.size, nobleHudBadge.rebirth.fontSize, T.gold[4]);
    this.rebirthNode.addChild(this.rebirthLabel.node);
    this.addChild(this.rebirthNode);

    // 点击徽记开角色信息弹窗（那里能看到完整档位 / 充值进度 / 转生信息）
    blockClickThrough(this);
    this.on(Node.EventType.TOUCH_END, () => new RoleInfoDialog().open(), this);
    this.refresh(role);
  }

  private addLabel(name: string, text: string, position: Vec2, size: Size, fontSize: number, color: import("cc").Color): Label {
    const node = UiHelper.createLabel(name, text, color, fontSize, position, size);
    return node.getComponent(Label)!;
  }

  /** 权威快照到达时刷新（RoleUIManager.updateRoleData → RoleInfoBar.updateRole） */
  refresh(role: Role): void {
    const text = nobleDisplayTextOf(role);
    if (this.glyph) this.glyph.string = text.badge;
    if (this.rebirthNode && this.rebirthLabel) {
      this.rebirthNode.active = role.reborn > 0;
      if (role.reborn > 0) this.rebirthLabel.string = getText("noble_hud_rebirth", { reborn: role.reborn });
    }
  }
}
