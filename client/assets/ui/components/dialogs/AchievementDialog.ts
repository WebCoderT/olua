import {Graphics, instantiate, Label, isValid, Node, Size, Vec2} from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import AchievementStore from "../../core/AchievementStore";
import SoundManager from "../../core/SoundManager";
import UiHelper from "../../helpers/UiHelper";
import { T } from "../../../configs/tokens";
import {
  achievementCategories,
  achievementTexts as texts,
} from "../../../configs/achievement";
import type { AchievementCategory } from "../../../configs/achievement";
import { blockClickThrough } from "../../utils/input/UiHit";
import BaseDialog from "./dialog-kit";
import AchievementBody from "./AchievementBody";
import TabItem from "./TabItem";
import { clearChildren } from "../../utils/node/NodeTree";
import type { AchievementView } from "../../utils/net/ApiModels";
import {createRoundedPanel, paintTabStrip} from "./tab-kit";

/** 背包满的业务码（与 `common/constants/biz-code` 的 MALL_BAG_FULL 同值） */
const CODE_BAG_FULL = 20012;

/**
 * 成就弹窗布局（16-achievement 稿，面板 580×440；#1895 自 configs/layout/dialogs/achievement.ts 内联 ——
 * 运行时读者只有本组件一个，几何暂放组件常量，configs/layout 清零队列收尾）。
 * 文案与分类仍在 configs/achievement.ts（texts / categories）。
 */
const layout = {
  name: "achievement_dialog",
  title: "成就",
  size: new Size(600, 460),
  /** 顶部页签（三枚 96 宽 + 6 间距，整行居中；头部下沿 175 − 半行高 16 = 159） */
  tabs: {
    y: 158,
    size: new Size(96, 32),
    radius: T.radius.r2,
    /** 三个页签的横坐标（与 achievementCategories 一一对应） */
    columns: [-102, 0, 102],
    fontSize: T.fontSize.f14,
    idleFill: T.surface[2],
    activeFill: T.gold[4],
    idleBorder: T.surface[3],
    idleText: T.text[1],
    activeText: T.surface[3],
  },
  /** 顶部小结（页签下方一行，居中；稿 `.asum`） */
  summary: {
    position: new Vec2(0, 122),
    size: new Size(558, 20),
    fontSize: T.fontSize.f11,
    color: T.text[4],
  },
  /** 成就列表（顶 112，底 -220：视口 352 高，内容超出在框内滚动） */
  list: {
    name: "achievement_list",
    position: new Vec2(0, -44),
    size: new Size(558, 352),
  },
  /** 一行成就 */
  row: {
    size: new Size(554, 60),
    gap: T.spacing.sp3,
    radius: T.radius.r2,
    fill: T.surface[1],
    border: T.surface[3],
    /** 已达成（未领）的行：底色偏暖，与未达成一眼分得开 */
    achievedFill: T.surface[3],
    achievedBorder: T.gold[2],
    nameFontSize: T.fontSize.f13,
    nameColor: T.text[1],
    descFontSize: T.fontSize.f11,
    descColor: T.text[3],
    /**
     * 名称 / 描述 / 进度 / 按钮各自的横向位置。
     *
     * 名称与描述都是**左对齐**的 label —— 文字从文本框左缘起排，而这里给的是文本框中心 x：
     * 行宽 532（半宽 266），`nameSize` 宽 280 → 中心 x 必须 ≥ −250 + 140 = −110 才不越出左缘。
     * 现在：名称/描述 bbox −250..30，进度 80..160，按钮 160..232（行内留白 34）。
     */
    namePosition: new Vec2(-121, 12),
    nameSize: new Size(280, 20),
    descPosition: new Vec2(-121, -12),
    descSize: new Size(280, 18),
    progressPosition: new Vec2(131, 0),
    progressSize: new Size(80, 20),
    progressFontSize: T.fontSize.f13,
    progressColor: T.text[2],
    /** 状态按钮（领取 / 已领取 / 未达成） */
    actionPosition: new Vec2(207, 0),
    actionSize: new Size(72, 24),
    actionRadius: T.radius.r1,
    claimFill: T.jadeDeep,
    claimedFill: T.surface[4],
    lockedFill: T.surface[2],
    actionTextColor: T.text.onEmber,
    lockedTextColor: T.text[4],
    actionFontSize: T.fontSize.f11,
  },
};

/**
 * 成就面板（#401）
 *
 * ## 一个弹窗 + 三个分类页签
 * 成就是「我这角色的成就墙」，分类（战斗 / 成长 / 探索）只是同一份列表的三种筛法 ——
 * 分成三个入口等于让玩家先想清楚「这条算什么类」，而他想看的往往只是「还有哪些没拿」。
 *
 * ## 为什么进度不在这里算
 * 服务端给的是**已经钳好的 progress / target**，并且已经判好 `achieved`：
 * 累计型的进度来自事件记账、状态型的进度是查询时现算的 —— 客户端再算一遍只会
 * 与服务端漂移（比如「背包里刚好有 20 张兽皮」这种）。这里只负责画。
 *
 * ## 领取按钮的三态
 * 未达成（灰、不可点）/ 可领（绿、可点）/ 已领（灰、不可点）。
 * 点领取失败时**不把整份列表清空**：背包满（20012）时玩家清完格子直接再点一次就行。
 *
 * #1607 批 3d 起内容层优先来自 `ui/prefabs/dialogs/AchievementDialog.prefab`（`AchievementBody`）：
 * 三颗页签 / 顶部小结 / 滚动区是 prefab 里的实体节点，本类只写小结、重建 `content` 里的行；
 * prefab 未注入或引用不全时直接抛错（fail fast，#1857 批 2）。
 */
export default class AchievementDialog extends BaseDialog {
  /** 当前分类 */
  private category: AchievementCategory = achievementCategories[0];
  private tabNodes = new Map<AchievementCategory, Node>();
  private tabLabels = new Map<AchievementCategory, Node>();
  /** prefab 路径的三颗实体页签（prefab 化后优先；paint 走 TabItem.setActive） */
  private tabItems: Map<AchievementCategory, TabItem> | null = null;
  /** 顶部小结标签（prefab / 手拼两条路径共用） */
  private summaryLabel: Label | null = null;
  /** 列表内容容器（render 只重建它里面的行） */
  private listContent: Node | null = null;
  /** prefab 路径的本体组件（null = 手拼路径） */
  private view: AchievementBody | null = null;
  /** AchievementStore 订阅（打开期间有效） */
  private unsubscribe: (() => void) | null = null;

  /** 打开 / 关闭（重复点即关闭） */
  open() {
    this.openFrame(layout, () => {
      if (!this.mountPrefab()) throw new Error("[achievement] AchievementDialog.prefab not injected: Game.scene achievementDialogPrefab unbound (#1857 fail fast)");
      this.unsubscribe = AchievementStore.onChange(() => this.render());
      // 默认停在「战斗」：它是玩家最先接触的一类（打怪就有）
      this.select(achievementCategories[0]);
    });
  }

  /**
   * prefab 路径：实例化本体，接三颗页签与小结 / 列表引用
   *
   * @returns 成功 true；prefab 未注入 / 引用不全时 false（调用方退回手拼）
   */
  private mountPrefab(): boolean {
    const prefab = AchievementBody.getPrefab();
    if (!prefab) {
      console.warn("AchievementDialog: achievementDialogPrefab 未注入（Game.achievementDialogPrefab），退回代码手拼（#1607）");
      return false;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(AchievementBody);
    if (!view || !view.isComplete()) {
      console.warn("AchievementDialog: prefab @property 引用不全，退回代码手拼（#1607）");
      node.destroy();
      return false;
    }
    this.view = view;
    // 页签（#1681）：一条 TabsAnchor 实例装三颗页签，文案 / 选中 / 回调一次交全
    this.tabItems = new Map();
    const tabBar = view.tabBar;
    if (tabBar) {
      // 页签名与顺序烘在 AchievementDialog.prefab 的 TabStrip.keys；不再由 TS 传 texts 覆盖
      tabBar.bindStatic({
        active: this.category,
        namePrefix: layout.name,
        onSelect: (category: AchievementCategory) => this.select(category),
      });
      achievementCategories.forEach((category) => {
        const item = view.tabOf(category);
        if (item) this.tabItems!.set(category, item);
      });
    }
    this.summaryLabel = view.summary;
    this.listContent = view.content;
    this.dialog!.addChild(node);
    return true;
  }

  /** 关闭（订阅退掉） */
  protected onClose() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }


  isOpen(): boolean {
    return !!this.dialog && isValid(this.dialog) && this.dialog.active;
  }

  //#region 页签

  private select(category: AchievementCategory) {
    this.category = category;
    this.paintTabs();
    // 每次切页都重拉：状态型成就的进度取决于角色当前状态（等级 / 战力 / 背包），缓存没意义
    AchievementStore.reload();
    this.render();
  }

  private paintTabs() {
    if (this.tabItems) {
      achievementCategories.forEach((category) => this.tabItems?.get(category)?.setActive(category === this.category));
      return;
    }
    paintTabStrip(this.tabNodes, this.tabLabels, achievementCategories, this.category, layout.tabs);
  }

  //#endregion

  //#region 渲染

  private render() {
    const content = this.listContent;
    if (!content || !isValid(content)) return;
    const state = AchievementStore.get();
    this.renderSummary(state.data ? state.data.summary : null);
    clearChildren(content);
    const rows = state.data ? state.data.achievements.filter((row) => row.category === this.category) : [];
    this.renderRows(content, rows, state.loading, state.failed, state.busyId);
  }

  /** 顶部小结：已达成 / 总数 / 已领 */
  private renderSummary(summary: { total: number; achieved: number; claimed: number } | null) {
    const text = summary
      ? texts.summary
          .split("{achieved}")
          .join(`${summary.achieved}`)
          .split("{total}")
          .join(`${summary.total}`)
          .split("{claimed}")
          .join(`${summary.claimed}`)
      : "";
    // prefab 路径走 Body 的写入口（手拼路径直接改 Label）
    if (this.view) this.view.setSummary(text);
    else if (this.summaryLabel) this.summaryLabel.string = text;
  }

  /** 一行列表（空 / 加载中 / 失败各有各的文案，不都显示成「空」） */
  private renderRows(content: Node, rows: AchievementView[], loading: boolean, failed: boolean, busyId: string) {
    if (rows.length === 0) {
      const text = loading ? texts.loading : failed ? texts.failed : texts.emptyList;
      content.addChild(this.createEmpty(text));
      return;
    }
    rows.forEach((row) => content.addChild(this.createRow(row, busyId === row.id)));
  }

  /** 一条成就：名称 + 描述 + 进度 + 状态按钮 */
  private createRow(row: AchievementView, busy: boolean) {
    const config = layout.row;
    const node = createRoundedPanel(
      `achievement_row_${row.id}`,
      config.size,
      row.achieved && !row.claimed ? config.achievedFill : config.fill,
      row.achieved && !row.claimed ? config.achievedBorder : config.border,
      config.radius,
    );
    node.addChild(
      UiHelper.createLabel(
        `achievement_name_${row.id}`,
        row.label,
        config.nameColor,
        config.nameFontSize,
        config.namePosition,
        config.nameSize,
        Label.HorizontalAlign.LEFT,
      ),
    );
    node.addChild(
      UiHelper.createLabel(
        `achievement_desc_${row.id}`,
        // 隐藏成就没达成时不剧透条件（描述换成一句提示）
        row.hidden && !row.achieved ? texts.hiddenHint : row.description,
        config.descColor,
        config.descFontSize,
        config.descPosition,
        config.descSize,
        Label.HorizontalAlign.LEFT,
      ),
    );
    node.addChild(
      UiHelper.createLabel(
        `achievement_progress_${row.id}`,
        texts.progress.split("{progress}").join(`${row.progress}`).split("{target}").join(`${row.target}`),
        config.progressColor,
        config.progressFontSize,
        config.progressPosition,
        config.progressSize,
      ),
    );
    node.addChild(this.createAction(row, busy));
    return node;
  }

  /** 状态按钮：可领（绿）/ 已领（灰）/ 未达成（灰，不可点） */
  private createAction(row: AchievementView, busy: boolean) {
    const config = layout.row;
    const claimable = row.achieved && !row.claimed;
    const node = UiHelper.createNode(`achievement_action_${row.id}`, config.actionPosition, config.actionSize);
    const graphics = node.addComponent(Graphics);
    const size = config.actionSize;
    graphics.roundRect(-size.width / 2, -size.height / 2, size.width, size.height, config.actionRadius);
    graphics.fillColor = claimable ? config.claimFill : row.claimed ? config.claimedFill : config.lockedFill;
    graphics.fill();
    const text = busy ? texts.claim : row.claimed ? texts.claimed : claimable ? texts.claim : texts.locked;
    node.addChild(
      UiHelper.createLabel(
        `achievement_action_label_${row.id}`,
        text,
        claimable ? config.actionTextColor : config.lockedTextColor,
        config.actionFontSize,
        new Vec2(),
        config.actionSize,
      ),
    );
    if (claimable && !busy) {
      node.on(Node.EventType.TOUCH_END, () => void this.onClaim(row.id), this);
      // 点击音（#685）：只有「可领取」这一格是真的按钮（不可领的那些不绑，点了也不该响）
      SoundManager.bindClick(node);
      blockClickThrough(node);
    }
    return node;
  }

  private async onClaim(achievementId: string) {
    const result = await AchievementStore.claim(achievementId);
    if (!this.isOpen()) return;
    if (result.ok) {
      // 背包满时奖励进了邮箱（服务端把整份转成邮件），提示要指路，不然玩家以为没拿到
      GameUiHelper.createTipText(result.mailId ? texts.claimMail : texts.claimSuccess);
      return;
    }
    GameUiHelper.createTipText(result.code === CODE_BAG_FULL ? texts.claimBagFull : texts.claimFailed);
  }

  private createEmpty(text: string) {
    const node = UiHelper.createNode("achievement_empty", new Vec2(), layout.list.size);
    node.addChild(
      UiHelper.createLabel("achievement_empty_text", text, layout.row.descColor, layout.row.nameFontSize, new Vec2(), layout.list.size),
    );
    return node;
  }


  //#endregion

  protected reset() {
    this.category = achievementCategories[0];
    this.tabNodes.clear();
    this.tabLabels.clear();
    this.tabItems = null;
    this.summaryLabel = null;
    this.listContent = null;
    this.view = null;
  }
}
