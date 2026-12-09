import { _decorator, Color, Component, Graphics, Label, Node, UITransform } from "cc";
import { T } from "../../../configs/tokens";
import { HAS_MOUSE, trackUiPress } from "../../utils/input/Pointer";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 右键菜单的**行**（#2061，设计稿 38 号 `.ctx-item` 的组件化）
 *
 * 与 `ToneButton` 不是一回事：按钮有底有框、文案居中；菜单行**默认完全透明**，
 * 只有悬停才染一层金（或危险项染朱红），文字左对齐、左侧一枚单字图标、右侧一行小字。
 * 骨架本体是 `ui/prefabs/lib/MenuRow.prefab`：root（本组件 + UITransform + Graphics）
 * + icon / label / hint 三个 `TextLabel` 实例。
 *
 * 纪律（#1810）：**配色全部是 prefab 上的 @property**，本组件只按状态把颜色画到
 * Graphics 上、把颜色赋给 Label，不在这里出现任何色值；行高/宽由 prefab 的
 * UITransform 决定，本组件不摆位、不改尺寸。
 *
 * hover 只在鼠标环境（`HAS_MOUSE`）注册：触屏没有悬停态，注册了也收不到。
 */
@ccclass("MenuRow")
export default class MenuRow extends Component {
  // ── 初始文案（prefab 里烘真实示例；嵌套实例改不到内部 Label，文案收成 props —— 同 ToneButton） ──
  @property
  public iconText: string = "";
  @property
  public labelText: string = "";
  @property
  public hintText: string = "";

  // ── 子件（TextLabel 实例根节点，Label 现取 —— #1676） ──
  @property({ type: Node })
  public iconNode: Node | null = null;
  public get icon(): Label | null {
    return this.iconNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public labelNode: Node | null = null;
  public get label(): Label | null {
    return this.labelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public hintNode: Node | null = null;
  public get hint(): Label | null {
    return this.hintNode?.getComponent(Label) ?? null;
  }

  // ── 配色（烘在 prefab；对应 ui.css `.ctx-item` 的各态） ──
  /** 悬停底色：rgba(194,146,69,.14) */
  @property
  public hoverFill: Color = T.line[1].clone();
  /** 危险项悬停底色：rgba(198,58,32,.18) */
  @property
  public hoverDangerFill: Color = T.overlay.emberHover.clone();
  /** 图标色 gold-3 */
  @property
  public iconColor: Color = T.gold[3].clone();
  /** 危险项图标 ember-3 */
  @property
  public iconDangerColor: Color = T.ember[3].clone();
  /** 主文案 text-2 */
  @property
  public textColor: Color = T.text[2].clone();
  /** 悬停时主文案提亮到 text-1 */
  @property
  public textHoverColor: Color = T.text[1].clone();
  /** 危险项主文案 ember-4 */
  @property
  public textDangerColor: Color = T.ember[4].clone();
  /** 右侧小字 text-4 */
  @property
  public hintColor: Color = T.text[4].clone();
  /** 悬停底圆角（r1，与 `.ctx-item` 的 border-radius 同档） */
  @property
  public radius: number = T.radius.r1;

  /** 当前行是否危险档（丢弃）：影响图标/文字/悬停配色 */
  private danger = false;
  /** 当前行可否点击 */
  private interactable = true;
  /** 鼠标是否悬停在本行 */
  private hovering = false;

  protected onLoad() {
    // 把 props 上的初始文案落到子件（与 ToneButton.text / fontSize 同一套做法）
    // 空串不覆盖：prefab 自带示例文字，单独打开 MenuRow.prefab 时仍看得见内容
    if (this.icon && this.iconText) this.icon.string = this.iconText;
    if (this.label && this.labelText) this.label.string = this.labelText;
    if (this.hint) {
      this.hint.string = this.hintText;
      if (this.hintNode) this.hintNode.active = this.hintText.length > 0;
    }
    this.repaint();
  }

  protected onEnable() {
    if (HAS_MOUSE) {
      // 注册鼠标事件就要登记「按压起点」，否则抬起时会用到上一次按压的脏起点
      // （audit-ui-click-through 守点要求；与 bindMousePress 内部同一套）
      trackUiPress(this.node);
      this.node.on(Node.EventType.MOUSE_ENTER, this.onHoverIn, this);
      this.node.on(Node.EventType.MOUSE_LEAVE, this.onHoverOut, this);
    }
  }

  protected onDisable() {
    if (HAS_MOUSE) {
      this.node.off(Node.EventType.MOUSE_ENTER, this.onHoverIn, this);
      this.node.off(Node.EventType.MOUSE_LEAVE, this.onHoverOut, this);
    }
    // 行被隐藏时把悬停态归零，再次显示不该带着高亮
    this.hovering = false;
  }

  /**
   * 写入一行的内容并重画（**唯一改外观的出口**）
   *
   * @param icon 左侧单字图标（用 / 穿 / 卸 / 卖 / 弃 …）
   * @param label 主文案
   * @param hint 右侧小字（留空则不显示）
   * @param danger 危险档（丢弃）：图标与文字转朱红，悬停底色也换朱红
   */
  public setRow(icon: string, label: string, hint: string, danger: boolean): void {
    this.danger = danger;
    if (this.icon) this.icon.string = icon;
    if (this.label) this.label.string = label;
    if (this.hint) {
      this.hint.string = hint;
      if (this.hintNode) this.hintNode.active = hint.length > 0;
    }
    this.repaint();
  }

  /** 切可点态（不可点时既不响应点击也不响应悬停） */
  public setInteractable(on: boolean): void {
    if (this.interactable === on) return;
    this.interactable = on;
    if (!on) this.hovering = false;
    this.repaint();
  }

  public isInteractable(): boolean {
    return this.interactable;
  }

  /**
   * 绑点击（与 `ToneButton.onTap` 同一套：显式登记鼠标通道拦穿透 + 听 TOUCH_END）
   *
   * 不可点态不触发回调 —— 菜单里当前不渲染不可点行，这条守住的是将来「置灰但可见」的用法。
   */
  public onTap(handler: () => void, target?: unknown): void {
    blockClickThrough(this.node);
    this.node.on(
      Node.EventType.TOUCH_END,
      () => {
        if (this.interactable) handler.call(target);
      },
      target,
    );
  }

  private onHoverIn(): void {
    if (!this.interactable || this.hovering) return;
    this.hovering = true;
    this.repaint();
  }

  private onHoverOut(): void {
    if (!this.hovering) return;
    this.hovering = false;
    this.repaint();
  }

  /** 按 悬停 × 危险 四态把底色与文字色落到节点上（尺寸取自 UITransform，不写死） */
  public repaint(): void {
    const transform = this.getComponent(UITransform);
    const graphics = this.node.getComponent(Graphics);
    if (this.icon) this.icon.color = this.danger ? this.iconDangerColor : this.iconColor;
    if (this.label) {
      this.label.color = this.danger
        ? this.textDangerColor
        : this.hovering
          ? this.textHoverColor
          : this.textColor;
    }
    if (this.hint) this.hint.color = this.hintColor;
    if (!transform || !graphics) return;
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    graphics.clear();
    if (!this.hovering || !this.interactable) return;
    graphics.fillColor = this.danger ? this.hoverDangerFill : this.hoverFill;
    graphics.roundRect(-width / 2, -height / 2, width, height, this.radius);
    graphics.fill();
  }
}
