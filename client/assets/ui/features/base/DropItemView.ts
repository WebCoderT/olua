import { _decorator, Component, isValid, Label, Node, Prefab, Sprite } from "cc";
import AnimationHelper from "../../helpers/AnimationHelper";
import UiHelper from "../../helpers/UiHelper";
import { getText } from "../../../configs/texts";
import { avatarImage, T } from "../../../configs/hudLayout";
import { dropLightEffectConfig } from "../../../configs/game-config";
import { getEquipmentLightKey, lights } from "../../../configs/light";
import { getEquipmentNameParts } from "../../../configs/equipments";
import { Goods, isEquipment } from "../../../types/good";
import type { DropOwner } from "../../../types/drop";
import { DROP_ITEM } from "../../helpers/parts/item-parts";
import { setImage, setTint, spawnFromPrefab } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

const LIGHT_NAME_PREFIX = "drop_light_";

/**
 * 地面掉落物 prefab 的数据接口（#2281）
 *
 * `ui/features/base/DropItem.prefab` 烘死图标 / 光柱 / 名称四段 / 归属标记四件的几何、字号、
 * 配色与层级；本组件只填精灵帧与动态文案、按服务端特效开关切 light 的 active、播循环动画。
 * 缺 prefab 或缺件一律 fail-fast，不留代码手拼兜底。
 */
@ccclass("DropItemView")
export default class DropItemView extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    DropItemView.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return DropItemView.prefab;
  }

  /** 实例化一份掉落物并填数据；返回 DropManager 需要的节点与可移除的归属标记 */
  public static spawn(good: Goods, count = 1, owner: DropOwner | null = null): { node: Node; nameLabel: Label | null; ownerMark: Node | null } {
    const prefab = DropItemView.prefab;
    if (!prefab || !isValid(prefab)) throw new Error("[drop] DropItem.prefab 未注入：请确认 Game 场景 dropItemPrefab 已绑定（#2281 fail-fast）");
    const node = spawnFromPrefab(prefab);
    const view = node.getComponent(DropItemView);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[drop] DropItem.prefab 缺 DropItemView / 静态子节点（drop_icon / drop_name / drop_owner / drop_light）");
    }
    return view.apply(good, count, owner);
  }

  @property({ type: Node }) public iconNode: Node | null = null;
  @property({ type: Node }) public lightNode: Node | null = null;
  @property({ type: Node }) public ownerNode: Node | null = null;
  @property({ type: Node }) public avatarNode: Node | null = null;
  @property({ type: Node }) public avatarPicNode: Node | null = null;
  @property({ type: Node }) public ownerNameNode: Node | null = null;
  @property({ type: [Node] }) public segments: Node[] = [];

  public isComplete(): boolean {
    return Boolean(this.iconNode && this.lightNode && this.ownerNode && this.avatarNode && this.avatarPicNode && this.ownerNameNode && this.segments.length === 4);
  }

  /** 按物品数据填静态槽（装备三段 + 数量，其余单行；归属标记可选） */
  public apply(good: Goods, count: number, owner: DropOwner | null): { node: Node; nameLabel: Label | null; ownerMark: Node | null } {
    this.assertComplete();
    const icon = this.iconNode!.getComponent(Sprite)!;
    setImage(icon, null);
    UiHelper.loadSprite(good.icon, (frame) => {
      if (isValid(icon)) setImage(icon, frame);
    });
    this.applyLight(good);
    const nameLabel = this.applyName(good, count);
    const ownerMark = this.applyOwner(owner);
    return { node: this.node, nameLabel, ownerMark };
  }

  /** 光柱：非装备 / 没配 / 运营关掉都隐藏（节点烘在 prefab，不建空精灵） */
  private applyLight(good: Goods): void {
    const light = this.lightNode!;
    light.active = false;
    if (!isEquipment(good)) return;
    const key = getEquipmentLightKey(good);
    const resource = key ? lights.get(key) : null;
    if (!key || !resource) return;
    const config = dropLightEffectConfig(key);
    if (!config || !config.enabled) return;
    light.active = true;
    AnimationHelper.playLoopAtlasWithDuration(`${LIGHT_NAME_PREFIX}${key}`, light, resource.atlas, Math.max(0.1, config.durationMs / 1000));
  }

  /** 名称行：装备三段着色 + 数量，其他物品单行；四段静态槽按内容显隐 */
  private applyName(good: Goods, count: number): Label | null {
    const parts: { text: string; color:typeof T.text[2] }[] = [];
    if (isEquipment(good)) {
      const name = getEquipmentNameParts(good);
      parts.push(
        { text: name.prefix.label, color: name.prefix.color },
        { text: name.label, color: name.prefix.color },
        { text: name.suffix.label, color: name.suffix.color },
      );
      if (count > 1) parts.push({ text: `x${count}`, color: DROP_ITEM.countColor });
    } else {
      parts.push({ text: count > 1 ? `${good.label} x${count}` : good.label, color: DROP_ITEM.nameColor });
    }
    let first: Label | null = null;
    this.segments.forEach((node, index) => {
      node.active = index < parts.length;
      if (!node.active) return;
      const label = node.getComponent(Label)!;
      label.string = parts[index].text;
      setTint(label, parts[index].color);
      if (!first) first = label;
    });
    return first;
  }

  /** 归属标记：头像 + 「XX的」；职业 / 性别缺失时只留前缀 */
  private applyOwner(owner: DropOwner | null): Node | null {
    const mark = this.ownerNode!;
    mark.active = !!owner;
    if (!owner) return null;
    const hasAvatar = !!(owner.occupation && owner.sex);
    this.avatarNode!.active = hasAvatar;
    if (hasAvatar) {
      const pic = this.avatarPicNode!.getComponent(Sprite)!;
      setImage(pic, null);
      UiHelper.loadSprite(avatarImage(owner.occupation!, owner.sex!), (frame) => {
        if (isValid(pic)) setImage(pic, frame);
      });
    }
    const label = this.ownerNameNode!.getComponent(Label)!;
    label.string = getText("drop_owner_prefix", { name: owner.name });
    return mark;
  }

  private assertComplete(): void {
    if (!this.isComplete()) throw new Error("[drop] DropItemView @property 引用不全（图标 / 光柱 / 归属 / 四段名称）");
  }
}
