import { _decorator, Color, Component, Graphics, Label, Node, Sprite, UITransform } from "cc";
import { T } from "../../../configs/tokens";
import { blockClickThrough } from "../../utils/input/UiHit";
import Dot from "../common/Dot";

const { ccclass, property, executeInEditMode } = _decorator;
/**
 * 页签条的单颗页签按钮（#1422 组件库批次一，TabStrip 的项零件）
 *
 * 现在各窗 prefab 用 `b.tabItem()` 直接烘同类结构（本组件 + UITransform/Graphics + Label 子件），
 * 旧的 `ui/prefabs/lib/TabItem.prefab` 已随 TabBar 一起删除。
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
  @property
  public activeFill: Color = T.gold[3].clone();
  /** 选中文字色（金底配深字） */
  @property
  public activeText: Color = T.text.onGold.clone();
  /** 未选中底色 */
  @property
  public idleFill: Color = T.surface.input.clone();
  /** 未选中文字色 */
  @property
  public idleText: Color = T.text[3].clone();
  /** 未选中边框色 */
  @property
  public idleBorder: Color = T.line[1].clone();
  /**
   * 静态底图（#2165：聊天窗页签用 `bgs/bg_1`）。留空 = 走下面的 Graphics 现画底（默认，
   * 其余 dialog 的 TabItem 都不填这个字段）；填了 = 底是 prefab 上的 Sprite，
   * 本组件只按选中态给它落 tint（选中原色 / 未选置灰），不再画 Graphics。
   * 一个节点只能有一个 UIRenderer，所以填了图片底就**不能**同时有 Graphics。
   */
  @property({ type: Sprite })
  public backgroundSprite: Sprite | null = null;
  /** 选中时图片底的 tint（默认 = 原图不染） */
  @property
  public activeTint: Color = Color.WHITE.clone().set(255, 255, 255, 255);
  /** 未选中时图片底的 tint（置灰） */
  @property
  public idleTint: Color = Color.WHITE.clone().set(150, 150, 150, 255);
  /** 圆角半径 */
  @property
  public radius: number = T.radius.r2;
  /** 页签字号 */
  @property
  public fontSize: number = T.fontSize.f11;
  /** 文字子件（prefab 里引用；文案由 TabStrip.setup 运行时写） */
  @property({ type: Node })
  public labelNode: Node | null = null;
  /** `label` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get label(): Label | null {
    return this.labelNode?.getComponent(Label) ?? null;
  }
  /** 未读红点子件（#1681：`Dot.prefab` 实例根节点，Dot 见 getter） */
  @property({ type: Node })
  public dotNode: Node | null = null;
  /** `dotNode` 的 `Dot`（同 Label：实例内部组件引用不到，只能存节点再现取） */
  public get dot(): Dot | null {
    return this.dotNode?.getComponent(Dot) ?? null;
  }

  /** 当前选中态（setActive 写，repaint 按 it 画） */
  private active = false;
  /** 上次重画时的尺寸（未变化不重画） */
  private lastWidth = 0;
  private lastHeight = 0;

  protected onLoad() {
    // 有静态底图就不挂 Graphics（一个节点只能有一个 UIRenderer，#2165）。
    // 字段兜底：编辑器里 prefab 若还是旧缓存（反序列化不到 backgroundSprite），
    // 只要节点上有 Sprite 就认作图片底，避免 addComponent(Graphics) 与 Sprite 冲突。
    if (!this.backgroundSprite) this.backgroundSprite = this.node.getComponent(Sprite);
    if (!this.backgroundSprite && !this.node.getComponent(Graphics)) this.node.addComponent(Graphics);
    this.repaint();
  }

  protected update() {
    const transform = this.getComponent(UITransform);
    if (!transform) return;
    const { width, height } = transform.contentSize;
    if (width === this.lastWidth && height === this.lastHeight) return;
    this.repaint();
  }

  /** 写文案（TabStrip.setup 调） */
  public setText(text: string) {
    if (this.label) this.label.string = text;
  }

  /**
   * 写右上角未读红点（#1681）
   *
   * `null` / 空串 = 没有未读：**连节点一起藏**（`active = false`）而不是留个空点 ——
   * 空的 `Dot` 仍占一块命中区域，页签的点击判定会被它切开（且上层 Layout 会多算一格）。
   */
  public setDot(text: string | null) {
    const dot = this.dot;
    if (!dot) return;
    dot.setText(text);
    dot.setVisible(!!text);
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

  /** 按选中态重画底与字色（样式全部来自本组件 @property） */
  public repaint() {
    const transform = this.getComponent(UITransform);
    if (!transform) return;
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    this.lastWidth = width;
    this.lastHeight = height;
    if (this.backgroundSprite) {
      // 静态图片底：选中原色 / 未选置灰（#2165，聊天窗页签）
      this.backgroundSprite.color = this.active ? this.activeTint : this.idleTint;
    } else {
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
    }
    if (this.label) {
      this.label.color = this.active ? this.activeText : this.idleText;
      // 字号也是本组件的 @property（#1681：此前只声明不写回，页签字号实际由 TextLabel 实例
      // 的 override 决定 —— 换成 TabBar 的共享实例后没有 per-窗 override 了，必须走这里）
      this.label.fontSize = this.fontSize;
    }
  }
}

