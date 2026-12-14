import { Button, instantiate, isValid, Label, Layout, Node, ScrollView, Sprite, Vec2 } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import StorageManager from "../../core/StorageManager";
import { getRankLevel, nextRankUpgrade, rankLevels, rankAttributeLabels, rankMaxLevel } from "../../../configs/game-config";
import type { RankLevelConfig } from "../../../types/rank";
import { rankUpgradeDialogLayout } from "../../../configs/growth";
import { getText } from "../../../configs/texts";
import { clearChildren } from "../../utils/node/NodeTree";
import { blockClickThrough } from "../../utils/input/UiHit";
import SoundManager from "../../core/SoundManager";
import Card from "../common/Card";
import RankUpgradeBody from "./RankUpgradeBody";
import BaseDialog from "./dialog-kit";

/** 弹窗布局（尺寸与各栏位置、配色统一见 configs/growth.rankUpgradeDialogLayout） */
const layout = rankUpgradeDialogLayout;

/**
 * 军衔进阶弹窗（左中右三栏，结构与战魂/称号弹窗一致）
 *
 * 整窗复用（#2164，背包/商城同款）：外壳 + prefab 本体在首次 open 建一次，关闭只隐藏、重开只填数据。
 * 左侧 100 阶卡片也从 prefab 的 cardSample 克隆一次，切选中只改两张卡片外观（updateRankCard）——
 * 每次打开重建整窗 + 100 张卡片就是「打开就卡」的根因。
 *
 * 静态件的样式（信息三行 / 属性八行 / 军衔徽记 / 卡片样例）烘在
 * `RankUpgradeDialog.prefab` 里，编辑器所见即所得；本类只写文本与状态，不再 `createLabel`。
 */
export default class RankUpgradeDialog extends BaseDialog {
  /** 关闭只隐藏：整窗与卡片池留给下次重开复用；场景切图销毁后 openFrame 自动重建 */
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

  /** 打开弹窗（BaseDialog 管整窗复用：重复点即关，重开走 reopen 只填数据） */
  open() {
    this.openFrame(
      { name: layout.name, title: layout.title, size: layout.size },
      () => this.build(),
      () => this.reopen(),
    );
  }

  /** 首次建窗：挂 prefab + 建一次 100 张卡片 + 接按钮 */
  private build() {
    this.view = this.mountPrefab();
    const view = this.view;
    this.listView = view.scroll?.getComponent(ScrollView) ?? null;
    this.listContent = view.content;
    view.upgradeButton?.onTap(() => this.upgrade(), this);
    this.buildList();
    this.reopen();
  }

  /** 重开（缓存命中）：只重置选中阶并填数据，不重建任何节点 */
  private reopen() {
    const role = StorageManager.findOnlineRole();
    this.selectedLevel = Math.max(1, role?.rank ?? 1);
    this.updateCardStates();
    this.refreshDetail();
    this.scrollToSelected();
  }

  /**
   * prefab 路径：实例化本体并接管静态件引用
   *
   * 两类失败分开报（#1857 fail fast）：场景没绑 prefab vs prefab 内 @property 引用不全。
   */
  private mountPrefab(): RankUpgradeBody {
    const prefab = RankUpgradeBody.getPrefab();
    if (!prefab) {
      throw new Error("[rank-upgrade] RankUpgradeDialog.prefab not injected: Game.scene rankUpgradeDialogPrefab unbound (#1857 fail fast)");
    }
    const node = instantiate(prefab);
    const view = node.getComponent(RankUpgradeBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[rank-upgrade] RankUpgradeDialog.prefab incomplete: RankUpgradeBody @property 引用不全（检查 prefab 的静态槽位绑定，#1857 fail fast）");
    }
    this.body!.addChild(node);
    return view;
  }

  /** 点晋升：成功后局部刷新（不重建节点） */
  private async upgrade() {
    if (await StorageManager.upgradeRank()) {
      this.selectedLevel = Math.min(rankMaxLevel(), Math.max(1, StorageManager.findOnlineRole()?.rank ?? this.selectedLevel));
      this.updateCardStates();
      this.refreshDetail();
      this.scrollToSelected();
    }
  }

  /**
   * 建左侧 100 阶卡片列表（**只在首次 open 建一次**）
   * 卡片以 prefab 的 cardSample 为骨架克隆（编辑器里改样例样式即生效）；旧 prefab 没样例时回退工厂。
   */
  private buildList() {
    if (!this.listContent) return;
    // 卡片样式（含 176/150 宽）完全来自 prefab。旧代码在这里用 configs/growth.list.cardSize
    // 回写 UITransform，编辑器里改了宽度也会被运行时盖回去——这里只认 card_sample。
    const sample = this.view?.cardSampleNode;
    if (!sample || !isValid(sample)) {
      throw new Error("[rank-upgrade] RankUpgradeDialog.prefab incomplete: card_sample 未绑定（卡片样式只能来自 prefab）");
    }
    // 先克隆模板再清空：clearChildren 会销毁 card_sample 本身，之后再读引用就拿不到
    // prefab 里编辑器调好的卡片样式（宽度 / 配色 / 子节点几何）。
    const template = instantiate(sample);
    clearChildren(this.listContent);
    const currentLevel = StorageManager.findOnlineRole()?.rank ?? 0;
    this.listCards = rankLevels.map((config) => {
      const granted = config.level <= currentLevel;
      const selected = config.level === this.selectedLevel;
      const onClick = () => this.selectLevel(config.level);
      const card = this.cloneCard(template, config, granted, selected, onClick);
      this.listContent!.addChild(card);
      return card;
    });
    template.destroy();
  }

  /** 从 prefab 卡片样例克隆一张并按数据刷状态（只写业务数据，不碰 UI 几何 / 配色 / 字号） */
  private cloneCard(sample: Node, config: RankLevelConfig, granted: boolean, selected: boolean, onClick: () => void) {
    const card = instantiate(sample);
    card.name = `rank_card_${config.level}`;
    const cardView = card.getComponent(Card);
    if (!cardView) {
      throw new Error("[rank-upgrade] RankUpgradeDialog.prefab incomplete: card_sample 缺少 Card 组件");
    }
    cardView.applyData(config.level, config.label, granted ? getText("label_rank_active") : getText("label_rank_locked"), granted, selected);
    // 点击反馈与输入接线；视觉样式（含按钮反馈）由 prefab 组件决定。
    const button = card.addComponent(Button);
    button.transition = Button.Transition.SCALE;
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
    this.listView.scrollToOffset(new Vec2(0, -card.position.y - layout.list.size.height / 2));
  }

  /** 中/右两栏刷新：静态节点只写文本，不 clearChildren / createLabel */
  private refreshDetail() {
    const role = StorageManager.findOnlineRole();
    const config = getRankLevel(this.selectedLevel);
    const view = this.view;
    if (!role || !config || !view) return;
    // 中：徽记（大字 + 段名）
    view.setBadge(config.label.slice(-1), config.tier);
    // 中：信息三行
    const setText = (node: Node | null, value: string) => {
      const label = node?.getComponent(Label);
      if (label) label.string = value;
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
      if (name) name.string = spec.label;
      if (value) value.string = GameUiHelper.formatSoulAttributeValue(config.attributes[spec.key]);
    });
    // 按钮下提示行（文案含当前预览的军衔名）
    view.setShowline(getText("hint_rank_show", { label: config.label }));
    // 晋升按钮状态与消耗/余额
    const step = nextRankUpgrade(role.rank);
    view.upgradeButton?.setText(
      step.kind === "next" ? layout.upgradeButton.text : step.kind === "maxed" ? layout.upgradeButton.maxedText : layout.upgradeButton.lockedText,
    );
    const buttonNode = view.upgradeButton?.node;
    if (buttonNode) {
      const sprite = buttonNode.getComponent(Sprite);
      if (sprite) sprite.grayscale = step.kind !== "next";
    }
    const costValue = view.costValue;
    if (costValue) {
      costValue.string = step.kind === "next" ? getText("label_growth_cost_value", { value: step.config.bindGold }) : getText("label_growth_cost_none");
    }
    const balanceValue = view.balanceValue;
    if (balanceValue) balanceValue.string = `${role.bindGold}`;
  }
}
