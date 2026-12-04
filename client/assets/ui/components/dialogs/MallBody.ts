import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";

const { ccclass, property } = _decorator;

/**
 * 商城窗本体 prefab 的运行时契约（#1627 批 4d，#1877 迁自 configs/layout/dialogs/economy.ts）
 *
 * 静态件（余额胶囊 / 页签容器 / 卡片区 / 空态提示 / 分页五件）在
 * `ui/prefabs/dialogs/MallDialog.prefab`，组件引用走本组件的 @property；
 * 本契约是**单测断言 prefab 结构的单一真相**。弹窗布局已内联进 MallDialog（#1873）。
 *
 * ⚠️ 分类页签与商品卡片**不在** prefab 里（分类数由运营配、卡片每页整批重建），
 * 所以这里只有两个容器键（`tabsRoot` / `list`），没有具体页签或卡片节点。
 */
export const mallDialogPrefab = {
  name: "MallDialog",
  nodes: {
    bindGold: "mall_bind_gold",
    tabsRoot: "mall_tabs",
    list: "mall_list",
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
 * ## 为什么页签与卡片只有容器
 *
 * · 分类个数由运营在管理端增删（`getMallCategories()` 随快照下发）—— 页签数量不定，
 *   烘不进 prefab，`MallDialog.buildTabs` 仍运行时建到 `tabsRoot` 下；
 * · 商品卡片按页整批销毁重建（分页的意义，任何时刻只有一页的节点），同样运行时建到 `list` 下。
 *
 * 容器进 prefab 的作用是**固定层级与 z 序**：页签挂在 `mall_tabs`（在余额胶囊之后、
 * 卡片区之前），卡片与分页五件挂在 `mall_list`。旧代码是 `dialog.addChild` / `area.addChild`，
 * 这里换成同名容器，父子关系与相对坐标都不用换算。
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

  /** 分类页签容器（页签运行时建到这里；位置取 MallDialog.ts 的 layout.tabs.position（#1873 内联）） */
  @property({ type: Node })
  public tabsRoot: Node | null = null;
  /** 卡片区（卡片与分页五件都挂在它下面；坐标以它为原点） */
  @property({ type: Node })
  public list: Node | null = null;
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
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    // 空态提示默认 `active: false`（渲染时按当前页是否有货切）—— 关着的节点进不了
    // `getComponentsInChildren` 的遍历，字体得单独补一次，否则它一亮起来就是系统字体
    if (this.emptyTip) UiHelper.applyDefaultFont(this.emptyTip);
  }

  /** @property 引用是否齐全（缺一个就退回旧路径） */
  public isComplete(): boolean {
    return [
      this.bindGold,
      this.tabsRoot,
      this.list,
      this.emptyTip,
      this.firstPageButton,
      this.prevPageButton,
      this.nextPageButton,
      this.lastPageButton,
      this.pageIndicator,
    ].every((field) => !!field);
  }
}
