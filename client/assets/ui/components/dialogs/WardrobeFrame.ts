import { _decorator, Component, Label, Node, Prefab, Size, UITransform } from "cc";
import { dialogFrame } from "../../../configs/layout/dialogs";
import { Draggable } from "../input/Draggable";
import { bindDialogRaiseOnPress } from "../../utils/input/DialogBehavior";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 成长线总览弹窗骨架组件（#1406，#1386 弹窗 prefab 化的延续）
 *
 * 骨架本体是 `ui/prefabs/dialogs/WardrobeFrame.prefab`（880×540，改版式在 Cocos 编辑器里改）：
 * 底板（VectorPlate，四角铆钉 + 金线 + 渐变）→ 标题栏拖拽柄 → 左上眉题 → 居中标题 +
 * 44×1 短金线 → 右上关闭键 → **三栏内容锚点**（左列表 / 中预览 / 右属性）→ 底部按钮排锚点。
 * 由 Game 场景的 `Game.wardrobeFramePrefab` 静态注入（与 DialogFrame / NpcDialog 同款，
 * 不走 resources.load）。两个总览弹窗（称号 / 元神）共用这一份骨架，**代码只写文案与动态内容**：
 * 摆位全部由本组件的几何 @property 承载（prefab 为准，编辑器里改 @property 即两窗同时生效）。
 *
 * 与 DialogFrame 的差异只在多了内容锚点：列表滚动区、中栏预览槽、右栏属性列、
 * 底部双按钮排（佩戴外显 / 属性生效）—— 弹窗类把动态零件 addChild 进对应锚点即可，
 * 骨架对内容零假设（左右两栏各自装什么由弹窗决定）。
 */
@ccclass("WardrobeFrame")
@executeInEditMode
export default class WardrobeFrame extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    WardrobeFrame.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return WardrobeFrame.prefab;
  }

  /** 标题栏拖拽柄（通栏透明条带，挂 Draggable；只有标题栏可拖动弹窗） */
  @property({ type: Node })
  public headDrag: Node | null = null;
  /** 左上角眉题（`TITLE · WARDROBE` 这类；文案为空整块隐藏） */
  @property({ type: Node })
  public eyebrowLabelNode: Node | null = null;
  /** `eyebrowLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get eyebrowLabel(): Label | null {
    return this.eyebrowLabelNode?.getComponent(Label) ?? null;
  }
  /** 右上角关闭键（点击销毁弹窗） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** 居中标题 */
  @property({ type: Node })
  public titleLabelNode: Node | null = null;
  /** `titleLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get titleLabel(): Label | null {
    return this.titleLabelNode?.getComponent(Label) ?? null;
  }
  /** 标题下的短金线（FillRect） */
  @property({ type: Node })
  public titleRule: Node | null = null;

  /** 左栏内容锚点：列表滚动区 + 顶部页签的挂点（216×392） */
  @property({ type: Node })
  public listSlot: Node | null = null;
  /** 中栏锚点：预览动画 / 名称 / 描述 / 来源行的挂点（368×392，prefab 自带底框） */
  @property({ type: Node })
  public centerSlot: Node | null = null;
  /** 右栏锚点：属性对比列的挂点（224×392） */
  @property({ type: Node })
  public sideSlot: Node | null = null;
  /** 右栏底部双按钮排锚点（佩戴外显 / 属性生效，224×46） */
  @property({ type: Node })
  public buttonRowSlot: Node | null = null;

  //#region 头部几何（prefab 为准；缺省值 = configs/dialogFrame，与 DialogFrame 同一套公式）

  /** 眉题左缘距弹窗左边 */
  @property
  public eyebrowLeft: number = dialogFrame.eyebrow.left;
  /** 眉题中心距弹窗顶边 */
  @property
  public eyebrowTop: number = dialogFrame.eyebrow.top;
  /** 眉题文本框宽（对齐框，LEFT） */
  @property
  public eyebrowWidth: number = dialogFrame.eyebrow.width;
  /** 眉题文本框高 */
  @property
  public eyebrowHeight: number = dialogFrame.eyebrow.height;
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

  protected onLoad() {
    // 摆位编辑器里也跑（executeInEditMode：prefab 所见即运行时所得）
    this.relayout();
  }

  protected start() {
    // 行为接线只在运行时（start 不进编辑器执行路径）
    // 弹窗面板整体在鼠标通道上拦截：点弹窗任意位置（含空白）不穿透到下层 HUD
    blockClickThrough(this.node);
    // 同屏多弹窗时，点哪个哪个浮到其它弹窗之上（LayerManager.raiseDialog）
    bindDialogRaiseOnPress(this.node);
    // 拖拽柄拖的是弹窗根（#1090）
    if (this.headDrag) {
      const draggable = this.headDrag.getComponent(Draggable);
      if (draggable) draggable.dragTarget = this.node;
    }
    // 关闭键点击销毁整窗；关闭键自己也在鼠标通道登记一次（点 × 不穿透到下层 UI）
    if (this.closeButtonNode) {
      blockClickThrough(this.closeButtonNode);
      this.closeButtonNode.on(Node.EventType.TOUCH_END, () => this.node.destroy());
    }
  }

  protected update() {
    const transform = this.getComponent(UITransform);
    if (!transform) return;
    const { width, height } = transform.contentSize;
    if (width === this.lastWidth && height === this.lastHeight) return;
    this.relayout();
  }

  /** 设置弹窗尺寸（子件摆位随后自动跟上：本组件 update 重排 + VectorPlate 重画） */
  public setSize(size: Size) {
    this.getComponent(UITransform)!.setContentSize(size.width, size.height);
    this.relayout();
  }

  /** 写标题文案（只写 string，不碰样式） */
  public setTitle(text: string) {
    if (this.titleLabel) this.titleLabel.string = text;
  }

  /** 写眉题文案（空串 = 整块隐藏，与 DialogFrame 同口径） */
  public setEyebrow(text: string) {
    if (!this.eyebrowLabel) return;
    this.eyebrowLabel.string = text;
    this.eyebrowLabel.node.active = text !== "";
  }

  /**
   * 按当前尺寸重排头部五件（拖拽柄 / 眉题 / 关闭键 / 标题 / 金线）
   *
   * 公式与 DialogFrame.relayout 一字不差：各段内缩从顶边/左右边缘起算，
   * 子件坐标以弹窗中心为原点。内容锚点（三栏 + 按钮排）位置归 prefab 静态摆位，
   * 不随尺寸重排 —— 总览只有 880×540 一种尺寸，锚点写在 prefab 里一眼可调。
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
    // 眉题：左上角，左对齐
    if (this.eyebrowLabel) {
      this.eyebrowLabel.node.setPosition(-halfW + this.eyebrowLeft + this.eyebrowWidth / 2, halfH - this.eyebrowTop - this.eyebrowHeight / 2, 0);
    }
    // 关闭键：右上角
    if (this.closeButtonNode) {
      this.closeButtonNode.setPosition(halfW - this.closeButtonInsetX, halfH - this.closeButtonInsetY, 0);
    }
    // 标题：居中（文本框宽随弹窗宽收窄）
    const titleY = halfH - this.titleInsetTop;
    if (this.titleLabel) {
      this.titleLabel.node.setPosition(0, titleY, 0);
      this.titleLabel.getComponent(UITransform)?.setContentSize(width - this.titleWidthPadding, this.titleHeight);
    }
    // 短金线：标题正下方
    if (this.titleRule) {
      this.titleRule.setPosition(0, titleY - this.titleHeight / 2 - this.ruleGap, 0);
      this.titleRule.getComponent(UITransform)?.setContentSize(this.ruleWidth, this.ruleHeight);
    }
  }
}
