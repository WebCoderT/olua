import { _decorator, Component, instantiate, Label, Node, Prefab, UITransform } from "cc";
import MenuRow from "../common/MenuRow";
import { CONTEXT_MENU_ACTIONS, CONTEXT_MENU_GEOMETRY, contextMenuHeight } from "../../../configs/context-menu";
import type { ContextMenuItem } from "../../../configs/context-menu";

const { ccclass, property } = _decorator;

const G = CONTEXT_MENU_GEOMETRY;

/**
 * 通用右键菜单**本体**组件（#2058 建，#2061 改为「按可用项渲染 + 行式」）
 *
 * 本体是 `ui/prefabs/dialogs/ContextMenuDialog.prefab`，由场景的 `contextMenuPrefab` 字段静态注入
 * （`Game.start` 注入一次）。本组件**不建节点、不写配色**（#1810）：
 * · prefab 烘 9 行骨架（MenuRow 实例）+ 标题 / 数量 / 底部提示；
 * · 本组件只做三件事：把 `buildContextMenu` 的结果写给前 N 行（其余行隐藏）、
 *   按行数把根 / 底板高度与各行纵坐标摆好（**内容驱动尺寸**，否则只显示 2 行时会留一片空白）、
 *   报完整性（isComplete / mount）。
 * 点哪项算什么语义由 `ContextMenu` 决定（它拿 itemNodes 绑回调）。
 */
@ccclass("ContextMenuBody")
export default class ContextMenuBody extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    ContextMenuBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return ContextMenuBody.prefab;
  }

  /** 底板（Panel 实例）：高度随行数 */
  @property({ type: Node })
  public panelNode: Node | null = null;
  /** 标题（物品名） */
  @property({ type: Node })
  public titleNode: Node | null = null;
  public get title(): Label | null {
    return this.titleNode?.getComponent(Label) ?? null;
  }
  /** 标题右侧的数量（×12；单件时不显示） */
  @property({ type: Node })
  public countNode: Node | null = null;
  public get count(): Label | null {
    return this.countNode?.getComponent(Label) ?? null;
  }
  /** 9 行骨架（顺序 = CONTEXT_MENU_ACTIONS 的顺序） */
  @property({ type: [Node] })
  public itemNodes: Node[] = [];
  /** 底部提示 */
  @property({ type: Node })
  public helpNode: Node | null = null;
  public get help(): Label | null {
    return this.helpNode?.getComponent(Label) ?? null;
  }

  /** 引用齐全才用（缺一项就 fail fast，不打第二套菜单） */
  public isComplete(): boolean {
    return (
      !!this.panelNode &&
      !!this.titleNode &&
      !!this.countNode &&
      !!this.helpNode &&
      this.itemNodes.length === CONTEXT_MENU_ACTIONS.length &&
      this.itemNodes.every((n) => !!n && !!n.getComponent(MenuRow))
    );
  }

  /** 实例化 prefab + 校验引用（控制器唯一入口；失败返回 null 由调用方抛错） */
  public static mount(
    title: string,
    count: number,
    items: ContextMenuItem[],
  ): { node: Node; body: ContextMenuBody } | null {
    const prefab = ContextMenuBody.prefab;
    if (!prefab) return null;
    const node = instantiate(prefab);
    const body = node.getComponent(ContextMenuBody);
    if (!body || !body.isComplete()) {
      node.destroy();
      return null;
    }
    body.apply(title, count, items);
    return { node, body };
  }

  /** 按配置表写前 N 行并摆好尺寸 / 坐标（唯一改外观的出口） */
  public apply(title: string, count: number, items: ContextMenuItem[]): void {
    if (this.title) this.title.string = title;
    if (this.count) {
      // 单件物品不显示 ×1（设计稿 head 的 em）；多件才出现
      const showCount = count > 1;
      if (this.countNode) this.countNode.active = showCount;
      if (showCount) this.count.string = `×${count}`;
    }
    for (let i = 0; i < CONTEXT_MENU_ACTIONS.length; i += 1) {
      const node = this.itemNodes[i];
      const item = items[i];
      if (!node) continue;
      node.active = !!item;
      if (!item) continue;
      node.getComponent(MenuRow)?.setRow(item.icon, item.label, item.hint, item.danger);
    }
    this.relayout(items.length);
  }

  /**
   * 按可见行数摆高度与纵坐标（内容驱动：行少了菜单就矮，不留空白）
   *
   * 这是本组件仅有的一处「写坐标 / 写尺寸」，与 HoverTipDialog 的贴边摆位同类：
   * 几何全部取自 configs/context-menu，prefab 生成器用的是同一组常量。
   */
  private relayout(rowCount: number): void {
    const height = contextMenuHeight(rowCount);
    const width = G.width;
    const rootTransform = this.getComponent(UITransform);
    if (rootTransform) rootTransform.setContentSize(width, height);
    if (this.panelNode) this.panelNode.getComponent(UITransform)?.setContentSize(width, height);

    const top = height / 2;
    const headY = top - G.padY - G.headHeight / 2;
    if (this.titleNode) this.titleNode.setPosition(this.titleNode.position.x, headY);
    if (this.countNode) this.countNode.setPosition(this.countNode.position.x, headY);

    for (let i = 0; i < rowCount; i += 1) {
      const node = this.itemNodes[i];
      if (!node) continue;
      node.setPosition(node.position.x, top - G.padY - G.headHeight - G.rowHeight / 2 - i * G.rowHeight);
    }
    if (this.helpNode) this.helpNode.setPosition(this.helpNode.position.x, -height / 2 + G.padY + G.helpHeight / 2);
  }

  /** 取某项的行组件（绑点击用） */
  public itemRow(index: number): MenuRow | null {
    return this.itemNodes[index]?.getComponent(MenuRow) ?? null;
  }
}
