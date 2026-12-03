import { _decorator, Component, Label, Node } from "cc";
import ShowLine from "../common/ShowLine";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 成长线弹窗 Body 的公共骨架（#1857 批 1）
 *
 * 五个成长窗（战魂 / 称号 / 军衔 / 转生 / 总览）共有的静态件槽位、提示行接线、
 * 滚动区穿透拦截与默认字体补全全收在这里。改造前四个「升级类」Body 逐字复制
 * 同一段（约 86 行），改一处得改四遍；子类现在只留自己的 prefab 注入与专有槽位。
 *
 * 刻意**不**把静态 `prefab` 收上来：每个 Body 有自己的 prefab，放基类会让五个窗
 * 共用一份，`setPrefab` 互相覆盖。这是唯一有意留在各子类的样板（守点也认这条）。
 */
@ccclass("GrowthBodyBase")
export class GrowthBodyBase extends Component {
  /** 中栏容器（深底 + 1px 边，垫在动画与文字之下） */
  @property({ type: Node })
  public center: Node | null = null;
  /** 左侧列表视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 左侧列表内容容器（顶对齐 + 纵向 Layout，卡片挂这里） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 中栏动画 / 徽记槽位（内容随选中等级重建） */
  @property({ type: Node })
  public stageSlot: Node | null = null;
  /** 中栏名称 / 描述 / 当前档位槽位 */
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
   * 五个成长窗共用同一份，不再各抄一遍「槽位 + Graphics + Label」。
   */
  public get showlineView(): ShowLine | null {
    return this.showline?.getComponent(ShowLine) ?? null;
  }
  /** `showline` 的 Label（文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get showlineText(): Label | null {
    return this.showlineView?.label ?? null;
  }
  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
    // 金勾由 `lib/ShowLine.prefab` 的 ShowLine.onLoad 现画（#1689：五个成长窗共用一份）
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** 公共槽位自检；子类在此之上追加自己的专有字段（#1857 批 1） */
  protected baseComplete(): boolean {
    return !!(
      this.scroll &&
      this.content &&
      this.stageSlot &&
      this.infoSlot &&
      this.attributeSlot &&
      this.showlineView
    );
  }

  /** 写提示行文案（各窗文案在 layout.showline.text） */
  public setShowline(text: string): void {
    this.showlineView?.setText(text);
  }
}

/**
 * 四个「升级类」成长窗（战魂 / 称号 / 军衔 / 转生）共有的消耗 / 余额 / 升级按钮段（#1857 批 1）。
 *
 * 总览窗（`GrowthWardrobeBody`）没有这三行，直接继承 `GrowthBodyBase`。
 * 转生窗的两行 kv 语义不同（消耗等级 / 当前等级），但字段名沿用同一套 @property。
 */
@ccclass("GrowthUpgradeBodyBase")
export class GrowthUpgradeBodyBase extends GrowthBodyBase {
  /** 消耗行的数值（下一阶价格 / 转生门槛等级） */
  @property({ type: Node })
  public costValueNode: Node | null = null;
  /** `costValue` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get costValue(): Label | null {
    return this.costValueNode?.getComponent(Label) ?? null;
  }
  /** 余额行的数值（绑定元宝 / 转生窗为当前等级） */
  @property({ type: Node })
  public balanceValueNode: Node | null = null;
  /** `balanceValue` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get balanceValue(): Label | null {
    return this.balanceValueNode?.getComponent(Label) ?? null;
  }
  /** 升级 / 转生按钮 */
  @property({ type: Node })
  public upgradeButtonNode: Node | null = null;
  /** `upgradeButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get upgradeButton(): ToneButton | null {
    return this.upgradeButtonNode?.getComponent(ToneButton) ?? null;
  }

  /** @property 引用是否齐全（静态件缺一块不至于崩，但会少画一块） */
  public isComplete(): boolean {
    return this.baseComplete() && !!(this.costValue && this.balanceValue && this.upgradeButton);
  }
}
