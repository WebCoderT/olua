import { isValid, Label, Node, UITransform } from "cc";
import { dialogFrame, hoverTipLayout } from "../../../configs/hudLayout";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import { designResolution } from "../../utils/layout/ScreenLayout";
import HoverTipBody from "./HoverTipBody";
import type { HoverTipData } from "./HoverTipBody";

export type { HoverTipData } from "./HoverTipBody";

/**
 * 悬停详情弹窗（自身即弹窗节点，随鼠标悬停动态创建/销毁，见 ui/core/HoverTipManager）
 * 展示：标题（可带图标）+ 信息行 + 动态行（每帧刷新）+ 描述
 * 容器为纵向 Layout 自适应高度（首帧按估算高度摆，撑开后的真实高度由 SIZE_CHANGED 复摆一次）
 * 位置摆放在锚点图标旁（优先上方、放不下摆下方、水平夹在屏幕内），见 configs/hudLayout 的 hoverTipLayout
 * 标记了点击穿透：悬停期间不遮挡世界点击
 *
 * **锚点恒为 0.5/0.5**（prefab 作者值，也是底板 `VectorPlate` 的绘制口径）：要「往上长 / 往下长」
 * 只能改位置里的 ±高度/2，动锚点会让纵向 Layout 的排版框跟着挪、底板却仍按中心画 → 文字偏半个面板高
 * （#1746）。同理见 dialog-builder 的 `placeGoodDetailDialog`。
 *
 * #1582 起内容层来自 `ui/prefabs/dialogs/HoverTipDialog.prefab`（`HoverTipBody` 组件）：
 * 本类退化成**门面** —— 持有一个节点 + 摆位与刷新，两种来源（prefab / 代码手拼）对外完全一样。
 * 之所以不再 `extends Node`：prefab 实例化出来的是 `Node`，而内容要挂在它上面的组件里，
 * 类继承拿不到那个实例。调用方（`HoverTipManager`）只多认一个 `.node`。
 */
export default class HoverTipDialog {
  /** 弹窗根节点（进 UI 层、拦穿透、销毁都拿它） */
  public readonly node: Node;
  /** 动态行标签（`data.dynamicRow` 存在时才有） */
  private dynamicLabel: Label | null = null;
  /** 内容高度估算值（Layout 自适应要到下一帧，首帧摆放先用它） */
  private readonly estimatedHeight: number;
  /** 锚点图标的几何（屏幕中心系；内容撑开后按同一份几何复摆） */
  private anchorGeometry: { centerX: number; centerY: number; halfHeight: number } | null = null;

  constructor(data: HoverTipData) {
    // 挂载失败（prefab 未注入 / 引用不全）时 Body 会打一条警告并返回 null，这里退回手拼
    const mounted = HoverTipBody.mount(data);
    if (mounted) {
      this.node = mounted.node;
      this.dynamicLabel = mounted.dynamicLabel;
      this.estimatedHeight = mounted.contentHeight;
      return;
    }
    // prefab 未注入 / 引用不全：退回代码手拼（与改造前逐行一致，保证悬停永远有得看）
    const legacy = this.buildLegacy(data);
    this.node = legacy.node;
    this.dynamicLabel = legacy.dynamicLabel;
    this.estimatedHeight = legacy.contentHeight;
  }

  /** 刷新动态行文案（剩余时间/冷却剩余） */
  updateDynamicText(text: string) {
    if (this.dynamicLabel && isValid(this.dynamicLabel)) this.dynamicLabel.string = text;
  }

  /** 弹窗是否仍有效（门面不是 Node，供管理器校验） */
  isValidNode(): boolean {
    return isValid(this.node);
  }

  /** 销毁弹窗（管理器收起时调用；幂等） */
  destroy(): void {
    if (isValid(this.node)) this.node.destroy();
  }

  /** 把弹窗摆在锚点图标旁：优先图标上方，放不下摆下方，都放不下贴屏幕上沿；水平方向夹在屏幕内 */
  placeByAnchor(anchor: Node) {
    // UI 层与相机对齐且无缩放（见 MapPreviewDialog）：锚点世界坐标减 UI 层世界坐标即屏幕中心系坐标
    const layerPosition = LayerManager.UILayer.getWorldPosition();
    const anchorWorld = anchor.getWorldPosition();
    this.anchorGeometry = {
      centerX: anchorWorld.x - layerPosition.x,
      centerY: anchorWorld.y - layerPosition.y,
      // 半高：弹窗要避开整块图标，而不是只避开它中心那一个点
      halfHeight: (anchor.getComponent(UITransform)?.contentSize.height ?? 0) / 2,
    };
    // 首帧只能按估算高度摆：描述那行是 RESIZE_HEIGHT，要等渲染数据算完（下一帧）才定下真实高度
    this.applyPlacement(this.estimatedHeight);
    // 撑开后按真实高度复摆一次（可能来两三帧，内容稳定后不再触发）
    this.node.on(Node.EventType.SIZE_CHANGED, this.reflow, this);
  }

  /** Layout 撑开后的复摆：用真实高度重算贴边位置（高度还没量出来就不动） */
  private reflow() {
    if (!isValid(this.node)) return;
    const height = this.node.getComponent(UITransform)?.contentSize.height ?? 0;
    if (height > 0) this.applyPlacement(height);
  }

  /**
   * 按「图标几何 + 弹窗高度」摆放（锚点恒为 0.5/0.5）
   *
   * **不许动锚点**（#1746）：底板 `VectorPlate` 永远以节点原点为中心画（`left = -w/2`、
   * `bottom = -h/2`），而纵向 Layout 的排版框是按锚点算的 —— 锚点 Y 改成 1，排版框变成
   * `[-h, 0]`、底板仍是 `[-h/2, h/2]`，文字就整体偏了半个面板高。要「往上长 / 往下长」
   * 就补 `± 高度/2` 到位置里（与物品详情的 `placeGoodDetailDialog` 同一套口径）。
   */
  private applyPlacement(height: number) {
    const geometry = this.anchorGeometry;
    if (!geometry) return;
    const { centerX, centerY, halfHeight: anchorHalfHeight } = geometry;
    const width = hoverTipLayout.size.width;
    const { anchorGap, screenMargin } = hoverTipLayout;
    const halfWidth = designResolution.width / 2;
    const halfHeight = designResolution.height / 2;
    // 图标上方/下方的空闲高度（屏幕中心系：上为正）
    const topFree = halfHeight - (centerY + anchorHalfHeight) - anchorGap;
    const bottomFree = centerY - anchorHalfHeight - anchorGap;
    let y: number;
    if (topFree >= height) {
      y = centerY + anchorHalfHeight + anchorGap + height / 2; // 面板底边贴图标上沿
    } else if (bottomFree >= height) {
      y = centerY - anchorHalfHeight - anchorGap - height / 2; // 面板顶边贴图标下沿
    } else {
      y = halfHeight - screenMargin - height / 2; // 上下都放不下：贴屏幕上沿（先保证顶部能看见）
    }
    const x = Math.min(Math.max(centerX, -halfWidth + screenMargin + width / 2), halfWidth - screenMargin - width / 2);
    this.node.setPosition(x, y, 0);
  }

  /**
   * 代码手拼路径（prefab 未注入时的兜底）：与改造前逐行一致
   *
   * 内容高度估算口径同 `HoverTipBody.build`：内边距 ×2 + 标题行 + 眉题 + 各行 + 描述。
   */
  private buildLegacy(data: HoverTipData) {
    const node = new Node(hoverTipLayout.name);
    GameUiHelper.applyHoverTipBodyStyle(node);
    let contentHeight = hoverTipLayout.padding * 2 + hoverTipLayout.title.iconSize.height;
    // 眉题（全弹窗统一副标题口径）：占一行（f10 高 14 + 行距），Layout 会把它排到最顶
    node.addChild(GameUiHelper.createEyebrow(`${hoverTipLayout.name}_eyebrow`, hoverTipLayout.size, hoverTipLayout.eyebrow));
    contentHeight += dialogFrame.eyebrow.height + hoverTipLayout.rowSpacing;
    node.addChild(GameUiHelper.createHoverTipTitle(data.title, data.icon));
    const rows = [...data.rows, ...(data.dynamicRow !== undefined ? [data.dynamicRow] : [])];
    let dynamicLabel: Label | null = null;
    rows.forEach((row) => {
      const label = GameUiHelper.createHoverTipRow(row);
      if (row === data.dynamicRow) dynamicLabel = label.getComponent(Label);
      node.addChild(label);
      contentHeight += hoverTipLayout.row.size.height + hoverTipLayout.rowSpacing;
    });
    if (data.description) {
      node.addChild(GameUiHelper.createHoverTipDescription(data.description));
      contentHeight += this.estimateDescriptionHeight(data.description) + hoverTipLayout.rowSpacing;
    }
    return { node, dynamicLabel, contentHeight };
  }

  /** 描述高度估算（Layout 自适应前的摆放依据）：按 12px 字宽 ÷ 行宽估算行数，最多 4 行 */
  private estimateDescriptionHeight(text: string) {
    const { fontSize, lineHeight, size } = hoverTipLayout.description;
    const charsPerLine = Math.max(1, Math.floor(size.width / fontSize));
    const lines = Math.min(4, Math.max(1, Math.ceil(text.length / charsPerLine)));
    return lines * lineHeight;
  }
}
