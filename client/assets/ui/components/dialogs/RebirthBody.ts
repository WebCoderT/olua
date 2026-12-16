import { _decorator, Label, Node, Prefab } from "cc";
import { GrowthUpgradeBodyBase } from "./GrowthUpgradeBodyBase";

const { ccclass, property } = _decorator;

/**
 * 转生弹窗**本体**组件（#1787 → #1857 批 1 收进公共基类）
 *
 * 本体是 `ui/prefabs/dialogs/RebirthDialog.prefab`，由 Game 场景的
 * `Game.rebirthDialogPrefab` 静态注入。外壳由 `DialogFrame.prefab` 提供，
 * 静态件槽位 / 提示行 / 消耗余额 / 升级按钮全部继承 `GrowthUpgradeBodyBase`。
 *
 * 左侧转数卡片、中栏徽记、右栏属性行仍由 `RebirthDialog` 运行时重建
 * （数据来自 `rebirthStages` 快照与角色身上的 `reborn` / `totalLevel`）。
 *
 * 两行 kv 的语义（与称号 / 军衔窗的「消耗 / 绑定元宝」不同，字段名沿用同一套 @property）：
 * - `costValue` = 这一转**要扣掉的等级**（= 该转门槛）；
 * - `balanceValue` = 玩家**当前等级**（转不转得动的直观对照）。
 */
/**
 * 转生弹窗 prefab 的节点契约
 *
 * 结构在 `ui/prefabs/dialogs/RebirthDialog.prefab`（`RebirthBody` 的 @property 承载引用），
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
    /** 右栏消耗区分隔线与两行 kv（消耗等级 / 当前等级） */
    divider: "rebirth_cost_divider",
    cost: "rebirth_cost",
    costValue: "rebirth_cost_value",
    balance: "rebirth_balance",
    balanceValue: "rebirth_balance_value",
    /** 转生按钮 */
    upgradeButton: "rebirth_button",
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

  /**
   * 升级按钮的另外两态（prefab 烘死的静态按钮，文案 / 灰底 / 几何全在 prefab）。
   * `upgradeButtonNode`（基类）= 正常态；这两枚默认 active=false，
   * 运行时按状态只切 active，不再 setText。
   */
  @property({ type: Node })
  public upgradeButtonMaxedNode: Node | null = null;
  @property({ type: Node })
  public upgradeButtonLockedNode: Node | null = null;

  /** 转生徽记：环内大字「转」/ 下方「第 N 转」（prefab 烘样式，运行时只写文本） */
  @property({ type: Node })
  public badgeGlyphNode: Node | null = null;
  @property({ type: Node })
  public badgeTierNode: Node | null = null;
  /** 左侧转数卡片样例（Card 实例，运行时按它克隆一次） */
  @property({ type: Node })
  public cardSampleNode: Node | null = null;

  /** 徽记两行只写文本（样式归 prefab） */
  public setBadge(glyph: string, tier: string) {
    const g = this.badgeGlyphNode?.getComponent(Label);
    const t = this.badgeTierNode?.getComponent(Label);
    if (g) g.string = glyph;
    if (t) t.string = tier;
  }
}
