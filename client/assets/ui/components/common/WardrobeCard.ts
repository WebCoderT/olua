import { _decorator, Color, Component, Label, Node } from "cc";
import { T } from "../../../configs/tokens";
import { setTint } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/**
 * 总览左栏卡片的 View（#2283）
 *
 * 底板 / 阶徽等静态件已由用户在 prefab 里删除，组件不再持有或切换这些节点；
 * 三种徽标（佩戴 / 生效 / 圆点）仍在 prefab 里按 active 切换。
 * 本组件只写 step / 名称 / 徽标 / 拥有 / 选中数据；文本色按状态取 `configs/tokens`
 * 的档位数据，字号 / 几何 / 底板配色全在 prefab。
 */
@ccclass("WardrobeCard")
export default class WardrobeCard extends Component {
  @property public stepText: string = "1";
  @property public label: string = "";
  @property public badge: "none" | "wear" | "effective" | "dot" = "none";
  @property public owned: boolean = true;
  @property public selected: boolean = false;
  @property public none: boolean = false;

  @property({ type: Node }) public stepLabelNode: Node | null = null;
  @property({ type: Node }) public nameLabelNode: Node | null = null;
  @property({ type: Node }) public wearPillNode: Node | null = null;
  @property({ type: Node }) public effectivePillNode: Node | null = null;
  @property({ type: Node }) public dotNode: Node | null = null;

  public get stepLabel(): Label | null { return this.stepLabelNode?.getComponent(Label) ?? null; }
  public get nameLabel(): Label | null { return this.nameLabelNode?.getComponent(Label) ?? null; }

  public applyData(stepText: string, label: string, badge: "none" | "wear" | "effective" | "dot", owned: boolean, selected: boolean, none = false): void {
    this.stepText = stepText;
    this.label = label;
    this.badge = badge;
    this.owned = owned;
    this.selected = selected;
    this.none = none;
    this.applyState();
  }

  public setSelected(selected: boolean): void {
    this.selected = selected;
    this.applyState();
  }

  private applyState(): void {
    // prefab 里 selected 曾被编辑器误序列化成节点引用；只有布尔 true 才算选中。
    const sel = this.selected === true;
    if (this.stepLabel) {
      this.stepLabel.string = this.stepText;
      setTint(this.stepLabel, sel ? T.text.onGold : T.text[3]);
    }
    if (this.nameLabel) {
      this.nameLabel.string = this.label;
      setTint(this.nameLabel, sel ? T.gold[4] : this.none ? T.text[3] : this.owned ? Color.WHITE : T.text[4]);
    }
    if (this.wearPillNode) this.wearPillNode.active = this.badge === "wear";
    if (this.effectivePillNode) this.effectivePillNode.active = this.badge === "effective";
    if (this.dotNode) this.dotNode.active = this.badge === "dot";
  }
}
