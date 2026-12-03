import { _decorator, Component, Node, Size, UITransform } from "cc";
import { dialogFrame } from "../../../configs/layout/dialogs";

const { ccclass, property } = _decorator;

/**
 * 弹窗骨架公共基座（#1857 批 4）
 *
 * `DialogFrame`（通用弹窗）与 `WardrobeFrame`（成长线总览）的头部几何、重排、尺寸
 * 与行为装配原本逐字重复（约 76 + 37 行）。这里收公共段，两个子类只留各自的
 * prefab 注入、标题节点形态与行为差异。
 *
 * 刻意**不**把静态 `prefab` 收上来：两骨架是不同 prefab（总览多三栏锚点），
 * 放基类会共用一个静态字段、setPrefab 互相覆盖。
 *
 * 标题节点形态差异用 `titleTarget()` 抹平：`DialogFrame` 直接 `@property(Label)`，
 * `WardrobeFrame` 是 `Node` + getter（#1676 文字实例改造后的形态）。
 */
@ccclass("DialogFrameBase")
export default class DialogFrameBase extends Component {
  /** 标题栏拖拽柄（通栏透明条带，挂 Draggable；只有标题栏可拖动弹窗 —— #1090） */
  @property({ type: Node })
  public headDrag: Node | null = null;
  /** 右上角关闭键（点击销毁弹窗） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** 标题下的短金线（FillRect） */
  @property({ type: Node })
  public titleRule: Node | null = null;

  //#region 头部几何（prefab 为准；缺省值 = configs/dialogFrame，改造期旧读数零行为变化）

  /** 标题中心距弹窗顶边 */
  @property
  public titleInsetTop: number = dialogFrame.title.insetTop;
  /** 标题文本框高 */
  @property
  public titleHeight: number = dialogFrame.title.height;
  /** 标题文本框左右各内缩（宽 = 弹窗宽 − 2×该值） */
  @property
  public titleWidthPadding: number = dialogFrame.title.widthPadding;
  /** 短金线宽 */
  @property
  public ruleWidth: number = dialogFrame.title.rule.width;
  /** 短金线高 */
  @property
  public ruleHeight: number = dialogFrame.title.rule.height;
  /** 标题下沿到金线中心的距离 */
  @property
  public ruleGap: number = dialogFrame.title.rule.gap;
  /** 拖拽柄高度（从弹窗顶边覆盖到金线之下） */
  @property
  public headDragHeight: number = dialogFrame.headDrag.height;
  /** 关闭键中心距弹窗右缘 */
  @property
  public closeButtonInsetX: number = dialogFrame.closeButton.insetX;
  /** 关闭键中心距弹窗顶缘 */
  @property
  public closeButtonInsetY: number = dialogFrame.closeButton.insetY;

  //#endregion

  /** 上次重排时的尺寸（未变化不重排） */
  private lastWidth = 0;
  private lastHeight = 0;

  /** 标题节点（子类按自己的引用形态给；空 = 不摆这一件） */
  protected titleTarget(): Node | null {
    return null;
  }

  protected onLoad() {
    // 摆位编辑器里也跑（executeInEditMode：prefab 所见即运行时所得）
    this.relayout();
  }

  protected update() {
    const transform = this.getComponent(UITransform);
    if (!transform) return;
    const { width, height } = transform.contentSize;
    if (width === this.lastWidth && height === this.lastHeight) return;
    this.relayout();
  }

  /** 设置弹窗尺寸（子件摆位与底板重画随后自动跟上：本组件 update 重排 + VectorPlate 重画） */
  public setSize(size: Size) {
    this.getComponent(UITransform)!.setContentSize(size.width, size.height);
    this.relayout();
  }

  /**
   * 按当前尺寸重排头部四件（拖拽柄 / 关闭键 / 标题 / 金线）
   *
   * 几何规则与原 createDialog 一致：各段内缩从顶边/左右边缘起算，
   * 子件坐标以弹窗中心为原点（prefab 里的默认摆位就是这套公式的默认尺寸值）。
   * 总览的内容锚点（三栏 + 按钮排）位置归 prefab 静态摆位，不随尺寸重排。
   */
  public relayout() {
    const transform = this.getComponent(UITransform);
    if (!transform) return;
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    this.lastWidth = width;
    this.lastHeight = height;
    const halfW = width / 2;
    const halfH = height / 2;
    // 拖拽柄：通栏，顶边对齐（中心 y = 半高 − 半柄高）
    if (this.headDrag) {
      this.headDrag.setPosition(0, halfH - this.headDragHeight / 2, 0);
      this.headDrag.getComponent(UITransform)?.setContentSize(width, this.headDragHeight);
    }
    // 关闭键：右上角
    if (this.closeButtonNode) {
      this.closeButtonNode.setPosition(halfW - this.closeButtonInsetX, halfH - this.closeButtonInsetY, 0);
    }
    // 标题：居中（文本框宽随弹窗宽收窄）
    const titleY = halfH - this.titleInsetTop;
    const titleNode = this.titleTarget();
    if (titleNode) {
      titleNode.setPosition(0, titleY, 0);
      titleNode.getComponent(UITransform)?.setContentSize(width - this.titleWidthPadding, this.titleHeight);
    }
    // 短金线：标题正下方
    if (this.titleRule) {
      this.titleRule.setPosition(0, titleY - this.titleHeight / 2 - this.ruleGap, 0);
      this.titleRule.getComponent(UITransform)?.setContentSize(this.ruleWidth, this.ruleHeight);
    }
  }

}
