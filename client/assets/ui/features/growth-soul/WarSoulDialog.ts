import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Label, Node, Prefab } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import AnimationHelper from "../../helpers/AnimationHelper";
import StorageManager from "../../core/StorageManager";
import RoleUIManager from "../../core/RoleUIManager";
import { getSoulLevel, nextSoulUpgrade, soulUpgradeChain, soulAttributeLabels } from "../../../configs/game-config";
import type { SoulLevelConfig } from "../../../types/soul";
import { getText } from "../../../configs/texts";
import { blockClickThrough } from "../../utils/input/UiHit";
import SoundManager from "../../core/SoundManager";
import { fillCostSlots, missingCostLines } from "../../helpers/parts/cost-parts";
import Card from "../card/Card";
import WarSoulBody from "./WarSoulBody";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";

/** 打开时默认选中的阶：当前已获得且在链上 → 它自己；否则链首 */
function defaultSelectedLevel(current: number): number {
  if (soulUpgradeChain.some((config) => config.level === current)) return current;
  return soulUpgradeChain[0]?.level ?? Math.max(1, current);
}

/**
 * 战魂弹窗（左中右三栏，结构与称号/军衔弹窗一致）
 *
 * 整窗复用（#2164，背包/商城同款）：外壳 + prefab 本体在首次 open 建一次，关闭只隐藏、重开只填数据。
 * 左侧卡片用 Card.prefab 实例化一次，切选中只改两张卡片外观；中栏战魂动画播在 prefab 的固定
 * Sprite 节点上（同档跳过重复加载，方图按槽位等比缩放避免溢出）；静态件样式（信息三行 / 属性八行 /
 * 卡片样例）烘在 `WarSoulDialog.prefab` 里，编辑器所见即所得。
 * 升级材料区（#2379，与军衔/称号/转生同口径）：按选中阶 `costs` 逐项挂 `Slot.prefab` + `GoodSlot.prefab`；
 * 绑定元宝费用不进材料槽，只体现在右栏「升级消耗」行与缺口提示里。
 */
export default class WarSoulDialog extends BaseDialog {
  /** 关闭只隐藏：整窗与卡片池留给下次重开复用；场景切图销毁后 openStaticRoot 自动重建 */
  protected retainDialogOnClose = true;

  /** 当前预览的战魂等级（点击左侧卡片切换） */
  private selectedLevel = 1;
  /** 列表内容容器 */
  private listContent: Node | null = null;
  /** 当前战魂动画的配置签名（同档重开不重复装载） */
  private animationKey = "";
  /** 卡片引用（下标 = 链序；只建一次） */
  private listCards: Node[] = [];
  /** prefab 本体（静态件引用都挂在它身上） */
  private view: WarSoulBody | null = null;
  /** 材料槽已按哪份 costs 建好（清单不变就不重建，避免每次刷新重建槽位时停帧动画闪图） */
  private costSignature = "";
  /** 角色数据变更订阅（打开中实时刷新：升级回执 / roleUpdate 帧 / 后台改档都经 updateRoleData 汇合） */
  private unobserveRole: (() => void) | null = null;
  /** 上次刷卡片持有态时的战魂等级（没变就不重涂全部卡片） */
  private knownSoul = -1;

  /** 打开弹窗（BaseDialog 管整窗复用：重复点即关，重开走 reopen 只填数据） */
  open() {
    this.openStaticRoot(() => this.build(), () => this.reopen());
  }

  protected onOpen(): void {
    // 打开期间实时跟角色数据：升级回执落地 / roleUpdate 帧 / 后台改档都会走到
    // RoleUIManager.updateRoleData —— 挂上去，条件面板与升级按钮不用等关掉重开才变
    this.unsubscribeRole();
    this.unobserveRole = RoleUIManager.onRoleDataChange(() => {
      if (!this.dialog || !isValid(this.dialog)) {
        this.unsubscribeRole();
        return;
      }
      const role = StorageManager.findOnlineRole();
      if (!role || !this.view || !isValid(this.view.node)) return;
      if (role.soulOfWar !== this.knownSoul) this.updateCardStates();
      this.refresh();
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
    this.knownSoul = -1;
  }

  /** 首次建窗：挂 prefab + 建一次卡片列表 + 接按钮；返回本体根作为弹窗根 */
  private build(): Node {
    const node = this.mountPrefab();
    const view = this.view!;
    this.listContent = view.content;
    view.upgradeButton?.onTap(() => this.upgrade(), this);
    this.buildList();
    this.reopen();
    return node;
  }

  /** 重开（缓存命中）：只重置选中档并填数据，不重建任何节点 */
  private reopen() {
    const role = StorageManager.findOnlineRole();
    this.selectedLevel = defaultSelectedLevel(role?.soulOfWar ?? 0);
    this.refresh();
  }

  /** prefab 路径：实例化本体并接管静态件引用，根即整窗并绑关闭键（两类失败分开报，#1857 fail fast） */
  private mountPrefab(): Node {
    const prefab = WarSoulBody.getPrefab();
    if (!prefab) {
      throw new Error("[war-soul] WarSoulDialog.prefab not injected: Game.scene warSoulDialogPrefab unbound (#1857 fail fast)");
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(WarSoulBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[war-soul] WarSoulDialog.prefab incomplete: WarSoulBody @property 引用不全（检查 prefab 的静态槽位绑定，#1857 fail fast）");
    }
    const closeButton = view.closeButton;
    if (!closeButton) {
      node.destroy();
      throw new Error("[war-soul] WarSoulDialog.prefab 缺 closeButtonNode（fail fast）");
    }
    bindRootCloseButton(closeButton, node);
    this.view = view;
    return node;
  }

  /** 点升级：成功后更新头顶战魂外显 + 卡片与中右栏一起刷新（不重建节点） */
  private async upgrade() {
    if (await StorageManager.upgradeSoul()) {
      RoleUIManager.updateSoulShow();
      // 升级后 soulOfWar 已写回：左侧当前档要从「未获得」翻成「已获得」。
      // 漏掉这一步时只有重新点一次卡片（selectLevel）才会回显，表现就是「升级成功没反应」。
      this.updateCardStates();
      this.refresh();
    }
  }

  /** 建左侧卡片列表（只在首次 open 建一次；卡片实例来自 Card.prefab） */
  private buildList() {
    const content = this.listContent;
    if (!content) return;
    const prefab = Card.getPrefab();
    if (!prefab) {
      throw new Error("[war-soul] Card.prefab 未注入：Game.scene cardPrefab 未绑定（fail fast）");
    }
    for (const child of content.children.slice()) {
      child.removeFromParent();
      child.destroy();
    }
    const role = StorageManager.findOnlineRole();
    const currentIndex = soulUpgradeChain.findIndex((item) => item.level === role?.soulOfWar);
    const reached = (item: SoulLevelConfig) => currentIndex >= 0 ? soulUpgradeChain.indexOf(item) <= currentIndex : item.level <= (role?.soulOfWar ?? 0);
    this.listCards = soulUpgradeChain.map((item, index) => {
      const card = this.cloneCard(prefab, item, index + 1, reached(item), item.level === this.selectedLevel, () => this.selectLevel(item.level));
      content.addChild(card);
      return card;
    });
  }

  /** 从 Card.prefab 实例化一张并按数据刷状态（只写业务数据，不碰 UI 几何 / 配色 / 字号） */
  private cloneCard(prefab: Prefab, config: SoulLevelConfig, step: number, activated: boolean, selected: boolean, onClick: () => void) {
    const card = mountPrefab(prefab);
    card.name = `soul_card_${config.level}`;
    const cardView = card.getComponent(Card);
    if (!cardView) {
      throw new Error("[war-soul] Card.prefab 缺 Card 组件（fail fast）");
    }
    cardView.applyData(step, config.label, activated ? getText("label_soul_active") : getText("label_soul_locked"), activated, selected);
    card.on(Node.EventType.TOUCH_END, onClick);
    SoundManager.bindClick(card);
    blockClickThrough(card);
    return card;
  }

  /** 只切卡片数据态；外观值仍取 prefab 的 Card @property，不在 TS 里写颜色 / 字号 / 尺寸。 */
  private paintCard(card: Node, activated: boolean, selected: boolean) {
    card.getComponent(Card)?.setState(activated, selected, activated ? getText("label_soul_active") : getText("label_soul_locked"));
  }

  /** 重刷全部卡片的已获得/选中态（升级成功后调用；只切数据态，不建节点） */
  private updateCardStates() {
    const role = StorageManager.findOnlineRole();
    const currentIndex = soulUpgradeChain.findIndex((item) => item.level === role?.soulOfWar);
    const reached = (index: number) => currentIndex >= 0 ? index <= currentIndex : (soulUpgradeChain[index]?.level ?? 0) <= (role?.soulOfWar ?? 0);
    this.listCards.forEach((card, index) => {
      const item = soulUpgradeChain[index];
      if (isValid(card) && item) this.paintCard(card, reached(index), item.level === this.selectedLevel);
    });
  }

  /** 切换选中的战魂阶：只刷两张卡片外观 + 中右两栏，不重建列表 */
  private selectLevel(level: number) {
    if (this.selectedLevel === level) return;
    const previousIndex = soulUpgradeChain.findIndex((item) => item.level === this.selectedLevel);
    const nextIndex = soulUpgradeChain.findIndex((item) => item.level === level);
    this.selectedLevel = level;
    const role = StorageManager.findOnlineRole();
    const currentIndex = soulUpgradeChain.findIndex((item) => item.level === role?.soulOfWar);
    const reached = (index: number) => currentIndex >= 0 ? index <= currentIndex : (soulUpgradeChain[index]?.level ?? 0) <= (role?.soulOfWar ?? 0);
    for (const index of [previousIndex, nextIndex]) {
      const card = this.listCards[index];
      const item = soulUpgradeChain[index];
      if (card && isValid(card) && item) this.paintCard(card, reached(index), item.level === this.selectedLevel);
    }
    this.refresh();
  }

  /**
   * 按选中阶的「所需道具」重建横向槽位（填充口径见 helpers/parts/cost-parts.fillCostSlots）
   *
   * 只摆后台物品配置里挑的道具；清单不变就不重建，避免每次刷新槽位时停帧动画闪图。
   */
  private refreshConditionSlots(costs: SoulLevelConfig["costs"]) {
    const view = this.view;
    const container = view?.conditionItemsNode;
    if (!view || !container) {
      throw new Error("[war-soul] WarSoulDialog.prefab 引用不全：condition_items 未绑定");
    }
    const signature = JSON.stringify(costs);
    if (signature === this.costSignature) return;
    this.costSignature = signature;
    fillCostSlots(container, costs, "soul_cost_slot");
  }

  /** 整体刷新：动画换档（同档不重复）、信息/属性/按钮只写文本，不重建节点 */
  private refresh() {
    const role = StorageManager.findOnlineRole();
    const view = this.view;
    if (!role || !view) return;
    if (!soulUpgradeChain.some((item) => item.level === this.selectedLevel)) {
      this.selectedLevel = defaultSelectedLevel(role.soulOfWar);
    }
    const config = getSoulLevel(this.selectedLevel);
    if (!config) return;
    this.knownSoul = role.soulOfWar;

    // 中：战魂动画（播在 prefab 固定的 Sprite 节点上；同档跳过；按图集原尺寸显示，不做缩放）
    const key = `${config.animation}|${config.animationFrameRate}`;
    if (key !== this.animationKey && view.animationNode && isValid(view.animationNode)) {
      this.animationKey = key;
      const node = view.animationNode;
      void AnimationHelper.loadLoopFrames(config.animation).then((frames) => {
        if (!isValid(node) || !frames.length) return;
        AnimationHelper.playLoopWithFrames("soul_stand", node, frames, config.animationFrameRate);
      });
    }

    // 中：信息三行（值没变就不写 Label，roleUpdate 帧高频回调时不触发无谓重排）
    const setText = (node: Node | null, value: string) => {
      const label = node?.getComponent(Label);
      if (label && label.string !== value) label.string = value;
    };
    setText(view.infoNameNode, config.label);
    setText(view.infoDescNode, config.description);
    const current = getSoulLevel(role.soulOfWar);
    setText(view.infoCurrentNode, current ? getText("label_soul_current", { level: role.soulOfWar, label: current.label }) : getText("label_soul_none"));

    // 右：属性八行只显示当前选中档自身的数值（prefab 里烘的是固定行，这里只写值）
    setText(view.attributeTitleNode, getText("label_growth_attributes"));
    view.attributeRows.forEach((row, index) => {
      const spec = soulAttributeLabels[index];
      if (!spec || !isValid(row)) return;
      const name = row.getChildByName("name")?.getComponent(Label);
      const value = row.getChildByName("value")?.getComponent(Label);
      if (name && name.string !== spec.label) name.string = spec.label;
      const text = GameUiHelper.formatSoulAttributeValue(config.attributes[spec.key]);
      if (value && value.string !== text) value.string = text;
    });

    // 右栏两行（口径同军衔）：升级条件 = 前一阶战魂名（链首无前档）；
    // 绑定元宝 = 这一阶要花的元宝数（余额够不够由材料区的缺口行说明）
    const chainIndex = soulUpgradeChain.indexOf(config);
    const previous = chainIndex > 0 ? soulUpgradeChain[chainIndex - 1] : null;
    setText(view.costValueNode, previous ? previous.label : getText("label_growth_cost_none"));
    const balanceText = `${Math.max(0, Math.floor(config.bindGold) || 0)}`;
    if (view.balanceValue && view.balanceValue.string !== balanceText) view.balanceValue.string = balanceText;

    // 升级材料区：按选中阶的 costs 摆槽（清单没变不重建）
    const costs = config.costs ?? [];
    this.refreshConditionSlots(costs);

    // 缺口提示与按钮只对「玩家的下一阶」生效 —— 翻看已获得 / 未来阶只做预览（同军衔/转生弹窗口径）
    const step = nextSoulUpgrade(role.soulOfWar);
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
}
