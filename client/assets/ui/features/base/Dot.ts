import { _decorator, Color, Component, Label, Node, Prefab, Sprite } from "cc";
import { T } from "../../../configs/tokens";
import { markClickThrough } from "../../utils/input/UiHit";
import { setTint } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/**
 * 提示红点 View（#2283）
 *
 * 圆点 / 描边烘成静态 `cc.Sprite`，数字字号烘在 prefab 的 Label 上；几何与字号
 * 全部由 prefab 决定。`setText` 只写数字 + 切 Label active，`setTone` 只按业务数据
 * 给已烘 Sprite / Label 着数据色，色值来自 configs/tokens。
 */
@ccclass("Dot")
export default class Dot extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void { Dot.prefab = prefab; }
  public static getPrefab(): Prefab | null { return Dot.prefab; }

  @property public tone: DotTone = "ember";
  @property({ type: Node }) public labelNode: Node | null = null;
  @property({ type: [Node] }) public bakedNodes: Node[] = [];

  public get label(): Label | null { return this.labelNode?.getComponent(Label) ?? null; }

  public isComplete(): boolean {
    return !!this.label && this.bakedNodes.length >= 1 && !!this.bakedNodes[0].getComponent(Sprite);
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[dot] prefab 缺 Label 或烘焙圆点（#2283 fail-fast）");
    this.applyState(this.label!.string || "");
  }

  protected start(): void { markClickThrough(this.node); }

  public setText(text: string | null): void {
    if (!this.isComplete()) throw new Error("[dot] prefab 缺 Label 或烘焙圆点（#2283 fail-fast）");
    this.applyState(text ?? "");
  }

  public setVisible(visible: boolean): void {
    if (this.node.active !== visible) this.node.active = visible;
  }

  public setTone(tone: DotTone): void {
    this.tone = tone;
    if (!this.isComplete()) throw new Error("[dot] prefab 缺 Label 或烘焙圆点（#2283 fail-fast）");
    this.applyState(this.label!.string || "");
  }

  private applyState(text: string): void {
    const palette = dotTone[this.tone];
    setTint(this.bakedNodes[0].getComponent(Sprite)!, palette.fill);
    this.label!.string = text;
    setTint(this.label!, palette.text);
    this.labelNode!.active = !!text;
  }
}

/** 提示点四档配色（与按钮 / 角标同一套语义色，唯一来源 = T token） */
export const dotTone: Record<DotTone, { fill: Color; border: Color; text: Color }> = {
  ember: { fill: T.ember[2], border: T.ember[3], text: T.text.onEmber },
  gold: { fill: T.gold[3], border: T.gold[4], text: T.text.onGold },
  jade: { fill: T.jade, border: T.jadeBorder, text: T.text.onGold },
  muted: { fill: T.surface[5], border: T.line[2], text: T.text[2] },
};

export type DotTone = "ember" | "gold" | "jade" | "muted";
