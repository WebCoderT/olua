import { bindIcon } from "../../helpers/parts/dialog-primitives";
import { _decorator, Component, Label, Node, Sprite } from "cc";
import type { CardCollectionEntry } from "../../../configs/cardCollection";
import { cardBonusText } from "../../../configs/cardCollection";

const { ccclass, property } = _decorator;

/**
 * 卡片收集弹窗里的**单张卡片**视图契约
 *
 * 卡面作为整张卡的底图铺满区域，底部文字（名称 / 等级 / 升级进度 / 当前属性加成）
 * 全烘在 `CardCollectionCard.prefab`。本组件只写动态数据，不建 UI、不写样式。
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
  /**
   * 当前星级的累计属性加成（如「最大血量 +300」），文案节点由 prefab 挂入。
   * 未挂时只跳过这一行，不影响原有四件引用与弹窗打开；挂上后自动生效。
   */
  @property({ type: Node })
  public bonusNode: Node | null = null;
  public get bonusLabel(): Label | null {
    return this.bonusNode?.getComponent(Label) ?? null;
  }

  /** 必填契约字段（bonusNode 可选，缺了只跳过属性加成那一行） */
  public static readonly contractFields = [
    "imageNode",
    "nameNode",
    "levelNode",
    "upgradeCurrentNode",
  ] as const;

  /** 缺失的 @property 名单（只报真正没拖入的那几件） */
  public missingRefs(): string[] {
    const missing: string[] = CardCollectionCard.contractFields.filter((key) => !this[key]);
    if (this.imageNode && !this.image) missing.push("imageNode(Sprite)");
    if (this.nameNode && !this.nameLabel) missing.push("nameNode(Label)");
    if (this.levelNode && !this.levelLabel) missing.push("levelNode(Label)");
    if (this.upgradeCurrentNode && !this.upgradeCurrentLabel) missing.push("upgradeCurrentNode(Label)");
    return missing;
  }

  public isComplete(): boolean {
    return this.missingRefs().length === 0;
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
    if (this.bonusLabel) {
      this.bonusLabel.string = cardBonusText(data.id, data.attrKey, data.level ?? 0);
    }
    bindIcon(this.imageNode, data.icon || `card/${data.id}`);
  }
}
