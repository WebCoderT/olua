import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Label, Layout, Node, Prefab, ScrollView, Vec2 } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import RoleUIManager from "../../core/RoleUIManager";
import StorageManager from "../../core/StorageManager";
import { getRankLevel, nextRankUpgrade, rankLevels, rankAttributeLabels } from "../../../configs/game-config";
import type { RankLevelConfig } from "../../../types/rank";
import { rankUpgradeDialogLayout } from "../../../configs/growth";
import { getText } from "../../../configs/texts";
import { blockClickThrough } from "../../utils/input/UiHit";
import SoundManager from "../../core/SoundManager";
import { fillCostSlots, missingCostLines } from "../../helpers/parts/cost-parts";
import Card from "../card/Card";
import RankUpgradeBody from "./RankUpgradeBody";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";

/** 弹窗布局（尺寸与各栏位置、配色统一见 configs/growth.rankUpgradeDialogLayout） */
const layout = rankUpgradeDialogLayout;

/**
 * 打开时默认选中的阶：**玩家的下一阶**（与转生弹窗同口径，打开十有八九是来晋升的）
 *
 * 已满阶落到最后一阶；链外（断链 / 快照未到）回落到当前阶或 1 阶。
 */
function defaultSelectedLevel(rank: number): number {
  const step = nextRankUpgrade(rank);
  if (step.kind === "next") return step.config.level;
  if (step.kind === "maxed") {
    const last = rankLevels[rankLevels.length - 1];
    if (last) return last.level;
  }
  return Math.max(1, rank);
}

/**
 * 军衔进阶弹窗（左中右三栏，结构与战魂/称号弹窗一致）
 *
 * 整窗复用（#2164，背包/商城同款）：外壳 + prefab 本体在首次 open 建一次，关闭只隐藏、重开只填数据。
 * 左侧 100 阶卡片用 Card.prefab 实例化一次，切选中只调两张卡片的 Card.setState——
 * 每次打开重建整窗 + 100 张卡片就是「打开就卡」的根因。
 *
 * 静态件的样式（信息三行 / 属性八行 / 军衔徽记 / 卡片样例）烘在
 * `RankUpgradeDialog.prefab` 里，编辑器所见即所得；本类只写文本与状态，不再 `createLabel`。
 */
export default class RankUpgradeDialog extends BaseDialog {
  /** 全站唯一实例：NPC 入口与个人信息栏共用，避免两处各建一扇 100 卡片的窗 */
  private static sharedInstance: RankUpgradeDialog | null = null;

  /** 取共享实例（首次调用时创建） */
  public static shared(): RankUpgradeDialog {
    if (!RankUpgradeDialog.sharedInstance) RankUpgradeDialog.sharedInstance = new RankUpgradeDialog();
    return RankUpgradeDialog.sharedInstance;
  }

  /** 关闭只隐藏：整窗与卡片池留给下次重开复用；场景切图销毁后 openStaticRoot 自动重建 */
  protected retainDialogOnClose = true;

  /** 当前预览的军衔阶数（点击左侧卡片切换） */
  private selectedLevel = 1;
  /** 左侧列表的 ScrollView（滚动到选中阶用） */
  private listView: ScrollView | null = null;
  /** 列表内容容器（100 张卡片的父节点） */
  private listContent: Node | null = null;
  /** 卡片引用（下标 = 阶数 − 1；只建一次，切换选中原地改外观） */
  private listCards: Node[] = [];
  /** prefab 本体（静态件引用都挂在它身上） */
  private view: RankUpgradeBody | null = null;
  /** 材料槽已按哪份 costs 建好（清单不变就不重建，避免每次刷新重建槽位时停帧动画闪图） */
  private costSignature = "";
  /** 角色数据变更订阅（打开中实时刷新：晋升回执 / roleUpdate 帧 / 后台改档都经 updateRoleData 汇合） */
  private unobserveRole: (() => void) | null = null;
  /** 上次刷卡片授衔态时的军衔阶数（阶位没变就不重涂 100 张卡片） */
  private knownRank = -1;

  /** 打开弹窗（BaseDialog 管整窗复用：重复点即关，重开走 reopen 只填数据） */
  open() {
    this.openStaticRoot(() => this.build(), () => this.reopen());
  }

  protected onOpen(): void {
    // 打开期间实时跟角色数据（#2380）：晋升回执落地 / roleUpdate 帧 / 后台改档都会走到
    // RoleUIManager.updateRoleData —— 挂上去，条件面板与晋升按钮不用等关掉重开才变
    this.unsubscribeRole();
    this.unobserveRole = RoleUIManager.onRoleDataChange(() => {
      if (!this.dialog || !isValid(this.dialog)) {
        this.unsubscribeRole();
        return;
      }
      const role = StorageManager.findOnlineRole();
      if (!role || !this.view || !isValid(this.view.node)) return;
      if (role.rank !== this.knownRank) this.updateCardStates();
      this.refreshDetail();
    });
  }

  protected onClose(): void {
    this.unsubscribeRole();
  }

  private unsubscribeRole(): void {
    this.unobserveRole?.();
    this.unobserveRole = null;
  }

  protected reset() {
    this.unsubscribeRole();
    this.selectedLevel = 1;
    this.listCards = [];
    this.view = null;
    this.costSignature = "";
    this.knownRank = -1;
  }

  /** 首次建窗：挂 prefab + 建一次 100 张卡片 + 接按钮；返回本体根作为弹窗根 */
  private build(): Node {
    const node = this.mountPrefab();
    const view = this.view!;
    this.listView = view.scroll?.getComponent(ScrollView) ?? null;
    this.listContent = view.content;
    view.upgradeButton?.onTap(() => this.upgrade(), this);
    this.buildList();
    this.reopen();
    return node;
  }

  /** 重开（缓存命中）：只重置选中阶并填数据，不重建任何节点 */
  private reopen() {
    const role = StorageManager.findOnlineRole();
    this.selectedLevel = defaultSelectedLevel(role?.rank ?? 0);
    this.updateCardStates();
    this.refreshDetail();
    this.scrollToSelected();
  }

  /**
   * prefab 路径：实例化本体并接管静态件引用
   *
   * 两类失败分开报（#1857 fail fast）：场景没绑 prefab vs prefab 内 @property 引用不全。
   */
  private mountPrefab(): Node {
    const prefab = RankUpgradeBody.getPrefab();
    if (!prefab) {
      throw new Error("[rank-upgrade] RankUpgradeDialog.prefab not injected: Game.scene rankUpgradeDialogPrefab unbound (#1857 fail fast)");
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(RankUpgradeBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[rank-upgrade] RankUpgradeDialog.prefab incomplete: RankUpgradeBody @property 引用不全（检查 prefab 的静态槽位绑定，#1857 fail fast）");
    }
    const closeButton = view.closeButton;
    if (!closeButton) {
      node.destroy();
      throw new Error("[rank-upgrade] RankUpgradeDialog.prefab 缺 closeButtonNode（fail fast）");
    }
    bindRootCloseButton(closeButton, node);
    this.view = view;
    return node;
  }

  /** 点晋升：成功后局部刷新（不重建节点） */
  private async upgrade() {
    if (await StorageManager.upgradeRank()) {
      // 晋升成功后选中态回到「新的下一阶」（同转生成功后回到新的下一转）
      this.selectedLevel = defaultSelectedLevel(StorageManager.findOnlineRole()?.rank ?? 0);
      this.updateCardStates();
      this.refreshDetail();
      this.scrollToSelected();
    }
  }

  /** 建左侧卡片列表（只在首次 open 建一次；卡片实例来自 Card.prefab） */
  private buildList() {
    const content = this.listContent;
    if (!content) return;
    const prefab = Card.getPrefab();
    if (!prefab) {
      throw new Error("[rank-upgrade] Card.prefab 未注入：Game.scene cardPrefab 未绑定（fail fast）");
    }
    for (const child of content.children.slice()) {
      child.removeFromParent();
      child.destroy();
    }
    const currentLevel = StorageManager.findOnlineRole()?.rank ?? 0;
    this.listCards = rankLevels.map((config) => {
      const card = this.cloneCard(prefab, config, config.level <= currentLevel, config.level === this.selectedLevel, () => this.selectLevel(config.level));
      content.addChild(card);
      return card;
    });
  }

  /** 从 Card.prefab 实例化一张并按数据刷状态（只写业务数据，不碰 UI 几何 / 配色 / 字号） */
  private cloneCard(prefab: Prefab, config: RankLevelConfig, granted: boolean, selected: boolean, onClick: () => void) {
    const card = mountPrefab(prefab);
    card.name = `rank_card_${config.level}`;
    const cardView = card.getComponent(Card);
    if (!cardView) {
      throw new Error("[rank-upgrade] Card.prefab 缺 Card 组件（fail fast）");
    }
    cardView.applyData(config.level, config.label, granted ? getText("label_rank_active") : getText("label_rank_locked"), granted, selected);
    card.on(Node.EventType.TOUCH_END, onClick);
    SoundManager.bindClick(card);
    blockClickThrough(card);
    return card;
  }

  /** 只切卡片数据态；外观值仍取 prefab 的 Card @property，不在 TS 里写颜色 / 字号 / 尺寸。 */
  private paintCard(card: Node, granted: boolean, selected: boolean) {
    card.getComponent(Card)?.setState(granted, selected, granted ? getText("label_rank_active") : getText("label_rank_locked"));
  }

  /** 切换预览的军衔阶数（只刷两张卡片的选中外观与中/右两栏，不重建列表） */
  private selectLevel(level: number) {
    if (this.selectedLevel === level) return;
    const previous = this.selectedLevel;
    this.selectedLevel = level;
    const currentLevel = StorageManager.findOnlineRole()?.rank ?? 0;
    const repaint = (target: number) => {
      const card = this.listCards[target - 1];
      if (card && isValid(card)) this.paintCard(card, target <= currentLevel, target === this.selectedLevel);
    };
    repaint(previous);
    repaint(level);
    this.refreshDetail();
  }

  /** 重刷全部卡片的选中/授衔外观（晋升成功后调用；只改颜色与描边，不建节点） */
  private updateCardStates() {
    const currentLevel = StorageManager.findOnlineRole()?.rank ?? 0;
    this.listCards.forEach((card, index) => {
      if (isValid(card)) this.paintCard(card, index + 1 <= currentLevel, index + 1 === this.selectedLevel);
    });
  }

  /** 把列表滚到选中那一阶（量卡片位置，不重复写卡片高度/间距） */
  private scrollToSelected() {
    const card = this.listCards[this.selectedLevel - 1];
    if (!this.listView || !this.listContent || !card || !isValid(card)) return;
    this.listContent.getComponent(Layout)?.updateLayout(true);
    this.listView.scrollToOffset(Vec2.ZERO.clone().set(0, -card.position.y - layout.list.size.height / 2));
  }

  /** 中/右两栏刷新：静态节点只写文本，不 clearChildren / createLabel */
  private refreshDetail() {
    const role = StorageManager.findOnlineRole();
    const config = getRankLevel(this.selectedLevel);
    const view = this.view;
    if (!role || !config || !view) return;
    this.knownRank = role.rank;
    // 中：信息三行（值没变就不写 Label，roleUpdate 帧高频回调时不触发无谓重排）
    const setText = (node: Node | null, value: string) => {
      const label = node?.getComponent(Label);
      if (label && label.string !== value) label.string = value;
    };
    setText(view.infoNameNode, config.label);
    setText(view.infoDescNode, config.description);
    const current = getRankLevel(role.rank);
    setText(view.infoCurrentNode, current ? getText("label_rank_current", { level: role.rank, label: current.label }) : getText("label_rank_none"));
    // 右：属性八行只显示当前选中阶自身的数值（prefab 里烘的是固定行，这里只写值）
    setText(view.attributeTitleNode, getText("label_growth_attributes"));
    view.attributeRows.forEach((row, index) => {
      const spec = rankAttributeLabels[index];
      if (!spec || !isValid(row)) return;
      const name = row.getChildByName("name")?.getComponent(Label);
      const value = row.getChildByName("value")?.getComponent(Label);
      if (name && name.string !== spec.label) name.string = spec.label;
      const text = GameUiHelper.formatSoulAttributeValue(config.attributes[spec.key]);
      if (value && value.string !== text) value.string = text;
    });
    // 右栏两行：晋升条件 = 前一阶军衔名（要晋升到这一阶，手里必须有上一阶）；
    // 绑定元宝 = 这一阶要花的元宝数（余额够不够由提示行说明）
    const previous = getRankLevel(config.level - 1);
    setText(view.costValueNode, previous ? previous.label : getText("label_growth_cost_none"));
    const balanceText = `${Math.max(0, Math.floor(config.bindGold) || 0)}`;
    if (view.balanceValue && view.balanceValue.string !== balanceText) view.balanceValue.string = balanceText;

    // 晋升材料区：按选中阶的 costs 摆槽（清单没变不重建）
    const costs = config.costs ?? [];
    this.refreshConditionSlots(costs);

    // 缺口提示与按钮只对「玩家的下一阶」生效 —— 翻看已授 / 未来阶只做预览（同转生弹窗口径）
    const step = nextRankUpgrade(role.rank);
    const actionable = step.kind === "next" && step.config.level === config.level;
    const shortage = actionable ? missingCostLines(config.bindGold, costs, role) : [];
    const errorText = shortage.join("；");
    if (view.errors && view.errors.string !== errorText) view.errors.string = errorText;
    const enabled = actionable && shortage.length === 0;
    const buttonText = actionable
      ? getText("label_growth_upgrade_action")
      : step.kind === "maxed"
        ? getText("label_growth_maxed_action")
        : getText("label_growth_locked_action");
    const button = view.upgradeButton;
    if (button) {
      if (button.text !== buttonText) button.setText(buttonText);
      if (button.isInteractable() !== enabled) button.setInteractable(enabled);
    }
  }

  /**
   * 按选中阶的「所需道具」重建横向槽位（填充口径见 helpers/parts/cost-parts.fillCostSlots）
   *
   * 只摆后台物品配置里挑的道具；清单不变就不重建，避免每次刷新槽位时停帧动画闪图。
   */
  private refreshConditionSlots(costs: RankLevelConfig["costs"]) {
    const view = this.view;
    const container = view?.conditionItemsNode;
    if (!view || !container) {
      throw new Error("[rank-upgrade] RankUpgradeDialog.prefab 引用不全：condition_items 未绑定");
    }
    const signature = JSON.stringify(costs);
    if (signature === this.costSignature) return;
    this.costSignature = signature;
    fillCostSlots(container, costs, "rank_cost_slot");
  }
}
