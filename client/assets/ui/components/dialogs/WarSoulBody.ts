import { _decorator, Prefab } from "cc";
import { GrowthUpgradeBodyBase } from "./GrowthUpgradeBodyBase";

const { ccclass } = _decorator;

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
}
