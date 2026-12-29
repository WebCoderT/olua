import { _decorator, Label, Node, Prefab } from "cc";
import { GrowthUpgradeBodyBase } from "../growth-wardrobe/GrowthUpgradeBodyBase";

const { ccclass, property } = _decorator;

/**
 * 军衔进阶弹窗**本体**组件（#1603 批 3c → #1857 批 1 收进公共基类）
 *
 * 本体是 `ui/features/growth-rank/RankUpgradeDialog.prefab`，由 Game 场景的
 * `Game.rankUpgradeDialogPrefab` 静态注入。弹窗形态为**根即整窗**（底板 / `DialogCloseButton` /
 * `Draggable` / `DialogFocusRaise` 全烘在 prefab 根上）；
 * 静态件槽位 / 提示行 / 消耗余额 / 升级按钮全部继承 `GrowthUpgradeBodyBase`。
 *
 * 左侧 100 张军衔卡片（只在打开时建一次，切换选中原地改外观）、中栏徽记、右栏属性行
 * 仍由 `RankUpgradeDialog` 运行时重建（数据来自 `rankLevels` / 角色快照），
 * `editor_preview` 里放的是示意图，运行时隐藏。
 */
/**
 * 军衔进阶弹窗 prefab 的节点契约
 *
 * 结构在 `ui/features/growth-rank/RankUpgradeDialog.prefab`（`RankUpgradeBody` 的 @property 承载引用），
 * 这里登记**固定节点名** —— 单测按它解析 prefab，不手抄节点名；prefab 改层级/重命名要同步这里。（#1889 自 configs/layout/dialogs/growth.ts 迁入）
 * 左侧卡片、中栏展示物、右栏属性行都是数据驱动的（升级链 / 角色快照），不在契约里。
 *
 * 三窗同源（growthCardList / growthCenter / growthCost 一处改三窗同变），契约结构也一致，
 * 只有节点名前缀与中栏槽位不同（军衔是徽记 `rank_badge_slot`）。
 * 晋升材料区与转生同构（#2379）：标题「晋升条件」/ 横向槽位容器 / 材料不足提示行。
 */
export const rankUpgradeDialogPrefab = {
  name: "RankUpgradeDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 三栏示意（运行时 Body.onLoad 整块隐藏） */
    /** 中栏容器（深底 + 1px 边，垫在展示物与文字之下） */
    center: "rank_center",
    /** 左侧列表视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    list: "rank_list",
    content: "rank_list_content",
    /** 中栏展示物槽位（动画 / 徽记） */
    stageSlot: "rank_badge_slot",
    /** 中栏名称 / 描述 / 当前槽位 */
    infoSlot: "rank_info_slot",
    /** 右栏属性列表槽位 */
    attributeSlot: "rank_attribute_slot",
    /** 右栏消耗区分隔线与两行 kv（晋升条件 = 前一阶军衔名 / 绑定元宝 = 该阶所需元宝数） */
    divider: "rank_cost_divider",
    cost: "rank_cost",
    costValue: "rank_cost_value",
    balance: "rank_balance",
    balanceValue: "rank_balance_value",
    /** 升级 / 晋升按钮 */
    upgradeButton: "rank_upgrade_button",
    /** 晋升材料区：标题 / 横向槽位容器（挂 Slot.prefab + GoodSlot.prefab）/ 材料或元宝不足提示行 */
    conditions: "conditions",
    conditionItems: "condition_items",
    errors: "errors",
  },
};

@ccclass("RankUpgradeBody")
export default class RankUpgradeBody extends GrowthUpgradeBodyBase {
  /** 由 Game 场景在 start 时把 prefab 注入进来（每个 Body 各自一份，不共用基类静态字段） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    RankUpgradeBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return RankUpgradeBody.prefab;
  }

  /** 晋升所需道具横向布局容器（运行时按该阶 costs 逐项挂 Slot.prefab + GoodSlot.prefab） */
  @property({ type: Node })
  public conditionItemsNode: Node | null = null;

  /** 晋升消耗不足提示行（绑定元宝 / 道具缺口；TextLabel 实例，Label 现取） */
  @property({ type: Node })
  public errorsNode: Node | null = null;

  public get errors(): Label | null {
    return this.errorsNode?.getComponent(Label) ?? null;
  }

  public isComplete(): boolean {
    return super.isComplete() && !!this.conditionItemsNode && !!this.errors;
  }
}
