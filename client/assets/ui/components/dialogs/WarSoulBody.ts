import { _decorator, Node, Prefab, Sprite } from "cc";
import { GrowthUpgradeBodyBase } from "./GrowthUpgradeBodyBase";

const { ccclass, property } = _decorator;

/**
 * 战魂弹窗**本体**组件（#1603 批 3c → #1857 批 1 收进公共基类）
 *
 * 本体是 `ui/prefabs/dialogs/WarSoulDialog.prefab`，由 Game 场景的
 * `Game.warSoulDialogPrefab` 静态注入。外壳由 `DialogFrame.prefab` 提供，
 * 静态件槽位 / 提示行 / 消耗余额 / 升级按钮全部继承 `GrowthUpgradeBodyBase`。
 *
 * 左侧 37 张战魂卡片、中栏动画、右栏属性行仍由 `WarSoulDialog` 运行时重建
 * （数据来自 `soulUpgradeChain` / 角色快照），`editor_preview` 里放的是示意图，运行时隐藏。
 */
/**
 * 战魂弹窗 prefab 的节点契约
 *
 * 结构在 `ui/prefabs/dialogs/WarSoulDialog.prefab`（`WarSoulBody` 的 @property 承载引用），
 * 这里登记**固定节点名** —— 单测按它解析 prefab，不手抄节点名；prefab 改层级/重命名要同步这里。（#1889 自 configs/layout/dialogs/growth.ts 迁入）
 * 左侧卡片、中栏展示物、右栏属性行都是数据驱动的（升级链 / 角色快照），不在契约里。
 */
export const warSoulDialogPrefab = {
  name: "WarSoulDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 三栏示意（运行时 Body.onLoad 整块隐藏） */
    /** 中栏容器（深底 + 1px 边，垫在展示物与文字之下） */
    center: "soul_center",
    /** 左侧列表视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    list: "soul_list",
    content: "soul_list_content",
    /** 中栏展示物槽位（动画 / 徽记） */
    stageSlot: "soul_animation_slot",
    /** 中栏名称 / 描述 / 当前槽位 */
    infoSlot: "soul_info_slot",
    /** 右栏属性列表槽位 */
    attributeSlot: "soul_attribute_slot",
    /** 右栏消耗区分隔线与两行 kv */
    divider: "soul_cost_divider",
    cost: "soul_cost",
    costValue: "soul_cost_value",
    balance: "soul_balance",
    balanceValue: "soul_balance_value",
    /** 按钮下提示行（框 + 金勾槽位 + 文本） */
    showline: "soul_showline",
    /** 升级 / 晋升按钮 */
    upgradeButton: "soul_upgrade_button",
  },
};

@ccclass("WarSoulBody")
export default class WarSoulBody extends GrowthUpgradeBodyBase {
  /** 由 Game 场景在 start 时把 prefab 注入进来（每个 Body 各自一份，不共用基类静态字段） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    WarSoulBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return WarSoulBody.prefab;
  }

  /** 中栏战魂动画的 Sprite 空槽（prefab 烘位置/尺寸，运行时只换帧播动画） */
  @property({ type: Node })
  public animationNode: Node | null = null;
  /** 左侧卡片样例（prefab 烘的一张 Card 实例；运行时按它批量克隆，样式改这里即生效） */
  @property({ type: Node })
  public cardSampleNode: Node | null = null;

  /** 动画节点上的 Sprite（换帧用；节点样式归 prefab） */
  public get animationSprite(): Sprite | null {
    return this.animationNode?.getComponent(Sprite) ?? null;
  }
}
