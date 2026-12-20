import { _decorator, Component, Label, Node } from "cc";
import { T } from "../../../configs/tokens";
import { HAS_MOUSE, trackUiPress } from "../../utils/input/Pointer";
import { blockClickThrough } from "../../utils/input/UiHit";
import { setTint } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/**
 * 右键菜单行的 View（#2283）
 *
 * 悬停底色（普通 / 危险）已烘成两枚静态 `cc.Sprite` 子件，行高 / 圆角 / 字号都在 prefab；
 * 组件只写动态文案、按 danger × hover 切 active、绑点击与悬停事件。
 * 文本色随 danger/hover 走 `configs/tokens` 的档位数据，不在代码里写色值常量。
 */
@ccclass("MenuRow")
export default class MenuRow extends Component {
  @property public iconText: string = "";
  @property public labelText: string = "";
  @property public hintText: string = "";

  @property({ type: Node }) public iconNode: Node | null = null;
  @property({ type: Node }) public labelNode: Node | null = null;
  @property({ type: Node }) public hintNode: Node | null = null;
  /** 普通 / 危险悬停底（prefab 具名字段 normal / danger，烘成静态 Sprite） */
  @property({ type: Node }) public normal: Node | null = null;
  @property({ type: Node }) public danger: Node | null = null;

  public get icon(): Label | null { return this.iconNode?.getComponent(Label) ?? null; }
  public get label(): Label | null { return this.labelNode?.getComponent(Label) ?? null; }
  public get hint(): Label | null { return this.hintNode?.getComponent(Label) ?? null; }

  /** 危险档业务状态（与 prefab 的 danger 节点字段区分开） */
  private isDanger = false;
  private interactable = true;
  private hovering = false;

  public isComplete(): boolean {
    return !!(this.normal && this.danger && this.icon && this.label && this.hint);
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[menu-row] prefab 缺三个 Label 或悬停底板（#2283 fail-fast）");
    if (this.iconText) this.icon!.string = this.iconText;
    if (this.labelText) this.label!.string = this.labelText;
    if (this.hintText) this.hint!.string = this.hintText;
    if (this.hintNode) this.hintNode.active = this.hintText.length > 0;
    this.applyState();
  }

  protected onEnable(): void {
    if (HAS_MOUSE) {
      trackUiPress(this.node);
      this.node.on(Node.EventType.MOUSE_ENTER, this.onHoverIn, this);
      this.node.on(Node.EventType.MOUSE_LEAVE, this.onHoverOut, this);
    }
  }

  protected onDisable(): void {
    if (HAS_MOUSE) {
      this.node.off(Node.EventType.MOUSE_ENTER, this.onHoverIn, this);
      this.node.off(Node.EventType.MOUSE_LEAVE, this.onHoverOut, this);
    }
    this.hovering = false;
  }

  public setRow(icon: string, label: string, hint: string, danger: boolean): void {
    if (!this.isComplete()) throw new Error("[menu-row] prefab 缺三个 Label 或悬停底板（#2283 fail-fast）");
    this.isDanger = danger;
    this.icon!.string = icon;
    this.label!.string = label;
    this.hint!.string = hint;
    this.hintNode!.active = hint.length > 0;
    this.applyState();
  }

  public setInteractable(on: boolean): void {
    if (this.interactable === on) return;
    this.interactable = on;
    if (!on) this.hovering = false;
    this.applyState();
  }

  public isInteractable(): boolean { return this.interactable; }

  public onTap(handler: () => void, target?: unknown): void {
    blockClickThrough(this.node);
    this.node.on(Node.EventType.TOUCH_END, () => {
      if (this.interactable) handler.call(target);
    }, target);
  }

  private onHoverIn(): void {
    if (!this.interactable || this.hovering) return;
    this.hovering = true;
    this.applyState();
  }

  private onHoverOut(): void {
    if (!this.hovering) return;
    this.hovering = false;
    this.applyState();
  }

  private applyState(): void {
    const hover = this.hovering && this.interactable;
    this.normal!.active = hover && !this.isDanger;
    this.danger!.active = hover && this.isDanger;
    // danger / hover 是业务与交互状态，色值只在 configs/tokens
    setTint(this.icon!, this.isDanger ? T.ember[3] : T.gold[3]);
    setTint(this.label!, this.isDanger ? T.ember[4] : this.hovering ? T.text[1] : T.text[2]);
    setTint(this.hint!, T.text[4]);
  }
}
