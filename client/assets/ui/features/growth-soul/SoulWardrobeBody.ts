import { _decorator, Prefab } from "cc";
import GrowthWardrobeBody from "../growth-wardrobe/GrowthWardrobeBody";

const { ccclass } = _decorator;

/**
 * 战魂总览弹窗**本体**组件（#2178 拆分：两窗中栏几何不同，各自一份 prefab）
 *
 * 本体是 `ui/features/growth-soul/SoulWardrobeDialog.prefab`，Game.start 注入。
 * 弹窗形态：**根即整窗** —— 底板 / `DialogCloseButton` / `Draggable` / `DialogFocusRaise`
 * 全烘在 prefab 根上，运行时由 `BaseDialog.openStaticRoot` 直接以本体根为弹窗，不再套壳。
 * 与称号总览共用 `GrowthWardrobeDialog` 引擎与公共 Body 槽位；节点层级 / 位置 / 尺寸
 * 与 `TitleWardrobeDialog.prefab` 对齐，运行时不回写 UI。
 */
export const soulWardrobeDialogPrefab = {
  name: "SoulWardrobeDialog",
  nodes: {
    center: "soul_wardrobe_center",
    tabBar: "soul_wardrobe_list_tabs",
    list: "soul_wardrobe_list",
    content: "soul_wardrobe_list_content",
    stageSlot: "soul_wardrobe_animation_slot",
    infoSlot: "soul_wardrobe_info_slot",
    attributeSlot: "soul_wardrobe_attribute_slot",
    actionDivider: "soul_wardrobe_action_divider",
    wearButton: "soul_wardrobe_wear_button",
    effectiveButton: "soul_wardrobe_effective_button",
  },
};

@ccclass("SoulWardrobeBody")
export default class SoulWardrobeBody extends GrowthWardrobeBody {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    SoulWardrobeBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return SoulWardrobeBody.prefab;
  }
}
