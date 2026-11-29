import { _decorator, Color, Component, Graphics, Label, Node, Prefab, Size, Sprite, SpriteFrame, UITransform } from "cc";
import { mapPreviewDialogLayout } from "../../../configs/layout/dialogs/world";
import { fitContain } from "../../utils/layout/fit";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 小地图弹窗**本体**组件（预览图 + 三层绘制层 + 提示行）
 *
 * 本体是 `ui/prefabs/dialogs/MapPreviewDialog.prefab`（改版式在 Cocos 编辑器里改），由 Game 场景的
 * `Game.mapPreviewDialogPrefab` 静态注入（与 DialogFrame / NpcDialog 同一套，不走 resources.load）。
 * 弹窗外壳与页脚仍由 `GameUiHelper.createDialog` / `createDialogFoot` 复用 DialogFrame / DialogFoot
 * 两个 prefab —— 这里只承载「这张弹窗独有」的内容层，不复制第二份壳。
 *
 * ## 为什么预览图要按比例算
 * `preview.jpg` 是地图像素的等比缩略（例 00000 = 512×392 ≈ 1.31），而内容区只有一块最大框
 * （`mapPreviewDialogLayout.preview.maxSize`，680×420 ≈ 1.62）。铺满必然横拉竖压（实测横向拉伸 32%），
 * 所以最终尺寸 = `fitContain(图宽, 图高, 最大框)`：完整可见、不裁切、不拉伸，居中摆位不动。
 * 框取的是内容区**实际可用高度**（头部下沿 205 → 页脚分隔线 -236），所以等比缩放后
 * 横向或竖向**至少顶满一侧**（#1494：旧框 680×330 比可用区矮 90，图只占 64% 宽 + 下方留大片空）。
 * 三层绘制层与预览图同尺寸 —— 它们的坐标换算本来就按自身 contentSize 走（见 MapPreviewDialog
 * 的 createPreviewMapper），尺寸一变自然对齐。
 *
 * 提示行不写死 y：图高随比例变，`hintInset` 是「提示行中心离图底边的距离」，每次定尺寸都重算，
 * 永远贴着自己的图（#1494 之前固定 -108，图变矮/变高就会浮在图内或图外）。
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

  /** 预览图节点（Sprite，CUSTOM 尺寸；点击换算与三层绘制都以它为准） */
  @property({ type: Node })
  public preview: Node | null = null;
  /** 预览图的 Sprite（贴图装载后由 applyFrame 写入） */
  @property({ type: Sprite })
  public previewSprite: Sprite | null = null;
  /** 路线指示线层（自动寻路期间画「角色 → 目标」） */
  @property({ type: Graphics })
  public routeLayer: Graphics | null = null;
  /** 动态点位层（角色黑点 + 怪物红点，按刷新间隔整体重绘） */
  @property({ type: Graphics })
  public dotsLayer: Graphics | null = null;
  /** 静态标记层（NPC 白点 + 名称、刷怪区怪物名称；尺寸变化后由弹窗重建） */
  @property({ type: Node })
  public markerLayer: Node | null = null;
  /** 底部操作提示（文案由弹窗按 configs 写入） */
  @property({ type: Label })
  public hintLabel: Label | null = null;

  //#region 几何（prefab 为准；缺省值 = configs，改造期旧读数零行为变化）

  /** 预览区中心（相对弹窗中心） */
  @property
  public previewY: number = mapPreviewDialogLayout.preview.position.y;
  /** 预览区最大宽（图片按比例 contain 进这块框） */
  @property
  public previewMaxWidth: number = mapPreviewDialogLayout.preview.maxSize.width;
  /** 预览区最大高 */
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

  /** 当前预览区实际尺寸（未装图时 = 最大框；宽高分开存，避免依赖 Size 的可变 API） */
  private currentWidth = mapPreviewDialogLayout.preview.maxSize.width;
  private currentHeight = mapPreviewDialogLayout.preview.maxSize.height;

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
   * 装载预览图并按图比例定尺寸（弹窗在贴图加载完成后调用）
   *
   * 图尺寸非法（拿不到 originalSize）时退回最大框 —— 与改造前「铺满」的表现一致，
   * 不会因为一张坏图把预览区变成 0×0。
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
    this.setPreviewSize(width, height);
    return new Size(width, height);
  }

  /** 把预览图与三层绘制层一起设成同一尺寸（层跟随图，坐标换算才不会错位） */
  public setPreviewSize(width: number, height: number): void {
    this.currentWidth = width;
    this.currentHeight = height;
    this.resize(this.preview, width, height);
    this.resize(this.routeLayer ? this.routeLayer.node : null, width, height);
    this.resize(this.dotsLayer ? this.dotsLayer.node : null, width, height);
    this.resize(this.markerLayer, width, height);
    this.placeHint(height);
  }

  /** 提示行贴在预览图底部内侧（图心在 previewY，图底边 = previewY - 高/2） */
  private placeHint(height: number): void {
    if (!this.hintLabel) return;
    this.hintLabel.node.setPosition(0, this.previewY - height / 2 + this.hintInset, 0);
  }

  /** 按 configs 摆好预览区与提示行（尺寸复原成最大框，装图后由 applyFrame 覆盖） */
  public relayout(): void {
    if (this.preview) this.preview.setPosition(0, this.previewY, 0);
    if (this.hintLabel) {
      const node = this.hintLabel.node;
      node.getComponent(UITransform)?.setContentSize(this.hintWidth, this.hintHeight);
      this.hintLabel.fontSize = this.hintFontSize;
      this.hintLabel.color = new Color(
        mapPreviewDialogLayout.hint.color.r,
        mapPreviewDialogLayout.hint.color.g,
        mapPreviewDialogLayout.hint.color.b,
        mapPreviewDialogLayout.hint.color.a,
      );
    }
    this.placeHint(this.currentHeight);
  }

  private resize(node: Node | null, width: number, height: number): void {
    if (!node) return;
    node.getComponent(UITransform)?.setContentSize(width, height);
  }
}
