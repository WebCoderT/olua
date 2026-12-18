import { _decorator, Button, Component, Label, Node, Prefab, Sprite } from "cc";
import { buttonTone, type ToneKey } from "../../../configs/sizes";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import { setTint } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/**
 * 按钮 View（#2283）
 *
 * 底板 / 亮带 / 1px 描边已烘进 `lib/PrimaryButton.prefab` 的图片底（Sprite）与静态节点；
 * 静态几何 / 配色由 prefab 决定，缺 prefab 或缺 Label 一律 fail-fast。
 * 只写动态文案、按按钮色调数据着色、可用态与事件。
 * 文案由 props 落到 Label：嵌套实例改不到第二层子件，与 MenuRow 同一套。
 */
@ccclass("ToneButton")
export default class ToneButton extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void { ToneButton.prefab = prefab; }
  public static getPrefab(): Prefab | null { return ToneButton.prefab; }

  @property public tone: ToneKey = "primary";
  @property public text: string = "";
  @property({ type: Node }) public labelNode: Node | null = null;

  public get label(): Label | null {
    return this.labelNode?.getComponent(Label) ?? null;
  }

  private interactable = true;

  public isComplete(): boolean {
    return !!this.label && !!this.node.getComponent(Sprite);
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[tone-button] prefab 缺图片底或 Label 子件（#2283 fail-fast）");
    if (this.text) this.label!.string = this.text;
    this.applyLabelColor();
  }

  protected start(): void {
    SoundManager.bindClick(this.node);
    blockClickThrough(this.node);
  }

  public setText(text: string): void {
    if (!this.isComplete()) throw new Error("[tone-button] prefab 缺图片底或 Label 子件（#2283 fail-fast）");
    this.text = text;
    this.label!.string = text;
  }

  public onTap(handler: () => void, target?: unknown): void {
    blockClickThrough(this.node);
    this.node.on(Node.EventType.TOUCH_END, () => {
      if (this.interactable) handler.call(target);
    }, target);
  }

  public setTone(tone: ToneKey): void {
    this.tone = tone;
    if (!this.isComplete()) throw new Error("[tone-button] prefab 缺图片底或 Label 子件（#2283 fail-fast）");
    this.applyLabelColor();
  }

  public setInteractable(on: boolean): void {
    if (this.interactable === on) return;
    this.interactable = on;
    const button = this.node.getComponent(Button);
    if (button) button.interactable = on;
    if (!this.isComplete()) throw new Error("[tone-button] prefab 缺图片底或 Label 子件（#2283 fail-fast）");
    this.applyLabelColor();
  }

  public isInteractable(): boolean { return this.interactable; }

  /** 色调 / 可用态来自业务数据，色值只在 configs/sizes.buttonTone */
  private applyLabelColor(): void {
    const tone = this.interactable ? buttonTone[this.tone] : buttonTone.disabled;
    setTint(this.label!, tone.text);
  }
}
