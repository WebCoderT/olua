import { _decorator, Color, Component, Label, Node, Prefab, Sprite } from "cc";
import { T } from "../../../configs/tokens";
import { markClickThrough } from "../../utils/input/UiHit";
import { setTint } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/**
 * 角标 View（#2283）
 *
 * 胶囊底板 / 1px 内缩边烘成两枚静态 `cc.Sprite`（白形状 PNG + 静态着色），
 * 字号烘在 prefab 的 Label 上。组件只写文案与数据色：`full` / `tone` 是业务数据，
 * 只给已烘 Sprite / Label 着数据色，不改几何 / 字号。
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
    setTint(border, palette.border);
    setTint(fill, palette.fill);
    this.bakedNodes[0].active = this.showPlate;
    this.bakedNodes[1].active = this.showPlate;
    // 满叠 / tone 来自业务数据，配色只在 prefab 与 configs/tokens 的档位
    setTint(this.label!, !this.showPlate && this.full ? T.ember[4] : palette.text);
  }
}

/** 设计稿 BADGE 六档的 fill/border/text 配色，唯一来源 = T.badge token */
export const badgeTone: Record<BadgeTone, { fill: Color; border: Color; text: Color }> = T.badge;
export type BadgeTone = "default" | "gold" | "jade" | "ember" | "amber" | "muted";
