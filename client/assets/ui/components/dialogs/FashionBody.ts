import { _decorator, Component, Label, Node, Prefab } from "cc";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 时装弹窗**本体**组件（#1599 批 3b）
 *
 * 本体是 `ui/prefabs/dialogs/FashionDialog.prefab`，由 Game 场景的 `Game.fashionDialogPrefab`
 * 静态注入。外壳由 `BaseDialog.openFrame` → `DialogFrame.prefab` 提供 ——
 * 这里承载外壳里的两件静态件：
 * - 顶部「当前穿戴」行（`fashion_current`）；
 * - 四列卡片滚动区的视口与内容容器（`fashion_list` / `fashion_list_content`）。
 *
 * 卡片本身是**数据驱动**的（20 套时装来自 `configs/fashionClothes`，拥有 / 穿戴状态来自
 * `StorageManager`），由 `FashionDialog.createCard` 运行时生成；`editor_preview` 里画了两行
 * 四列卡片示意，运行时隐藏。
 *
 * ⚠️ 卡片网格不能直接挂 `content`：content 带纵向 Layout（CONTAINER），会把每张卡当一行重排。
 * 运行时先挂一个自绘网格节点，卡片在网格里按行列摆（见 `FashionDialog.refresh`）。
 */

/**
 * 时装弹窗**本体** prefab 的节点契约
 *
 * 结构在 `ui/prefabs/dialogs/FashionDialog.prefab`（`FashionBody` 的 @property 承载引用），
 * 这里登记**固定节点名**；卡片是数据驱动的（20 套时装 + 拥有 / 穿戴状态），不在契约里。
 */
export const fashionDialogPrefab = {
  name: "FashionDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 两行四列卡片示意（运行时 Body.onLoad 整块隐藏） */
    /** 顶部「当前穿戴」行（穿脱后只改这一处文案） */
    currentLabel: "fashion_current",
    /** 卡片滚动视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    list: "fashion_list",
    content: "fashion_list_content",
  },
};

@ccclass("FashionBody")
export default class FashionBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    FashionBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return FashionBody.prefab;
  }

  /** 顶部「当前穿戴」行（文案随穿脱变） */
  @property({ type: Node })
  public currentLabelNode: Node | null = null;
  /** `currentLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get currentLabel(): Label | null {
    return this.currentLabelNode?.getComponent(Label) ?? null;
  }
  /** 卡片滚动视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 滚动内容容器（顶对齐 + 纵向 Layout；卡片网格挂这里） */
  @property({ type: Node })
  public content: Node | null = null;

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return !!(this.currentLabel && this.scroll && this.content);
  }

  /** 写顶部「当前穿戴」文案 */
  public setCurrent(text: string): void {
    if (this.currentLabel) this.currentLabel.string = text;
  }
}
