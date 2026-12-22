import { _decorator, Prefab } from "cc";
import GrowthWardrobeBody from "./GrowthWardrobeBody";

const { ccclass } = _decorator;

/**
 * 称号总览弹窗**本体**组件（#2178 拆分：两窗中栏几何不同，各自一份 prefab）
 *
 * 本体是 `ui/prefabs/dialogs/TitleWardrobeDialog.prefab`，Game.start 注入。
 * 静态件（中栏名牌槽 / 信息三行 / 属性八行 / 双按钮）全部烘在 prefab 里，
 * 运行时只写文本与换帧；公共槽位与属性行入口都在 GrowthWardrobeBody。
 */
export const titleWardrobeDialogPrefab = {
  name: "TitleWardrobeDialog",
  nodes: {
    center: "title_wardrobe_center",
    tabBar: "title_wardrobe_list_tabs",
    list: "title_wardrobe_list",
    content: "title_wardrobe_list_content",
    stageSlot: "title_wardrobe_animation_slot",
    infoSlot: "title_wardrobe_info_slot",
    attributeSlot: "title_wardrobe_attribute_slot",
    actionDivider: "title_wardrobe_action_divider",
    wearButton: "title_wardrobe_wear_button",
    effectiveButton: "title_wardrobe_effective_button",
  },
};

@ccclass("TitleWardrobeBody")
export default class TitleWardrobeBody extends GrowthWardrobeBody {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    TitleWardrobeBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return TitleWardrobeBody.prefab;
  }
}
