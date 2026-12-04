import { _decorator, Component, Label, Node, Prefab } from "cc";
import { InputField } from "../common/InputField";
import SocialSection from "./SocialSection";
import TabItem from "./TabItem";
import TabStrip from "./TabStrip";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 社交弹窗**本体** prefab 的节点契约（#1620 批 4c；#1885 自 configs/layout/dialogs/social.ts 迁入）
 *
 * 结构在 `ui/prefabs/dialogs/SocialDialog.prefab`（`SocialBody` 的 @property 承载引用），
 * 这里登记固定节点名 —— 单测按它解析 prefab。行（好友 / 敌人 / 附近 / 黑名单）是数据驱动的，
 * 不在契约里。
 *
 * 五块页容器只有一块 active（默认 `social_page_guild`），其中「帮会」页是**空容器**：
 * 内容由 `GuildPanel.prefab` 填。底部「按名加人」三处（好友 / 敌人 / 黑名单）的输入框只给槽位，
 * `EditBox` 由运行时建进去（引擎自建 Label + DOM 覆盖层，烘进 prefab 会叠出两份文字）。
 */
export const socialDialogPrefab = {
  name: "SocialDialog",
  nodes: {
    // #1681：五颗页签收成一条 `TabBar.prefab` 实例（文案 / 选中态走 `TabStrip`）
    tabBar: "social_dialog_tabs",
    pageGuild: "social_page_guild",
    pageFriends: "social_page_friends",
    pageEnemies: "social_page_enemies",
    pageNearby: "social_page_nearby",
    pageBlocks: "social_page_blocks",
    /** 四页各一条滚动区（页签切的是这里的内容，不是固定视口组） */
    friendScroll: "social_friends_scroll",
    enemyScroll: "social_enemy_scroll",
    nearbyScroll: "social_nearby_scroll",
    blockScroll: "social_block_scroll",
    /** 六段列表：每段一枚 `SocialSection.prefab` 实例（标题 / 计数 / 空态 / 行容器都在那里面） */
    incomingSection: "social_incoming_section",
    friendSection: "social_friend_section",
    outgoingSection: "social_outgoing_section",
    enemySection: "social_enemy_section",
    nearbySection: "social_nearby_section",
    blockSection: "social_block_section",
    /** 三处「输入 + 加人」（页脚带本身不挂组件引用，名字由单测直接查） */
    friendInputSlot: "social_add_friend_input_slot",
    friendAddButton: "social_add_friend",
    enemyInputSlot: "social_add_enemy_input_slot",
    enemyAddButton: "social_add_enemy",
    blockInputSlot: "social_add_block_input_slot",
    blockAddButton: "social_add_block",
  },
};


/** 社交窗的五个页签（顺序与 `socialDialogLayout.tabs.columns` / `texts.tabs` 一一对应） */
export type SocialTab = "guild" | "friends" | "enemies" | "nearby" | "blocks";

/** 六块列表：好友页三段（别人加我 / 我的好友 / 我发出的）+ 敌人 / 附近 / 黑名单 */
export type SocialListKey = "incoming" | "friend" | "outgoing" | "enemy" | "nearby" | "block";

/** 底部「按名加人」一行出现的三页（好友 / 敌人 / 黑名单；附近页没有输入行） */
export type SocialAddKey = "friend" | "enemy" | "block";

/**
 * 社交弹窗**本体**组件（#1620 批 4c；#1853 按稿 13 重做）
 *
 * 本体是 `ui/prefabs/dialogs/SocialDialog.prefab`，由 Game 场景的 `Game.socialDialogPrefab`
 * 静态注入。外壳由 `DialogFrame.prefab` 提供。
 *
 * ## 一页一条滚动（不再三块固定视口）
 * 稿 13 的正文是**一条滚动**：段落（标题 + 计数 + 通栏线 + 行）依次往下排，行多了整体滚。
 * 所以这里给的是「每段一枚 `SocialSection` 实例」—— 标题 / 计数 / 空态 / 行容器都在
 * 那份 prefab 里，本组件只把数据交给它（`setTitle` / `setCount` / `setEmpty` / `content`）。
 *
 * ## 静态件全在 prefab
 * 页签条 / 五块页容器 / 六段段落 / 三处「输入 + 加人」页脚带，都是实体节点或 lib 实例
 * （`TabBar` / `ScrollArea` / `InputField` / `ToneButton`）；本组件只传数据：
 * 标题计数写 `string`，输入框取 `EditBox` 读串，按钮文案与点击接线。
 *
 * 行本身是 `SocialRow.prefab` 的实例（`rowPrefab`），由弹窗按数据实例化后 `apply()`。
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

  /** 列表行的 prefab（`SocialRow.prefab`；弹窗自己 instantiate，缺件时行画不出来） */
  @property({ type: Prefab })
  public rowPrefab: Prefab | null = null;

  /**
   * 页签条（`TabBar.prefab` 实例）
   *
   * 文案 / 选中态由 `TabStrip.setup()` / `paint()` 统一给，本组件只按索引取回那一颗。
   */
  @property({ type: Node })
  public tabBarNode: Node | null = null;
  public get tabBar(): TabStrip | null {
    return this.tabBarNode?.getComponent(TabStrip) ?? null;
  }

  //#region 页签与页容器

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

  //#region 四页的滚动区（运行时拦鼠标穿透）+ 六段列表

  @property({ type: Node })
  public friendScroll: Node | null = null;
  @property({ type: Node })
  public enemyScroll: Node | null = null;
  @property({ type: Node })
  public nearbyScroll: Node | null = null;
  @property({ type: Node })
  public blockScroll: Node | null = null;

  /** 别人加我（好友页第 1 段） */
  @property({ type: Node })
  public incomingSectionNode: Node | null = null;
  /** 我的好友（好友页第 2 段） */
  @property({ type: Node })
  public friendSectionNode: Node | null = null;
  /** 我发出的申请（好友页第 3 段） */
  @property({ type: Node })
  public outgoingSectionNode: Node | null = null;
  @property({ type: Node })
  public enemySectionNode: Node | null = null;
  @property({ type: Node })
  public nearbySectionNode: Node | null = null;
  @property({ type: Node })
  public blockSectionNode: Node | null = null;

  //#endregion

  //#region 底部「按名加人」三处（输入框 + 小键）

  @property({ type: Node })
  public friendInputSlot: Node | null = null;
  /** 输入框实例的组件（`InputField.prefab` 实例里的组件引用不到，现取） */
  public get friendInput(): InputField | null {
    return this.friendInputSlot?.getComponent(InputField) ?? null;
  }
  @property({ type: Node })
  public friendAddButtonNode: Node | null = null;
  public get friendAddButton(): ToneButton | null {
    return this.friendAddButtonNode?.getComponent(ToneButton) ?? null;
  }

  @property({ type: Node })
  public enemyInputSlot: Node | null = null;
  public get enemyInput(): InputField | null {
    return this.enemyInputSlot?.getComponent(InputField) ?? null;
  }
  @property({ type: Node })
  public enemyAddButtonNode: Node | null = null;
  public get enemyAddButton(): ToneButton | null {
    return this.enemyAddButtonNode?.getComponent(ToneButton) ?? null;
  }

  @property({ type: Node })
  public blockInputSlot: Node | null = null;
  public get blockInput(): InputField | null {
    return this.blockInputSlot?.getComponent(InputField) ?? null;
  }
  @property({ type: Node })
  public blockAddButtonNode: Node | null = null;
  public get blockAddButton(): ToneButton | null {
    return this.blockAddButtonNode?.getComponent(ToneButton) ?? null;
  }

  //#endregion

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（Mask 只裁剪不拦事件）
    [this.friendScroll, this.enemyScroll, this.nearbyScroll, this.blockScroll].forEach((scroll) => {
      if (scroll) blockClickThrough(scroll);
    });
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（缺一个就报错：半套 prefab 比没有更难查） */
  public isComplete(): boolean {
    return [
      this.rowPrefab,
      this.tabBar,
      this.pageGuild,
      this.pageFriends,
      this.pageEnemies,
      this.pageNearby,
      this.pageBlocks,
      this.incomingSection,
      this.friendSection,
      this.outgoingSection,
      this.enemySection,
      this.nearbySection,
      this.blockSection,
      this.friendInput,
      this.friendAddButton,
      this.enemyInput,
      this.enemyAddButton,
      this.blockInput,
      this.blockAddButton,
    ].every((field) => !!field);
  }

  /** 按页签取实体页签（顺序 = `TabStrip.setup({ keys })` 的 keys 顺序，两处必须一致） */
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

  //#region 段落

  /** 六段里的一段（组件挂在 `SocialSection.prefab` 实例根上） */
  public sectionOf(key: SocialListKey): SocialSection | null {
    switch (key) {
      case "incoming":
        return this.incomingSection;
      case "friend":
        return this.friendSection;
      case "outgoing":
        return this.outgoingSection;
      case "enemy":
        return this.enemySection;
      case "nearby":
        return this.nearbySection;
      default:
        return this.blockSection;
    }
  }

  public get incomingSection(): SocialSection | null {
    return this.incomingSectionNode?.getComponent(SocialSection) ?? null;
  }
  public get friendSection(): SocialSection | null {
    return this.friendSectionNode?.getComponent(SocialSection) ?? null;
  }
  public get outgoingSection(): SocialSection | null {
    return this.outgoingSectionNode?.getComponent(SocialSection) ?? null;
  }
  public get enemySection(): SocialSection | null {
    return this.enemySectionNode?.getComponent(SocialSection) ?? null;
  }
  public get nearbySection(): SocialSection | null {
    return this.nearbySectionNode?.getComponent(SocialSection) ?? null;
  }
  public get blockSection(): SocialSection | null {
    return this.blockSectionNode?.getComponent(SocialSection) ?? null;
  }

  /** 写段落计数（标题是稿上的静态文案，只有计数随数据变） */
  public setCount(key: SocialListKey, countText: string): void {
    this.sectionOf(key)?.setCount(countText);
  }

  /** 写段落标题（附近页那句「附近的人」后面要跟一段说明，所以标题也留了写入口） */
  public setTitle(key: SocialListKey, text: string): void {
    this.sectionOf(key)?.setTitle(text);
  }

  /** 按列表取行容器（行挂这里；清行由调用方负责） */
  public contentOf(key: SocialListKey): Node | null {
    return this.sectionOf(key)?.content ?? null;
  }

  /**
   * 空态行（一行灰字，露出来 + 写一句）
   *
   * 空态是**实体节点**而不是代码现造的 Label：现造一次就是手拼一份 UI，
   * 而且那行字的字号 / 颜色会与 prefab 里其它空态各走各的。
   */
  public setEmpty(key: SocialListKey, text: string): void {
    this.sectionOf(key)?.setEmpty(text);
  }

  /** 收起空态（有行时调用） */
  public hideEmpty(key: SocialListKey): void {
    this.sectionOf(key)?.hideEmpty();
  }

  //#endregion

  /** 底部「按名加人」一套（输入框 + 小键） */
  public addRowOf(key: SocialAddKey): { input: InputField | null; button: ToneButton | null } {
    switch (key) {
      case "friend":
        return { input: this.friendInput, button: this.friendAddButton };
      case "enemy":
        return { input: this.enemyInput, button: this.enemyAddButton };
      default:
        return { input: this.blockInput, button: this.blockAddButton };
    }
  }
}
