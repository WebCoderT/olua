import { _decorator, Component, Label, Node, Prefab } from "cc";
import { blockClickThrough } from "../../utils/input/UiHit";
import LeaderboardSelfRow from "./LeaderboardSelfRow";

const { ccclass, property } = _decorator;

/**
 * 排行榜弹窗的静态骨架组件（#1474，#1406 WardrobeFrame「骨架 prefab + 代码填内容」范式）
 *
 * 骨架本体是 `ui/prefabs/dialogs/LeaderboardFrame.prefab`（600×540，改版式在编辑器里改），
 * 收纳排行榜弹窗里**不随数据变化的静态件**：
 * - 顶部小结 Label（「共 N 人上榜 · HH:mm 更新」，摆位/字号/颜色在 prefab）；
 * - 底部固定的「我的名次」条（子节点挂 LeaderboardSelfRow 组件画底板）；
 * - 滚动列表（`list_slot` 视口 = Mask + ScrollView，`leaderboard_list_content` = 顶对齐的
 *   纵向 Layout；全部烘进本 prefab，编辑器打开即完整列表）；`listContent` 引用内容容器，
 *   LeaderboardDialog 运行时只 clearChildren 后铺行（#1391 两次教训后已按引擎实际落盘
 *   样本把 Mask/ScrollView 烘进 prefab，不再代码建）。
 *
 * 由 Game 场景的 `Game.leaderboardFramePrefab` 静态注入（DialogFrame 同款，不走 resources.load）；
 * 页签条已作为静态锚点烘进本 prefab（等级 / 战力 / 击杀），TS 只写选中态；
 * 榜单行走 LeaderboardRow.prefab（#1436）—— 该拆的拆开，骨架对内容零假设。
 */
@ccclass("LeaderboardFrame")
export default class LeaderboardFrame extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame 同款静态引用） */
  private static prefab: Prefab | null = null;

  public static setPrefab(prefab: Prefab | null): void {
    LeaderboardFrame.prefab = prefab;
  }

  public static getPrefab(): Prefab | null {
    return LeaderboardFrame.prefab;
  }

  /** 顶部小结（共几人上榜 + 快照时刻；文案运行时写，摆位与样式在 prefab） */
  @property({ type: Node })
  public summaryLabelNode: Node | null = null;
  /** `summaryLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get summaryLabel(): Label | null {
    return this.summaryLabelNode?.getComponent(Label) ?? null;
  }
  /** 底部「我的名次」条（子节点组件，画底板 + 收文案） */
  @property({ type: LeaderboardSelfRow })
  public selfRow: LeaderboardSelfRow | null = null;
  /** 页签锚点：三颗静态页签 + TabStrip 组件都烘在本 prefab 里（编辑器可直接改） */
  @property({ type: Node })
  public tabsAnchor: Node | null = null;
  /** 列表视口（Mask + ScrollView 已烘在本节点，摆位与尺寸归本节点的 UITransform） */
  @property({ type: Node })
  public listSlot: Node | null = null;
  /** 滚动列表的内容容器（Layout 顶对齐，LeaderboardDialog 往里铺行；缺件即拒开） */
  @property({ type: Node })
  public listContent: Node | null = null;
  /**
   * 空榜 / 加载中 / 失败共用的空态文字（#2213）
   *
   * 它是 `list_slot` 的直接子节点、与 `listContent` 同级 —— `clearChildren(listContent)`
   * 只清数据行，不会把这枚静态件删掉。样式与几何烘在 prefab，这里只写文案、切 active。
   */
  @property({ type: Node })
  public emptyNode: Node | null = null;
  public get emptyLabel(): Label | null {
    return this.emptyNode?.getComponent(Label) ?? null;
  }

  protected onLoad() {
    // 滚动视口在运行时拦鼠标穿透（Mask 只裁剪不拦事件；prefab 里放不了代码，
    // 原 GameUiHelper.createScrollView 同款，滚动区内的点击不穿透到世界）
    if (this.listSlot) blockClickThrough(this.listSlot);
  }

  /** 写顶部小结文案（只写 string，不碰样式） */
  public setSummaryText(text: string) {
    if (this.summaryLabel) this.summaryLabel.string = text;
  }

  /** 空态：只写 string、切 active（几何 / 字号 / 颜色全在 prefab） */
  public setEmpty(text: string, visible: boolean): void {
    if (!this.emptyNode || !this.emptyLabel) return;
    this.emptyNode.active = visible;
    if (visible) this.emptyLabel.string = text;
  }

  /** @property 引用是否齐全（缺一件 LeaderboardDialog 就拒开并抛错暴露 prefab 配置错误） */
  public isComplete(): boolean {
    return !!(this.summaryLabelNode && this.selfRow && this.tabsAnchor && this.listSlot && this.listContent && this.emptyNode && this.emptyLabel);
  }
}
