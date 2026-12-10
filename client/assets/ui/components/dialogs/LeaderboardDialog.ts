import { Label, Node, ScrollView, Size, UITransform, Vec2, instantiate, isValid } from "cc";
import { T } from "../../../configs/tokens";
import GameUiHelper from "../../helpers/GameUiHelper";
import LeaderboardStore, { LEADERBOARD_BOARD } from "../../core/LeaderboardStore";
import type { LeaderboardBoard } from "../../core/LeaderboardStore";
import ZoneStore from "../../core/ZoneStore";
import UiHelper from "../../helpers/UiHelper";
import TabStrip from "./TabStrip";
import LeaderboardFrame from "./LeaderboardFrame";
import LeaderboardRow from "./LeaderboardRow";
import { getText } from "../../../configs/texts";
import { roleLevelText } from "../../core/role-level-text";
import { clearChildren } from "../../utils/node/NodeTree";
import type { LeaderboardEntry } from "../../utils/net/ApiModels";
import BaseDialog, { createListEmpty } from "./dialog-kit";

/** 页签顺序（与 layout.texts.tabs 一一对应） */
const TABS: LeaderboardBoard[] = [LEADERBOARD_BOARD.LEVEL, LEADERBOARD_BOARD.COMBAT, LEADERBOARD_BOARD.KILLS];

/**
 * 排行榜弹窗（#400：等级 / 战力 / 击杀；#1474 起整个 UI 全部 prefab 化）
 *
 * ## 三个页签就是一个弹窗
 * 三个榜是同一批人、同一份快照的三种排法。分成三个入口等于让玩家先想清楚「我要看哪个」，
 * 而实际上他常常是想「我在等级榜第几、在战力榜第几」连着看。
 *
 * ## 底部那一条「我的名次」不是装饰
 * 榜只留前 N 条（服务端 `LEADERBOARD_TOP_N`，默认 100），九百名的人翻不到自己。
 * 服务端 `me` 接口在**全量排序**里算名次，所以底部这一行永远是对的 ——
 * 它也是这个面板里唯一「每个人都一定看得到自己」的地方。
 *
 * ## 数据从哪来
 * `LeaderboardStore`（HTTP 拉的，不是帧）：打开面板时按当前页签拉一次，切页签各自拉。
 * 顶部那句「共 N 人上榜 · HH:mm 更新」用服务端返回的 `computedAt` ——
 * 榜一分钟才重算一次，把这件事说出来比让玩家怀疑「我升级了怎么没动」要好。
 *
 * ## UI 拆成四层 prefab（#1474，该拆的拆）
 * - 弹窗外框：`DialogFrame.prefab`（#1386，openFrame 统一走；页脚 #1673 已整体退役）；
 * - 静态骨架：`LeaderboardFrame.prefab`（顶部小结 + 底部「我的名次」条 + 列表锚点，
 *   摆位在 prefab，代码只写文案；滚动容器是 Mask/ScrollView/Layout 引擎组件，代码建 ——
 *   手写其序列化无先例、有编辑器崩溃风险，挂进 prefab 的列表锚点）；
 * - 页签条：`TabBar.prefab` + `TabItem.prefab`（#1417/#1422，两态样式归 TabItem 单一来源）；
 * - 榜单行：`LeaderboardRow.prefab`（一行一份样式，运行时按 entries 实例化 N 份，
 *   外观规格由 configs 的 `layout.row` 走 `apply()` 覆写 —— configs 是唯一来源）。
 *
 * ## 谁是我
 * 用 `me` 返回的 `entry.roleId` 判断，而不是本地存档里的角色 id：
 * 榜单里「我」的定义应当由服务端给的那一份说了算（切角色 / 离线都一致）。
 */
/** 弹窗布局（#1893 自 configs/layout/dialogs/system.ts 迁入），单组件独享就地内联 */
const layout = {
  name: "leaderboard_dialog",
  title: "排 行 榜",
  size: new Size(600, 460),
  /**
   * 页签条（#1474 起走 TabStrip.prefab + TabItem.prefab，#1417 口径）：
   * 条内居中排布，条根摆到 columns 首尾中点；单颗尺寸与两态配色/字号归 TabItem.prefab
   * 的 @property（组件库单一来源，#1422），这里只留条根摆位。
   */
  tabs: {
    y: 158,
    columns: [-102, 0, 102],
  },
  /** 顶部小结（共几人上榜 + 快照时刻；稿 `.rsum` 在页签下居中）——#1474 起摆位与样式在 LeaderboardFrame.prefab，这里只留「刚刚更新」的界线 */
  summary: {
    /** 「刚刚更新」的界线（毫秒）：快照比这个还新就不写时分 */
    freshMs: 60_000,
  },
  /** 榜单列表：滚动区挂 LeaderboardFrame.prefab 的 list_slot 锚点（摆位/尺寸在 prefab，#1474） */
  list: { name: "leaderboard_list", size: new Size(556, 250) },
  /** 一条名次：名次（左）+ 名字 + 关键数值（右）；稿 `.rrow` 46 高 */
  row: {
    size: new Size(552, 46),
    fill: T.surface[1],
    border: T.surface[3],
    radius: T.radius.r2,
    rankX: -252,
    rankSize: new Size(44, 20),
    rankFontSize: 14,
    rankColor: T.text[3],
    /** 前三名的名次数字用金色（一眼看出榜头） */
    topRankColor: T.gold[4],
    /** 金色名次的界线：名次 ≤ 这个数就用金色（第 4 名开始是普通灰） */
    topRankThreshold: 3,
    /**
     * 名次列（−274~−230）之后接名字列：名字 bbox 从 −222 起（留 8px 间隙），宽 220 → x = −112；
     * 再往右是数值列（14~254）。原来写 −186（bbox 左缘 −296，跑出行外 20px，被遮罩裁掉，见 #477）
     */
    nameX: -112,
    nameSize: new Size(220, 20),
    nameFontSize: 13,
    nameColor: T.text[1],
    metaX: 134,
    metaSize: new Size(240, 18),
    metaFontSize: 11,
    metaColor: T.text[3],
    /** 我自己那一行的底色与边框（滚到哪都认得出来） */
    selfFill: T.surface[3],
    selfBorder: T.gold[4],
  },
  /** 文案 */
  texts: {
    tabs: ["等 级", "战 力", "击 杀"],
    /** 顶部小结：共 {total} 人上榜 · {updated} 更新 */
    summary: "共 {total} 人上榜 · {updated} 更新",
    /** 我的名次：第 {rank} 名 */
    selfIn: "我的名次：第 {rank} 名",
    /** 没有名次（没有在线角色 / 还没上榜） */
    selfOut: "你还没有名次 —— 进游戏后自动上榜",
    /** 三个榜各自的数值行（同一行里展示另外两个维度，免得玩家来回切页） */
    levelMeta: "{level} · 战力 {combat} · 击杀 {kills}",
    combatMeta: "战力 {combat} · {level} · 击杀 {kills}",
    killsMeta: "{kills} 杀 · {level} · 战力 {combat}",
    emptyList: "（榜上还没有人 —— 先去打两只怪）",
    loading: "正在取榜…",
    failed: "榜单没取到，稍后再试",
    /** 时刻格式：{time} 更新（今天）/ 不是今天就不显示时分，只写「刚刚更新」 */
    updatedNow: "刚刚",
    updatedAt: "{time}",
  },
};


export default class LeaderboardDialog extends BaseDialog {
  /** 当前页签 */
  private tab: LeaderboardBoard = LEADERBOARD_BOARD.LEVEL;
  /** 静态骨架（顶部小结 / 我的名次条 / 列表锚点都在它身上） */
  private frame: LeaderboardFrame | null = null;
  /** 滚动列表的内容容器（renderRows 往里铺行） */
  private listContent: Node | null = null;
  /** 页签条（TabBar.prefab 骨架，#1417） */
  private tabStrip: TabStrip | null = null;
  /** LeaderboardStore 订阅（打开期间有效） */
  private unsubscribe: (() => void) | null = null;

  /** 打开 / 关闭弹窗（重复点即关闭） */
  open() {
    this.openFrame(layout, () => {
      this.createFrame();
      this.createTabs();
      this.unsubscribe = LeaderboardStore.onChange(() => this.render());
      // 默认停在「等级」：它是玩家最先想到、也最好理解的那个维度
      this.select(LEADERBOARD_BOARD.LEVEL);
    });
  }

  /** 关闭弹窗时退订（销毁与清引用在 BaseDialog.close） */
  protected onClose() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  isOpen(): boolean {
    return !!this.dialog && isValid(this.dialog) && this.dialog.active;
  }

  //#region 静态骨架与页签

  /** 实例化静态骨架：顶部小结 / 我的名次条 / 列表锚点（prefab 未注入 = 场景配置错误，抛错暴露） */
  private createFrame() {
    const prefab = LeaderboardFrame.getPrefab();
    if (!prefab) {
      throw new Error("LeaderboardFrame.prefab 未注入：请确认 Game 场景 Game 组件的 leaderboardFramePrefab 字段已绑定（#1474）");
    }
    const node = instantiate(prefab);
    this.frame = node.getComponent(LeaderboardFrame)!;
    this.body!.addChild(node);
    // prefab 里的 Label 是系统字体：运行时注入默认字体才与全站一致（#1407 同款）
    node.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    // 滚动区：引擎组件（Mask/ScrollView/Layout）代码建，摆位与尺寸归 prefab 的列表锚点
    const slot = this.frame.listSlot;
    const size = (slot ? slot.getComponent(UITransform)?.contentSize : null) ?? layout.list.size;
    const list = GameUiHelper.createScrollView(layout.list.name, new Vec2(), size);
    if (slot) slot.addChild(list);
    else this.body!.addChild(list);
    this.listContent = list.getComponent(ScrollView)?.content ?? null;
  }

  private createTabs() {
    // 页签条骨架（#1417）：TabBar.prefab + TabItem.prefab，两态配色字号归 TabItem 单一来源
    const prefab = TabStrip.getPrefab();
    if (!prefab) {
      throw new Error("TabBar.prefab 未注入：请确认 Game 场景 Game 组件的 tabStripPrefab 字段已绑定（#1417）");
    }
    if (!this.dialog) return;
    const stripNode = instantiate(prefab);
    stripNode.name = `${layout.name}_tabs`;
    // 条根摆到布局 columns 的中点上（与 GrowthWardrobeDialog 同款），条内居中排布
    const columns = layout.tabs.columns;
    stripNode.setPosition((columns[0] + columns[columns.length - 1]) / 2, layout.tabs.y, 0);
    this.tabStrip = stripNode.getComponent(TabStrip)!;
    this.tabStrip.build<LeaderboardBoard>({ tabs: TABS, texts: layout.texts.tabs, namePrefix: layout.name, onSelect: (board) => this.select(board) });
    this.dialog.addChild(stripNode);
    // prefab 页签也是系统字体：注入默认字体（#1407 同款）
    stripNode.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    // 打开时的首绘（#1417：否则页签要等第一次点击才有底色）
    this.tabStrip.paint(this.tab);
  }

  private select(board: LeaderboardBoard) {
    this.tab = board;
    this.tabStrip?.paint(board);
    // 每次切页都把这一页重拉一遍：榜是分钟级的，缓存一份十分钟前的只会误导人
    LeaderboardStore.reload(board);
    this.render();
  }

  //#endregion

  //#region 渲染

  private render() {
    const frame = this.frame;
    if (!frame || !isValid(frame.node)) return;
    const state = LeaderboardStore.state(this.tab);
    this.renderSummary(frame, state.page ? state.page.total : 0, state.page ? state.page.computedAt : 0);
    this.renderRows(state.page ? state.page.list : [], state.self ? state.self.entry : null);
    this.renderSelf(frame, state.self ? state.self.rank : 0, state.self ? state.self.entry : null);
  }

  /**
   * 顶部小结：共几人上榜 + 这份快照的时刻
   *
   * 前面挂区名（#962）：榜是**按区**的（P3 起全服混排下线），不写区名玩家会以为是全服数据。
   * 区名取自 `ZoneStore`（选角页换区时写入），拿不到就只写原句 —— 不编一个区名。
   */
  private renderSummary(frame: LeaderboardFrame, total: number, computedAt: number) {
    const zone = ZoneStore.currentName();
    const text = layout.texts.summary
      .split("{total}")
      .join(`${total}`)
      .split("{updated}")
      .join(this.updatedText(computedAt));
    frame.setSummaryText(`${zone ? getText("zone_title_prefix", { zone }) : ""}${text}`);
  }

  /** 名单（空榜 / 加载中 / 失败各有各的文案，不都显示成「空」） */
  private renderRows(entries: LeaderboardEntry[], self: LeaderboardEntry | null) {
    const content = this.listContent;
    if (!content || !isValid(content)) return;
    clearChildren(content);
    const state = LeaderboardStore.state(this.tab);
    if (entries.length === 0) {
      const text = state.loading ? layout.texts.loading : state.failed ? layout.texts.failed : layout.texts.emptyList;
      content.addChild(createListEmpty("leaderboard_empty", text, { color: layout.row.metaColor, fontSize: layout.row.nameFontSize, width: layout.list.size.width, height: layout.list.size.height }));
      return;
    }
    entries.forEach((entry) => content.addChild(this.createRow(entry, !!self && entry.roleId === self.roleId)));
  }

  /** 一行名次：instantiate LeaderboardRow.prefab + configs 覆写外观（外观规格唯一来源在 layout.row） */
  private createRow(entry: LeaderboardEntry, isMe: boolean) {
    const prefab = LeaderboardRow.getPrefab();
    if (!prefab) {
      throw new Error("LeaderboardRow.prefab 未注入：请确认 Game 场景 Game 组件的 leaderboardRowPrefab 字段已绑定（#1474）");
    }
    const node = instantiate(prefab);
    node.name = `leaderboard_row_${entry.roleId}`;
    node.getComponent(LeaderboardRow)!.apply(layout.row, `${entry.rank}`, entry.name, this.metaText(entry), isMe);
    // prefab 的 Label 是系统字体：注入默认字体（#1407 同款）
    node.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    return node;
  }

  /** 底部固定的「我的名次」条：榜外的人靠它确认自己第几（底板在骨架 prefab，这里只写文案） */
  private renderSelf(frame: LeaderboardFrame, rank: number, entry: LeaderboardEntry | null) {
    const text = rank > 0 && entry ? layout.texts.selfIn.split("{rank}").join(`${rank}`) : layout.texts.selfOut;
    frame.selfRow?.setText(text);
  }

  /** 数值行：当前榜的那个数放最前面（其余两个也带着，省得来回切页） */
  private metaText(entry: LeaderboardEntry): string {
    const template =
      this.tab === LEADERBOARD_BOARD.COMBAT ? layout.texts.combatMeta : this.tab === LEADERBOARD_BOARD.KILLS ? layout.texts.killsMeta : layout.texts.levelMeta;
    // 等级统一格式（#2097）：`{level}` 传整串「N转M级[累计T级]」——
    // 榜单里 `entry.level` 是**累计**（排序口径），显示「N转M级」要用当前等级 `currentLevel`
    return template
      .split("{level}")
      .join(roleLevelText({ reborn: entry.reborn, level: entry.currentLevel, totalLevel: entry.level }))
      .split("{combat}")
      .join(`${entry.combat}`)
      .split("{kills}")
      .join(`${entry.kills}`);
  }

  /** 快照时刻：一分钟内说「刚刚」，否则说时分（不显示日期 —— 榜不会隔夜不变） */
  private updatedText(computedAt: number): string {
    if (!computedAt || Date.now() - computedAt < layout.summary.freshMs) return layout.texts.updatedNow;
    const date = new Date(computedAt);
    // 不写 `padStart`：客户端的 tsconfig lib 没到 ES2017，这里手补零
    const hh = `${date.getHours()}`.length < 2 ? `0${date.getHours()}` : `${date.getHours()}`;
    const mm = `${date.getMinutes()}`.length < 2 ? `0${date.getMinutes()}` : `${date.getMinutes()}`;
    return layout.texts.updatedAt.split("{time}").join(`${hh}:${mm}`);
  }

  //#endregion

  protected reset() {
    this.tab = LEADERBOARD_BOARD.LEVEL;
    this.frame = null;
    this.listContent = null;
    this.tabStrip = null;
  }
}
