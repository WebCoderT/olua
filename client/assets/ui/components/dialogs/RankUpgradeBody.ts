import { _decorator, Component, Label, Node, Prefab, Size } from "cc";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { drawVectorIcon } from "../../helpers/VectorIcon";
import { icons } from "../../../configs/layout/icons";
import { blockClickThrough } from "../../utils/input/UiHit";
import { rankUpgradeDialogLayout } from "../../../configs/layout/dialogs/growth";

const { ccclass, property } = _decorator;

/**
 * 军衔进阶弹窗**本体**组件（#1603 批 3c）
 *
 * 本体是 `ui/prefabs/dialogs/WarSoulDialog.prefab`，由 Game 场景的
 * `Game.rankUpgradeDialogPrefab` 静态注入。外壳仍由 `DialogFrame.prefab` 提供 ——
 * 这里承载外壳里的静态件：
 * - 中栏容器（`rank_center`：深底 + 1px 边）、左列表滚动区（`rank_list` / `..._content`）；
 * - 中栏动画槽位 / 信息槽位、右栏属性槽位（内容随选中等级重建，槽位只是锚点）；
 * - 消耗与余额两行、按钮下的提示行、升级按钮；
 *
 * 左侧 100 张军衔卡片（只在打开时建一次，切换选中原地改外观）、中栏徽记、右栏属性行
 * 仍由 `RankUpgradeDialog` 运行时重建（数据来自 `rankLevels` / 角色快照），`editor_preview` 里放的是示意图，运行时隐藏。
 */
@ccclass("RankUpgradeBody")
export default class RankUpgradeBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    RankUpgradeBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return RankUpgradeBody.prefab;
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
  /** 中栏军衔徽记槽位（内容随选中阶数重建） */
  @property({ type: Node })
  public stageSlot: Node | null = null;
  /** 中栏名称 / 描述 / 当前军衔槽位 */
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
  @property({ type: Node })
  public showlineTextNode: Node | null = null;
  /** `showlineText` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get showlineText(): Label | null {
    return this.showlineTextNode?.getComponent(Label) ?? null;
  }
  /** 消耗行的数值（下一阶价格） */
  @property({ type: Node })
  public costValueNode: Node | null = null;
  /** `costValue` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get costValue(): Label | null {
    return this.costValueNode?.getComponent(Label) ?? null;
  }
  /** 余额行的数值（绑定元宝） */
  @property({ type: Node })
  public balanceValueNode: Node | null = null;
  /** `balanceValue` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get balanceValue(): Label | null {
    return this.balanceValueNode?.getComponent(Label) ?? null;
  }
  /** 晋升按钮 */
  @property({ type: ToneButton })
  public upgradeButton: ToneButton | null = null;
  protected onLoad() {
    if (this.editorPreview) this.editorPreview.active = false;
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
    // 提示行的金勾是 Graphics 现画的（绘制指令不进 prefab，与 RoundRect 那类坑同源）：
    // 旧工厂 createGrowthShowline 也是运行时画，这里照同尺寸同色补上
    const line = rankUpgradeDialogLayout.showline;
    if (this.showlineCheck) {
      drawVectorIcon(this.showlineCheck, icons.growthCheck, new Size(line.checkSize, line.checkSize), line.checkColor, 1.7);
    }
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（静态件缺一块不至于崩，但会少画一块） */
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

}
