import { _decorator, Component, Label, Node, Size, Sprite, UITransform, Vec2, Vec3 } from "cc";
import { directions } from "../../../configs/animation";
import type { Monster } from "../../../types/monster";

const { ccclass, property } = _decorator;

/**
 * 怪物本体 prefab 的 View（#2339 / #2347）
 *
 * 节点与静态样式烘在 `Monster.prefab`：根节点 = 可选中节点，动画节点与头顶信息都在根内。
 * 本组件只按服务端快照写数据（尺寸 / 缩放 / 8 向偏移 / 名字 / 血量），不创建节点、不画样式。
 *
 * 头顶信息（血条 / 血量文字 / 名字两态）直接挂在根节点下，全部烘在 prefab，
 * 不再有独立的 MonsterHeadView（#2347 用户简化 prefab）。
 */
@ccclass("MonsterBodyView")
export default class MonsterBodyView extends Component {
  @property({ type: Node }) public animationNode: Node | null = null;

  // 头顶信息（prefab 静态件，运行时只写数据）
  @property({ type: Node }) public hpFillNode: Node | null = null;
  @property({ type: Node }) public hpTextNode: Node | null = null;
  @property({ type: Node }) public nameAggressiveNode: Node | null = null;
  @property({ type: Node }) public namePassiveNode: Node | null = null;

  public get rootTransform(): UITransform | null {
    return this.getComponent(UITransform);
  }

  public get sprite(): Sprite | null {
    return this.animationNode?.getComponent(Sprite) ?? null;
  }

  private scaleX = 1;
  private scaleY = 1;
  private positions: Vec2[] = directions.map(() => Vec2.ZERO.clone());
  private selectSizes: Size[] = directions.map(() => new Size(0, 0));

  /** 头顶六件引用齐全才做事（缺件 fail-fast 由 MonsterManager 负责） */
  public isHeadComplete(): boolean {
    return !!(this.hpFillNode && this.hpTextNode && this.nameAggressiveNode && this.namePassiveNode);
  }

  /** 按快照写入根节点尺寸 / 缩放 / 8 向偏移，然后按朝向摆一次 */
  public applyData(monster: Monster, directionIndex: number): void {
    this.scaleX = monster.scaleX;
    this.scaleY = monster.scaleY;
    this.positions = monster.positions.length === directions.length
      ? monster.positions.map((point) => Vec2.ZERO.clone().set(point.x, point.y))
      : directions.map(() => Vec2.ZERO.clone());
    // 每向选中尺寸：缺项回落单一 selectSize（老快照兼容）
    this.selectSizes = directions.map((_, index) => {
      const size = monster.selectSizes?.[index];
      return size ? new Size(size.width, size.height) : new Size(monster.selectSize.width, monster.selectSize.height);
    });
    this.applyDirection(directionIndex);
  }

  /** 朝向变化时改根节点选中尺寸 + 动画节点摆位；头顶槽位不动 */
  public applyDirection(directionIndex: number): void {
    // 选中区域尺寸只作用于根节点，按当前朝向取该向尺寸（动画节点尺寸由 prefab 决定）
    const size = this.selectSizes[directionIndex] ?? this.selectSizes[0];
    if (size) this.rootTransform?.setContentSize(new Size(size.width, size.height));
    if (!this.animationNode) return;
    const offset = this.positions[directionIndex] ?? Vec2.ZERO;
    // 后台配的 Y 直接就是动画节点的 Y（锚点在脚底），不再叠加半身高补偿（#2347）。
    this.animationNode.setPosition(new Vec3(offset.x, offset.y, 0));
    this.animationNode.setScale(this.scaleX, this.scaleY, 1);
  }

  /** 名字：写两态文字 + 切主动/被动 active（样式烘在 prefab） */
  public setHeadName(text: string, aggressive: boolean): void {
    const a = this.nameAggressiveNode?.getComponent(Label);
    const p = this.namePassiveNode?.getComponent(Label);
    if (a) a.string = text;
    if (p) p.string = text;
    if (this.nameAggressiveNode) this.nameAggressiveNode.active = aggressive;
    if (this.namePassiveNode) this.namePassiveNode.active = !aggressive;
  }

  /** 血量文字 + 普通进度条填充比例（Sprite.fillRange，#2347） */
  public applyHead(hpText: string, ratio: number): void {
    const label = this.hpTextNode?.getComponent(Label);
    if (label) label.string = hpText;
    const fill = this.hpFillNode?.getComponent(Sprite);
    if (fill) fill.fillRange = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0;
  }

  /** 死亡后只藏血条，名字留在身体上 */
  public setHeadVisible(visible: boolean): void {
    if (this.hpFillNode) this.hpFillNode.active = visible;
  }
}
