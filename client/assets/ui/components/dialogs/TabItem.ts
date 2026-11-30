import { _decorator, Color, Component, Graphics, Label, Node, UITransform } from "cc";
import { T } from "../../../configs/layout/tokens";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property, executeInEditMode } = _decorator;
/**
 * 页签条的单颗页签按钮（#1422 组件库批次一，TabStrip 的项零件）
 *
 * 骨架本体是 `ui/prefabs/lib/TabItem.prefab`：root（本组件 + UITransform）+ Label 子件。
 * 单颗页签的**全部样式**（选中/未选中两态的底色、字色、边框色、圆角、字号）都是本组件的
 * @property（缺省值从 token 取）——编辑器里改 prefab 即全部页签生效（TabStrip 的配色字段
 * 已下沉到这里，单一来源）。`executeInEditMode` + onLoad 首绘：编辑器里所见即运行时所得。
 *
 * 摆位与点击接线归 TabStrip.build()（instantiate 本 prefab 后摆位/接回调/点击音），
 * 本组件对「自己是第几颗、被谁用」零假设。
 *
 * 绘制规则沿用 tab-kit / #1417：1px 描边在实机整条不渲染，未选中态的边框改成
 * 「先填边框色、再内缩 1px 填底」。
 */
@ccclass("TabItem")
@executeInEditMode
export default class TabItem extends Component {
  /** 选中底色（稿 .tab.is-on 的金渐变平涂收敛：gold-3） */
  @property({ type: Color })
  public activeFill: Color = T.gold[3].clone();
  /** 选中文字色（金底配深字） */
  @property({ type: Color })
  public activeText: Color = T.text.onGold.clone();
  /** 未选中底色 */
  @property({ type: Color })
  public idleFill: Color = T.surface.input.clone();
  /** 未选中文字色 */
  @property({ type: Color })
  public idleText: Color = T.text[3].clone();
  /** 未选中边框色 */
  @property({ type: Color })
  public idleBorder: Color = T.line[1].clone();
  /** 圆角半径 */
  @property
  public radius: number = T.radius.r2;
  /** 页签字号 */
  @property
  public fontSize: number = T.fontSize.f11;
  /** 文字子件（prefab 里引用；文案由 TabStrip.build 运行时写） */
  @property({ type: Label })
  public label: Label | null = null;

  /** 当前选中态（setActive 写，repaint 按 it 画） */
  private active = false;
  /** 上次重画时的尺寸（未变化不重画） */
  private lastWidth = 0;
  private lastHeight = 0;

  protected onLoad() {
    if (!this.node.getComponent(Graphics)) this.node.addComponent(Graphics);
    this.repaint();
  }

  protected update() {
    const transform = this.getComponent(UITransform);
    if (!transform) return;
    const { width, height } = transform.contentSize;
    if (width === this.lastWidth && height === this.lastHeight) return;
    this.repaint();
  }

  /** 写文案（TabStrip.build 调） */
  public setText(text: string) {
    if (this.label) this.label.string = text;
  }

  /** 切选中态（TabStrip.paint 调） */
  public setActive(active: boolean) {
    this.active = active;
    this.repaint();
  }

  /**
   * 绑点击（#1586：prefab 里的页签 / 分类按钮没有 TabStrip 替它登记鼠标通道）
   *
   * 与 `ToneButton.onTap` 同一套：显式 `blockClickThrough` 让静态审计在调用点看得见，
   * 再按项目惯例听 `TOUCH_END`。两次登记幂等。
   */
  public onTap(handler: () => void, target?: unknown): void {
    blockClickThrough(this.node);
    this.node.on(Node.EventType.TOUCH_END, handler, target);
  }

  /** 供调用方读文字子件（旧 paintTabStrip 消费 Map<T, Node> 的兼容口径） */
  public get labelNode(): Node | null {
    return this.label ? this.label.node : null;
  }

  /** 按选中态重画底与字色（样式全部来自本组件 @property） */
  public repaint() {
    const transform = this.getComponent(UITransform);
    if (!transform) return;
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    this.lastWidth = width;
    this.lastHeight = height;
    const graphics = this.node.getComponent(Graphics);
    if (graphics) {
      const left = -width / 2;
      const bottom = -height / 2;
      graphics.clear();
      if (this.active) {
        graphics.fillColor = this.activeFill;
        graphics.roundRect(left, bottom, width, height, this.radius);
        graphics.fill();
      } else {
        // ⚠️ 1px 描边在实机整条不渲染（引擎坑，见 GameUiHelper.drawGlassPlate 同款注释）：
        // 未选中页签的边框改成「先填边框色、再内缩 1px 填底」
        graphics.fillColor = this.idleBorder;
        graphics.roundRect(left, bottom, width, height, this.radius);
        graphics.fill();
        graphics.fillColor = this.idleFill;
        graphics.roundRect(left + 1, bottom + 1, width - 2, height - 2, Math.max(0, this.radius - 1));
        graphics.fill();
      }
    }
    if (this.label) this.label.color = this.active ? this.activeText : this.idleText;
  }
}

