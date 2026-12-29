import { _decorator, Label, Node, Prefab } from "cc";
import { GrowthUpgradeBodyBase } from "../growth-wardrobe/GrowthUpgradeBodyBase";

const { ccclass, property } = _decorator;

/**
 * 转生弹窗**本体**组件（#1787 → #1857 批 1 收进公共基类）
 *
 * 本体是 `ui/features/growth-rank/RebirthDialog.prefab`，由 Game 场景的
 * `Game.rebirthDialogPrefab` 静态注入。弹窗形态为**根即整窗**（底板 / `DialogCloseButton` /
 * `Draggable` / `DialogFocusRaise` 全烘在 prefab 根上）；
 * 静态件槽位 / 提示行 / 消耗余额 / 升级按钮全部继承 `GrowthUpgradeBodyBase`。
 *
 * 左侧转数卡片、中栏徽记、右栏属性行仍由 `RebirthDialog` 运行时重建
 * （数据来自 `rebirthStages` 快照与角色身上的 `reborn` / `totalLevel`）。
 *
 * 两行 kv 的语义（与称号 / 军衔窗的「消耗 / 当前余额」不同，字段名沿用同一套 @property）：
 * - `costValue` = 这一转**需要达到的等级**（= 该转门槛）；
 * - `balanceValue` = 这一转**需要的绑定元宝数量**（= 该转 `bindGoldCost`）。
 */
/**
 * 转生弹窗 prefab 的节点契约
 *
 * 结构在 `ui/features/growth-rank/RebirthDialog.prefab`（`RebirthBody` 的 @property 承载引用），
 * 这里登记**固定节点名** —— 单测按它解析 prefab，不手抄节点名；prefab 改层级/重命名要同步这里。（#1889 自 configs/layout/dialogs/growth.ts 迁入）
 * 左侧转数卡片、中栏徽记、右栏属性行都是数据驱动的（`rebirthStages` / 角色快照），不在契约里。
 */
export const rebirthDialogPrefab = {
  name: "RebirthDialog",
  nodes: {
    /** 中栏容器（深底 + 1px 边，垫在徽记与文字之下） */
    center: "rebirth_center",
    /** 左侧列表视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    list: "rebirth_list",
    content: "rebirth_list_content",
    /** 中栏展示物槽位（转生徽记） */
    stageSlot: "rebirth_badge_slot",
    /** 中栏名称 / 描述 / 当前槽位 */
    infoSlot: "rebirth_info_slot",
    /** 右栏属性列表槽位 */
    attributeSlot: "rebirth_attribute_slot",
    /** 右栏消耗区分隔线与两行 kv（转生等级 / 绑定元宝） */
    divider: "rebirth_cost_divider",
    cost: "rebirth_cost",
    costValue: "rebirth_cost_value",
    balance: "rebirth_balance",
    balanceValue: "rebirth_balance_value",
    /** 转生按钮 */
    upgradeButton: "rebirth_button",
    /** 转生材料区：标题 / 横向槽位容器（挂 Slot.prefab + GoodSlot.prefab）/ 材料不足提示行 */
    conditions: "conditions",
    conditionItems: "condition_items",
    errors: "errors",
  },
};

@ccclass("RebirthBody")
export default class RebirthBody extends GrowthUpgradeBodyBase {
  /** 由 Game 场景在 start 时把 prefab 注入进来（每个 Body 各自一份，不共用基类静态字段） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    RebirthBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return RebirthBody.prefab;
  }

  /** 转生所需道具横向布局容器（运行时按管理端 costs 逐项挂 Slot.prefab + GoodSlot.prefab） */
  @property({ type: Node })
  public conditionItemsNode: Node | null = null;

  /** 材料不足提示行（TextLabel 实例，Label 现取） */
  @property({ type: Node })
  public errorsNode: Node | null = null;

  public get errors(): Label | null {
    return this.errorsNode?.getComponent(Label) ?? null;
  }

  public isComplete(): boolean {
    return super.isComplete() && !!this.conditionItemsNode && !!this.errors;
  }
}
