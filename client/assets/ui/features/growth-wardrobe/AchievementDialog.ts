import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Label, Node, UIOpacity } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import { bindPointerAction } from "../../utils/input/Pointer";
import AchievementStore from "../../core/AchievementStore";
import { achievementTexts, formatAchievementProgress } from "../../../configs/achievement";
import { getTitleLevel } from "../../../configs/game-config";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";
import AchievementBody from "./AchievementBody";
import AchievementRow from "./AchievementRow";
import type { AchievementRowState } from "./AchievementRow";
import { clearChildren } from "../../utils/node/NodeTree";
import type { AchievementCategory, AchievementSummary, AchievementView } from "../../utils/net/ApiModels";

/** 背包满的业务码（与 `common/constants/biz-code` 的 MALL_BAG_FULL 同值） */
const CODE_BAG_FULL = 20012;

/** 未选中分类项的不透明度（选中 255 / 未选中 140，仅透明度区分，与 TabItem 同口径） */
const UNSELECTED_OPACITY = 140;

/** 奖励称号的展示名（从服务端下发的称号快照查，不写死名称） */
function titleNameOf(titleId: string): string {
  return getTitleLevel(titleId)?.label || titleId;
}

/** 领取反馈：含称号时把称号并进同一条飘字，不连播覆盖 */
function claimTip(base: string, withTitle: string, titleIds: string[]): string {
  const name = titleIds.length > 0 ? titleNameOf(titleIds[0]) : "";
  return name ? withTitle.replace("{name}", name) : base;
}

/** 分类项选中态：只改整颗不透明度，不改颜色 / 粗体 / 下划线 / 几何（#2142） */
function applyCategoryActive(node: Node, active: boolean): void {
  const opacity = node.getComponent(UIOpacity) ?? node.addComponent(UIOpacity);
  opacity.opacity = active ? 255 : UNSELECTED_OPACITY;
}

/**
 * 成就面板（#401）
 *
 * 整窗形态：尺寸 / 标题 / 底板 / 右上角关闭键全烘在 `AchievementDialog.prefab`，
 * TS 不传 name / title / size，也不覆写静态外观。
 *
 * ## 一个弹窗 + 左侧分类列表 + 右侧成就列表
 * 成就是「我这角色的成就墙」：左侧分类清单（等级 / 转生 / 战斗力 / 击杀，无「全部」）
 * 与成就数据都由服务端 `GET /achievements/me`（及领取回执）下发，客户端照单渲染与筛选、
 * 不存后端可改的数据；打开默认选中服务端第一个分类，行内唯一按钮显示具体状态
 * （领取 / 领取中 / 已领取 / 未达成）；底部总进度显示服务端 `summary.achieved / summary.total`
 *（按全量成就），一键领取走 `POST /achievements/claim-all`（同样按全量）。
 *
 * ## 为什么进度不在这里算
 * 服务端给的是**已经钳好的 progress / target**，并且已经判好 `achieved`：
 * 累计型的进度来自事件记账、状态型的进度是查询时现算的 —— 客户端再算一遍只会
 * 与服务端漂移（比如「背包里刚好有 20 张兽皮」这种）。这里只负责画。
 *
 * ## 领取按钮的状态
 * 未达成「未达成」/ 领取中「领取中」/ 已领「已领取」不可点，已达成未领「领取」可点。
 * 点领取失败时**不把整份列表清空**：背包满（20012）时玩家清完格子直接再点一次就行。
 *
 * ## 分类项与成就行都是 prefab 实例
 * 本体 prefab 提供两个滚动区 / 内容容器 / `classPrefab`（`ActievemtntClass.prefab`）/
 * `rowPrefab`（`AchievementRow.prefab`）+ 空态三节点。本类只按数据 instantiate 行实例并填动态
 * 数据、切空态 active、绑分类与领取点击。
 * prefab 未注入或引用不全是**失败即抛**（fail-fast，#1857），不留手拼兜底：
 * 改行内间距 / 字号 / 配色在编辑器里改对应 prefab，运行时不覆写静态件。
 */
export default class AchievementDialog extends BaseDialog {
  /** 列表内容容器（render 只重建它里面的行实例） */
  private listContent: Node | null = null;
  /** prefab 路径的本体组件（null = 未挂载） */
  private view: AchievementBody | null = null;
  /** 当前选中的分类（空串 = 尚未选定，由服务端 categories 首项初始化；分类键来自服务端 AchievementView.category） */
  private activeCategory = "";
  /** 上次渲染的分类键串（分类集合不变时不重建分类节点，避免点击回调里销毁正在处理的节点） */
  private categorySignature = "";
  /** 已生成的分类项（切选中态只改不透明度，不重建节点） */
  private classItems: { key: string; label: string; node: Node }[] = [];
  /** AchievementStore 订阅（打开期间有效） */
  private unsubscribe: (() => void) | null = null;

  /** 打开 / 关闭（重复点即关闭；本体 prefab 即整窗） */
  open() {
    this.openStaticRoot(() => this.build());
  }

  /** 首次建窗：挂本体 prefab + 接管右上角关闭键，返回整窗根 */
  private build(): Node {
    const view = this.mountBody();
    this.render();
    return view.node;
  }

  /**
   * prefab 路径：实例化本体，接关闭键 / 列表 / 行 prefab 引用。
   *
   * 任一必需引用缺失直接抛错（fail-fast）—— 静态件只有 prefab 一份真相，不再退回代码手拼。
   */
  private mountBody(): AchievementBody {
    const prefab = AchievementBody.getPrefab();
    if (!prefab) {
      throw new Error("[achievement] AchievementDialog.prefab not injected: Game.scene achievementDialogPrefab unbound (#1857 fail fast)");
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(AchievementBody);
    if (!view || !view.isComplete() || !view.closeButton) {
      node.destroy();
      throw new Error("[achievement] AchievementBody incomplete @property refs (closeButtonNode / classScroll / classContent / classPrefab / scroll / content / rowPrefab / list states / totalProgressNode / claimAllButtonNode), fail fast");
    }
    if (!view.classPrefab) {
      node.destroy();
      throw new Error("[achievement] ActievemtntClass.prefab not injected (AchievementBody.classPrefab unbound), fail fast");
    }
    if (!view.rowPrefab) {
      node.destroy();
      throw new Error("[achievement] AchievementRow.prefab not injected (AchievementBody.rowPrefab unbound), fail fast");
    }
    bindRootCloseButton(view.closeButton, node);
    // 一键领取按钮只绑一次（ToneButton.onTap 每次调用都会注册监听，不能在 render 里绑）
    view.claimAllButton!.onTap(() => void this.onClaimAll(), this);
    this.view = view;
    this.listContent = view.content;
    return view;
  }

  /** 打开后的钩子（首次与重开都会走）：退订再订阅并重拉服务端数据 */
  protected onOpen() {
    if (this.unsubscribe) this.unsubscribe();
    this.unsubscribe = AchievementStore.onChange(() => this.render());
    // 状态型成就的进度取决于角色当前状态（等级 / 战力 / 背包），每次打开都重拉
    AchievementStore.reload();
    this.render();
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

  //#region 渲染

  private render() {
    const view = this.view;
    const content = this.listContent;
    if (!view || !content || !isValid(content)) return;
    const state = AchievementStore.get();
    const rows = state.data ? state.data.achievements : [];
    const categories = state.data ? state.data.categories : [];
    // 分类列表不含「全部」：首次打开或服务端改了分类集合时，回落到服务端首项
    if (categories.length > 0 && !categories.some((item) => item.key === this.activeCategory)) {
      this.activeCategory = categories[0].key;
    }
    this.renderCategories(view, categories);
    for (const item of this.classItems) {
      applyCategoryActive(item.node, item.key === this.activeCategory);
    }
    const visible = rows.filter((row) => row.category === this.activeCategory);
    this.renderSummary(view, state.data?.summary, state.busyId, rows);
    clearChildren(content);
    this.renderRows(view, content, visible, state.loading, state.failed, state.busyId);
  }

  /**
   * 底部总进度与一键领取按钮：进度 = 服务端已达成数 / 总数（客户端不算），
   * 一键领取按全量成就判有无可领（切了分类也能领其它分类的），请求中置灰防连点。
   */
  private renderSummary(
    view: AchievementBody,
    summary: AchievementSummary | undefined,
    busyId: string,
    rows: AchievementView[],
  ): void {
    const label = view.totalProgressLabel;
    if (label) label.string = formatAchievementProgress(summary?.achieved ?? 0, summary?.total ?? 0);
    const claimAll = view.claimAllButton;
    if (claimAll) {
      const hasClaimable = rows.some((row) => row.achieved && !row.claimed);
      claimAll.setInteractable(!busyId && hasClaimable);
    }
  }

  /**
   * 左侧分类列表：键与中文名全部来自服务端下发的 categories，前端不存任何分类文案表。
   * 分类集合不变时不重建节点：点击分类只重渲染右列表，不会在事件回调里销毁正在处理的节点。
   */
  private renderCategories(view: AchievementBody, categories: AchievementCategory[]) {
    const classContent = view.classContent;
    const classPrefab = view.classPrefab;
    if (!classContent || !classPrefab || !isValid(classContent)) return;
    const signature = categories.map((item) => item.key).join("|");
    if (signature === this.categorySignature) return;
    this.categorySignature = signature;
    this.classItems = [];
    clearChildren(classContent);
    categories.forEach((item) => {
      const node = mountPrefab(classPrefab);
      const label = node.getComponentInChildren(Label);
      if (!label) {
        node.destroy();
        throw new Error("[achievement] ActievemtntClass.prefab 缺 Label，fail fast");
      }
      label.string = item.label;
      applyCategoryActive(node, item.key === this.activeCategory);
      bindPointerAction(node, () => this.selectCategory(item.key), this);
      classContent.addChild(node);
      this.classItems.push({ key: item.key, label: item.label, node });
    });
  }

  /** 点左侧分类：只切整颗不透明度并重渲染右列表，不重建分类节点 */
  private selectCategory(key: string): void {
    if (this.activeCategory === key) return;
    this.activeCategory = key;
    for (const item of this.classItems) {
      applyCategoryActive(item.node, item.key === key);
    }
    this.render();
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
      // 背包满时服务端把整份奖励转成邮件（#429），只负责告诉玩家去哪儿拿；称号照常进角色清单
      GameUiHelper.createTipText(
        result.mailId
          ? achievementTexts.claimMail
          : claimTip(achievementTexts.claimSuccess, achievementTexts.claimWithTitle, result.titleIds),
      );
      return;
    }
    GameUiHelper.createTipText(result.code === CODE_BAG_FULL ? achievementTexts.claimBagFull : achievementTexts.claimFailed);
  }

  /** 点一键领取：走服务端 /achievements/claim-all，结果飘字按「有转邮件 / 全领完 / 无可领」区分 */
  private async onClaimAll() {
    const result = await AchievementStore.claimAll();
    if (!this.isOpen()) return;
    if (!result.ok) {
      GameUiHelper.createTipText(achievementTexts.claimFailed);
      return;
    }
    if (result.claimedCount === 0) {
      GameUiHelper.createTipText(achievementTexts.claimNone);
      return;
    }
    GameUiHelper.createTipText(
      result.mailIds.length > 0
        ? achievementTexts.claimMail
        : claimTip(achievementTexts.claimAllSuccess, achievementTexts.claimAllWithTitle, result.titleIds),
    );
  }

  //#endregion

  protected reset() {
    this.listContent = null;
    this.view = null;
    this.activeCategory = "";
    this.categorySignature = "";
    this.classItems = [];
  }
}
