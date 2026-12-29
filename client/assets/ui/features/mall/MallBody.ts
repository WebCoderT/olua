import { _decorator, Button, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../base/ToneButton";
import TabView from "../base/Tab";


const { ccclass, property } = _decorator;

/**
 * 商城窗本体 prefab 的运行时契约（#1627 批 4d，#1877 迁自 configs/layout/dialogs/economy.ts）
 *
 * 静态件（整窗底板 / 关闭键 / 页签容器 / 卡片区 / 空态提示 / 分页五件）在
 * `ui/features/mall/MallDialog.prefab`，组件引用走本组件的 @property；
 * 本契约是**单测断言 prefab 结构的单一真相**。弹窗根即整窗，不再内嵌 DialogFrame。
 *
 * 分类页签与商品卡片由运营配置 / 分页数据驱动，数量不定，所以本体只持有两枚 prefab 引用
 * （页签 `lib/Tab` / 卡片 `MallCard`）与容器节点；骨架全在各自 prefab 里，运行时只填数据。
 */
export const mallDialogPrefab = {
  name: "MallDialog",
  nodes: {
    tabView: "Tab",
    list: "mall_list",
    cardGrid: "mall_card_grid",
    emptyTip: "mall_empty_tip",
    firstPageButton: "mall_first_page_button",
    prevPageButton: "mall_prev_page_button",
    nextPageButton: "mall_next_page_button",
    lastPageButton: "mall_last_page_button",
    pageIndicator: "mall_page_indicator",
  },
};

/**
 * 商城窗**本体**组件（#1627 批 4d）
 *
 * 本体是 `ui/features/mall/MallDialog.prefab`，由 Game 场景的 `Game.mallDialogPrefab`
 * 静态注入。prefab 根即整窗：底板、右上角 `DialogCloseButton` 与 `Draggable` 全烘在 prefab 里，
 * 运行时不再套 `DialogFrame` 空壳。
 *
 * 承载窗内固定件：分类页签容器、卡片区容器、空态提示、
 * 分页五件（首 / 上 / 页码 / 下 / 末）。
 *
 * ## 页签 / 卡片的数量与外观分开
 *
 * · 分类个数由运营在管理端增删（`getMallCategories()` 随快照下发）、卡片按页显示若干张 ——
 *   数量不定，页签整条由 `lib/Tab` 组件按数据铺、卡片由 `MallCard` prefab 铺；
 * · 页签与卡片长什么样全在各自 prefab 里，运行时只实例化、填动态文本、切 active。
 *
 * 容器进 prefab 固定层级与 z 序：页签挂在 `mall_tabs`（卡片区之前），
 * 卡片挂在 `mall_list` 下的 `mall_card_grid`（Layout 自动排布，TS 不写坐标），
 * 分页五件仍是 `mall_list` 的直属子节点。
 */
@ccclass("MallBody")
export default class MallBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    MallBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return MallBody.prefab;
  }

  /** 右上角关闭按钮（DialogCloseButton.prefab 实例，编辑器拖入） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  public get closeButton(): Button | null {
    return this.closeButtonNode?.getComponent(Button) ?? null;
  }

  /** 分类页签组件节点（lib/Tab.prefab 实例根节点；组件在嵌套实例内部，持 Node 现取） */
  @property({ type: Node })
  public tabViewNode: Node | null = null;
  public get tabView(): TabView | null {
    return this.tabViewNode?.getComponent(TabView) ?? null;
  }
  /** 卡片区（分页五件挂在它下面；坐标以它为原点） */
  @property({ type: Node })
  public list: Node | null = null;
  /** 卡片网格容器（Grid Layout 自动排布，实例化的 MallCard 挂到这里） */
  @property({ type: Node })
  public cardGridNode: Node | null = null;
  /** 商品卡 prefab（一张卡的骨架两态全烘在 prefab） */
  @property({ type: Prefab })
  public cardPrefab: Prefab | null = null;
  /** 空态提示（当前分类没有上架商品 / 还没建分类时显示） */
  @property({ type: Node })
  public emptyTipNode: Node | null = null;
  /** `emptyTip` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get emptyTip(): Label | null {
    return this.emptyTipNode?.getComponent(Label) ?? null;
  }

  //#region 分页五件

  @property({ type: Node })
  public firstPageButtonNode: Node | null = null;
  /** `firstPageButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get firstPageButton(): ToneButton | null {
    return this.firstPageButtonNode?.getComponent(ToneButton) ?? null;
  }
  @property({ type: Node })
  public prevPageButtonNode: Node | null = null;
  /** `prevPageButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get prevPageButton(): ToneButton | null {
    return this.prevPageButtonNode?.getComponent(ToneButton) ?? null;
  }
  @property({ type: Node })
  public nextPageButtonNode: Node | null = null;
  /** `nextPageButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get nextPageButton(): ToneButton | null {
    return this.nextPageButtonNode?.getComponent(ToneButton) ?? null;
  }
  @property({ type: Node })
  public lastPageButtonNode: Node | null = null;
  /** `lastPageButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get lastPageButton(): ToneButton | null {
    return this.lastPageButtonNode?.getComponent(ToneButton) ?? null;
  }
  @property({ type: Node })
  public pageIndicatorNode: Node | null = null;
  /** `pageIndicator` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get pageIndicator(): Label | null {
    return this.pageIndicatorNode?.getComponent(Label) ?? null;
  }

  //#endregion

  protected onLoad() {
    // 空态提示默认 `active: false`（渲染时按当前页是否有货切）—— 关着的节点进不了
    // `getComponentsInChildren` 的遍历，字体得单独补一次，否则它一亮起来就是系统字体
  }

  /** @property 引用是否齐全（缺一个就 fail-fast，不退回手拼） */
  public isComplete(): boolean {
    return [
      this.closeButton,
      this.tabView,
      this.list,
      this.cardGridNode,
      this.cardPrefab,
      this.emptyTip,
      this.firstPageButton,
      this.prevPageButton,
      this.nextPageButton,
      this.lastPageButton,
      this.pageIndicator,
    ].every((field) => !!field);
  }
}
