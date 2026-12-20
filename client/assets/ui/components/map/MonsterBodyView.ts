import { _decorator, Animation, Component, Node, Size, Sprite, UITransform, Vec2, Vec3 } from "cc";
import { directions } from "../../../configs/animation";
import type { Monster } from "../../../types/monster";

const { ccclass, property } = _decorator;

/**
 * 怪物本体 prefab 的 View（#2339）
 *
 * 节点与静态样式烘在 `Monster.prefab`：根节点 = 可选中节点，动画节点与头顶槽位都在根内。
 * 本组件只按服务端快照写数据（尺寸 / 缩放 / 8 向偏移），不创建节点、不画样式。
 */
@ccclass("MonsterBodyView")
export default class MonsterBodyView extends Component {
  @property({ type: Node }) public animationNode: Node | null = null;
  @property({ type: Node }) public headSlot: Node | null = null;

  public get rootTransform(): UITransform | null {
    return this.getComponent(UITransform);
  }

  public get animation(): Animation | null {
    return this.animationNode?.getComponent(Animation) ?? null;
  }

  public get sprite(): Sprite | null {
    return this.animationNode?.getComponent(Sprite) ?? null;
  }

  private bodyHeight = 0;
  private scaleX = 1;
  private scaleY = 1;
  private positions: Vec2[] = directions.map(() => Vec2.ZERO.clone());

  /** 按快照写入根节点尺寸 / 缩放 / 8 向偏移，然后按朝向摆一次 */
  public applyData(monster: Monster, directionIndex: number): void {
    this.rootTransform?.setContentSize(new Size(monster.selectSize.width, monster.selectSize.height));
    this.bodyHeight = monster.contentSize.height;
    this.scaleX = monster.scaleX;
    this.scaleY = monster.scaleY;
    this.positions = monster.positions.length === directions.length
      ? monster.positions.map((point) => Vec2.ZERO.clone().set(point.x, point.y))
      : directions.map(() => Vec2.ZERO.clone());
    this.applyDirection(directionIndex);
  }

  /** 朝向变化时只改动画节点的数据摆位；根节点与头顶槽位不动 */
  public applyDirection(directionIndex: number): void {
    if (!this.animationNode) return;
    const offset = this.positions[directionIndex] ?? Vec2.ZERO;
    this.animationNode.setPosition(new Vec3(offset.x, offset.y + this.bodyHeight / 2, 0));
    this.animationNode.setScale(this.scaleX, this.scaleY, 1);
  }
}
