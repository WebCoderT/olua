import { _decorator, Component, Label, Node, Prefab, Size } from "cc";
import ToneButton from "../common/ToneButton";
import DialogFoot from "./DialogFoot";
import UiHelper from "../../helpers/UiHelper";
import { drawVectorIcon } from "../../helpers/VectorIcon";
import { icons } from "../../../configs/layout/icons";
import { blockClickThrough } from "../../utils/input/UiHit";
import { titleUpgradeDialogLayout } from "../../../configs/layout/dialogs/growth";

const { ccclass, property } = _decorator;

/**
 * 称号升级弹窗**本体**组件（#1603 批 3c）
 *
 * 本体是 `ui/prefabs/dialogs/WarSoulDialog.prefab`，由 Game 场景的
 * `Game.titleUpgradeDialogPrefab` 静态注入。外壳仍由 `DialogFrame.prefab` 提供 ——
 * 这里承载外壳里的静态件：
 * - 中栏容器（`title_center`：深底 + 1px 边）、左列表滚动区（`title_list` / `..._content`）；
 * - 中栏动画槽位 / 信息槽位、右栏属性槽位（内容随选中等级重建，槽位只是锚点）；
 * - 消耗与余额两行、按钮下的提示行、升级按钮；
 * - 页脚（`title_upgrade_foot`：本窗页脚一直是手工建的，prefab 直接带实体）。
 *
 * 左侧 34 张称号卡片、中栏名牌动画、右栏属性行仍由 `TitleUpgradeDialog` 运行时重建
 * （数据来自 `titleUpgradeChain` / 角色快照），`editor_preview` 里放的是示意图，运行时隐藏。
 */
@ccclass("TitleUpgradeBody")
export default class TitleUpgradeBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    TitleUpgradeBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return TitleUpgradeBody.prefab;
  }

  /** 仅编辑器可见的外壳 + 三栏示意；运行时整块隐藏 */
  @property({ type: Node })
  public editorPreview: Node | null = null;
  /** 中栏容器（深底 + 1px 边，垫在动画与文字之下） */
  @property({ type: Node })
  public center: Node | null = null;
  /** 左侧列表视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 左侧列表内容容器（顶对齐 + 纵向 Layout，卡片挂这里） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 中栏称号名牌动画槽位（内容随选中等级重建） */
  @property({ type: Node })
  public stageSlot: Node | null = null;
  /** 中栏名称 / 描述 / 当前称号槽位 */
  @property({ type: Node })
  public infoSlot: Node | null = null;
  /** 右栏属性列表槽位 */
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
  /** 消耗行的数值（下一阶价格） */
  @property({ type: Label })
  public costValue: Label | null = null;
  /** 余额行的数值（绑定元宝） */
  @property({ type: Label })
  public balanceValue: Label | null = null;
  /** 升级按钮 */
  @property({ type: ToneButton })
  public upgradeButton: ToneButton | null = null;
  /** 页脚（线 + 两端小字；几何已烘在 prefab 里） */
  @property({ type: DialogFoot })
  public foot: DialogFoot | null = null;

  protected onLoad() {
    if (this.editorPreview) this.editorPreview.active = false;
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
    // 提示行的金勾是 Graphics 现画的（绘制指令不进 prefab，与 RoundRect 那类坑同源）：
    // 旧工厂 createGrowthShowline 也是运行时画，这里照同尺寸同色补上
    const line = titleUpgradeDialogLayout.showline;
    if (this.showlineCheck) {
      drawVectorIcon(this.showlineCheck, icons.growthCheck, new Size(line.checkSize, line.checkSize), line.checkColor, 1.7);
    }
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（foot 缺失不算致命：页脚少两块小字不影响升级） */
  public isComplete(): boolean {
    return !!(
      this.editorPreview &&
      this.scroll &&
      this.content &&
      this.stageSlot &&
      this.infoSlot &&
      this.attributeSlot &&
      this.showlineText &&
      this.costValue &&
      this.balanceValue &&
      this.upgradeButton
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
