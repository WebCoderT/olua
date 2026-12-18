import { _decorator, Component, Label, Node, Prefab } from "cc";
import TabItem from "./TabItem";
import TabStrip from "./TabStrip";
import ToneButton from "../common/ToneButton";

import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/** 本体承载的两个页签（与 `PartyDialog` 的 TABS 同序） */
export type PartyTab = "members" | "invite";

/**
 * 队伍弹窗**本体** prefab 的节点契约（#1617 批 4b；#1887 自 configs/layout/dialogs/social.ts 迁入）
 *
 * 结构在 `ui/prefabs/dialogs/PartyDialog.prefab`（`PartyBody` 的 @property 承载引用），
 * 这里登记**固定节点名** —— 单测按它解析 prefab。成员行 / 候选行是数据驱动的，不在契约里；
 * 底部三枚键显隐随身份变，但**位置恒定**（= `PartyDialog` 内联 layout.footer 的三个点）。
 */
export const partyDialogPrefab = {
  name: "PartyDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 三行成员（运行时 Body.onLoad 整块隐藏） */
    // #1681：两颗页签收成一条 `TabsAnchor` 静态页签条（文案 / 选中态走 `TabStrip`）
    tabBar: "party_dialog_tabs",
    /** 顶部小结（实体 Label，文案运行时写） */
    summary: "party_summary",
    /** 成员 / 候选滚动视口与顶对齐内容容器 */
    list: "party_member_list",
    content: "party_member_list_content",
    /** 底部三枚动作键（ToneButton，显隐 = 邀请恒在 / 退出看在队 / 解散看队长） */
    footInvite: "party_footer_invite",
    footLeave: "party_footer_leave",
    footDisband: "party_footer_disband",
  },
};

/**
 * 队伍弹窗**本体**组件（#1617 批 4b）
 *
 * 本体是 `ui/prefabs/dialogs/PartyDialog.prefab`，由 Game 场景的
 * `Game.partyDialogPrefab` 静态注入。外壳由 `DialogFrame.prefab` 提供 ——
 * 「邀请 / 退出 / 解散」是本体的三枚行内小键，摆位 = `layout.footer` 的三个点，
 * 显隐随身份切（邀请恒在 / 退出看是否在队 / 解散只看队长），位置不变。
 *
 * 这里承载外壳里的静态件：两颗页签、顶部小结、成员/候选滚动列表、三枚底部动作键。
 * 成员行与候选行是**数据驱动**的（`PartyStore` + `OtherPlayerManager.nearby()`），
 * 由 `PartyDialog` 运行时生成到 `content`。
 */
@ccclass("PartyBody")
export default class PartyBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    PartyBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return PartyBody.prefab;
  }

  /**
   * 页签条（`TabsAnchor` 实例，#1681）
   *
   * 页签从「每颗一个实体 `TabItem`」收成一条库 prefab：文案 / 选中态由
   * `TabStrip.setup()` / `paint()` 统一给，本组件只按索引取回那一颗。
   */
  @property({ type: Node })
  public tabBarNode: Node | null = null;
  /** `tabBarNode` 的页签条组件（嵌套实例里的组件引用不到，只能存节点再现取） */
  public get tabBar(): TabStrip | null {
    return this.tabBarNode?.getComponent(TabStrip) ?? null;
  }
  /** 顶部小结（在队伍里显示人数 / 同图人数，没队伍显示一句引导） */
  @property({ type: Node })
  public summaryNode: Node | null = null;
  /** `summary` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get summary(): Label | null {
    return this.summaryNode?.getComponent(Label) ?? null;
  }
  /** 成员 / 候选列表视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 列表内容容器（顶对齐 + 纵向 Layout，行挂这里） */
  @property({ type: Node })
  public content: Node | null = null;
  /**
   * 数据行的 prefab（#2218，本体 prefab 字段引用，编辑器里可见可跳转）
   *
   * 三种行（成员 / 候选 / 邀请）的骨架 / 底板 / 文字 / 按钮全烘在 `PartyRow.prefab`，
   * `PartyDialog.render()` 按数据 instantiate；漏绑直接 fail-fast，不留 TS 手拼兜底。
   */
  @property({ type: Prefab })
  public rowPrefab: Prefab | null = null;
  /**
   * 空列表的一句灰字（#2213）：三个页签共用同一枚，挂在列表视口下、与 content 同级，
   * 所以 `clearChildren(content)` 不会把它清掉。样式 / 几何烘在 prefab，运行时只写文案、切 active。
   */
  @property({ type: Node })
  public emptyNode: Node | null = null;
  public get emptyLabel(): Label | null {
    return this.emptyNode?.getComponent(Label) ?? null;
  }
  /** 底部「邀 请」（恒在：没队伍时也要能把人拉起来） */
  @property({ type: Node })
  public footInviteNode: Node | null = null;
  /** `footInvite` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get footInvite(): ToneButton | null {
    return this.footInviteNode?.getComponent(ToneButton) ?? null;
  }
  /** 底部「退出队伍」（只在队里时显示） */
  @property({ type: Node })
  public footLeaveNode: Node | null = null;
  /** `footLeave` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get footLeave(): ToneButton | null {
    return this.footLeaveNode?.getComponent(ToneButton) ?? null;
  }
  /** 底部「解散队伍」（只有队长看得到） */
  @property({ type: Node })
  public footDisbandNode: Node | null = null;
  /** `footDisband` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get footDisband(): ToneButton | null {
    return this.footDisbandNode?.getComponent(ToneButton) ?? null;
  }

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
  }

  /** 空态：只写 string、切 active（几何 / 字号 / 颜色全在 prefab） */
  public setEmpty(text: string, visible: boolean): void {
    if (!this.emptyNode || !this.emptyLabel) return;
    this.emptyNode.active = visible;
    if (visible) this.emptyLabel.string = text;
  }

  /** @property 引用是否齐全（缺一个就 fail-fast：半套 prefab 比没有更难查） */
  public isComplete(): boolean {
    return !!(
      this.tabBar &&
      this.summary &&
      this.scroll &&
      this.content &&
      this.rowPrefab &&
      this.emptyNode &&
      this.emptyLabel &&
      this.footInvite &&
      this.footLeave &&
      this.footDisband
    );
  }

  /** 按页签取实体按钮 */
  public tabOf(tab: PartyTab): TabItem | null {
    return this.tabBar?.itemAt(tab === "members" ? 0 : 1) ?? null;
  }

  /** 写顶部小结（只写 string，样式归 prefab） */
  public setSummary(text: string): void {
    if (this.summary) this.summary.string = text;
  }

  /**
   * 底部三枚键的显隐（**位置恒定**：旧实现也是固定三点，队员/队长看到的是同一处）
   *
   * @param inParty 在队伍里（决定「退出」）
   * @param leader  我是队长（决定「解散」；服务端同样会拒非队长的解散）
   */
  public setFooterVisible(inParty: boolean, leader: boolean): void {
    if (this.footInvite) this.footInvite.node.active = true;
    if (this.footLeave) this.footLeave.node.active = inParty;
    if (this.footDisband) this.footDisband.node.active = inParty && leader;
  }
}
