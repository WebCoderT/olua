import { _decorator, Component, Label, Node, Sprite } from "cc";
import UiHelper from "../../helpers/UiHelper";
import Badge from "../common/Badge";

const { ccclass, property } = _decorator;

/**
 * 抽奖窗的一格奖品（#1977，28 号稿密排网格的客户端版）
 *
 * 骨架本体是 `ui/prefabs/dialogs/LotteryItemCell.prefab`（生成器
 * `gen-lottery-dialog-prefabs.cjs` 是唯一来源）：root（本组件 + UITransform，56×94）
 * + `lib/Slot` 品质框（50×50）+ `SpriteSlot` 图标 + `lib/Badge` 件数角标
 * + 名称 / 概率两个 Label。网格里一格一份样式（GRID Layout 自动换列），
 * 运行时按奖池物品（或开奖结果）实例化 N 份。
 *
 * **代码只传数据**：四个字段全是「写 string / 换图（spriteFrame 是数据）」，
 * 几何与配色都在 prefab —— 结果视图的格概率留空（`chanceText` 传空串），
 * 格子样式不因视图切换而变化。
 */
@ccclass("LotteryItemCell")
export default class LotteryItemCell extends Component {
  @property({ type: Node })
  public iconNode: Node | null = null;
  /** 图标槽上的 Sprite（SpriteSlot 实例，运行时换帧） */
  public get icon(): Sprite | null {
    return this.iconNode?.getComponent(Sprite) ?? null;
  }

  /** 件数角标（lib/Badge 纯文字档，运行时写「x3」） */
  @property({ type: Node })
  public badgeNode: Node | null = null;
  public get badge(): Badge | null {
    return this.badgeNode?.getComponent(Badge) ?? null;
  }

  @property({ type: Node })
  public nameLabelNode: Node | null = null;
  public get nameLabel(): Label | null {
    return this.nameLabelNode?.getComponent(Label) ?? null;
  }

  @property({ type: Node })
  public chanceLabelNode: Node | null = null;
  public get chanceLabel(): Label | null {
    return this.chanceLabelNode?.getComponent(Label) ?? null;
  }

  /**
   * 套用一格数据（只写 string 与图标帧，样式归 prefab）
   *
   * @param icon 图标路径（good.icon，空串 = 不换图）
   * @param name 物品名（装备含前后缀，取自 configs/items 的物品总表）
   * @param countText 件数文案（「x3」，写进 Badge 角标）
   * @param chanceText 概率文案（「概率 12.5%」；结果视图传空串）
   */
  public apply(icon: string, name: string, countText: string, chanceText: string) {
    if (this.nameLabel) this.nameLabel.string = name;
    if (this.chanceLabel) this.chanceLabel.string = chanceText;
    // 结果弹窗只显示图标 / 件数 / 名称，概率行整行隐藏（#1989）
    if (this.chanceLabelNode) this.chanceLabelNode.active = chanceText.length > 0;
    if (this.badge) this.badge.setText(countText);
    // 池化复用时新条目可能没有图标：必须清掉上一格残留的 spriteFrame，否则显示串图
    if (this.icon) {
      if (!icon) {
        this.icon.spriteFrame = null;
        return;
      }
      UiHelper.loadSprite(icon, (frame) => {
        if (!this.isValid || !this.iconNode) return;
        const target = this.iconNode.getComponent(Sprite);
        if (target) target.spriteFrame = frame;
      });
    }
  }
}
