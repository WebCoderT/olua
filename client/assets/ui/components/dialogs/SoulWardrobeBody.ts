import { _decorator, Prefab, Sprite } from "cc";
import GrowthWardrobeBody from "./GrowthWardrobeBody";

const { ccclass } = _decorator;

/**
 * 战魂（元神）总览弹窗**本体**组件（#2178 拆分：两窗中栏几何不同，各自一份 prefab）
 *
 * 本体是 `ui/prefabs/dialogs/SoulWardrobeDialog.prefab`，Game.start 注入。
 * 与称号总览共用 `GrowthWardrobeDialog` 引擎与公共 Body 槽位；差异（立绘槽 300×224 /
 * 信息行下移 / 文案）烘在各自 prefab，运行时不回写 UI。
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
    showline: "soul_wardrobe_showline",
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

  /** 中栏立绘动画 Sprite（静态槽位与卡片样例已上收 GrowthWardrobeBody） */
  public get animationSprite(): Sprite | null {
    return this.animationNode?.getComponent(Sprite) ?? null;
  }
}
