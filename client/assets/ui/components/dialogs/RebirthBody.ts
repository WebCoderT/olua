import { _decorator, Component, Label, Node, Prefab } from "cc";
import ShowLine from "../common/ShowLine";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 转生弹窗**本体**组件（#1787）
 *
 * 本体是 `ui/prefabs/dialogs/RebirthDialog.prefab`，由 Game 场景的
 * `Game.rebirthDialogPrefab` 静态注入。外壳仍由 `DialogFrame.prefab` 提供 ——
 * 这里承载外壳里的静态件：
 * - 中栏容器（`rebirth_center`：深底 + 1px 边）、左列表滚动区（`rebirth_list` / `..._content`）；
 * - 中栏徽记槽位 / 信息槽位、右栏属性槽位（内容随选中转数重建，槽位只是锚点）；
 * - 「消耗等级 / 当前等级」两行、按钮下的提示行、转生按钮；
 *
 * 左侧转数卡片、中栏徽记、右栏属性行仍由 `RebirthDialog` 运行时重建
 * （数据来自 `rebirthStages` 快照与角色身上的 `reborn` / `totalLevel`）。
 *
 * 两行 kv 的语义（与称号 / 军衔窗的「消耗 / 绑定元宝」不同，字段名沿用同一套 @property）：
 * - `costValue` = 这一转**要扣掉的等级**（= 该转门槛）；
 * - `balanceValue` = 玩家**当前等级**（转不转得动的直观对照）。
 */
@ccclass("RebirthBody")
export default class RebirthBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    RebirthBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return RebirthBody.prefab;
  }

  /** 中栏容器（深底 + 1px 边，垫在徽记与文字之下） */
  @property({ type: Node })
  public center: Node | null = null;
  /** 左侧列表视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 左侧列表内容容器（顶对齐 + 纵向 Layout，卡片挂这里） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 中栏转生徽记槽位（内容随选中转数重建） */
  @property({ type: Node })
  public stageSlot: Node | null = null;
  /** 中栏名称 / 描述 / 当前状态槽位 */
  @property({ type: Node })
  public infoSlot: Node | null = null;
  /** 右栏属性列表槽位 */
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
  /** 消耗行的数值（这一转要扣掉的等级） */
  @property({ type: Node })
  public costValueNode: Node | null = null;
  /** `costValue` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get costValue(): Label | null {
    return this.costValueNode?.getComponent(Label) ?? null;
  }
  /** 余额行的数值（玩家当前等级） */
  @property({ type: Node })
  public balanceValueNode: Node | null = null;
  /** `balanceValue` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get balanceValue(): Label | null {
    return this.balanceValueNode?.getComponent(Label) ?? null;
  }
  /** 转生按钮 */
  @property({ type: Node })
  public upgradeButtonNode: Node | null = null;
  /** `upgradeButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get upgradeButton(): ToneButton | null {
    return this.upgradeButtonNode?.getComponent(ToneButton) ?? null;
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
      this.scroll &&
      this.content &&
      this.stageSlot &&
      this.infoSlot &&
      this.attributeSlot &&
      this.showlineView &&
      this.costValue &&
      this.balanceValue &&
      this.upgradeButton
    );
  }

  /** 写提示行文案（各窗文案在 layout.showline.text） */
  public setShowline(text: string): void {
    this.showlineView?.setText(text);
  }
}
