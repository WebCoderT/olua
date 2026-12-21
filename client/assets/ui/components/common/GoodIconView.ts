import { _decorator, Animation, Component, isValid, Label, Node, Prefab, Size, Sprite, UITransform } from "cc";
import AnimationHelper from "../../helpers/AnimationHelper";
import UiHelper from "../../helpers/UiHelper";
import { GoodDetailSlotOptions } from "../../helpers/parts/item-parts";
import { bindGoodHoverDetail } from "../../helpers/parts/dialog-builder";
import { markClickThrough } from "../../utils/input/UiHit";
import { bagGridLayout } from "../../../configs/role";
import { borderResource, resolveEquipmentBorder } from "../../../configs/border";
import { fitNodeToBox } from "../../helpers/parts/ui-parts";
import { isEquipment, isGift } from "../../../types/good";
import type { Goods } from "../../../types/good";
import { getStackBadge, StackBadge } from "../../../configs/items";
import type { AppearanceEffect } from "../../utils/net/ApiModels";
import Badge from "./Badge";
import { fitSlot, placeAt, setImage, setTint, spawnFromPrefab } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

const BORDER_NAME_PREFIX = "equipment_border_";
const BORDER_BOX = Size.ZERO.clone().set(56, 56);
const BORDER_FRAME_RATE = 10;
/** 首饰盒装备的 icon 指向同名 .plist + .png 的帧动画，不能当单张 spriteFrame 加载 */
export const ANIMATED_ICON_ROOT = "equipment/dynamic_jewelry/";
const ANIMATED_ICON_CLIP_PREFIX = "good_icon_";
const ANIMATED_ICON_FRAME_RATE = 10;

/**
 * 物品图标 prefab 的数据接口（#2281）
 *
 * `ui/prefabs/lib/GoodIcon.prefab` 烘死 40×40 图标 / 56×56 品质边框空槽 / 数量角标 /
 * 冷却标签四件；这里只写精灵帧、动态文案、active 与事件，缺件 fail-fast。
 * 背包静态 Slot.prefab 的同类节点也走同一套 setGood / clear，避免两份填充逻辑。
 */
@ccclass("GoodIconView")
export default class GoodIconView extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    GoodIconView.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return GoodIconView.prefab;
  }

  /** 给 prefab 里的静态 Slot 节点填物品（背包格：节点已随 BagDialog.prefab 烘死） */
  public static fillSlot(cell: Node, good: Goods, count?: number, options?: GoodDetailSlotOptions): () => void {
    const view = cell.getComponent(GoodIconView);
    if (!view || !view.isComplete()) throw new Error("[good-icon] Slot.prefab 缺 GoodIconView / 静态物品节点（good_icon / equipment_border / good_stack_badge / good_cooldown）");
    return view.setGood(good, count, options);
  }

  /** 清空静态 Slot 的物品内容（空格 / 配置里已删除的物品） */
  public static clearSlot(cell: Node): void {
    const view = cell.getComponent(GoodIconView);
    if (!view || !view.isComplete()) throw new Error("[good-icon] Slot.prefab 缺 GoodIconView / 静态物品节点（good_icon / equipment_border / good_stack_badge / good_cooldown）");
    view.clear();
  }

  /** 实例化一份物品图标并按数据填好（角色装备槽 / 仓库格共用） */
  public static spawn(good: Goods, count?: number, options?: GoodDetailSlotOptions): Node {
    const prefab = GoodIconView.prefab;
    if (!prefab || !isValid(prefab)) throw new Error("[good-icon] GoodIcon.prefab 未注入：请确认 Game 场景 goodIconPrefab 已绑定（#2281 fail-fast）");
    const node = spawnFromPrefab(prefab);
    const view = node.getComponent(GoodIconView);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[good-icon] GoodIcon.prefab 缺 GoodIconView / 静态物品节点（good_icon / equipment_border / good_stack_badge / good_cooldown）");
    }
    view.setGood(good, count, options);
    return node;
  }

  @property({ type: Node }) public iconNode: Node | null = null;
  @property({ type: Node }) public borderNode: Node | null = null;
  @property({ type: Node }) public badgeNode: Node | null = null;
  @property({ type: Node }) public cooldownNode: Node | null = null;

  public isComplete(): boolean {
    return Boolean(this.iconNode && this.borderNode && this.badgeNode && this.cooldownNode);
  }

  protected onLoad() {
    // 冷却数字是纯展示：不参与「点是否落在 UI 上」的判定（幂等）
    if (this.cooldownNode) markClickThrough(this.cooldownNode);
  }

  /** 给静态 Slot 节点填物品（背包格 / 仓库格的同一入口） */
  public setGood(good: Goods, count?: number, options?: GoodDetailSlotOptions): () => void {
    this.assertComplete();
    const icon = this.iconNode!;
    const sprite = icon.getComponent(Sprite)!;
    icon.active = true;
    AnimationHelper.stopTree(icon);
    setImage(sprite, null);
    sprite.grayscale = false;
    const token = {};
    (icon as Node & { __bagIconToken?: object }).__bagIconToken = token;
    if (good.icon && good.icon.startsWith(ANIMATED_ICON_ROOT)) {
      // 帧动画唯一入口 AnimationHelper：先等帧缓存就绪再用 token 校验，避免快速换装时旧图集回写覆盖新图标
      AnimationHelper.loadFramesFromAtlas(good.icon).then((frames) => {
        if ((icon as Node & { __bagIconToken?: object }).__bagIconToken !== token) return;
        if (!isValid(icon, true) || !frames.length) return;
        AnimationHelper.playLoopAtlas(`${ANIMATED_ICON_CLIP_PREFIX}${good.icon}`, icon, good.icon, ANIMATED_ICON_FRAME_RATE);
      });
    } else {
      UiHelper.loadSprite(good.icon, (frame) => {
        if ((icon as Node & { __bagIconToken?: object }).__bagIconToken !== token) return;
        if (!isValid(icon) || !isValid(sprite)) return;
        setImage(sprite, frame);
      });
    }

    GoodIconView.applyBorder(this.borderNode!, good);
    this.fillBadge(getStackBadge(good, count));
    return bindGoodHoverDetail(icon, good, {
      detailAnchor: this.node,
      meta: options?.meta,
    });
  }

  /** 清空图标 / 边框 / 角标 / 冷却（底图不动） */
  public clear(): void {
    this.assertComplete();
    for (const node of [this.iconNode!, this.borderNode!, this.badgeNode!, this.cooldownNode!]) node.active = false;
    (this.iconNode as Node & { __bagIconToken?: object }).__bagIconToken = {};
    (this.borderNode as Node & { __bagBorderToken?: object }).__bagBorderToken = {};
    AnimationHelper.stopTree(this.iconNode!);
    this.borderNode!.getComponent(Animation)?.stop();
  }

  /** 静态边框节点接装备品质动画（详情弹窗的边框空槽也复用这一入口） */
  public static applyBorder(border: Node, good: Goods): void {
    border.getComponent(Animation)?.stop();
    const token = {};
    (border as Node & { __bagBorderToken?: object }).__bagBorderToken = token;
    // 装备按前后缀/自定义映射取边框；礼包走自己配的 borderKey + effect（#2171）
    const resolved = isEquipment(good)
      ? resolveEquipmentBorder(good)
      : isGift(good) && good.borderKey
        ? { key: good.borderKey, effect: good.borderEffect ?? { x: 0, y: 0, scale: 1 } }
        : null;
    const resource = resolved ? borderResource(resolved.key) : null;
    if (!resource || !resolved) {
      border.active = false;
      return;
    }
    border.active = true;
    AnimationHelper.loadFramesFromAtlas(resource.atlas).then((frames) => {
      if ((border as Node & { __bagBorderToken?: object }).__bagBorderToken !== token) return;
      if (!isValid(border) || !frames.length) return;
      fitNodeToBox(border, frames[0], BORDER_BOX);
      GoodIconView.applyEffect(border, resolved.effect);
      AnimationHelper.playLoopAtlas(`${BORDER_NAME_PREFIX}${resolved.key}`, border, resource.atlas, BORDER_FRAME_RATE);
    });
  }

  /** 显示效果（偏移 × 尺寸倍率）：只按数据摆位，不写死几何 */
  private static applyEffect(node: Node, effect: AppearanceEffect): void {
    if (effect.x || effect.y) placeAt(node, effect.x, effect.y);
    if (effect.scale !== 1) {
      const transform = node.getComponent(UITransform);
      if (transform) fitSlot(transform, transform.contentSize.width * effect.scale, transform.contentSize.height * effect.scale);
    }
  }

  private fillBadge(badge: StackBadge | null): void {
    const node = this.badgeNode!;
    if (!badge) {
      node.active = false;
      return;
    }
    const label = node.getComponent(Badge) ?? node.getComponent(Label);
    node.active = true;
    if (label instanceof Badge) {
      label.setText(badge.text);
      label.setFull(badge.full);
    } else if (label) {
      label.string = badge.text;
      setTint(label, badge.full ? bagGridLayout.badge.fullColor : bagGridLayout.badge.color);
    }
  }

  private assertComplete(): void {
    if (!this.isComplete()) throw new Error("[good-icon] GoodIconView @property 引用不全（图标 / 边框 / 角标 / 冷却）");
  }
}
