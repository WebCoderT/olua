import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import ScrollArea from "../common/ScrollArea";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 抽奖窗本体 prefab 的运行时契约（#1877 迁自 configs/layout/dialogs/economy.ts，
 * 单测断言 prefab 结构的单一真相，mallDialogPrefab 同款）
 *
 * 静态件（小结 / 余额胶囊 / 滚动网格 / 空态 / 页脚四件）在
 * `ui/prefabs/dialogs/LotteryDialog.prefab`，组件引用走本组件的 @property；
 * 奖品格是独立 prefab `LotteryItemCell.prefab`（由 `LotteryFrame.cellPrefab` 引用），
 * 格内节点名在 `cell.nodes`。
 */
export const lotteryDialogPrefab = {
  name: "LotteryDialog",
  nodes: {
    summary: "lottery_summary",
    balanceGroup: "lottery_balance",
    balance: "lottery_balance_label",
    tabsAnchor: "lottery_tabs_anchor",
    scroll: "lottery_list_scroll",
    emptyTip: "lottery_empty_tip",
    prevPageButton: "lottery_prev_page_button",
    pageIndicator: "lottery_page_indicator",
    nextPageButton: "lottery_next_page_button",
    drawnToday: "lottery_drawn_today",
    drawOneButton: "lottery_draw_one_button",
    drawTenButton: "lottery_draw_ten_button",
  },
  cell: {
    name: "LotteryItemCell",
    nodes: {
      icon: "lottery_cell_icon",
      badge: "lottery_cell_badge",
      name: "lottery_cell_name",
      chance: "lottery_cell_chance",
    },
  },
};

/**
 * 抽奖窗**本体**组件（#1818）
 *
 * 本体是 `ui/prefabs/dialogs/LotteryDialog.prefab`（生成器
 * `tools/gen-lottery-dialog-prefabs.cjs` 是唯一来源），由 Game 场景的
 * `Game.lotteryDialogPrefab` 静态注入（MallBody / LeaderboardFrame 同款，不走 resources.load）。
 * 外壳（底板 / 标题 / ×）由 `openFrame` 实例化 `DialogFrame.prefab` 提供。
 *
 * 收纳窗内**不随数据变化的静态件**：
 * - 顶部小结（奖池名 + 每抽消耗；开奖后由 LotteryDialog 换成「本次获得」）；
 * - 绑定元宝余额胶囊（金点 + 数字，购买/抽奖扣费后原地刷新）；
 * - 奖品滚动列表（视口与内容容器都烘在 prefab —— Mask/ScrollView/Layout 的序列化由
 *   生成器写，代码不再手建；行挂内容容器上随滚动）；
 * - 空态提示（还没建奖池 / 全部停用时显示，prefab 里默认隐藏）；
 * - 翻页行（#2031：每页 20 条分页 —— ghost 上一页/下一页 + 页码居中「N/M页 · 共X件」）；
 * - 页脚三件：今日次数标签 + 单抽 / 十连（gold 档；结果另开独立弹窗，#1989）。
 *
 * 动态件不进本 prefab：奖池页签条走 `TabBar.prefab`（个数由运营配），奖品格走
 * `LotteryItemCell.prefab`（由本组件的 `cellPrefab` 引用）—— 骨架对内容零假设（#1474 口径）。
 */
@ccclass("LotteryFrame")
export default class LotteryFrame extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame 同款静态引用） */
  private static prefab: Prefab | null = null;

  public static setPrefab(prefab: Prefab | null): void {
    LotteryFrame.prefab = prefab;
  }

  public static getPrefab(): Prefab | null {
    return LotteryFrame.prefab;
  }

  /** 顶部小结（文案运行时写，摆位与样式在 prefab） */
  @property({ type: Node })
  public summaryLabelNode: Node | null = null;
  /** `summaryLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get summaryLabel(): Label | null {
    return this.summaryLabelNode?.getComponent(Label) ?? null;
  }

  /** 余额胶囊整组（底板 + 金点 + 数字；没有可用奖池时空态整组收掉） */
  @property({ type: Node })
  public balanceNode: Node | null = null;
  /** 余额数字（抽奖扣费后以服务端回执为准刷新） */
  @property({ type: Node })
  public balanceLabelNode: Node | null = null;
  public get balanceLabel(): Label | null {
    return this.balanceLabelNode?.getComponent(Label) ?? null;
  }

  /**
   * 奖品滚动区（`ui/prefabs/lib/ScrollArea.prefab` 的实例，SkillListBody 同款）
   *
   * **必须持 Node 引用**（#1921）：ScrollArea 组件在 lib prefab 内部，宿主文件里没有
   * 可指的组件条目 —— 组件型 `@property` 序列化成 `{"__id__": <node>}` 后引擎反序列化
   * 原样赋值、不做 Node→组件转换，字段拿到的是 Node，`.content` 恒 undefined。
   * 组件经 `scrollArea` getter 现取。
   */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 滚动区的 `ScrollArea` 组件（在 `ScrollArea.prefab` 内部，只能运行时现取） */
  public get scrollArea(): ScrollArea | null {
    return this.scroll?.getComponent(ScrollArea) ?? null;
  }
  /** 滚动内容容器（行挂它下面随 ScrollView 滚动； LotteryDialog.renderRows 往里铺） */
  public get content(): Node | null {
    return this.scrollArea?.content ?? null;
  }

  /** 空态提示（没有可用奖池时显示） */
  @property({ type: Node })
  public emptyTipNode: Node | null = null;
  public get emptyTip(): Label | null {
    return this.emptyTipNode?.getComponent(Label) ?? null;
  }

  //#region 翻页行（#2031：每页 20 条分页；ghost 上一页/下一页 + 页码居中，文字运行时写）

  @property({ type: Node })
  public prevPageButtonNode: Node | null = null;
  public get prevPageButton(): ToneButton | null {
    return this.prevPageButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 页码指示（「N/M页 · 共X件」，翻页 / 切池后运行时写） */
  @property({ type: Node })
  public pageIndicatorNode: Node | null = null;
  public get pageIndicator(): Label | null {
    return this.pageIndicatorNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public nextPageButtonNode: Node | null = null;
  public get nextPageButton(): ToneButton | null {
    return this.nextPageButtonNode?.getComponent(ToneButton) ?? null;
  }
  //#endregion

  /** 奖池页签条锚点（TabBar.prefab 运行时实例挂这里；摆位在 prefab，代码不挪） */
  @property({ type: Node })
  public tabsAnchor: Node | null = null;

  /** 页脚左侧的今日次数（「今日已抽 n/m 次」，文案运行时写） */
  @property({ type: Node })
  public drawnTodayLabelNode: Node | null = null;
  public get drawnTodayLabel(): Label | null {
    return this.drawnTodayLabelNode?.getComponent(Label) ?? null;
  }

  //#region 页脚三键（#1689：ToneButton.prefab 实例里的组件不能被宿主 @property 引，挂 Node 现取）

  @property({ type: Node })
  public drawOneButtonNode: Node | null = null;
  public get drawOneButton(): ToneButton | null {
    return this.drawOneButtonNode?.getComponent(ToneButton) ?? null;
  }
  @property({ type: Node })
  public drawTenButtonNode: Node | null = null;
  public get drawTenButton(): ToneButton | null {
    return this.drawTenButtonNode?.getComponent(ToneButton) ?? null;
  }
  //#endregion

  /** 奖品格 prefab 引用（Inspector 可见的资源引用；运行时按数据 instantiate N 份） */
  @property({ type: Prefab })
  public cellPrefab: Prefab | null = null;

  protected onLoad() {
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    // 空态提示默认 active: false —— 关着的节点进不了 getComponentsInChildren 的
    // 遍历，字体得单独补一次，否则它一亮起来就是系统字体
    if (this.emptyTip) UiHelper.applyDefaultFont(this.emptyTip);
    // 滚动区在运行时拦鼠标穿透（SkillListBody 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
  }

  /** @property 引用是否齐全（缺一个 LotteryDialog 就拒开并抛错暴露配置错误） */
  public isComplete(): boolean {
    return [
      this.summaryLabel,
      this.balanceNode,
      this.balanceLabel,
      this.tabsAnchor,
      this.content,
      this.emptyTip,
      this.prevPageButton,
      this.pageIndicator,
      this.nextPageButton,
      this.drawnTodayLabel,
      this.drawOneButton,
      this.drawTenButton,
      this.cellPrefab,
    ].every((field) => !!field);
  }
}
