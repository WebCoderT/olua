import { isValid, Node } from "cc";

/**
 * 地图实体 Y 排序（本地试用版）
 *
 * 规则：脚底世界 Y 越小（视觉上越靠下），越后画、越靠前。
 * 只排序挂在 ActorSortLayer 下的实体；地图 / 掉落 / 特效 / UI 不参与。
 */
interface ActorYSortItem {
  node: Node;
  footOffsetY: number;
  y: number;
}

/** 注册进统一排序池的实体类型（只用于调试，不参与排序） */
export type ActorYSortKind = "npc" | "player" | "other" | "monster";

export default class ActorYSort {
  private static layer: Node | null = null;
  private static items: ActorYSortItem[] = [];
  private static buffer: ActorYSortItem[] = [];

  /** Game.start 在 LayerManager.initLayer 之后调用 */
  static init(layer: Node): void {
    this.layer = layer;
  }

  /**
   * 注册一个地图实体。
   * footOffsetY 是「节点世界坐标 → 脚底」的偏移；项目里角色 / NPC 根锚点都在脚底，默认 0。
   */
  static register(node: Node, footOffsetY = 0, _kind: ActorYSortKind = "npc"): void {
    if (!isValid(node)) return;
    if (this.items.some((item) => item.node === node)) return;
    this.items.push({ node, footOffsetY, y: node.getWorldPosition().y + footOffsetY });
    node.on(Node.EventType.NODE_DESTROYED, () => this.unregister(node), this);
  }

  static unregister(node: Node): void {
    const index = this.items.findIndex((item) => item.node === node);
    if (index >= 0) this.items.splice(index, 1);
  }

  /** 每帧由 Game.update 调用；位置没变就不重排 */
  static flush(): void {
    if (!this.layer || !isValid(this.layer)) return;
    let changed = this.buffer.length !== this.items.length;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i];
      if (!isValid(item.node)) {
        this.items.splice(i, 1);
        changed = true;
        continue;
      }
      const y = item.node.getWorldPosition().y + item.footOffsetY;
      if (Math.abs(y - item.y) > 0.01) {
        item.y = y;
        changed = true;
      }
    }
    if (!changed) return;

    this.buffer.length = 0;
    for (const item of this.items) this.buffer.push(item);
    // Y 越大越靠屏幕上/后方，先画；Y 越小越靠屏幕下/前方，后画遮挡前者。
    this.buffer.sort((a, b) => b.y - a.y);

    const children = this.layer.children;
    for (let i = 0; i < this.buffer.length; i++) {
      const node = this.buffer[i].node;
      if (children[i] !== node) node.setSiblingIndex(i);
    }
  }
}
