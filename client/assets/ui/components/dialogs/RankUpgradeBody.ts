import { _decorator, Label, Node, Prefab } from "cc";
import { GrowthUpgradeBodyBase } from "./GrowthUpgradeBodyBase";

const { ccclass, property } = _decorator;

/**
 * 军衔进阶弹窗**本体**组件（#1603 批 3c → #1857 批 1 收进公共基类）
 *
 * 本体是 `ui/prefabs/dialogs/RankUpgradeDialog.prefab`，由 Game 场景的
 * `Game.rankUpgradeDialogPrefab` 静态注入。外壳由 `DialogFrame.prefab` 提供，
 * 静态件槽位 / 提示行 / 消耗余额 / 升级按钮全部继承 `GrowthUpgradeBodyBase`。
 *
 * 左侧 100 张军衔卡片（只在打开时建一次，切换选中原地改外观）、中栏徽记、右栏属性行
 * 仍由 `RankUpgradeDialog` 运行时重建（数据来自 `rankLevels` / 角色快照），
 * `editor_preview` 里放的是示意图，运行时隐藏。
 */
/**
 * 军衔进阶弹窗 prefab 的节点契约
 *
 * 结构在 `ui/prefabs/dialogs/RankUpgradeDialog.prefab`（`RankUpgradeBody` 的 @property 承载引用），
 * 这里登记**固定节点名** —— 单测按它解析 prefab，不手抄节点名；prefab 改层级/重命名要同步这里。（#1889 自 configs/layout/dialogs/growth.ts 迁入）
 * 左侧卡片、中栏展示物、右栏属性行都是数据驱动的（升级链 / 角色快照），不在契约里。
 *
 * 三窗同源（growthCardList / growthCenter / growthCost 一处改三窗同变），契约结构也一致，
 * 只有节点名前缀与中栏槽位不同（军衔是徽记 `rank_badge_slot`）。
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
    /** 右栏消耗区分隔线与两行 kv */
    divider: "rank_cost_divider",
    cost: "rank_cost",
    costValue: "rank_cost_value",
    balance: "rank_balance",
    balanceValue: "rank_balance_value",
    /** 升级 / 晋升按钮 */
    upgradeButton: "rank_upgrade_button",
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

  /** 军衔徽记（prefab 烘的三件：外圈大字 / 段名小字） */
  @property({ type: Node })
  public badgeGlyphNode: Node | null = null;
  @property({ type: Node })
  public badgeTierNode: Node | null = null;
  /** 左侧卡片样例（prefab 烘的一张 Card 实例；运行时按它批量克隆，样式改这里即生效） */
  @property({ type: Node })
  public cardSampleNode: Node | null = null;

  /**
   * 晋升按钮的另外两态（prefab 烘死的静态按钮，文案 / 灰底 / 几何全在 prefab）。
   * `upgradeButtonNode`（基类）= 正常态「晋 升」；这两枚默认 active=false，
   * 运行时按 GrowthStep 只切 active，不再 setText。
   */
  @property({ type: Node })
  public upgradeButtonMaxedNode: Node | null = null;
  @property({ type: Node })
  public upgradeButtonLockedNode: Node | null = null;

  /** 徽记大字 / 段名（运行时只写文本，节点样式归 prefab） */
  public setBadge(glyph: string, tier: string) {
    const g = this.badgeGlyphNode?.getComponent(Label);
    const t = this.badgeTierNode?.getComponent(Label);
    if (g) g.string = glyph;
    if (t) t.string = tier;
  }
}
