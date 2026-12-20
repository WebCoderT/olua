import { _decorator, Component, isValid, Node, Prefab, Sprite } from "cc";
import AnimationHelper from "../../helpers/AnimationHelper";
import UiHelper from "../../helpers/UiHelper";
import { markClickThrough } from "../../utils/input/UiHit";
import { upgradeEffectConfig } from "../../../configs/game-config";
import { uiImages } from "../../../configs/hudLayout";
import { placeAt, scaleTo, setImage, spawnFromPrefab } from "../../helpers/parts/view-bindings";

const { ccclass } = _decorator;

/**
 * 物品动态特效工厂（#2281 → 拆分）
 *
 * 三件运行时临时节点各自拆成独立 prefab（外观仍烘在 prefab，遵守零豁免）：
 * - `lib/DragGhost.prefab`：拖动幽灵（半透明跟随图标）
 * - `lib/DragHighlight.prefab`：落点高亮框（描边）
 * - `lib/UpgradeEffect.prefab`：升级特效
 *
 * 角色衣服 / 武器内观已在 `RoleInfoDialog.prefab` 里烘成静态节点，由 RoleInShowView 直接接管，
 * 不再走本工厂。三份 prefab 由 Game 场景静态注入，缺注入 fail-fast。
 */
@ccclass("ItemFxView")
export default class ItemFxView extends Component {
  private static ghostPrefab: Prefab | null = null;
  private static highlightPrefab: Prefab | null = null;
  private static upgradePrefab: Prefab | null = null;

  public static setPrefabs(ghost: Prefab | null, highlight: Prefab | null, upgrade: Prefab | null): void {
    ItemFxView.ghostPrefab = ghost;
    ItemFxView.highlightPrefab = highlight;
    ItemFxView.upgradePrefab = upgrade;
  }

  /** 从指定 prefab 取出根节点（独立 prefab 根就是要的节点，直接 spawn 即可） */
  private static take(prefab: Prefab | null, label: string): Node {
    if (!prefab || !isValid(prefab)) {
      throw new Error(`[item-fx] ${label} prefab 未注入：请确认 Game 场景已绑定（#2281 fail-fast）`);
    }
    return spawnFromPrefab(prefab);
  }

  /** 拖动幽灵：半透明跟随图标（透明度 / 尺寸烘在 DragGhost.prefab） */
  public static spawnDragGhost(icon: string): Node {
    const node = ItemFxView.take(ItemFxView.ghostPrefab, "DragGhost");
    const sprite = node.getComponent(Sprite);
    if (!sprite) throw new Error("[item-fx] DragGhost.prefab 缺 Sprite");
    setImage(sprite, null);
    // 幽灵图标与格子里的物品同源：异步加载，迟到帧按 token 作废（半透明度烘在 prefab）
    const token = {};
    (sprite as Sprite & { __ghostToken?: object }).__ghostToken = token;
    UiHelper.loadSprite(icon, (frame) => {
      if ((sprite as Sprite & { __ghostToken?: object }).__ghostToken !== token) return;
      if (isValid(sprite)) setImage(sprite, frame);
    });
    markClickThrough(node);
    return node;
  }

  /** 落点高亮框：描边骨架烘在 DragHighlight.prefab，运行时只显隐 */
  public static spawnDragHighlight(): Node {
    const node = ItemFxView.take(ItemFxView.highlightPrefab, "DragHighlight");
    node.active = true;
    markClickThrough(node);
    return node;
  }

  /** 升级特效：服务端关掉就不演（返回 null，不建空节点） */
  public static spawnUpgradeEffect(): Node | null {
    const config = upgradeEffectConfig();
    if (!config || !config.enabled) return null;
    const node = ItemFxView.take(ItemFxView.upgradePrefab, "UpgradeEffect");
    scaleTo(node, config.scaleX, config.scaleY, 1);
    node.angle = config.rotate;
    placeAt(node, config.offsetX, config.offsetY, 0);
    markClickThrough(node);
    AnimationHelper.playOnceWithDir("upgrade", node, uiImages.upgradeEffect, Math.max(0.1, config.durationMs / 1000));
    return node;
  }
}
