import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Node, Size } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import AchievementStore from "../../core/AchievementStore";
import {
  achievementCategories,
  achievementTexts,
  formatAchievementProgress,
  formatAchievementSummary,
} from "../../../configs/achievement";
import type { AchievementCategory } from "../../../configs/achievement";
import BaseDialog from "./dialog-kit";
import AchievementBody from "./AchievementBody";
import AchievementRow from "./AchievementRow";
import type { AchievementRowState } from "./AchievementRow";
import TabItem from "./TabItem";
import { clearChildren } from "../../utils/node/NodeTree";
import type { AchievementView } from "../../utils/net/ApiModels";

/** 背包满的业务码（与 `common/constants/biz-code` 的 MALL_BAG_FULL 同值） */
const CODE_BAG_FULL = 20012;

/**
 * 成就弹窗外壳（#401）。静态几何 / 文案烘在 prefab（本体 `AchievementDialog.prefab`、行
 * `AchievementRow.prefab`），这里只保留建壳必须的名称 / 标题 / 尺寸与业务逻辑。
 */
const layout = {
  name: "achievement_dialog",
  title: "成就",
  size: Size.ZERO.clone().set(600, 460),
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
 * ## 行是 prefab 实例（batch5）
 * 本体 prefab 提供三颗页签 / 顶部小结 / 滚动区 + `rowPrefab`（`AchievementRow.prefab`）+
 * 空态三节点。本类只写小结、按分类 instantiate 行实例并填动态数据、切四态 / 空态 active、
 * 绑领取点击。prefab 未注入或引用不全是**失败即抛**（fail-fast，#1857），不留手拼兜底：
 * 改行内间距 / 字号 / 配色在编辑器里改 `AchievementRow.prefab`，运行时不覆写静态件。
 */
export default class AchievementDialog extends BaseDialog {
  /** 当前分类 */
  private category: AchievementCategory = achievementCategories[0];
  /** prefab 路径的三颗实体页签（paint 走 TabItem.setActive） */
  private tabItems: Map<AchievementCategory, TabItem> | null = null;
  /** 列表内容容器（render 只重建它里面的行实例） */
  private listContent: Node | null = null;
  /** prefab 路径的本体组件（null = 未挂载） */
  private view: AchievementBody | null = null;
  /** AchievementStore 订阅（打开期间有效） */
  private unsubscribe: (() => void) | null = null;

  /** 打开 / 关闭（重复点即关闭） */
  open() {
    this.openFrame(layout, () => {
      this.mountPrefab();
      this.unsubscribe = AchievementStore.onChange(() => this.render());
      // 默认停在「战斗」：它是玩家最先接触的一类（打怪就有）
      this.select(achievementCategories[0]);
    });
  }

  /**
   * prefab 路径：实例化本体，接三颗页签与小结 / 列表 / 行 prefab 引用。
   *
   * 任一必需引用缺失直接抛错（fail-fast）—— 静态件只有 prefab 一份真相，不再退回代码手拼。
   */
  private mountPrefab(): void {
    const prefab = AchievementBody.getPrefab();
    if (!prefab) {
      throw new Error("[achievement] AchievementDialog.prefab not injected: Game.scene achievementDialogPrefab unbound (#1857 fail fast)");
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(AchievementBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[achievement] AchievementBody incomplete @property refs (tabBar / summary / scroll / content), fail fast");
    }
    if (!view.rowPrefab) {
      node.destroy();
      throw new Error("[achievement] AchievementRow.prefab not injected (AchievementBody.rowPrefab unbound), fail fast");
    }
    this.view = view;
    // 页签名与顺序烘在 AchievementDialog.prefab 的 TabStrip.keys；不再由 TS 传 texts 覆盖
    const tabBar = view.tabBar;
    if (!tabBar) {
      node.destroy();
      throw new Error("[achievement] AchievementDialog.prefab missing tabs (AchievementBody.tabBarNode unbound), fail fast");
    }
    tabBar.bindStatic({
      active: this.category,
      namePrefix: layout.name,
      onSelect: (category: AchievementCategory) => this.select(category),
    });
    this.tabItems = new Map();
    achievementCategories.forEach((category) => {
      const item = view.tabOf(category);
      if (item) this.tabItems!.set(category, item);
    });
    this.listContent = view.content;
    this.dialog!.addChild(node);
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
    achievementCategories.forEach((category) => this.tabItems?.get(category)?.setActive(category === this.category));
  }

  //#endregion

  //#region 渲染

  private render() {
    const view = this.view;
    const content = this.listContent;
    if (!view || !content || !isValid(content)) return;
    const state = AchievementStore.get();
    view.setSummary(state.data ? formatAchievementSummary(state.data.summary) : "");
    clearChildren(content);
    const rows = state.data ? state.data.achievements.filter((row) => row.category === this.category) : [];
    this.renderRows(view, content, rows, state.loading, state.failed, state.busyId);
  }

  /** 按数据 instantiate 行 prefab 填动态字段；空 / 加载 / 失败只切 prefab 里烘好的空态节点 */
  private renderRows(
    view: AchievementBody,
    content: Node,
    rows: AchievementView[],
    loading: boolean,
    failed: boolean,
    busyId: string,
  ) {
    if (rows.length === 0) {
      view.setListState(loading ? "loading" : failed ? "failed" : "empty");
      return;
    }
    view.setListState("none");
    const prefab = view.rowPrefab!;
    rows.forEach((row) => {
      const node = mountPrefab(prefab);
      node.name = `achievement_row_${row.id}`;
      const rowView = node.getComponent(AchievementRow);
      if (!rowView || !rowView.isComplete()) {
        node.destroy();
        throw new Error("[achievement] AchievementRow.prefab incomplete @property refs, fail fast");
      }
      const canClaim = row.achieved && !row.claimed;
      const state: AchievementRowState =
        busyId === row.id && canClaim
          ? "busy"
          : row.claimed
            ? "claimed"
            : row.achieved
              ? "claimable"
              : "locked";
      rowView.apply(
        {
          name: row.label,
          desc: row.description,
          progress: formatAchievementProgress(row.progress, row.target),
          state,
          hiddenHint: row.hidden && !row.achieved,
        },
        () => void this.onClaim(row.id),
      );
      content.addChild(node);
    });
  }

  /** 点领取（业务只在这里：走服务端 + 结果飘字；行组件只回调，不认识业务） */
  private async onClaim(achievementId: string) {
    const result = await AchievementStore.claim(achievementId);
    if (!this.isOpen()) return;
    if (result.ok) {
      // 背包满时服务端把整份奖励转成邮件（#429），只负责告诉玩家去哪儿拿
      GameUiHelper.createTipText(result.mailId ? achievementTexts.claimMail : achievementTexts.claimSuccess);
      return;
    }
    GameUiHelper.createTipText(result.code === CODE_BAG_FULL ? achievementTexts.claimBagFull : achievementTexts.claimFailed);
  }

  //#endregion

  protected reset() {
    this.category = achievementCategories[0];
    this.tabItems = null;
    this.listContent = null;
    this.view = null;
  }
}
