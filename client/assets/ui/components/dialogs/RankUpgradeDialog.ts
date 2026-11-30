import { instantiate, isValid, Label, Layout, Node, ScrollView, Sprite, Vec2 } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import StorageManager from "../../core/StorageManager";
import UiHelper from "../../helpers/UiHelper";
import { getRankLevel, nextRankUpgrade, rankLevels, rankMaxLevel } from "../../../configs/game-config";
import { rankUpgradeDialogLayout } from "../../../configs/hudLayout";
import { buttonTone } from "../../../configs/layout/sizes";
import { getText } from "../../../configs/texts";
import { clearChildren } from "../../utils/node/NodeTree";
import RankUpgradeBody from "./RankUpgradeBody";

/** 弹窗布局（尺寸与各栏位置、配色统一见 configs/hudLayout.rankUpgradeDialogLayout） */
const layout = rankUpgradeDialogLayout;

/**
 * 军衔进阶弹窗（左中右三栏，结构与战魂/称号弹窗一致）
 * 左：100 阶军衔卡片的竖向滚动列表（按阶数从上到下，未授衔/已授衔/选中三种状态）
 * 中：军衔徽记（军衔没有帧动画，徽记文字牌就是它的外观）+ 衔名/描述/当前军衔
 * 右：该阶军衔属性（带下一阶增量）+ 绑定元宝余额 + 晋升按钮
 * 晋升消耗绑定元宝（价格曲线见 configs/rank），成功后整体刷新并同步头顶那行军衔红字
 * 入口在角色信息弹窗的「军衔」按钮（不走 NPC，见 RoleInfoDialog）
 *
 * 与战魂/称号弹窗的工程差异：阶数有 100 阶，**卡片列表只在打开时建一次**，
 * 点击切换选中只改两张卡片的外观（见 GameUiHelper.updateRankCard）——
 * 每次点击重建 100 张卡片会重演商城「打开就卡」那个坑（建节点才是卡顿根因）
 *
 * 静态件在 `ui/prefabs/dialogs/RankUpgradeDialog.prefab`（#1603 批 3c）；降级路径见 `mountPrefab`。
 */
export default class RankUpgradeDialog {
  /** 当前预览的军衔阶数（点击左侧卡片切换） */
  private selectedLevel = 1;
  /** 左侧列表的 ScrollView（滚动到选中阶用） */
  private listView: ScrollView | null = null;
  /** 列表内容容器（100 张卡片的父节点） */
  private listContent: Node | null = null;
  /** 卡片引用（下标 = 阶数 − 1；只建一次，切换选中原地改外观） */
  private listCards: Node[] = [];
  /** 弹窗内的可刷新部件 */
  private badgeSlot: Node | null = null;
  private infoSlot: Node | null = null;
  private attributeSlot: Node | null = null;
  private upgradeButton: Node | null = null;
  private costValue: Label | null = null;
  private bindGoldLabel: Label | null = null;
  private showlineLabel: Label | null = null;
  /** prefab 路径的本体组件（null = 手拼路径） */
  private view: RankUpgradeBody | null = null;

  /** 打开弹窗 */
  open() {
    const role = StorageManager.findOnlineRole();
    // 默认预览当前军衔（尚未授衔时预览 1 阶）
    this.selectedLevel = Math.max(1, role?.rank ?? 1);
    const dialog = GameUiHelper.createDialog(layout.name, layout.title, new Vec2(), layout.size, layout.eyebrow);
    this.view = this.mountPrefab(dialog);
    if (this.view) {
      // prefab 路径：静态件全部由 Body 引用承载（别再用 getChildByName，#1599）
      this.listView = this.view.scroll?.getComponent(ScrollView) ?? null;
      this.listContent = this.view.content;
      this.badgeSlot = this.view.stageSlot;
      this.infoSlot = this.view.infoSlot;
      this.attributeSlot = this.view.attributeSlot;
      this.upgradeButton = this.view.upgradeButton?.node ?? null;
      this.costValue = this.view.costValue;
      this.bindGoldLabel = this.view.balanceValue;
      this.showlineLabel = this.view.showlineText;
      this.view.setFootTexts(layout.footTexts.left, layout.footTexts.right);
      // 按钮自带鼠标通道拦穿透（ToneButton.onTap）
      this.view.upgradeButton?.onTap(() => this.upgrade(), this);
    } else {
      this.buildLegacy(dialog);
    }
    this.buildList(role?.rank ?? 0);
    LayerManager.addDialogToUILayer(dialog);
    this.refreshDetail();
    this.scrollToSelected();
  }

  /**
   * prefab 路径：实例化本体并接管静态件引用
   *
   * @returns 成功时返回 Body；未注入 / 引用不全返回 null（调用方退回手拼）
   */
  private mountPrefab(dialog: Node): RankUpgradeBody | null {
    const prefab = RankUpgradeBody.getPrefab();
    if (!prefab) {
      console.warn("RankUpgradeDialog: rankUpgradeDialogPrefab 未注入（Game.rankUpgradeDialogPrefab），退回代码手拼（#1603）");
      return null;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(RankUpgradeBody);
    if (!view || !view.isComplete()) {
      console.warn("RankUpgradeDialog: prefab @property 引用不全，退回代码手拼（#1603）");
      node.destroy();
      return null;
    }
    dialog.addChild(node);
    return view;
  }

  /**
   * 代码手拼路径（prefab 未注入时的兜底）：页脚 / 中栏容器 / 左列表 / 三个槽位 / 右栏消耗区 / 提示行 / 按钮
   *
   * 建完把各部件记进字段（refreshDetail 两条路径共用同一批字段）。
   */
  private buildLegacy(dialog: Node) {
    // 页脚（稿 17-growth 的 .panel-foot）
    dialog.addChild(
      GameUiHelper.createDialogFoot("rank_upgrade_foot", layout.size.width, layout.foot, layout.footTexts.left, layout.footTexts.right),
    );
    // 中栏容器（稿 .gcenter：边框 + 深底，垫在徽记与文字之下）
    dialog.addChild(GameUiHelper.createGrowthCenter("rank_center", layout.center));
    // 左：军衔阶数列表（可上下滑动，100 阶只建一次）
    const list = GameUiHelper.createScrollView(layout.list.name, layout.list.position, layout.list.size, layout.list.gap, 3);
    this.listView = list.getComponent(ScrollView);
    this.listContent = this.listView.content;
    dialog.addChild(list);
    // 中：军衔徽记与信息（槽位节点内容随选中阶重建）
    this.badgeSlot = UiHelper.createGroupNode("rank_badge_slot", layout.badge.position);
    dialog.addChild(this.badgeSlot);
    this.infoSlot = UiHelper.createGroupNode("rank_info_slot", new Vec2());
    dialog.addChild(this.infoSlot);
    // 右：属性面板 / 消耗与余额 / 提示行 / 晋升按钮
    this.attributeSlot = UiHelper.createGroupNode("rank_attribute_slot", layout.attribute.position);
    dialog.addChild(this.attributeSlot);
    dialog.addChild(GameUiHelper.createGrowthCostDivider("rank_cost_divider", layout.cost));
    dialog.addChild(GameUiHelper.createGrowthCostRow("rank_cost", getText("label_rank_cost"), getText("label_growth_cost_none"), layout.cost.costY, layout.cost));
    dialog.addChild(GameUiHelper.createGrowthCostRow("rank_balance", getText("label_growth_balance"), "", layout.cost.balanceY, layout.cost));
    this.costValue = dialog.getChildByName("rank_cost")?.getChildByName("rank_cost_value")?.getComponent(Label) ?? null;
    this.bindGoldLabel = dialog.getChildByName("rank_balance")?.getChildByName("rank_balance_value")?.getComponent(Label) ?? null;
    dialog.addChild(GameUiHelper.createGrowthShowline("rank_showline", "", layout.showline));
    this.showlineLabel = dialog.getChildByName("rank_showline")?.getChildByName("rank_showline_text")?.getComponent(Label) ?? null;
    this.upgradeButton = GameUiHelper.createToneButton(
      "rank_upgrade_button",
      layout.upgradeButton.text,
      layout.upgradeButton.position,
      layout.upgradeButton.size,
      layout.upgradeButton.fontSize,
      buttonTone.primary,
    );
    this.upgradeButton.on(Node.EventType.TOUCH_END, () => this.upgrade(), this);
    dialog.addChild(this.upgradeButton);
  }

  /**
   * 点晋升：成功后刷新并顺势把列表滚到刚晋上的那一阶
   *
   * 失败时 StorageManager 已弹出原因提示；军衔的红字外显随 updateUi 自动刷新
   * （见 StorageManager.upgradeRank），这里只处理弹窗自身。
   */
  private async upgrade() {
    if (await StorageManager.upgradeRank()) {
      this.selectedLevel = Math.min(rankMaxLevel(), Math.max(1, StorageManager.findOnlineRole()?.rank ?? this.selectedLevel));
      this.updateCardStates();
      this.refreshDetail();
      this.scrollToSelected();
    }
  }

  /**
   * 建左侧 100 阶卡片列表（**只在打开时建一次**）
   * 点击卡片只切选中：改两张卡片的外观 + 重刷中/右两栏，不重建列表
   */
  private buildList(currentLevel: number) {
    if (!this.listContent) return;
    clearChildren(this.listContent);
    if (rankLevels.length === 0) {
      this.listContent.addChild(
        GameUiHelper.createChainEmptyLabel("rank_chain_empty", layout.list.cardSize.width, layout.list.lockedColor, layout.list.cardFontSize),
      );
    }
    this.listCards = rankLevels.map((config) => {
      // 军衔按阶判定授衔（没有 upgrade_order，100 阶天然按阶）
      const card = GameUiHelper.createRankCard(config, config.level <= currentLevel, config.level === this.selectedLevel, () => this.selectLevel(config.level));
      this.listContent!.addChild(card);
      return card;
    });
  }

  /** 切换预览的军衔阶数（只刷两张卡片的选中外观与中/右两栏，不重建列表） */
  private selectLevel(level: number) {
    if (this.selectedLevel === level) return;
    const previous = this.selectedLevel;
    this.selectedLevel = level;
    const currentLevel = StorageManager.findOnlineRole()?.rank ?? 0;
    const repaint = (target: number) => {
      const card = this.listCards[target - 1];
      if (card && isValid(card)) GameUiHelper.updateRankCard(card, target <= currentLevel, target === this.selectedLevel);
    };
    repaint(previous);
    repaint(level);
    this.refreshDetail();
  }

  /** 重刷全部卡片的选中/授衔外观（晋升成功后调用；只改颜色与描边，不建节点） */
  private updateCardStates() {
    const currentLevel = StorageManager.findOnlineRole()?.rank ?? 0;
    this.listCards.forEach((card, index) => {
      if (isValid(card)) GameUiHelper.updateRankCard(card, index + 1 <= currentLevel, index + 1 === this.selectedLevel);
    });
  }

  /**
   * 把列表滚到选中那一阶（100 阶太长，否则打开时停在最顶上、看不到自己那一阶）
   * 偏移用「卡片自身在内容里的位置」量出来，不把卡片高度/间距再写一遍到代码里
   */
  private scrollToSelected() {
    const card = this.listCards[this.selectedLevel - 1];
    if (!this.listView || !this.listContent || !card || !isValid(card)) return;
    // 先强制排一次版：CONTAINER 模式下内容高度要排完才有值，否则滚动会被按旧尺寸夹在顶部
    this.listContent.getComponent(Layout)?.updateLayout(true);
    // 让选中那一阶停在滚动区中间（卡片 y 是纵向布局排出来的，量它到内容顶部的距离再减半屏高）
    this.listView.scrollToOffset(new Vec2(0, -card.position.y - layout.list.size.height / 2));
  }

  /** 改晋升按钮文案（prefab 路径走 ToneButton.setText；手拼路径改 `<按钮名>_label` 子节点） */
  private setUpgradeText(text: string) {
    if (this.view) {
      this.view.upgradeButton?.setText(text);
      return;
    }
    const label = this.upgradeButton?.getChildByName("rank_upgrade_button_label")?.getComponent(Label);
    if (label) label.string = text;
  }

  /** 中/右两栏整体刷新（切换选中、晋升成功后调用）：徽记 / 信息 / 属性 / 按钮 / 绑定元宝 */
  private refreshDetail() {
    const role = StorageManager.findOnlineRole();
    const config = getRankLevel(this.selectedLevel);
    if (!role || !config || !this.badgeSlot || !this.infoSlot || !this.attributeSlot) return;
    // 中：军衔徽记（文字牌，随选中阶更换）
    clearChildren(this.badgeSlot);
    this.badgeSlot.addChild(GameUiHelper.createRankBadge(config));
    // 中：信息（衔名 / 描述 / 当前军衔，位置、尺寸、字号与配色见 layout.info；坐标是大盘绝对坐标）
    clearChildren(this.infoSlot);
    const info = layout.info;
    this.infoSlot.addChild(UiHelper.createLabel("rank_name", config.label, info.name.color, info.name.fontSize, info.name.position, info.name.size));
    // 描述是长文本：换行 + 高度自适应（position.y 是文字块上边缘）
    this.infoSlot.addChild(
      UiHelper.createWrappedLabel("rank_desc", config.description, info.description.color, info.description.fontSize, info.description.lineHeight, info.description.position, info.description.width, undefined, info.description.height),
    );
    const current = getRankLevel(role.rank);
    this.infoSlot.addChild(
      UiHelper.createLabel("rank_current", current ? getText("label_rank_current", { level: role.rank, label: current.label }) : getText("label_rank_none"), info.current.color, info.current.fontSize, info.current.position, info.current.size),
    );
    // 右：所选阶属性 + 链上下一阶增量（军衔按阶，nextRankUpgrade 与「+1 阶」同义，走统一口径）
    clearChildren(this.attributeSlot);
    const nextStep = nextRankUpgrade(this.selectedLevel);
    this.attributeSlot.addChild(GameUiHelper.createRankAttributeList(config, nextStep.kind === "next" ? nextStep.config : null));
    // 按钮下提示行：稿 .showline 的文案带当前预览的军衔名，切换选中要跟着换
    if (this.showlineLabel) this.showlineLabel.string = getText("hint_rank_show", { label: config.label });
    // 晋升按钮与消耗/余额（按钮始终针对当前军衔在链上的下一阶；满衔置灰，文案随 maxedText 切换）
    const step = nextRankUpgrade(role.rank);
    this.setUpgradeText(
      step.kind === "next"
        ? layout.upgradeButton.text
        : step.kind === "maxed"
          ? layout.upgradeButton.maxedText
          : layout.upgradeButton.lockedText,
    );
    if (this.upgradeButton) {
      const sprite = this.upgradeButton.getComponent(Sprite);
      if (sprite) sprite.grayscale = step.kind !== "next";
    }
    // 消耗行：下一阶的价格（满衔 / 断链时没有下一阶，显示占位符）
    if (this.costValue) {
      this.costValue.string = step.kind === "next" ? getText("label_growth_cost_value", { value: step.config.bindGold }) : getText("label_growth_cost_none");
    }
    if (this.bindGoldLabel) this.bindGoldLabel.string = `${role.bindGold}`;
  }
}
