import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { _decorator, Component, Label, Node, Prefab } from "cc";
import MenuRow from "../common/MenuRow";
import { CONTEXT_MENU_ACTIONS } from "../../../configs/context-menu";
import type { ContextMenuItem } from "../../../configs/context-menu";

const { ccclass, property } = _decorator;

/**
 * 通用右键菜单**本体**组件（#2058 建，#2061 改为「按可用项渲染 + 行式」）
 *
 * 本体是 `ui/prefabs/dialogs/ContextMenuDialog.prefab`，由场景的 `contextMenuPrefab` 字段静态注入
 * （`Game.start` 注入一次）。本组件**不建节点、不写几何、不写配色**（#1810 / #2265）：
 * · prefab 烘 10 行骨架（MenuRow 实例）+ 标题 / 数量 / 底部提示，底板与根节点各挂一枚
 *   `cc.Layout`（VERTICAL + CONTAINER），行被隐藏时菜单自己收拢高度（只显示 2 行不留空白）；
 * · 本组件只写动态数据：文案、`active`、前 N 行的 `MenuRow.setRow`，以及报完整性；
 *   静态坐标 / 尺寸 / 字号 / 颜色全部只读 prefab。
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

  /** 底板（Panel 实例）：prefab 的 Layout 按可见行自动收拢高度 */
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
  /** 10 行骨架（顺序 = CONTEXT_MENU_ACTIONS 的顺序） */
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
    const node = mountPrefab(prefab);
    const body = node.getComponent(ContextMenuBody);
    if (!body || !body.isComplete()) {
      node.destroy();
      return null;
    }
    body.apply(title, count, items);
    return { node, body };
  }

  /** 按配置表写动态数据（文案 / active / 行内容）；几何全部由 prefab Layout 负责 */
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
  }

  /** 取某项的行组件（绑点击用） */
  public itemRow(index: number): MenuRow | null {
    return this.itemNodes[index]?.getComponent(MenuRow) ?? null;
  }
}
