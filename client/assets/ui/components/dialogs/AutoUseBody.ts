import { _decorator, Component, Label, Node, Prefab } from "cc";

import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 自动使用弹窗**本体** prefab 的节点契约（#1877 迁自 configs/layout/dialogs/economy.ts）
 *
 * 结构在 `ui/prefabs/dialogs/AutoUseDialog.prefab`（本组件的 @property 承载引用），
 * 这里登记**固定节点名**；勾选行是数据驱动的（`appendCheckGrid`），不在契约里。
 */
export const autoUseDialogPrefab = {
  name: "AutoUseDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 勾选网格示意（运行时 Body.onLoad 整块隐藏） */
    hint: "auto_use_dialog_hint",
    /** 滚动视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    list: "auto_use_list",
    content: "auto_use_list_content",
    /** 空态（没有可勾选物品时显示） */
    empty: "auto_use_dialog_empty",
  },
};

/**
 * 自动使用弹窗**本体**组件（#1593 批 3a）
 *
 * 本体是 `ui/prefabs/dialogs/AutoUseDialog.prefab`，由 Game 场景的
 * `Game.autoUseDialogPrefab` 静态注入。外壳仍由 `DialogFrame.prefab` 提供 ——
 * 这里承载外壳里的静态件：
 * - 顶部说明行（`auto_use_dialog_hint`）；
 * - 可使用物品滚动清单的视口与内容容器（`auto_use_list` / `auto_use_list_content`）；
 * - 空态提示（`auto_use_dialog_empty`，prefab 里默认 inactive，运行时按有没有可勾选物品切换）。
 *
 * 勾选行是**数据驱动**的（物品总表按注册序过滤出药品 / 货币 / 卷轴，数量由配置决定），
 * 由 `appendCheckGrid` 运行时生成；`editor_preview` 里画了一张三列勾选网格示意，运行时隐藏。
 */
@ccclass("AutoUseBody")
export default class AutoUseBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    AutoUseBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return AutoUseBody.prefab;
  }

  /** 顶部说明行 */
  @property({ type: Node })
  public hintNode: Node | null = null;
  /** `hint` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get hint(): Label | null {
    return this.hintNode?.getComponent(Label) ?? null;
  }
  /** 滚动视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 清单内容容器（顶对齐 + 纵向 Layout） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 空态提示（没有可勾选物品时显示） */
  @property({ type: Node })
  public emptyTip: Node | null = null;
  /** 清单勾选行 prefab（数据驱动实例化；缺件直接 fail-fast） */
  @property({ type: Prefab })
  public checkRowPrefab: Prefab | null = null;

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return !!(this.hint && this.scroll && this.content && this.emptyTip && this.checkRowPrefab);
  }

  /** 写说明行 */
  public setHint(text: string): void {
    if (this.hint) this.hint.string = text;
  }

  /** 空态显隐（true = 清单为空，显示提示并藏滚动区） */
  public setEmpty(empty: boolean, text?: string): void {
    if (this.emptyTip) {
      if (empty && text !== undefined) {
        const label = this.emptyTip.getComponent(Label);
        if (label) label.string = text;
      }
      this.emptyTip.active = empty;
    }
    if (this.scroll) this.scroll.active = !empty;
  }
}
