import { _decorator, Component, Label, Node } from "cc";
import { placeAt, scaleTo } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/**
 * 地图实体（NPC / 传送点）prefab 的根组件（#2166）
 *
 * ## 为什么需要它
 *
 * `createNpcNode` / `createTeleportNode` 过去用 `new Node` + `addComponent` 逐控件拼出
 * 100×170 的实体（名字条 + 精灵区 + 传送点光效），几何口径靠两份注释「逐字同口径」维持 ——
 * 违反 #2142 第一硬规则（TS 不参与 UI 绘制）。现在外观烘进
 * `ui/features/map-world/NpcEntity.prefab` / `TeleportEntity.prefab`，本组件只做两件事：
 *
 * 1. 持有子件节点引用（`@property` 绑定，运行时不按名字翻子节点）
 * 2. 填后端快照下发的**数据**：名字、外观缩放、外观偏移；播动画由调用方
 *    （`monster-parts.ts` 的 createXxxNode）走 AnimationHelper，保持动画来源单一
 *
 * ## 几何全在 prefab
 *
 * 容器 100×170、锚点 0.5/0（底边中心 = 快照落点 = 脚底）、名字条 100×20 在顶、
 * 精灵区 100×150 在下、光效挂精灵区里（不占竖排）—— 这里一律不写尺寸 / 位置 / 颜色，
 * 只暴露节点给调用方填数据。
 */
@ccclass("MapEntity")
export default class MapEntity extends Component {
  /**
   * 名字条节点（prefab 里 @property 引用的是**节点**，不是 Label 组件）
   *
   * #2170：生成器把 `b.label()` 返回的节点 id 塞进这个字段，编辑器回写后也一样 ——
   * 声明成 `Label` 时 Cocos 反序列化把 Node 强转给 Label，`setName` 写 `.string`
   * 落在 Node 上被静默丢弃，所有实体都显示 prefab 样板名（不是后端各自的名字）。
   * 这里改成 Node，`setName` 里现取组件，与 prefab 实际形状对齐。
   */
  @property({ type: Node })
  public nameLabel: Node | null = null;

  /** 外观精灵节点（AnimationHelper 播帧动画的目标；调用方设 scale / position） */
  @property({ type: Node })
  public artNode: Node | null = null;

  /** 光效精灵节点（仅传送点有；NPC prefab 里为 null，调用方按 null 跳过） */
  @property({ type: Node })
  public effectNode: Node | null = null;

  /** 填名字（唯一写入：Label.string，不改样式） */
  public setName(text: string): void {
    const label = this.nameLabel?.getComponent(Label);
    if (label) label.string = text;
  }

  /** 外观缩放（snapshot 的 scale / scaleX+scaleY 由调用方传） */
  public setArtScale(x: number, y: number): void {
    if (this.artNode) scaleTo(this.artNode, x, y, 1);
  }

  /** 外观偏移（snapshot 的 position / posX+posY 由调用方传，相对精灵区中心） */
  public setArtPosition(x: number, y: number): void {
    if (this.artNode) placeAt(this.artNode, x, y);
  }

  /** 光效偏移（传送点专用；effectNode 为空时静默） */
  public setEffectPosition(x: number, y: number): void {
    if (this.effectNode) placeAt(this.effectNode, x, y);
  }
}
