import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";


const { ccclass, property } = _decorator;

/**
 * 商城窗本体 prefab 的运行时契约（#1627 批 4d，#1877 迁自 configs/layout/dialogs/economy.ts）
 *
 * 静态件（余额胶囊 / 页签容器 / 卡片区 / 空态提示 / 分页五件）在
 * `ui/prefabs/dialogs/MallDialog.prefab`，组件引用走本组件的 @property；
 * 本契约是**单测断言 prefab 结构的单一真相**。弹窗布局已内联进 MallDialog（#1873）。
 *
 * 分类页签与商品卡片由运营配置 / 分页数据驱动，数量不定，所以本体只持有两枚 prefab 引用
 * （`MallTab` / `MallCard`）与容器节点；页签 / 卡片的骨架全在各自 prefab 里，运行时只实例化。
 */
export const mallDialogPrefab = {
  name: "MallDialog",
  nodes: {
    bindGold: "mall_bind_gold",
    tabsRoot: "mall_tabs",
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
 * 本体是 `ui/prefabs/dialogs/MallDialog.prefab`，由 Game 场景的 `Game.mallDialogPrefab`
 * 静态注入。外壳（底板 / 标题 / ×）由 `GameUiHelper.createDialog` 实例化
 * `DialogFrame.prefab` —— 底部那两行操作提示（原 `footTexts`）自 #1673 起整体删除。
 *
 * 承载壳内的固定件：绑定元宝胶囊（金点 + 数字）、分类页签容器、卡片区容器、空态提示、
 * 分页五件（首 / 上 / 页码 / 下 / 末）。
 *
 * ## 页签 / 卡片的数量与外观分开
 *
 * · 分类个数由运营在管理端增删（`getMallCategories()` 随快照下发）、卡片按页显示若干张 ——
 *   数量不定，所以本体只持有 `MallTab` / `MallCard` 两枚 prefab 引用；
 * · 页签与卡片长什么样全在各自 prefab 里，运行时只实例化、填动态文本、切 active。
 *
 * 容器进 prefab 固定层级与 z 序：页签挂在 `mall_tabs`（余额胶囊之后、卡片区之前），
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

  /** 绑定元宝数字（购买成功后原地刷新） */
  @property({ type: Node })
  public bindGoldNode: Node | null = null;
  /** `bindGold` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get bindGold(): Label | null {
    return this.bindGoldNode?.getComponent(Label) ?? null;
  }

  /** 分类页签容器（横向 Layout 自动排布，TS 不写坐标） */
  @property({ type: Node })
  public tabsRoot: Node | null = null;
  /** 卡片区（分页五件挂在它下面；坐标以它为原点） */
  @property({ type: Node })
  public list: Node | null = null;
  /** 卡片网格容器（Grid Layout 自动排布，实例化的 MallCard 挂到这里） */
  @property({ type: Node })
  public cardGridNode: Node | null = null;
  /** 商品卡 prefab（一张卡的骨架两态全烘在 prefab） */
  @property({ type: Prefab })
  public cardPrefab: Prefab | null = null;
  /** 分类页签 prefab（两态底板 / 两档字色全烘在 prefab） */
  @property({ type: Prefab })
  public tabPrefab: Prefab | null = null;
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
      this.bindGold,
      this.tabsRoot,
      this.list,
      this.cardGridNode,
      this.cardPrefab,
      this.tabPrefab,
      this.emptyTip,
      this.firstPageButton,
      this.prevPageButton,
      this.nextPageButton,
      this.lastPageButton,
      this.pageIndicator,
    ].every((field) => !!field);
  }
}
