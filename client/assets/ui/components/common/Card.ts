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
 * 底板 / 描边 / 阶号圆徽的两种状态已由 `gen-common-control-baked.cjs` 合成静态 PNG 烘进
 * `Card.prefab`；组件只写动态文案、按 activated/selected 切烘焙节点 active、绑事件。
 * 文本色随状态走 `configs/tokens` 的档位数据，字号在 prefab 里烘死。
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

  /** [0] 普通底板 [1] 选中底板 [2] 普通阶环 [3] 普通阶底 [4] 选中阶环 [5] 选中阶底 */
  @property({ type: [Node] })
  public bakedNodes: Node[] = [];

  @property({ type: Node }) public stepLabelNode: Node | null = null;
  @property({ type: Node }) public nameLabelNode: Node | null = null;
  @property({ type: Node }) public stateLabelNode: Node | null = null;

  public get stepLabel(): Label | null { return this.stepLabelNode?.getComponent(Label) ?? null; }
  public get nameLabel(): Label | null { return this.nameLabelNode?.getComponent(Label) ?? null; }
  public get stateLabel(): Label | null { return this.stateLabelNode?.getComponent(Label) ?? null; }

  public isComplete(): boolean {
    return this.bakedNodes.length >= 6 && !!this.stepLabel && !!this.nameLabel && !!this.stateLabel;
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[card] 缺烘焙底板 / 阶徽或三个 Label（#2283 fail-fast）");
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
    if (!this.isComplete()) throw new Error("[card] 缺烘焙底板 / 阶徽或三个 Label（#2283 fail-fast）");
    this.applyState();
  }

  /** 只切状态（step / 名称不变，状态文案与选中态变） */
  public setState(activated: boolean, selected: boolean, stateText: string): void {
    this.activated = activated;
    this.selected = selected;
    this.stateText = stateText;
    if (!this.isComplete()) throw new Error("[card] 缺烘焙底板 / 阶徽或三个 Label（#2283 fail-fast）");
    this.applyState();
  }

  private applyState(): void {
    const sel = this.selected;
    for (let i = 0; i < 6; i++) {
      const node = this.bakedNodes[i];
      node.active = i < 2 ? (i === 1 ? sel : !sel) : i < 4 ? !sel : sel;
    }
    this.stepLabel!.string = `${this.step}`;
    this.nameLabel!.string = this.label;
    this.stateLabel!.string = this.stateText;
    // 档位来自 activated / selected 业务数据，色值只在 configs/tokens
    setTint(this.stepLabel!, sel ? T.text.onGold : T.text[3]);
    setTint(this.nameLabel!, sel ? T.gold[4] : this.activated ? Color.WHITE : T.text[4]);
    setTint(this.stateLabel!, this.activated ? T.jade : T.text[4]);
  }
}
