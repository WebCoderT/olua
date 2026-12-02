import { _decorator, Component, Label, Node, Sprite } from "cc";
import UiHelper from "../../helpers/UiHelper";

const { ccclass, property } = _decorator;

/**
 * 抽奖窗的一行奖品（#1818，#1436 ListRow「底板 + 列」范式的抽奖版）
 *
 * 骨架本体是 `ui/prefabs/dialogs/LotteryItemRow.prefab`（生成器
 * `gen-lottery-dialog-prefabs.cjs` 是唯一来源）：root（本组件 + UITransform）
 * + 图标（SpriteSlot 实例）+ 名称 / 件数 / 概率三个 Label。一行一份样式，
 * 运行时按奖池物品（或开奖结果）实例化 N 份。
 *
 * **代码只传数据**：四个字段全是「写 string / 换图（spriteFrame 是数据）」，
 * 几何与配色都在 prefab —— 结果视图的行概率列留空（`chanceText` 传空串），
 * 底板样式不因视图切换而变化。
 */
@ccclass("LotteryItemRow")
export default class LotteryItemRow extends Component {
  @property({ type: Node })
  public iconNode: Node | null = null;
  /** 图标槽上的 Sprite（SpriteSlot 实例，运行时换帧） */
  public get icon(): Sprite | null {
    return this.iconNode?.getComponent(Sprite) ?? null;
  }

  @property({ type: Node })
  public nameLabelNode: Node | null = null;
  public get nameLabel(): Label | null {
    return this.nameLabelNode?.getComponent(Label) ?? null;
  }

  @property({ type: Node })
  public countLabelNode: Node | null = null;
  public get countLabel(): Label | null {
    return this.countLabelNode?.getComponent(Label) ?? null;
  }

  @property({ type: Node })
  public chanceLabelNode: Node | null = null;
  public get chanceLabel(): Label | null {
    return this.chanceLabelNode?.getComponent(Label) ?? null;
  }

  /**
   * 套用一行数据（只写 string 与图标帧，样式归 prefab）
   *
   * @param icon 图标路径（good.icon，空串 = 不换图）
   * @param name 物品名（装备含前后缀，取自 configs/items 的物品总表）
   * @param countText 件数文案（「x3」）
   * @param chanceText 概率文案（「概率 12.5%」；结果视图传空串）
   */
  public apply(icon: string, name: string, countText: string, chanceText: string) {
    if (this.nameLabel) this.nameLabel.string = name;
    if (this.countLabel) this.countLabel.string = countText;
    if (this.chanceLabel) this.chanceLabel.string = chanceText;
    if (icon && this.icon) {
      UiHelper.loadSprite(icon, (frame) => {
        if (!this.isValid || !this.iconNode) return;
        const target = this.iconNode.getComponent(Sprite);
        if (target) target.spriteFrame = frame;
      });
    }
  }
}
