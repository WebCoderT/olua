import { _decorator, Component, Label, Node } from "cc";
import { T } from "../../../configs/tokens";
import { HAS_MOUSE, trackUiPress } from "../../utils/input/Pointer";
import { blockClickThrough } from "../../utils/input/UiHit";
import { setTint } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/**
 * 右键菜单行的 View（#2283 建，2026-12-29 精简为单文案行）
 *
 * `MenuRow.prefab` 只有一枚 `MenuRow_label` 文本节点（120×32，居中）；
 * 行高 / 圆角 / 字号全烘在 prefab，悬停底色节点已删。
 * 组件只写动态文案、绑点击与悬停事件；文本色随 danger/hover 走 `configs/tokens`。
 */
@ccclass("MenuRow")
export default class MenuRow extends Component {
  @property public labelText: string = "";
  @property({ type: Node }) public labelNode: Node | null = null;

  public get label(): Label | null { return this.labelNode?.getComponent(Label) ?? null; }

  /** 危险档业务状态（只影响文字色档位） */
  private isDanger = false;
  private interactable = true;
  private hovering = false;

  public isComplete(): boolean {
    return !!this.label;
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[menu-row] MenuRow.prefab 缺 labelNode（#2283 fail-fast）");
    if (this.labelText) this.label!.string = this.labelText;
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

  public setRow(label: string, danger: boolean): void {
    if (!this.isComplete()) throw new Error("[menu-row] MenuRow.prefab 缺 labelNode（#2283 fail-fast）");
    this.isDanger = danger;
    this.label!.string = label;
    this.applyState();
  }

  public setInteractable(on: boolean): void {
    if (this.interactable === on) return;
    if (!on) this.hovering = false;
    this.interactable = on;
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
    if (!this.interactable) return;
    this.hovering = false;
    this.applyState();
  }

  private applyState(): void {
    // danger / hover 是业务与交互状态，色值只在 configs/tokens
    setTint(this.label!, this.isDanger ? T.ember[4] : this.hovering && this.interactable ? T.text[1] : T.text[2]);
  }
}
