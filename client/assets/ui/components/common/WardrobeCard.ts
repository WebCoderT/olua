import { _decorator, Color, Component, Label, Node } from "cc";
import { T } from "../../../configs/tokens";
import { setTint } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/**
 * 总览左栏卡片的 View（#2283）
 *
 * 底板 / 阶徽两态已烘成静态 PNG 子件，三种徽标（佩戴 / 生效 / 圆点）也仍在 prefab 里按
 * active 切换；本组件只写 step / 名称 / 徽标 / 拥有 / 选中数据。
 * 文本色按状态取 `configs/tokens` 的档位数据，字号 / 几何 / 底板配色全在 prefab。
 */
@ccclass("WardrobeCard")
export default class WardrobeCard extends Component {
  @property public stepText: string = "1";
  @property public label: string = "";
  @property public badge: "none" | "wear" | "effective" | "dot" = "none";
  @property public owned: boolean = true;
  @property public selected: boolean = false;
  @property public none: boolean = false;

  /** [0] 普通底板 [1] 选中底板 [2] 普通阶环 [3] 普通阶底 [4] 选中阶环 [5] 选中阶底 */
  @property({ type: [Node] })
  public bakedNodes: Node[] = [];
  @property({ type: Node }) public stepLabelNode: Node | null = null;
  @property({ type: Node }) public nameLabelNode: Node | null = null;
  @property({ type: Node }) public wearPillNode: Node | null = null;
  @property({ type: Node }) public effectivePillNode: Node | null = null;
  @property({ type: Node }) public dotNode: Node | null = null;

  public get stepLabel(): Label | null { return this.stepLabelNode?.getComponent(Label) ?? null; }
  public get nameLabel(): Label | null { return this.nameLabelNode?.getComponent(Label) ?? null; }

  public isComplete(): boolean {
    return this.bakedNodes.length >= 6 && !!this.stepLabel && !!this.nameLabel
      && !!this.wearPillNode && !!this.effectivePillNode && !!this.dotNode;
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[wardrobe-card] 缺烘焙底板 / 阶徽或徽标节点（#2283 fail-fast）");
    this.applyState();
  }

  public applyData(stepText: string, label: string, badge: "none" | "wear" | "effective" | "dot", owned: boolean, selected: boolean, none = false): void {
    this.stepText = stepText;
    this.label = label;
    this.badge = badge;
    this.owned = owned;
    this.selected = selected;
    this.none = none;
    if (!this.isComplete()) throw new Error("[wardrobe-card] 缺烘焙底板 / 阶徽或徽标节点（#2283 fail-fast）");
    this.applyState();
  }

  public setSelected(selected: boolean): void {
    this.selected = selected;
    if (!this.isComplete()) throw new Error("[wardrobe-card] 缺烘焙底板 / 阶徽或徽标节点（#2283 fail-fast）");
    this.applyState();
  }

  private applyState(): void {
    const sel = this.selected;
    for (let i = 0; i < 6; i++) {
      const node = this.bakedNodes[i];
      node.active = i < 2 ? (i === 1 ? sel : !sel) : i < 4 ? !sel : sel;
    }
    this.stepLabel!.string = this.stepText;
    this.nameLabel!.string = this.label;
    setTint(this.stepLabel!, sel ? T.text.onGold : T.text[3]);
    setTint(this.nameLabel!, sel ? T.gold[4] : this.none ? T.text[3] : this.owned ? Color.WHITE : T.text[4]);
    this.wearPillNode!.active = this.badge === "wear";
    this.effectivePillNode!.active = this.badge === "effective";
    this.dotNode!.active = this.badge === "dot";
  }
}
