import { _decorator, Label, Node, Prefab, Sprite } from "cc";
import { GrowthUpgradeBodyBase } from "../growth-wardrobe/GrowthUpgradeBodyBase";

const { ccclass, property } = _decorator;

/**
 * 称号升级弹窗**本体**组件（#1603 批 3c → #1857 批 1 收进公共基类）
 *
 * 本体是 `ui/features/growth-title/TitleUpgradeDialog.prefab`，由 Game 场景的
 * `Game.titleUpgradeDialogPrefab` 静态注入。弹窗形态为**根即整窗**（底板 / `DialogCloseButton` /
 * `Draggable` / `DialogFocusRaise` 全烘在 prefab 根上）；
 * 静态件槽位 / 提示行 / 消耗余额 / 升级按钮全部继承 `GrowthUpgradeBodyBase`。
 *
 * 左侧 34 张称号卡片、中栏名牌动画、右栏属性行仍由 `TitleUpgradeDialog` 运行时重建
 * （数据来自 `titleUpgradeChain` / 角色快照），`editor_preview` 里放的是示意图，运行时隐藏。
 */
/**
 * 称号升级弹窗 prefab 的节点契约
 *
 * 结构在 `ui/features/growth-title/TitleUpgradeDialog.prefab`（`TitleUpgradeBody` 的 @property 承载引用），
 * 这里登记**固定节点名** —— 单测按它解析 prefab，不手抄节点名；prefab 改层级/重命名要同步这里。（#1889 自 configs/layout/dialogs/growth.ts 迁入）
 * 左侧卡片、中栏展示物、右栏属性行都是数据驱动的（升级链 / 角色快照），不在契约里。
 *
 * 晋升材料区与军衔/转生同构（#2379）：标题「升级条件」/ 横向槽位容器 / 材料或元宝不足提示行。
 */
export const titleUpgradeDialogPrefab = {
  name: "TitleUpgradeDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 三栏示意（运行时 Body.onLoad 整块隐藏） */
    /** 中栏容器（深底 + 1px 边，垫在展示物与文字之下） */
    center: "title_center",
    /** 左侧列表视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    list: "title_list",
    content: "title_list_content",
    /** 中栏展示物槽位（动画 / 徽记） */
    stageSlot: "title_animation_slot",
    /** 中栏名称 / 描述 / 当前槽位 */
    infoSlot: "title_info_slot",
    /** 右栏属性列表槽位 */
    attributeSlot: "title_attribute_slot",
    /** 右栏消耗区分隔线与两行 kv（升级条件 = 前一档称号名 / 绑定元宝 = 该档所需元宝数） */
    divider: "title_cost_divider",
    cost: "title_cost",
    costValue: "title_cost_value",
    balance: "title_balance",
    balanceValue: "title_balance_value",
    /** 升级 / 晋升按钮 */
    upgradeButton: "title_upgrade_button",
    /** 升级材料区：标题 / 横向槽位容器（挂 Slot.prefab + GoodSlot.prefab）/ 材料或元宝不足提示行 */
    conditions: "conditions",
    conditionItems: "condition_items",
    errors: "errors",
  },
};

@ccclass("TitleUpgradeBody")
export default class TitleUpgradeBody extends GrowthUpgradeBodyBase {
  /** 由 Game 场景在 start 时把 prefab 注入进来（每个 Body 各自一份，不共用基类静态字段） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    TitleUpgradeBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return TitleUpgradeBody.prefab;
  }

  /** 中栏名牌动画的图片空槽（prefab 烘位置/尺寸，运行时只换帧播动画） */
  @property({ type: Node })
  public animationNode: Node | null = null;

  /** 动画节点上的 Sprite（换帧用；节点样式归 prefab） */
  public get animationSprite(): Sprite | null {
    return this.animationNode?.getComponent(Sprite) ?? null;
  }

  /** 升级所需道具横向布局容器（运行时按该档 costs 逐项挂 Slot.prefab + GoodSlot.prefab） */
  @property({ type: Node })
  public conditionItemsNode: Node | null = null;

  /** 升级消耗不足提示行（绑定元宝 / 道具缺口；TextLabel 实例，Label 现取） */
  @property({ type: Node })
  public errorsNode: Node | null = null;

  public get errors(): Label | null {
    return this.errorsNode?.getComponent(Label) ?? null;
  }

  public isComplete(): boolean {
    return super.isComplete() && !!this.conditionItemsNode && !!this.errors;
  }
}
