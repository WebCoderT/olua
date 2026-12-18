import { _decorator, Component, isValid, Node, Prefab, Sprite } from "cc";
import AnimationHelper from "../../helpers/AnimationHelper";
import UiHelper from "../../helpers/UiHelper";
import { markClickThrough } from "../../utils/input/UiHit";
import { upgradeEffectConfig } from "../../../configs/game-config";
import { uiImages } from "../../../configs/hudLayout";
import type { ClothInShowSource } from "../../helpers/parts/item-parts";
import type { Equipment } from "../../../types/good";
import { placeAt, scaleTo, setImage, spawnFromPrefab } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/**
 * 物品动态特效 prefab 的数据接口（#2281）
 *
 * `ui/prefabs/lib/ItemFxVisual.prefab` 烘死拖动幽灵 / 落点高亮 / 角色衣服·武器内观 /
 * 升级特效五件的几何、透明度与描边；本组件只填帧、按服务端快照摆位 / 播动画 / 切显隐。
 * 缺 prefab 或缺件一律 fail-fast。
 */
@ccclass("ItemFxView")
export default class ItemFxView extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    ItemFxView.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return ItemFxView.prefab;
  }

  private static take(name: keyof Pick<ItemFxView, "ghostNode" | "highlightNode" | "clothNode" | "weaponNode" | "upgradeNode">): Node {
    const prefab = ItemFxView.prefab;
    if (!prefab || !isValid(prefab)) throw new Error("[item-fx] ItemFxVisual.prefab 未注入：请确认 Game 场景 itemFxVisualPrefab 已绑定（#2281 fail-fast）");
    const root = spawnFromPrefab(prefab);
    const view = root.getComponent(ItemFxView);
    if (!view || !view[name] || !view.isComplete()) {
      root.destroy();
      throw new Error(`[item-fx] ItemFxVisual.prefab 缺 ItemFxView / ${String(name)}`);
    }
    const node = view[name]!;
    node.removeFromParent();
    return node;
  }

  /** 拖动幽灵：半透明跟随图标（透明度 / 尺寸烘在 prefab） */
  public static spawnDragGhost(icon: string): Node {
    const node = ItemFxView.take("ghostNode");
    const sprite = node.getComponent(Sprite);
    if (!sprite) throw new Error("[item-fx] ItemFxVisual.prefab 的 bag_drag_ghost 缺 Sprite");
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

  /** 落点高亮框：描边骨架烘在 prefab，运行时只显隐 */
  public static spawnDragHighlight(): Node {
    const node = ItemFxView.take("highlightNode");
    node.active = true;
    markClickThrough(node);
    return node;
  }

  /** 角色衣服 / 武器内观：几何烘在 prefab，运行时按装备快照摆位 + 播循环帧 */
  public static spawnRoleShow(kind: "cloth" | "weapon", source: ClothInShowSource | Equipment, onReady?: () => void): Node {
    const node = ItemFxView.take(kind === "cloth" ? "clothNode" : "weaponNode");
    const sprite = node.getComponent(Sprite);
    if (!sprite) throw new Error(`[item-fx] ItemFxVisual.prefab 的 ${kind}_in_show 缺 Sprite`);
    scaleTo(node, source.inScaleX ?? 1, source.inScaleY ?? 1, 1);
    node.angle = source.inRotate ?? 0;
    if (source.inPosition) placeAt(node, source.inPosition.x, source.inPosition.y, 0);
    void AnimationHelper.playLoopAtlasWithDuration(`${kind}_in_show`, node, source.in, 1).then(() => onReady?.());
    return node;
  }

  /** 升级特效：服务端关掉就不演（返回 null，不建空节点） */
  public static spawnUpgradeEffect(): Node | null {
    const config = upgradeEffectConfig();
    if (!config || !config.enabled) return null;
    const node = ItemFxView.take("upgradeNode");
    scaleTo(node, config.scaleX, config.scaleY, 1);
    node.angle = config.rotate;
    placeAt(node, config.offsetX, config.offsetY, 0);
    markClickThrough(node);
    AnimationHelper.playOnceWithDir("upgrade", node, uiImages.upgradeEffect, Math.max(0.1, config.durationMs / 1000));
    return node;
  }

  @property({ type: Node }) public ghostNode: Node | null = null;
  @property({ type: Node }) public highlightNode: Node | null = null;
  @property({ type: Node }) public clothNode: Node | null = null;
  @property({ type: Node }) public weaponNode: Node | null = null;
  @property({ type: Node }) public upgradeNode: Node | null = null;

  public isComplete(): boolean {
    return Boolean(this.ghostNode && this.highlightNode && this.clothNode && this.weaponNode && this.upgradeNode);
  }
}
