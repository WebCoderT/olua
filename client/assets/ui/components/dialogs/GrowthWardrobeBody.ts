import { _decorator, Component, Label, Node, Prefab } from "cc";
import ShowLine from "../common/ShowLine";
import TabStrip from "./TabStrip";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/** 两个总览窗的 kind（= `GrowthWardrobeConfig.kind`，也是静态 prefab 表的键） */
export type GrowthWardrobeKind = "title" | "soul";

/**
 * 成长总览弹窗**本体**组件（#1607 批 3d → #1689 合并）
 *
 * 两个总览窗（称号 / 元神）是**同一个引擎** `GrowthWardrobeDialog` 的两份配置，静态件
 * 几何与结构完全一致 —— 所以是**一份 prefab、一个 Body 类**（#1689 前是两份同构 prefab，
 * 只有节点前缀 `title_*` / `soul_*` 与提示行文案不同，那正是重复）。
 *
 * 本体是 `ui/prefabs/dialogs/WardrobeOverviewDialog.prefab`，`Game.start` 注入一次。
 * 外壳仍由 `DialogFrame.prefab` 提供 —— 这里承载外壳里的静态件：
 * - 两颗页签（`title_wardrobe_list_tab_all` / `..._tab_owned`，实体 `TabItem`）；
 * - 中栏容器（`wardrobe_center`）、左列表滚动区（`<list>` / `<list>_content`）；
 * - 中栏动画槽 / 信息槽、右栏属性槽（内容随选中档重建，槽位只是锚点）；
 * - 动作分隔线、佩戴 / 生效双按钮、按钮下提示行；
 *
 * 左侧档位卡片、中栏动画、中栏三行文字、右栏属性行仍由 `GrowthWardrobeDialog` 运行时重建
 * （数据来自升级链 / 角色快照），`editor_preview` 里放的是示意图，运行时隐藏。
 */
@ccclass("GrowthWardrobeBody")
export default class GrowthWardrobeBody extends Component {
  /** 由 Game 场景在 start 时注入（两窗共用一份 prefab） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    GrowthWardrobeBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return GrowthWardrobeBody.prefab;
  }

  /**
   * 页签条（`TabBar.prefab` 实例，#1681）
   *
   * 两颗页签从「各一个实体 `TabItem`」收成一条库 prefab：文案 / 选中态由
   * `TabStrip.setup()` / `paint()` 统一给，本组件只按索引取回那一颗。
   */
  @property({ type: Node })
  public tabBarNode: Node | null = null;
  /** `tabBarNode` 的页签条组件（嵌套实例里的组件引用不到，只能存节点再现取） */
  public get tabBar(): TabStrip | null {
    return this.tabBarNode?.getComponent(TabStrip) ?? null;
  }
  /** 中栏容器（深底 + 1px 边，垫在动画与文字之下） */
  @property({ type: Node })
  public center: Node | null = null;
  /** 左侧列表视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 左侧列表内容容器（顶对齐 + 纵向 Layout，卡片挂这里） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 中栏动画槽位（内容随选中档重建） */
  @property({ type: Node })
  public stageSlot: Node | null = null;
  /** 中栏名称 / 描述 / 来源行槽位 */
  @property({ type: Node })
  public infoSlot: Node | null = null;
  /** 右栏属性对比槽位 */
  @property({ type: Node })
  public attributeSlot: Node | null = null;
  /** 按钮下提示行（框 + 金勾槽位 + 文本） */
  @property({ type: Node })
  public showline: Node | null = null;
  /**
   * 提示行组件（`lib/ShowLine.prefab` 实例，#1689）
   *
   * 框 / 金勾 / 文字三件都在库件里：金勾由 `ShowLine.onLoad` 现画，文案由 `setText()` 写。
   * 四个成长窗共用同一份，不再各抄一遍「槽位 + Graphics + Label」。
   */
  public get showlineView(): ShowLine | null {
    return this.showline?.getComponent(ShowLine) ?? null;
  }
  /** `showline` 的 Label（文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get showlineText(): Label | null {
    return this.showlineView?.label ?? null;
  }
  /** 佩戴（外显）按钮 */
  @property({ type: Node })
  public wearButtonNode: Node | null = null;
  /** `wearButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get wearButton(): ToneButton | null {
    return this.wearButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 属性生效按钮 */
  @property({ type: Node })
  public effectiveButtonNode: Node | null = null;
  /** `effectiveButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get effectiveButton(): ToneButton | null {
    return this.effectiveButtonNode?.getComponent(ToneButton) ?? null;
  }
  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
    // 金勾由 `lib/ShowLine.prefab` 的 ShowLine.onLoad 现画（#1689：四个成长窗共用一份）
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（静态件缺一块不至于崩，但会少画一块） */
  public isComplete(): boolean {
    return !!(
      this.center &&
      this.tabBar &&
      this.scroll &&
      this.content &&
      this.stageSlot &&
      this.infoSlot &&
      this.attributeSlot &&
      this.showlineView &&
      this.wearButton &&
      this.effectiveButton
    );
  }

  /** 写提示行文案（各窗文案在 layout.showline.text） */
  public setShowline(text: string): void {
    this.showlineView?.setText(text);
  }

}
