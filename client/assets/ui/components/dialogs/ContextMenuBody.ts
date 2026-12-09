import { _decorator, Component, instantiate, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import { CONTEXT_MENU_ACTIONS, CONTEXT_MENU_LABELS } from "../../../configs/context-menu";
import type { ContextMenuItem } from "../../../configs/context-menu";

const { ccclass, property } = _decorator;

/**
 * 通用右键菜单**本体**组件（#2058；与 ConfirmDialogBody / HoverTipBody 同一套 prefab 化做法）
 *
 * 本体是 `ui/prefabs/dialogs/ContextMenuDialog.prefab`，由场景的 `contextMenuPrefab` 字段静态注入
 * （`Game.start` 注入一次）。本组件**不建任何节点、不写坐标与配色**（#1810）：
 * · prefab 烘 9 项固定骨架（ToneButton + 小字 + 两道分隔 + 脚注）；
 * · 本组件只做两件事：把 configs/context-menu 的展示数据写给 9 项（写文案、切 interactable），
 *   以及报完整性（isComplete / mount）。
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

  /** 标题行（由调用方写「物品名 ×数量」） */
  @property({ type: Node })
  public titleNode: Node | null = null;
  /** 标题的 Label（文字在 TextLabel 实例上，宿主只能引节点） */
  public get title(): Label | null {
    return this.titleNode?.getComponent(Label) ?? null;
  }
  /** 9 项按钮节点（顺序 = CONTEXT_MENU_ACTIONS 的顺序） */
  @property({ type: [Node] })
  public itemNodes: Node[] = [];
  /** 9 项小字节点（灰项原因 / 亮项提示） */
  @property({ type: [Node] })
  public hintNodes: Node[] = [];
  /** 底部提示 */
  @property({ type: Node })
  public helpNode: Node | null = null;
  public get help(): Label | null {
    return this.helpNode?.getComponent(Label) ?? null;
  }

  /** 引用齐全才用（缺一项就 fail fast，不打第二套菜单） */
  public isComplete(): boolean {
    return (
      !!this.titleNode &&
      !!this.helpNode &&
      this.itemNodes.length === CONTEXT_MENU_ACTIONS.length &&
      this.hintNodes.length === CONTEXT_MENU_ACTIONS.length &&
      this.itemNodes.every((n) => !!n && !!n.getComponent(ToneButton)) &&
      this.hintNodes.every((n) => !!n && !!n.getComponent(Label))
    );
  }

  /** 实例化 prefab + 校验引用（控制器唯一入口；失败返回 null 由调用方抛错） */
  public static mount(title: string, items: ContextMenuItem[]): { node: Node; body: ContextMenuBody } | null {
    const prefab = ContextMenuBody.prefab;
    if (!prefab) return null;
    const node = instantiate(prefab);
    const body = node.getComponent(ContextMenuBody);
    if (!body || !body.isComplete()) {
      node.destroy();
      return null;
    }
    body.apply(title, items);
    return { node, body };
  }

  /** 按配置表写 9 项文案 / 提示 / 可用态（唯一改外观的出口） */
  public apply(title: string, items: ContextMenuItem[]): void {
    if (this.title) this.title.string = title;
    for (let i = 0; i < CONTEXT_MENU_ACTIONS.length; i += 1) {
      const item = items[i];
      const button = this.itemNodes[i].getComponent(ToneButton);
      const hint = this.hintNodes[i].getComponent(Label);
      if (!button || !hint) continue;
      // 展示文案以配置表为准（含「未穿戴 / 暂放置」等置灰原因），不用 prefab 烘的占位字
      button.setText(item?.label ?? CONTEXT_MENU_LABELS[CONTEXT_MENU_ACTIONS[i]].label);
      button.setTone(item?.danger ? "danger" : "normal");
      button.setInteractable(!!item?.enabled);
      hint.string = item?.hint ?? "";
    }
  }

  /** 取某项按钮（绑点击用；禁用态的回调由 ToneButton.onTap 内部拦掉） */
  public itemButton(index: number): ToneButton | null {
    return this.itemNodes[index]?.getComponent(ToneButton) ?? null;
  }
}
