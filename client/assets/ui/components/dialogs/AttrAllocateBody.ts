import { _decorator, Component, Label, Node, Prefab } from "cc";
import UiHelper from "../../helpers/UiHelper";

const { ccclass, property } = _decorator;

/**
 * 属性弹窗**本体**组件（#1607 批 3d）
 *
 * 本体是 `ui/prefabs/dialogs/AttrAllocateDialog.prefab`，由 Game 场景的
 * `Game.attrAllocateDialogPrefab` 静态注入。外壳与页脚仍由 `BaseDialog.openFrame` →
 * `DialogFrame.prefab` / `DialogFoot.prefab` 提供 —— 这里承载外壳里的静态件：
 * - 剩余点数行（`attr_points`：左「剩余属性点」标签 + 右金色数值）；
 * - 三条分隔线与两个段标题（`attr_points_divider` / `attr_overview_title` / ……）；
 * - 底部说明条（`attr_foot_divider` + 两条小字；**不是** panel-foot 页脚，是内容的一部分）；
 * - 两个空容器：战斗属性总览（`attr_overview`，两列 10 项）与四维加点（`attr_rows`，四行）。
 *
 * 总览行与四维行都是**数据驱动**（角色快照 / `ATTR_POINT_KEYS`），由 `GameUiHelper.createAttrOverviewRow` /
 * `createAttrPointRow` 运行时生成（数值与「+」的可用态随服务端回执变），不进 prefab。
 * `editor_preview` 里画了 10 行 + 4 行示意，只为在编辑器里看得出「这两块将来有什么」，运行时整块隐藏。
 *
 * 本组件只做两件事：**写点数与文案**、**报完整性**；行的重建归 `AttrAllocateDialog`。
 */
@ccclass("AttrAllocateBody")
export default class AttrAllocateBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    AttrAllocateBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return AttrAllocateBody.prefab;
  }

  /** 仅编辑器可见的外壳 + 两段行示意；运行时整块隐藏 */
  @property({ type: Node })
  public editorPreview: Node | null = null;
  /** 剩余点数的数值（右对齐；加完点只改这一处） */
  @property({ type: Label })
  public pointsValue: Label | null = null;
  /** 战斗属性总览的容器（10 行挂这里，坐标是弹窗绝对坐标） */
  @property({ type: Node })
  public overview: Node | null = null;
  /** 四维加点的行容器（4 行挂这里） */
  @property({ type: Node })
  public rows: Node | null = null;
  /** 「战斗属性」段标题 */
  @property({ type: Label })
  public overviewTitle: Label | null = null;
  /** 「四维加点」段标题 */
  @property({ type: Label })
  public allocTitle: Label | null = null;
  /** 底部说明左（加点口径） */
  @property({ type: Label })
  public footLeft: Label | null = null;
  /** 底部说明右（点数用尽的表现） */
  @property({ type: Label })
  public footRight: Label | null = null;

  protected onLoad() {
    // 预览块只在编辑器里看；运行时外壳由 DialogFrame 提供，留着会叠一层假底板 / 假标题
    if (this.editorPreview) this.editorPreview.active = false;
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（#1407 同一口径）
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（缺一个就退回旧路径，避免半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return !!(this.editorPreview && this.pointsValue && this.overview && this.rows);
  }

  /** 写剩余点数（只写 string，样式归 prefab） */
  public setPoints(value: number | string): void {
    if (this.pointsValue) this.pointsValue.string = `${value}`;
  }

  /** 写两段的段标题（文案唯一来源仍是 texts，prefab 里烘的是同一份） */
  public setSectionTitles(overview: string, alloc: string): void {
    if (this.overviewTitle) this.overviewTitle.string = overview;
    if (this.allocTitle) this.allocTitle.string = alloc;
  }

  /** 写底部两条说明 */
  public setFootTexts(left: string, right: string): void {
    if (this.footLeft) this.footLeft.string = left;
    if (this.footRight) this.footRight.string = right;
  }
}
