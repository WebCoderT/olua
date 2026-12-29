import { _decorator, Component, Label, Node } from "cc";
import { getRelationColor, type RelationKind } from "../../../configs/social";
import { T } from "../../../configs/tokens";
import { setTint } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/**
 * 关系色文字（名字颜色跟着「我与他」的关系走）
 *
 * 为什么要有这个组件：**名字颜色是数据**（敌人红 / 黑名单灰 / 好友绿），不是版式。
 * #2283 把静态字号 / 几何收进 prefab 后，这里只做一次数据着色：
 * - 配色表只在 `configs/social.getRelationColor`（判定优先级也在那一份注释里）；
 * - 消费方（列表行 / 聊天行）只调 `setRelation(kind)`，传的是**数据**；
 * - 未给关系（帮会成员、申请人这类「无所谓关系」的行）用 `text-1` 主文字色。
 *
 * 只给已烘在 prefab 里的 Label 着数据色，不建节点、不改字号 / 几何。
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
    setTint(label, this.relation ? getRelationColor(this.relation) : T.text[1]);
  }
}
