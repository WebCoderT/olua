import { Color, Graphics, Label, Node, Size, UITransform, Vec2 } from "cc";
import type { Role } from "../../../entities/Role";
import { roleInfoDialogLayout } from "../../../configs/layout/dialogs";
import { nobleDisplayTextOf } from "../../../configs/noble-display";
import { T } from "../../../configs/layout/tokens";
import UiHelper from "../../helpers/UiHelper";

/**
 * 贵族 / 充值进度 / 转生信息区（#1803）
 *
 * 挂进角色信息弹窗（prefab 路径挂到 Body 节点、旧路径挂到 dialog 根），
 * 位置与尺寸读 `roleInfoDialogLayout.nobleInfo` —— 与内观 / 自动穿戴行一样属于
 * 「运行时挂的动态内容层」，静态外观仍归 prefab（本件只画内容，不改任何已有节点）。
 *
 * 数据全部来自快照 `nobles` 段（陈列）与角色快照（服务端权威）：
 * 当前档 / 下一档 / 充值额度 / 转生次数都只读不写，本件不做任何特权判定。
 */
export default class NobleInfoPanel extends Node {
  private tier: Label | null = null;
  private progress: Label | null = null;
  private rebirth: Label | null = null;
  /** 徽记圆中的首字（档名首字 / 没档时「贵」） */
  private badgeGlyph: Label | null = null;
  /** 进度条填充件（Graphics 画金色矩形；改 contentSize.width + lpos.x 左对齐增长） */
  private barFill: Node | null = null;
  private barWidth = 140;

  constructor(role: Role) {
    super("noble_info");
    const layout = roleInfoDialogLayout.nobleInfo;
    this.setPosition(layout.position.x, layout.position.y, 0);
    this.barWidth = layout.progress.size.width;

    // 徽记：外圆金环 + 内圆深底 + 首字（Graphics 画圆，与转生徽记同风格）
    const badge = UiHelper.createNode(layout.badge.name, layout.badge.position, layout.badge.size);
    const g = badge.addComponent(Graphics);
    g.fillColor = T.gold[3];
    g.circle(0, 0, layout.badge.size.width / 2);
    g.fill();
    g.fillColor = T.surface[3];
    g.circle(0, 0, layout.badge.size.width / 2 - 2);
    g.fill();
    this.badgeGlyph = this.addLabelNode(layout.badge.glyph, "", new Vec2(0, 0), new Size(layout.badge.size.width, layout.badge.size.height), layout.badge.fontSize, T.gold[4]);
    badge.addChild(this.badgeGlyph.node);
    this.addChild(badge);

    this.tier = this.addLabel("noble_tier_label", layout.tier.position, layout.tier.size, layout.tier.fontSize, T.gold[4]);
    // 进度底条（弱色满宽）与填充条（金色，初始满宽，update 时按 ratio 收窄）
    const barBg = UiHelper.createNode(layout.progress.bg, layout.progress.position, layout.progress.size);
    const bgG = barBg.addComponent(Graphics);
    bgG.fillColor = T.text[4];
    bgG.rect(-this.barWidth / 2, -layout.progress.size.height / 2, this.barWidth, layout.progress.size.height);
    bgG.fill();
    this.addChild(barBg);
    this.barFill = UiHelper.createNode(layout.progress.fill, layout.progress.position, layout.progress.size);
    const fillG = this.barFill.addComponent(Graphics);
    fillG.fillColor = T.gold[3];
    fillG.rect(-this.barWidth / 2, -layout.progress.size.height / 2, this.barWidth, layout.progress.size.height);
    fillG.fill();
    this.addChild(this.barFill);
    this.progress = this.addLabel("noble_progress_label", layout.progressText.position, layout.progressText.size, layout.progressText.fontSize, T.text[3]);
    this.rebirth = this.addLabel("noble_rebirth_label", layout.rebirth.position, layout.rebirth.size, layout.rebirth.fontSize, T.text[3]);
    this.refresh(role);
  }

  private addLabel(name: string, position: Vec2, size: Size, fontSize: number, color: Color): Label {
    const label = this.addLabelNode(name, "", position, size, fontSize, color);
    this.addChild(label.node);
    return label;
  }

  private addLabelNode(name: string, text: string, position: Vec2, size: Size, fontSize: number, color: Color): Label {
    const node = UiHelper.createLabel(name, text, color, fontSize, position, size);
    return node.getComponent(Label)!;
  }

  /** 权威快照到达时刷新（档位 / 额度 / 转生次数），与角色信息弹窗的属性刷新同一出口 */
  refresh(role: Role): void {
    const text = nobleDisplayTextOf(role);
    if (this.badgeGlyph) this.badgeGlyph.string = text.badge;
    if (this.tier) this.tier.string = text.tier;
    if (this.progress) this.progress.string = text.progress;
    if (this.rebirth) this.rebirth.string = text.rebirth;
    const fill = this.barFill;
    if (fill) {
      const width = Math.max(0, this.barWidth * text.ratio);
      fill.getComponent(UITransform)?.setContentSize(width, roleInfoDialogLayout.nobleInfo.progress.size.height);
      // Graphics 以节点中心画满矩形；左移补偿使填充从底条左缘开始长
      fill.setPosition(-(this.barWidth - width) / 2, roleInfoDialogLayout.nobleInfo.progress.position.y, 0);
    }
  }
}
