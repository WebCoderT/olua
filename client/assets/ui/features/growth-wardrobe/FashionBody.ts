import { _decorator, Component, Label, Node, Prefab } from "cc";

import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 时装弹窗**本体**组件（#1599 批 3b 引入；#2222 卡片网格 prefab 化）
 *
 * 本体是 `ui/features/growth-wardrobe/FashionDialog.prefab`，由 Game 场景的 `Game.fashionDialogPrefab`
 * 静态注入。外壳由 `BaseDialog.openFrame` → `DialogFrame.prefab` 提供 ——
 * 这里承载外壳里的两件静态件：
 * - 顶部「当前穿戴」行（`fashion_current`）；
 * - 卡片滚动区的视口与内容容器（`fashion_list` / `fashion_list_content`）。
 *
 * 内容容器自身带 Grid Layout（4 列字典序从左到右、换行往下），运行时只把
 * `FashionCard.prefab` 的实例 addChild 进去，网格位置交引擎，TS 不写坐标。
 * 卡片是数据驱动的（20 套时装来自快照，拥有 / 穿戴状态来自 `StorageManager`），
 * 结构全烘在 `FashionCard.prefab`；容器里一枚 `_static_` 嵌套样例供编辑器所见即所得，
 * 运行时由 `hideStaticPreview` 隐藏。
 */

/**
 * 时装弹窗**本体** prefab 的节点契约
 *
 * 结构在 `ui/features/growth-wardrobe/FashionDialog.prefab`（`FashionBody` 的 @property 承载引用），
 * 这里登记**固定节点名**；卡片结构在 `FashionCard.prefab`，不在契约里。
 */
export const fashionDialogPrefab = {
  name: "FashionDialog",
  nodes: {
    /** 顶部「当前穿戴」行（穿脱后只改这一处文案） */
    currentLabel: "fashion_current",
    /** 卡片滚动视口（Mask + ScrollView） */
    list: "fashion_list",
    /** 滚动内容容器（同时是 Grid Layout 的网格容器，卡片实例挂这里） */
    content: "fashion_list_content",
    /** 卡片网格容器（与 content 同一节点，运行时按它隐藏 `_static_` 样例） */
    cardGrid: "fashion_list_content",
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
  /** 滚动内容容器（顶对齐，自身带 Grid Layout；卡片实例挂这里） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 卡片网格容器（运行时只 addChild / hideStaticPreview，不写坐标） */
  @property({ type: Node })
  public cardGridNode: Node | null = null;
  /** 时装卡骨架（运行时 instantiate，缺件 fail-fast） */
  @property({ type: Prefab })
  public cardPrefab: Prefab | null = null;

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return !!(this.currentLabel && this.scroll && this.content && this.cardGridNode && this.cardPrefab);
  }

  /** 写顶部「当前穿戴」文案 */
  public setCurrent(text: string): void {
    if (this.currentLabel) this.currentLabel.string = text;
  }
}
