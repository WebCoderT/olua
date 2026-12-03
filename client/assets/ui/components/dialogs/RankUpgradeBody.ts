import { _decorator, Prefab } from "cc";
import { GrowthUpgradeBodyBase } from "./GrowthUpgradeBodyBase";

const { ccclass } = _decorator;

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
}
