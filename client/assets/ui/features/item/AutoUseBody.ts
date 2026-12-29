import { _decorator, Button, Component, Label, Node, Prefab } from "cc";

import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 自动使用弹窗**本体**组件（#1593 批 3a）
 *
 * 本体是 `ui/features/item/AutoUseDialog.prefab`（`Game.autoUseDialogPrefab` 静态注入）。
 * 弹窗形态：**根即整窗** —— 底板 / `DialogCloseButton` / `Draggable` / `DialogFocusRaise`
 * 全烘在 prefab 根上，运行时由 `BaseDialog.openStaticRoot` 直接以本体根为弹窗，不再套壳。
 *
 * 本组件承载的静态件引用全部由编辑器拖入 `@property`：
 * - 顶部说明行（`hintNode`）；
 * - 可使用物品清单的滚动视口与内容容器（`scroll` / `content`）；
 * - 右上角关闭键（`closeButtonNode`）；
 * - 勾选行 prefab（`checkRowPrefab`）。
 *
 * 勾选行是**数据驱动**的（药品 / 货币 / 卷轴 / 红包，装备与材料不进清单），
 * 由 `appendCheckGrid` 运行时生成；`auto_use_list_content` 里那枚 `check_row_static_sample`
 * 仅供编辑器预览，运行时隐藏。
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
  /** 清单内容容器（三列 GRID Layout） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 右上角关闭键（`DialogCloseButton.prefab` 实例，编辑器拖入） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** 关闭键的 cc.Button（DialogCloseButton 实例现取） */
  public get closeButton(): Button | null {
    return this.closeButtonNode?.getComponent(Button) ?? null;
  }
  /** 清单勾选行 prefab（数据驱动实例化；缺件直接 fail-fast） */
  @property({ type: Prefab })
  public checkRowPrefab: Prefab | null = null;

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return !!(this.hint && this.scroll && this.content && this.closeButton && this.checkRowPrefab);
  }

  /** 写说明行 */
  public setHint(text: string): void {
    if (this.hint) this.hint.string = text;
  }
}
