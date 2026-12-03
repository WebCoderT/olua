import { _decorator, Color, Component, Graphics, isValid, Label, Mask, Node, Prefab, Size, Sprite, SpriteFrame, UITransform, Vec2 } from "cc";
import { mapPreviewDialogLayout } from "../../../configs/layout/dialogs/world";
import { fitContain } from "../../utils/layout/fit";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 小地图弹窗**本体**组件（视口 + 预览图 + 三层绘制层 + 提示行）
 *
 * 本体是 `ui/prefabs/dialogs/MapPreviewDialog.prefab`（改版式在 Cocos 编辑器里改），由 Game 场景的
 * `Game.mapPreviewDialogPrefab` 静态注入（与 DialogFrame / NpcDialog 同一套，不走 resources.load）。
 * 弹窗外壳由 `GameUiHelper.createDialog` 实例化 `DialogFrame.prefab` ——
 * 这里只承载「这张弹窗独有」的内容层，不复制第二份壳。
 *
 * ## 为什么预览图要按比例算
 * `preview.jpg` 是地图像素的等比缩略（例 00000 = 512×392 ≈ 1.31），而内容区只有一块最大框
 * （`mapPreviewDialogLayout.preview.maxSize`，680×420 ≈ 1.62）。铺满必然横拉竖压（实测横向拉伸 32%），
 * 所以最终尺寸 = `fitContain(图宽, 图高, 最大框)`：完整可见、不裁切、不拉伸，居中摆位不动。
 * 框取的是内容区**实际可用高度**（头部下沿 205 → 面板底 -236），所以等比缩放后
 * 横向或竖向**至少顶满一侧**（#1494：旧框 680×330 比可用区矮 90，图只占 64% 宽 + 下方留大片空）。
 * 三层绘制层与预览图同尺寸 —— 它们的坐标换算本来就按自身 contentSize 走（见 MapPreviewDialog
 * 的 createPreviewMapper），尺寸一变自然对齐。
 *
 * ## 视口与缩放（#1506）
 * `viewport` 是固定尺寸的裁剪窗（Mask 由 `ensureClip` 在运行时补挂 —— prefab 只烘节点，
 * 不猜引擎的 Mask 默认类型枚举，与 SmallMap 同一约定）；`preview` 是它的子节点，缩放/平移
 * 直接改 preview 的 `scale` / `position`：
 * - 放大后图溢出视口的部分被 Mask 裁掉，不会盖到标题栏；
 * - 平移夹取（`clampPan`）：图比视口小的方向居中不动，比视口大的方向最多拖到图边贴住视口边。
 * 缩放本身由弹窗驱动（滚轮 / 拖拽手势在 MapPreviewDialog，因为要区分「点击寻路」与「拖拽平移」），
 * 这里只提供状态与几何约束；`onViewChanged` 供弹窗在视图变化后重排 NPC 名字、立即重绘点位。
 *
 * 提示行不写死 y：`hintInset` 是「画布底边到提示行顶边的距离」，每次定尺寸都重算 ——
 * 提示行永远贴在画布下沿外面那条固定带上（稿 19-map 的 `.notice-row`），不跟实际图高走
 * （图按比例缩小时画布仍占满，跟着图算就会浮在半空）。
 *
 * 几何默认值取 configs（唯一来源）；prefab 里改 @property 即生效（executeInEditMode：所见即所得）。
 */
@ccclass("MapPreviewBody")
@executeInEditMode
export default class MapPreviewBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    MapPreviewBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return MapPreviewBody.prefab;
  }

  /** 裁剪视口（固定尺寸；预览图的父节点，Mask 由 ensureClip 运行时补挂） */
  @property({ type: Node })
  public viewport: Node | null = null;
  /** 预览图节点（Sprite，CUSTOM 尺寸；点击换算与三层绘制都以它为准，缩放/平移也作用在它身上） */
  @property({ type: Node })
  public preview: Node | null = null;
  /** 预览图节点（SpriteSlot 实例，贴图装载后由 applyFrame 写入） */
  @property({ type: Node })
  public previewSpriteNode: Node | null = null;
  /** 预览图的 Sprite（嵌套实例里的组件引用不到，只能存节点再现取） */
  public get previewSprite(): Sprite | null {
    return this.previewSpriteNode?.getComponent(Sprite) ?? null;
  }
  /** 路线指示线层（自动寻路期间画「角色 → 目标」） */
  @property({ type: Graphics })
  public routeLayer: Graphics | null = null;
  /** 动态点位层（角色黑点 + 怪物红点，按刷新间隔整体重绘） */
  @property({ type: Graphics })
  public dotsLayer: Graphics | null = null;
  /** 静态标记层（NPC 白点 + 名称、刷怪区怪物名称；尺寸或缩放变化后由弹窗重建） */
  @property({ type: Node })
  public markerLayer: Node | null = null;
  /**
   * 提示行容器（稿 19-map 的 `.notice-row`：画布**下方**一行，左对齐）
   *
   * 容器只负责定位（`placeHint` 按画布底边算 y），里面两个子件：行首小圆 i（图标槽）
   * 与说明文字。位置不跟实际图高走 —— 等比缩放后图可能比画布矮，跟着图就会浮在半空。
   */
  @property({ type: Node })
  public hintNode: Node | null = null;
  /**
   * 行首小圆 i 的槽位（`SpriteSlot` 实例）
   *
   * 帧和颜色**全烘在 prefab 里**（生成器唯一来源，编辑器里就看得见），代码只持有节点、
   * 不写任何样式 —— 保留 @property 是为了 prefab 里那条引用有落点，别让它反序列化时丢字段。
   */
  @property({ type: Node })
  public hintIconNode: Node | null = null;
  /** 说明文字节点（`TextLabel` 实例，文案由弹窗按 configs 写入） */
  @property({ type: Node })
  public hintLabelNode: Node | null = null;
  /**
   * 「世界地图」入口按钮（#1845，`ToneButton.prefab` 嵌套实例的占位节点）
   *
   * 摆位 / 文案 / 外观全在 prefab（生成器唯一来源）；运行时 MapPreviewDialog 按节点取
   * `ToneButton` 组件接线（跨 prefab 组件引不到 → 按 #1813 口径存节点现取）。
   * 降级路径（prefab 不可用）没有这枚按钮，世界地图走 M 键。
   */
  @property({ type: Node })
  public worldMapButton: Node | null = null;
  /** `hintLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get hintLabel(): Label | null {
    return this.hintLabelNode?.getComponent(Label) ?? null;
  }

  /** 契约节点名单（告警文案用，与生成器 refKeys 同源） */
  public static get contractNames(): string {
    return "viewport / preview / previewSpriteNode / routeLayer / dotsLayer / markerLayer / hintNode / hintIconNode / hintLabelNode / worldMapButton";
  }

  /**
   * prefab 引用是否齐全（#1857：此前 Dialog 只检 5 个，提示行三件与世界地图按钮
   * 缺引用时仍半残渲染 —— 提示行静默空白、世界地图按钮点了没反应且无告警）。
   * 契约字段与 gen-map-preview-prefab.cjs 的 refKeys 一一对应。
   */
  public isComplete(): boolean {
    return !!(
      this.viewport &&
      this.preview &&
      this.previewSpriteNode &&
      this.routeLayer &&
      this.dotsLayer &&
      this.markerLayer &&
      this.hintNode &&
      this.hintIconNode &&
      this.hintLabelNode &&
      this.worldMapButton
    );
  }

  //#region 几何（prefab 为准；缺省值 = configs，改造期旧读数零行为变化）

  /** 预览区（= 视口）中心（相对弹窗中心） */
  @property
  public previewY: number = mapPreviewDialogLayout.preview.position.y;
  /** 预览区最大宽（图片按比例 contain 进这块框；同时是视口宽） */
  @property
  public previewMaxWidth: number = mapPreviewDialogLayout.preview.maxSize.width;
  /** 预览区最大高（同时是视口高） */
  @property
  public previewMaxHeight: number = mapPreviewDialogLayout.preview.maxSize.height;
  /** 提示行中心离预览图底边的距离（图高随比例变，位置每次定尺寸重算） */
  @property
  public hintInset: number = mapPreviewDialogLayout.hint.inset;
  /** 提示行文本框宽 */
  @property
  public hintWidth: number = mapPreviewDialogLayout.hint.size.width;
  /** 提示行文本框高 */
  @property
  public hintHeight: number = mapPreviewDialogLayout.hint.size.height;
  /** 提示行字号 */
  @property
  public hintFontSize: number = mapPreviewDialogLayout.hint.fontSize;

  //#endregion

  //#region 缩放（#1506；缺省值 = configs.zoom）

  /** 缩放下限（1 = fitContain 后的初始视图） */
  @property
  public zoomMin: number = mapPreviewDialogLayout.zoom.min;
  /** 缩放上限 */
  @property
  public zoomMax: number = mapPreviewDialogLayout.zoom.max;
  /** 滚轮一格的增量（乘以当前 zoom） */
  @property
  public zoomStep: number = mapPreviewDialogLayout.zoom.step;

  //#endregion

  /** 视图（缩放/平移）变化后的回调：弹窗用它重排 NPC 名字、立即重绘动态点位 */
  public onViewChanged: (() => void) | null = null;

  /** 当前预览区实际尺寸（未装图时 = 最大框；宽高分开存，避免依赖 Size 的可变 API） */
  private currentWidth = mapPreviewDialogLayout.preview.maxSize.width;
  private currentHeight = mapPreviewDialogLayout.preview.maxSize.height;
  /** 当前缩放倍数（1 = 初始视图） */
  private zoom = mapPreviewDialogLayout.zoom.min;
  /** 预览图相对视口中心的平移（视口坐标系像素） */
  private panX = 0;
  private panY = 0;

  protected onLoad() {
    // 摆位编辑器里也跑（executeInEditMode）
    this.relayout();
    this.setPreviewSize(this.currentWidth, this.currentHeight);
  }

  /** 提示行文案（业务文案在 configs/texts 或布局配置，本组件只写 string） */
  public setHint(text: string): void {
    if (this.hintLabel) this.hintLabel.string = text;
  }

  /**
   * 确保视口有裁剪（运行时调；Mask 由代码补挂，prefab 里不烘）
   *
   * 与 SmallMap 的 `createSmallMapMapView` 同一约定：prefab 只烘节点，不猜引擎的 Mask
   * 默认类型枚举（枚举值随引擎版本变，写死进 prefab 反而是隐患）。幂等，重复调用无害。
   */
  public ensureClip(): void {
    const viewport = this.viewport;
    if (!viewport || !isValid(viewport, true)) return;
    if (!viewport.getComponent(Mask)) viewport.addComponent(Mask);
  }

  /** 当前缩放倍数（1 = 初始视图） */
  public getZoom(): number {
    return this.zoom;
  }

  /** 视图是否处于初始状态（未放大、未平移） */
  public isDefaultView(): boolean {
    return this.zoom <= this.zoomMin && this.panX === 0 && this.panY === 0;
  }

  /**
   * 以视口内某点为锚缩放（滚轮）：缩放前后**锚点下的地图点保持不动**
   *
   * 推导：视口局部坐标 p 对应的图内局部点 = (p - pan) / zoom。要让它在 zoom' 下仍落在 p：
   * pan' = p - (p - pan) × (zoom'/zoom)。
   *
   * @param anchor 视口局部坐标（相对视口中心）
   * @param factor 缩放系数（>1 放大、<1 缩小；最终夹在 zoomMin~zoomMax）
   */
  public zoomAt(anchor: Vec2, factor: number): void {
    const next = Math.min(this.zoomMax, Math.max(this.zoomMin, this.zoom * factor));
    if (Math.abs(next - this.zoom) < 1e-6) return;
    const ratio = next / this.zoom;
    this.panX = anchor.x - (anchor.x - this.panX) * ratio;
    this.panY = anchor.y - (anchor.y - this.panY) * ratio;
    this.zoom = next;
    this.applyView();
  }

  /** 平移视图（拖拽）：位移是视口坐标系像素（超出边界由 clampPan 夹住） */
  public panBy(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    this.panX += dx;
    this.panY += dy;
    this.applyView();
  }

  /** 复位视图（装图后调：回到 fitContain 的初始视图，缩放 1、平移 0） */
  public resetView(): void {
    this.zoom = this.zoomMin;
    this.panX = 0;
    this.panY = 0;
    this.applyView();
  }

  /**
   * 装载预览图并按图比例定尺寸（弹窗在贴图加载完成后调用）
   *
   * 图尺寸非法（拿不到 originalSize）时退回最大框 —— 与改造前「铺满」的表现一致，
   * 不会因为一张坏图把预览区变成 0×0。换图后视图复位（新图的初始视图是「铺满一侧」）。
   *
   * @param frame 已加载的预览图
   * @returns 应用后的实际尺寸
   */
  public applyFrame(frame: SpriteFrame): Size {
    if (this.previewSprite) this.previewSprite.spriteFrame = frame;
    const src = frame.originalSize;
    const fit = fitContain(src.width, src.height, this.previewMaxWidth, this.previewMaxHeight);
    const width = fit.width > 0 ? fit.width : this.previewMaxWidth;
    const height = fit.height > 0 ? fit.height : this.previewMaxHeight;
    this.zoom = this.zoomMin;
    this.panX = 0;
    this.panY = 0;
    this.setPreviewSize(width, height);
    return new Size(width, height);
  }

  /** 把预览图与三层绘制层一起设成同一尺寸（层跟随图，坐标换算才不会错位），并重算视图夹取 */
  public setPreviewSize(width: number, height: number): void {
    this.currentWidth = width;
    this.currentHeight = height;
    this.resize(this.preview, width, height);
    // #1807：贴图挂在 preview 的子节点 SpriteSlot 实例上（#1795 起），它的尺寸烘死在 prefab 里
    // （MAX_W×MAX_H）。不跟着 fitContain 结果走，图就会被拉伸/裁切，破坏 #1494 的按比例显示。
    // 父 preview 只负责缩放/平移，真正决定贴图渲染大小的是这枚 SpriteSlot 节点。
    this.resize(this.previewSpriteNode, width, height);
    this.resize(this.routeLayer ? this.routeLayer.node : null, width, height);
    this.resize(this.dotsLayer ? this.dotsLayer.node : null, width, height);
    this.resize(this.markerLayer, width, height);
    this.placeHint();
    this.applyView();
  }

  /**
   * 提示行贴在**画布下沿外面**（稿 19-map 的 `.notice-row` 是画布下方独立一行）
   *
   * 画布底 = previewY - previewMaxHeight / 2；提示行顶边再往下让 `hintInset`，
   * 中心 = 顶边 - 半行高。用 `previewMaxHeight` 而不是实际图高：等比缩放后图可能比
   * 画布矮，提示行若跟着图走就会浮在半空、和画布底脱开。
   */
  private placeHint(): void {
    const node = this.hintNode ?? this.hintLabelNode;
    if (!node) return;
    const canvasBottom = this.previewY - this.previewMaxHeight / 2;
    node.setPosition(0, canvasBottom - this.hintInset - this.hintHeight / 2, 0);
  }

  /** 按 configs 摆好视口与提示行（预览图尺寸复原成最大框，装图后由 applyFrame 覆盖） */
  public relayout(): void {
    if (this.viewport) {
      this.viewport.getComponent(UITransform)?.setContentSize(this.previewMaxWidth, this.previewMaxHeight);
      this.viewport.setPosition(0, this.previewY, 0);
    }
    if (this.preview) this.preview.setPosition(this.panX, this.panY, 0);
    if (this.hintNode) this.hintNode.getComponent(UITransform)?.setContentSize(this.hintWidth, this.hintHeight);
    if (this.hintLabel) {
      this.hintLabel.fontSize = this.hintFontSize;
      this.hintLabel.color = new Color(
        mapPreviewDialogLayout.hint.color.r,
        mapPreviewDialogLayout.hint.color.g,
        mapPreviewDialogLayout.hint.color.b,
        mapPreviewDialogLayout.hint.color.a,
      );
    }
    this.placeHint();
  }

  /** 把缩放/平移落到预览图（并夹住越界），最后通知弹窗视图变了 */
  private applyView(): void {
    this.zoom = Math.min(this.zoomMax, Math.max(this.zoomMin, this.zoom));
    this.clampPan();
    if (this.preview) {
      this.preview.setScale(this.zoom, this.zoom, 1);
      this.preview.setPosition(this.panX, this.panY, 0);
    }
    this.onViewChanged?.();
  }

  /** 平移夹取：图比视口小的方向居中不动，比视口大的方向最多拖到图边贴住视口边 */
  private clampPan(): void {
    const maxX = Math.max(0, (this.currentWidth * this.zoom - this.previewMaxWidth) / 2);
    const maxY = Math.max(0, (this.currentHeight * this.zoom - this.previewMaxHeight) / 2);
    this.panX = Math.min(maxX, Math.max(-maxX, this.panX));
    this.panY = Math.min(maxY, Math.max(-maxY, this.panY));
  }

  private resize(node: Node | null, width: number, height: number): void {
    if (!node) return;
    node.getComponent(UITransform)?.setContentSize(width, height);
  }
}
