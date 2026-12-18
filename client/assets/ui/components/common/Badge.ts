import { _decorator, Color, Component, Label, Node, Prefab, Sprite } from "cc";
import { T } from "../../../configs/tokens";
import { markClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 角标 View（#2283）
 *
 * 胶囊底板 / 1px 内缩边烘成两枚静态 `cc.Sprite`（白形状 PNG + `_color`），不再运行时
 * `roundRect + fill`；字号烘在 prefab 的 Label 上。组件只写文案与状态色：
 * `full` / `tone` 是数据驱动的状态色白名单，只改已烘 Sprite / Label 的 `_color`。
 */
@ccclass("Badge")
export default class Badge extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void { Badge.prefab = prefab; }
  public static getPrefab(): Prefab | null { return Badge.prefab; }

  @property public tone: BadgeTone = "default";
  @property public showPlate: boolean = false;
  @property public full: boolean = false;
  @property({ type: Node }) public labelNode: Node | null = null;
  /** [0] 胶囊边框 [1] 胶囊填充 */
  @property({ type: [Node] }) public bakedNodes: Node[] = [];

  public get label(): Label | null { return this.labelNode?.getComponent(Label) ?? null; }

  public isComplete(): boolean { return !!this.label && this.bakedNodes.length >= 2; }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[badge] prefab 缺 Label 或两枚烘焙底板（#2283 fail-fast）");
    this.applyState();
  }

  protected start(): void { markClickThrough(this.node); }

  public setText(text: string): void {
    if (!this.label) throw new Error("[badge] prefab 缺 Label（#2283 fail-fast）");
    this.label.string = text;
  }

  public setTone(tone: BadgeTone): void {
    this.tone = tone;
    if (!this.isComplete()) throw new Error("[badge] prefab 缺两枚烘焙底板（#2283 fail-fast）");
    this.applyState();
  }

  public setFull(full: boolean): void {
    this.full = full;
    if (!this.label) throw new Error("[badge] prefab 缺 Label（#2283 fail-fast）");
    this.applyState();
  }

  /** 纯文字 / 胶囊两态：几何烘在 prefab，这里只切 active */
  public setShowPlate(on: boolean): void {
    this.showPlate = on;
    this.applyState();
  }

  private applyState(): void {
    const palette = badgeTone[this.tone];
    const border = this.bakedNodes[0].getComponent(Sprite);
    const fill = this.bakedNodes[1].getComponent(Sprite);
    if (!border || !fill) throw new Error("[badge] 烘焙底板缺 cc.Sprite（#2283 fail-fast）");
    border.color = palette.border;
    fill.color = palette.fill;
    this.bakedNodes[0].active = this.showPlate;
    this.bakedNodes[1].active = this.showPlate;
    // 动态状态色白名单：满叠 / tone 来自数据，色值只在 configs/tokens.badge
    this.label!.color = !this.showPlate && this.full ? T.ember[4] : palette.text;
  }
}

/** 设计稿 BADGE 六档的 fill/border/text 配色，唯一来源 = T.badge token */
export const badgeTone: Record<BadgeTone, { fill: Color; border: Color; text: Color }> = T.badge;
export type BadgeTone = "default" | "gold" | "jade" | "ember" | "amber" | "muted";
