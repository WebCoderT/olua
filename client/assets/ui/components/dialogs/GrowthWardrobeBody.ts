import { _decorator, Component, Label, Node, Prefab, Size } from "cc";
import TabItem from "./TabItem";
import ToneButton from "../common/ToneButton";
import DialogFoot from "./DialogFoot";
import UiHelper from "../../helpers/UiHelper";
import { drawVectorIcon } from "../../helpers/VectorIcon";
import { icons } from "../../../configs/layout/icons";
import { blockClickThrough } from "../../utils/input/UiHit";
import { titleWardrobeLayout } from "../../../configs/hudLayout";

const { ccclass, property } = _decorator;

/** 两个总览窗的 kind（= `GrowthWardrobeConfig.kind`，也是静态 prefab 表的键） */
export type GrowthWardrobeKind = "title" | "soul";

/**
 * 成长总览弹窗**本体**组件（#1607 批 3d）
 *
 * 两个总览窗（称号 / 元神）是**同一个引擎** `GrowthWardrobeDialog` 的两份配置，
 * 静态件几何只有中栏动画高度与信息三行的位置不同 —— 所以是**两份 prefab、一个 Body 类**：
 * 静态 prefab 按 kind 存一张表（`setPrefab(kind, prefab)`），`Game.start` 两次注入。
 *
 * 本体是 `ui/prefabs/dialogs/TitleWardrobeDialog.prefab` / `SoulWardrobeDialog.prefab`。
 * 外壳仍由 `DialogFrame.prefab` 提供 —— 这里承载外壳里的静态件：
 * - 两颗页签（`title_wardrobe_list_tab_all` / `..._tab_owned`，实体 `TabItem`）；
 * - 中栏容器（`wardrobe_center`）、左列表滚动区（`<list>` / `<list>_content`）；
 * - 中栏动画槽 / 信息槽、右栏属性槽（内容随选中档重建，槽位只是锚点）；
 * - 动作分隔线、佩戴 / 生效双按钮、按钮下提示行；
 * - 页脚（`wardrobe_foot`：本窗页脚一直是手工建的，prefab 直接带实体）。
 *
 * 左侧档位卡片、中栏动画、中栏三行文字、右栏属性行仍由 `GrowthWardrobeDialog` 运行时重建
 * （数据来自升级链 / 角色快照），`editor_preview` 里放的是示意图，运行时隐藏。
 */
@ccclass("GrowthWardrobeBody")
export default class GrowthWardrobeBody extends Component {
  /** 由 Game 场景在 start 时按 kind 注入（两个总览窗各一份 prefab） */
  private static prefabs: Partial<Record<GrowthWardrobeKind, Prefab>> = {};
  public static setPrefab(kind: GrowthWardrobeKind, prefab: Prefab | null): void {
    if (prefab) GrowthWardrobeBody.prefabs[kind] = prefab;
    else delete GrowthWardrobeBody.prefabs[kind];
  }
  public static getPrefab(kind: GrowthWardrobeKind): Prefab | null {
    return GrowthWardrobeBody.prefabs[kind] ?? null;
  }

  /** 仅编辑器可见的外壳 + 三栏示意；运行时整块隐藏 */
  @property({ type: Node })
  public editorPreview: Node | null = null;
  /** 中栏容器（深底 + 1px 边，垫在动画与文字之下） */
  @property({ type: Node })
  public center: Node | null = null;
  /** 「全部」页签 */
  @property({ type: TabItem })
  public tabAll: TabItem | null = null;
  /** 「已获得」页签 */
  @property({ type: TabItem })
  public tabOwned: TabItem | null = null;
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
  /** 提示行左侧金勾槽位（Graphics 现画，见 onLoad） */
  @property({ type: Node })
  public showlineCheck: Node | null = null;
  /** 提示行文本 */
  @property({ type: Label })
  public showlineText: Label | null = null;
  /** 佩戴（外显）按钮 */
  @property({ type: ToneButton })
  public wearButton: ToneButton | null = null;
  /** 属性生效按钮 */
  @property({ type: ToneButton })
  public effectiveButton: ToneButton | null = null;
  /** 页脚（线 + 两端小字；几何已烘在 prefab 里） */
  @property({ type: DialogFoot })
  public foot: DialogFoot | null = null;

  protected onLoad() {
    if (this.editorPreview) this.editorPreview.active = false;
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
    // 提示行的金勾是 Graphics 现画的（绘制指令不进 prefab，与 #1603 同一个坑）：
    // 旧工厂 createGrowthShowline 也是运行时画，这里照同尺寸同色补上（两窗 showline 同源）
    const line = titleWardrobeLayout.showline;
    if (this.showlineCheck) {
      drawVectorIcon(this.showlineCheck, icons.growthCheck, new Size(line.checkSize, line.checkSize), line.checkColor, 1.7);
    }
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（foot 缺失不算致命：页脚少两块小字不影响切槽位） */
  public isComplete(): boolean {
    return !!(
      this.editorPreview &&
      this.center &&
      this.tabAll &&
      this.tabOwned &&
      this.scroll &&
      this.content &&
      this.stageSlot &&
      this.infoSlot &&
      this.attributeSlot &&
      this.showlineText &&
      this.wearButton &&
      this.effectiveButton
    );
  }

  /** 写提示行文案（各窗文案在 layout.showline.text） */
  public setShowline(text: string): void {
    if (this.showlineText) this.showlineText.string = text;
  }

  /** 写页脚两端文案 */
  public setFootTexts(left: string, right: string): void {
    this.foot?.setTexts(left, right);
  }
}
