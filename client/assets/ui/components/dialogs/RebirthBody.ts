import { _decorator, Prefab } from "cc";
import { GrowthUpgradeBodyBase } from "./GrowthUpgradeBodyBase";

const { ccclass } = _decorator;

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
}
