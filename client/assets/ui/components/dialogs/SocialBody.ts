import { _decorator, Component, Label, Node, Prefab } from "cc";
import TabItem from "./TabItem";
import TabStrip from "./TabStrip";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/** 社交窗的五个页签（顺序与 `socialDialogLayout.tabs.columns` / `texts.tabs` 一一对应） */
export type SocialTab = "guild" | "friends" | "enemies" | "nearby" | "blocks";

/** 六块列表：好友页三段（别人加我 / 我的好友 / 我发出的）+ 敌人 / 附近 / 黑名单 */
export type SocialListKey = "incoming" | "friend" | "outgoing" | "enemy" | "nearby" | "block";

/** 底部「按名加人」一行出现的三页（好友 / 敌人 / 黑名单；附近页没有输入行） */
export type SocialAddKey = "friend" | "enemy" | "block";

/**
 * 社交弹窗**本体**组件（#1620 批 4c）
 *
 * 本体是 `ui/prefabs/dialogs/SocialDialog.prefab`，由 Game 场景的 `Game.socialDialogPrefab`
 * 静态注入。外壳由 `DialogFrame.prefab` 提供 ——
 * 底部的「输入角色名 + 按钮」是本体的实体节点（`layout.addRow`），好友 / 敌人 / 黑名单三页各一套。
 *
 * 这里承载五枚页签 + 五块页容器 + 四页的静态件（段落标题 / 滚动视口 / 输入槽 / 底部小键）。
 * 「帮会」页是**空容器**：内容由 `GuildPanel.prefab` 填（它自己有 `GuildBody`）。
 * 行全部是数据驱动（`SocialStore` / `OtherPlayerManager`），只在 `editor_preview` 里示意。
 *
 * 输入框只给**槽位**：`EditBox` 由引擎自建 Label + DOM 覆盖层（`UiHelper.createInputBox`），
 * 烘进 prefab 会得到两个 Label 叠在一起 —— 与举报框的 `reasonSlot` 同一口径。
 */
@ccclass("SocialBody")
export default class SocialBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    SocialBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return SocialBody.prefab;
  }

  /**
   * 页签条（`TabBar.prefab` 实例，#1681）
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

  //#region 页签与页容器


  /** 帮会页容器（空容器：`GuildPanel` 挂进来） */
  @property({ type: Node })
  public pageGuild: Node | null = null;
  @property({ type: Node })
  public pageFriends: Node | null = null;
  @property({ type: Node })
  public pageEnemies: Node | null = null;
  @property({ type: Node })
  public pageNearby: Node | null = null;
  @property({ type: Node })
  public pageBlocks: Node | null = null;

  //#endregion

  //#region 好友页三段

  @property({ type: Node })
  public incomingTitleNode: Node | null = null;
  /** `incomingTitle` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get incomingTitle(): Label | null {
    return this.incomingTitleNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public incomingList: Node | null = null;
  @property({ type: Node })
  public incomingContent: Node | null = null;

  @property({ type: Node })
  public friendTitleNode: Node | null = null;
  /** `friendTitle` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get friendTitle(): Label | null {
    return this.friendTitleNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public friendList: Node | null = null;
  @property({ type: Node })
  public friendContent: Node | null = null;

  @property({ type: Node })
  public outgoingTitleNode: Node | null = null;
  /** `outgoingTitle` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get outgoingTitle(): Label | null {
    return this.outgoingTitleNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public outgoingList: Node | null = null;
  @property({ type: Node })
  public outgoingContent: Node | null = null;

  //#endregion

  //#region 敌人 / 附近 / 黑名单各一块

  @property({ type: Node })
  public enemyTitleNode: Node | null = null;
  /** `enemyTitle` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get enemyTitle(): Label | null {
    return this.enemyTitleNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public enemyList: Node | null = null;
  @property({ type: Node })
  public enemyContent: Node | null = null;

  @property({ type: Node })
  public nearbyHintNode: Node | null = null;
  /** `nearbyHint` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get nearbyHint(): Label | null {
    return this.nearbyHintNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public nearbyList: Node | null = null;
  @property({ type: Node })
  public nearbyContent: Node | null = null;

  @property({ type: Node })
  public blockTitleNode: Node | null = null;
  /** `blockTitle` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get blockTitle(): Label | null {
    return this.blockTitleNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public blockList: Node | null = null;
  @property({ type: Node })
  public blockContent: Node | null = null;

  //#endregion

  //#region 底部「按名加人」三处（输入槽 + 小键）

  @property({ type: Node })
  public friendInputSlot: Node | null = null;
  @property({ type: Node })
  public friendAddButtonNode: Node | null = null;
  /** `friendAddButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get friendAddButton(): ToneButton | null {
    return this.friendAddButtonNode?.getComponent(ToneButton) ?? null;
  }

  @property({ type: Node })
  public enemyInputSlot: Node | null = null;
  @property({ type: Node })
  public enemyAddButtonNode: Node | null = null;
  /** `enemyAddButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get enemyAddButton(): ToneButton | null {
    return this.enemyAddButtonNode?.getComponent(ToneButton) ?? null;
  }

  @property({ type: Node })
  public blockInputSlot: Node | null = null;
  @property({ type: Node })
  public blockAddButtonNode: Node | null = null;
  /** `blockAddButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get blockAddButton(): ToneButton | null {
    return this.blockAddButtonNode?.getComponent(ToneButton) ?? null;
  }

  //#endregion

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    [
      this.incomingList,
      this.friendList,
      this.outgoingList,
      this.enemyList,
      this.nearbyList,
      this.blockList,
    ].forEach((scroll) => {
      if (scroll) blockClickThrough(scroll);
    });
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /**
   * @property 引用是否齐全（缺一个就退回旧路径：半套 prefab 比没有更难查）
   *
   * 五页签 + 五页容器 + 六块「标题 / 视口 / 内容」+ 三套输入槽与键，一个都不能少。
   */
  public isComplete(): boolean {
    return [
      this.tabBar,
      this.pageGuild,
      this.pageFriends,
      this.pageEnemies,
      this.pageNearby,
      this.pageBlocks,
      this.incomingTitle,
      this.incomingList,
      this.incomingContent,
      this.friendTitle,
      this.friendList,
      this.friendContent,
      this.outgoingTitle,
      this.outgoingList,
      this.outgoingContent,
      this.enemyTitle,
      this.enemyList,
      this.enemyContent,
      this.nearbyHint,
      this.nearbyList,
      this.nearbyContent,
      this.blockTitle,
      this.blockList,
      this.blockContent,
      this.friendInputSlot,
      this.friendAddButton,
      this.enemyInputSlot,
      this.enemyAddButton,
      this.blockInputSlot,
      this.blockAddButton,
    ].every((field) => !!field);
  }

  /** 按页签取实体按钮 */
  /**
   * 按页签取实体按钮
   *
   * #1681：页签本体在 `TabBar.prefab` 实例里，顺序 = `TabStrip.setup({ keys })` 的 keys 顺序
   * （页签条的声明序），两处必须一致。
   */
  public tabOf(tab: SocialTab): TabItem | null {
    const order: SocialTab[] = ["guild", "friends", "enemies", "nearby", "blocks"];
    const index = order.indexOf(tab);
    return index < 0 ? null : this.tabBar?.itemAt(index) ?? null;
  }

  /** 按页签取页容器（只有一块 active） */
  public pageOf(tab: SocialTab): Node | null {
    switch (tab) {
      case "guild":
        return this.pageGuild;
      case "friends":
        return this.pageFriends;
      case "enemies":
        return this.pageEnemies;
      case "nearby":
        return this.pageNearby;
      default:
        return this.pageBlocks;
    }
  }

  /** 切页：五块容器只亮一块（位置归 prefab，运行时不动） */
  public showPage(tab: SocialTab): void {
    (["guild", "friends", "enemies", "nearby", "blocks"] as SocialTab[]).forEach((key) => {
      const page = this.pageOf(key);
      if (page) page.active = key === tab;
    });
  }

  /** 写段落标题（好友页三段 / 敌人 / 附近 / 黑名单；只写 string，样式归 prefab） */
  public setTitle(key: SocialListKey, text: string): void {
    const label = this.titleOf(key);
    if (label) label.string = text;
  }

  private titleOf(key: SocialListKey): Label | null {
    switch (key) {
      case "incoming":
        return this.incomingTitle;
      case "friend":
        return this.friendTitle;
      case "outgoing":
        return this.outgoingTitle;
      case "enemy":
        return this.enemyTitle;
      case "nearby":
        return this.nearbyHint;
      default:
        return this.blockTitle;
    }
  }

  /** 按列表取内容容器（行挂这里；清行由调用方负责） */
  public contentOf(key: SocialListKey): Node | null {
    switch (key) {
      case "incoming":
        return this.incomingContent;
      case "friend":
        return this.friendContent;
      case "outgoing":
        return this.outgoingContent;
      case "enemy":
        return this.enemyContent;
      case "nearby":
        return this.nearbyContent;
      default:
        return this.blockContent;
    }
  }

  /** 底部「按名加人」一套（输入槽 + 小键） */
  public addRowOf(key: SocialAddKey): { slot: Node | null; button: ToneButton | null } {
    switch (key) {
      case "friend":
        return { slot: this.friendInputSlot, button: this.friendAddButton };
      case "enemy":
        return { slot: this.enemyInputSlot, button: this.enemyAddButton };
      default:
        return { slot: this.blockInputSlot, button: this.blockAddButton };
    }
  }
}
