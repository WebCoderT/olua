import { _decorator, Component, Label, Node, Prefab } from "cc";
import LeaderboardSelfRow from "./LeaderboardSelfRow";

const { ccclass, property } = _decorator;

/**
 * 排行榜弹窗的静态骨架组件（#1474，#1406 WardrobeFrame「骨架 prefab + 代码填内容」范式）
 *
 * 骨架本体是 `ui/prefabs/dialogs/LeaderboardFrame.prefab`（600×540，改版式在编辑器里改），
 * 收纳排行榜弹窗里**不随数据变化的静态件**：
 * - 顶部小结 Label（「共 N 人上榜 · HH:mm 更新」，摆位/字号/颜色在 prefab）；
 * - 底部固定的「我的名次」条（子节点挂 LeaderboardSelfRow 组件画底板）；
 * - 列表锚点（滚动区由 LeaderboardDialog 用 UiHelper.createScrollView 代码建，
 *   **摆位与尺寸读本锚点的 UITransform** —— Mask/ScrollView/Layout 的手写序列化无先例、
 *   有编辑器崩溃风险（#1391 两次教训），滚动容器保留代码建，摆位归 prefab）。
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
  /** 列表锚点：滚动区挂这里，摆位与尺寸归本节点的 UITransform */
  @property({ type: Node })
  public listSlot: Node | null = null;

  /** 写顶部小结文案（只写 string，不碰样式） */
  public setSummaryText(text: string) {
    if (this.summaryLabel) this.summaryLabel.string = text;
  }
}
