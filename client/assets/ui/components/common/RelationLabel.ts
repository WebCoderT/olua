import { _decorator, Component, Label, Node } from "cc";
import { getRelationColor, type RelationKind } from "../../../configs/social";
import { T } from "../../../configs/layout/tokens";

const { ccclass, property } = _decorator;

/**
 * 关系色文字（名字颜色跟着「我与他」的关系走）
 *
 * 为什么要有这个组件：**名字颜色是数据**（敌人红 / 黑名单灰 / 好友绿），不是版式 ——
 * prefab 只能烘一个静态色，运行时按关系换色就得写 `label.color = …`，而那条调用在
 * `audit-ui-prefab-only` 里与「手拼样式」同罪（新文件零容忍，一处都不许有）。
 *
 * 把这件**唯一**的换色动作收进一个绘制组件里，等于给「关系色」开一个明确的出口：
 * - 配色表只在 `configs/social.getRelationColor`（判定优先级也在那一份注释里）；
 * - 消费方（列表行 / 聊天行）只调 `setRelation(kind)`，传的是**数据**；
 * - 未给关系（帮会成员、申请人这类「无所谓关系」的行）用 `text-1` 主文字色。
 *
 * 与 `TabItem` / `FillRect` 同性质：组件按自身数据画自己的文字色，不是替别人拼第二份 UI。
 */
@ccclass("RelationLabel")
export default class RelationLabel extends Component {
  /** 真正显示文字的那枚 Label（`TextLabel.prefab` 实例的根节点，Label 现取） */
  @property({ type: Node })
  public labelNode: Node | null = null;

  /** 当前关系（null = 不上关系色，用主文字色） */
  private relation: RelationKind | null = null;

  public get label(): Label | null {
    return this.labelNode?.getComponent(Label) ?? null;
  }

  /** 换关系（数据入口：只认 `configs/social` 的七种关系） */
  public setRelation(relation: RelationKind | null): void {
    this.relation = relation;
    this.paint();
  }

  public getRelation(): RelationKind | null {
    return this.relation;
  }

  protected onLoad(): void {
    // prefab 里烘的静态色只是「编辑器里看得见」，运行时以关系为准再落一次
    this.paint();
  }

  private paint(): void {
    const label = this.label;
    if (!label) return;
    label.color = this.relation ? getRelationColor(this.relation) : T.text[1];
  }
}
