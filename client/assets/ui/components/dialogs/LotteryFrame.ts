import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import ScrollArea from "../common/ScrollArea";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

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
 * - 页脚四件：今日次数标签 + 单抽 / 十连（gold 档）+ 返回（ghost 档，prefab 里默认隐藏）。
 *
 * 动态件不进本 prefab：奖池页签条走 `TabBar.prefab`（个数由运营配），奖品行走
 * `LotteryItemRow.prefab`（由本组件的 `rowPrefab` 引用）—— 骨架对内容零假设（#1474 口径）。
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

  /** 余额数字（抽奖扣费后以服务端回执为准刷新） */
  @property({ type: Node })
  public balanceLabelNode: Node | null = null;
  public get balanceLabel(): Label | null {
    return this.balanceLabelNode?.getComponent(Label) ?? null;
  }

  /**
   * 奖品滚动区（`ui/prefabs/lib/ScrollArea.prefab` 的实例根节点，SkillListBody 同款）
   *
   * **必须声明成 `Node`**（#1846）：`ScrollArea` 是嵌套实例内部的组件，跨 prefab 的组件
   * 引用没法序列化，prefab 里落盘的只能是节点引用；声明成组件类型时反序列化拿到 `null`，
   * 奖品列表就是一片空白。组件运行时用 `getComponent` 现取（`scrollArea`）。
   */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 视口根上的 `ScrollArea` 组件（实例根组件，运行时现取） */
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
  /** 结果视图的返回键（prefab 里默认隐藏，开奖后亮出） */
  @property({ type: Node })
  public backButtonNode: Node | null = null;
  public get backButton(): ToneButton | null {
    return this.backButtonNode?.getComponent(ToneButton) ?? null;
  }

  //#endregion

  /** 奖品行 prefab 引用（Inspector 可见的资源引用；运行时按数据 instantiate N 份） */
  @property({ type: Prefab })
  public rowPrefab: Prefab | null = null;

  protected onLoad() {
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    // 空态提示 / 返回键默认 active: false —— 关着的节点进不了 getComponentsInChildren 的
    // 遍历，字体得单独补一次，否则它们一亮起来就是系统字体
    if (this.emptyTip) UiHelper.applyDefaultFont(this.emptyTip);
    const backLabel = this.backButton?.label ?? null;
    if (backLabel) UiHelper.applyDefaultFont(backLabel);
    // 滚动区在运行时拦鼠标穿透（SkillListBody 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
  }

  /** @property 引用是否齐全（缺一个 LotteryDialog 就拒开并抛错暴露配置错误） */
  public isComplete(): boolean {
    return [
      this.summaryLabel,
      this.balanceLabel,
      this.tabsAnchor,
      this.content,
      this.emptyTip,
      this.drawnTodayLabel,
      this.drawOneButton,
      this.drawTenButton,
      this.backButton,
      this.rowPrefab,
    ].every((field) => !!field);
  }
}
