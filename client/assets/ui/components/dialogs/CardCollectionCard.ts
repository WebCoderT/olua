import { _decorator, Component, Label, Node, Sprite } from "cc";
import UiHelper from "../../helpers/UiHelper";
import type { CardCollectionEntry } from "../../../configs/cardCollection";

const { ccclass, property } = _decorator;

/**
 * 卡片收集弹窗里的**单张卡片**视图契约
 *
 * 卡面作为整张卡的底图铺满区域，底部三行文字（名称 / 等级 / 升级进度）全烘在
 * `CardCollectionCard.prefab`。本组件只写动态数据，不建 UI、不写样式。
 */
@ccclass("CardCollectionCard")
export default class CardCollectionCard extends Component {
  @property({ type: Node })
  public imageNode: Node | null = null;
  public get image(): Sprite | null {
    return this.imageNode?.getComponent(Sprite) ?? null;
  }
  @property({ type: Node })
  public nameNode: Node | null = null;
  public get nameLabel(): Label | null {
    return this.nameNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public levelNode: Node | null = null;
  public get levelLabel(): Label | null {
    return this.levelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public upgradeCurrentNode: Node | null = null;
  public get upgradeCurrentLabel(): Label | null {
    return this.upgradeCurrentNode?.getComponent(Label) ?? null;
  }

  public isComplete(): boolean {
    return !!(this.image && this.nameLabel && this.levelLabel && this.upgradeCurrentLabel);
  }

  /** 只写数据；卡面帧异步回填到 prefab 里那枚 Sprite 上。 */
  public apply(data: CardCollectionEntry): void {
    if (this.nameLabel) this.nameLabel.string = data.name;
    if (this.levelLabel) this.levelLabel.string = data.level == null ? "" : `Lv.${data.level}`;
    if (this.upgradeCurrentLabel) {
      // 没收集也要显示升到 1 级的进度（0/1）；满级时显示 count/count。
      const current = data.upgradeCurrent ?? 0;
      const need = data.upgradeNeed && data.upgradeNeed > 0 ? data.upgradeNeed : Math.max(1, current);
      this.upgradeCurrentLabel.string = `${current}/${need}`;
    }
    const sprite = this.image;
    if (sprite) UiHelper.loadSprite(data.icon || `card/${data.id}`, (frame) => {
      if (sprite.node?.isValid) sprite.spriteFrame = frame;
    });
  }
}
