import { _decorator, Prefab } from "cc";
import GrowthWardrobeBody from "../growth-wardrobe/GrowthWardrobeBody";

const { ccclass } = _decorator;

/**
 * 称号总览弹窗**本体**组件（#2178 拆分：两窗中栏几何不同，各自一份 prefab）
 *
 * 本体是 `ui/features/growth-title/TitleWardrobeDialog.prefab`，Game.start 注入。
 * 弹窗形态：**根即整窗** —— 底板 / `DialogCloseButton` / `Draggable` / `DialogFocusRaise`
 * 全烘在 prefab 根上，运行时由 `BaseDialog.openStaticRoot` 直接以本体根为弹窗，不再套壳。
 * 静态件（中栏名牌槽 / 信息三行 / 属性八行 / 双按钮 / 关闭键）全部由编辑器逐项拖入
 * `@property`，运行时只写动态文本与换帧；公共槽位与属性行入口都在 GrowthWardrobeBody。
 */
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
