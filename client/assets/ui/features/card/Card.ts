import { _decorator, Color, Component, Label, Node, Prefab } from "cc";
import { T } from "../../../configs/tokens";
import { setTint } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/** 历史调用签名里的规格占位（#2283 起样式唯一来源是 prefab，不再读这些字段） */
export interface CardSpec {
  cardSize?: unknown;
  radius?: number;
  stepSize?: number;
  stepFontSize?: number;
  cardFontSize?: number;
  stateFontSize?: number;
  fill?: Color;
  fillSelected?: Color;
  borderColor?: Color;
  borderSelected?: Color;
  selectedColor?: Color;
  activeColor?: Color;
  lockedColor?: Color;
  stepRing?: Color;
  stepFill?: Color;
  stepText?: Color;
  stepFillSelected?: Color;
  stepTextSelected?: Color;
  borderWidth?: number;
}

/**
 * 通用成长卡的 View（#2283）
 *
 * 底板 / 描边已烘进 `Card.prefab`；阶号圆徽节点已删除，组件只写动态文案、按
 * selected 切两张底板 active、绑事件。文本色随状态走 `configs/tokens` 的档位数据，
 * 字号在 prefab 里烘死。
 * 缺 prefab 烘焙件或缺 Label 一律 fail-fast。
 */
@ccclass("Card")
export default class Card extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void { Card.prefab = prefab; }
  public static getPrefab(): Prefab | null { return Card.prefab; }

  @property public step: number = 0;
  @property public label: string = "";
  @property public stateText: string = "";
  @property public activated: boolean = true;
  @property public selected: boolean = false;

  /** [0] 普通底板 [1] 选中底板；其余是编辑器遗留空槽，已不再使用 */
  @property({ type: [Node] })
  public bakedNodes: Node[] = [];

  @property({ type: Node }) public stepLabelNode: Node | null = null;
  @property({ type: Node }) public nameLabelNode: Node | null = null;
  @property({ type: Node }) public stateLabelNode: Node | null = null;

  public get stepLabel(): Label | null { return this.stepLabelNode?.getComponent(Label) ?? null; }
  public get nameLabel(): Label | null { return this.nameLabelNode?.getComponent(Label) ?? null; }
  public get stateLabel(): Label | null { return this.stateLabelNode?.getComponent(Label) ?? null; }

  public isComplete(): boolean {
    // 阶徽节点已删除：只认两张底板和三个 Label，其余 bakedNodes 空槽不再参与校验。
    return !!this.bakedNodes[0] && !!this.bakedNodes[1] && !!this.stepLabel && !!this.nameLabel && !!this.stateLabel;
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[card] 缺烘焙底板或三个 Label（#2283 fail-fast）");
    this.applyState();
  }

  /** 兼容旧调用签名：`spec` 仅占位（样式以 prefab 为准） */
  public apply(_spec: CardSpec, step: number, label: string, stateText: string, activated: boolean, selected: boolean): void {
    this.applyData(step, label, stateText, activated, selected);
  }

  public applyData(step: number, label: string, stateText: string, activated: boolean, selected: boolean): void {
    this.step = step;
    this.label = label;
    this.stateText = stateText;
    this.activated = activated;
    this.selected = selected;
    if (!this.isComplete()) throw new Error("[card] 缺烘焙底板或三个 Label（#2283 fail-fast）");
    this.applyState();
  }

  /** 只切状态（step / 名称不变，状态文案与选中态变） */
  public setState(activated: boolean, selected: boolean, stateText: string): void {
    this.activated = activated;
    this.selected = selected;
    this.stateText = stateText;
    if (!this.isComplete()) throw new Error("[card] 缺烘焙底板或三个 Label（#2283 fail-fast）");
    this.applyState();
  }

  private applyState(): void {
    // prefab 里 selected 曾被编辑器误序列化成节点引用；只有布尔 true 才算选中。
    const sel = this.selected === true;
    // 阶徽节点已删除：只切两张底板，不再碰 bakedNodes 的空槽。
    this.bakedNodes[0]!.active = !sel;
    this.bakedNodes[1]!.active = sel;
    this.stepLabel!.string = `${this.step}`;
    this.nameLabel!.string = this.label;
    this.stateLabel!.string = this.stateText;
    // 档位来自 activated / selected 业务数据，色值只在 configs/tokens；
    // 阶号文字固定普通色，选中态不换色（Card_step_label 的选中态已删除）。
    setTint(this.stepLabel!, T.text[3]);
    setTint(this.nameLabel!, sel ? T.gold[4] : this.activated ? Color.WHITE : T.text[4]);
    setTint(this.stateLabel!, this.activated ? T.jade : T.text[4]);
  }
}
