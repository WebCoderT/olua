import { instantiate, isValid, Label, Node, Sprite } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import AnimationHelper from "../../helpers/AnimationHelper";
import StorageManager from "../../core/StorageManager";
import RoleUIManager from "../../core/RoleUIManager";
import { getTitleLevel, nextTitleUpgrade, titleUpgradeChain, titleAttributeLabels } from "../../../configs/game-config";
import type { TitleLevelConfig } from "../../../types/title";
import { titleUpgradeDialogLayout } from "../../../configs/growth";
import { getText } from "../../../configs/texts";
import { clearChildren } from "../../utils/node/NodeTree";
import { blockClickThrough } from "../../utils/input/UiHit";
import SoundManager from "../../core/SoundManager";
import Card from "../common/Card";
import TitleUpgradeBody from "./TitleUpgradeBody";
import BaseDialog from "./dialog-kit";

/** 弹窗布局（尺寸与各栏位置、配色统一见 configs/growth.titleUpgradeDialogLayout） */
const layout = titleUpgradeDialogLayout;

/** 打开时默认选中的档：当前已获得且在链上 → 它自己；否则链首 */
function defaultSelectedTitle(current: number): number {
  if (titleUpgradeChain.some((config) => config.id === current)) return current;
  return titleUpgradeChain[0]?.id ?? Math.max(1, current);
}

/**
 * 称号升级弹窗（左中右三栏，结构与战魂弹窗一致）
 *
 * 整窗复用（#2164，背包/商城同款）：外壳 + prefab 本体在首次 open 建一次，关闭只隐藏、重开只填数据。
 * 左侧卡片从 prefab 的 cardSample 克隆一次，切选中只改外观；中栏名牌动画播在 prefab 的固定节点上
 * （只换帧不重建）。静态件样式（信息三行 / 属性八行 / 名牌 Sprite 槽 / 卡片样例）烘在
 * `TitleUpgradeDialog.prefab` 里，编辑器所见即所得。
 */
export default class TitleUpgradeDialog extends BaseDialog {
  /** 关闭只隐藏：整窗与卡片池留给下次重开复用；场景切图销毁后 openFrame 自动重建 */
  protected retainDialogOnClose = true;

  /** 当前预览的称号（行 id；点击左侧卡片切换） */
  private selectedId = 1;
  /** 列表内容容器 */
  private listContent: Node | null = null;
  /** 当前名牌动画的配置签名（同档重开不重复装载） */
  private animationKey = "";
  /** 卡片引用（下标 = 链序；只建一次） */
  private listCards: Node[] = [];
  /** prefab 本体（静态件引用都挂在它身上） */
  private view: TitleUpgradeBody | null = null;

  /** 打开弹窗（BaseDialog 管整窗复用：重复点即关，重开走 reopen 只填数据） */
  open() {
    this.openFrame(
      { name: layout.name, title: layout.title, size: layout.size },
      () => this.build(),
      () => this.reopen(),
    );
  }

  /** 首次建窗：挂 prefab + 建一次卡片列表 + 接按钮 */
  private build() {
    this.view = this.mountPrefab();
    const view = this.view;
    this.listContent = view.content;
    view.upgradeButton?.onTap(() => this.upgrade(), this);
    this.buildList();
    this.reopen();
  }

  /** 重开（缓存命中）：只重置选中档并填数据，不重建任何节点 */
  private reopen() {
    const role = StorageManager.findOnlineRole();
    this.selectedId = defaultSelectedTitle(role?.title ?? 0);
    this.refresh();
  }

  /** prefab 路径：实例化本体并接管静态件引用 */
  private mountPrefab(): TitleUpgradeBody {
    const prefab = TitleUpgradeBody.getPrefab();
    if (!prefab) {
      throw new Error("[title-upgrade] TitleUpgradeDialog.prefab not injected: Game.scene titleUpgradeDialogPrefab unbound (#1857 fail fast)");
    }
    const node = instantiate(prefab);
    const view = node.getComponent(TitleUpgradeBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[title-upgrade] TitleUpgradeDialog.prefab incomplete: TitleUpgradeBody @property 引用不全（检查 prefab 的静态槽位绑定，#1857 fail fast）");
    }
    this.body!.addChild(node);
    return view;
  }

  /** 点升级：成功后更新头顶名牌 + 卡片与中右栏一起刷新（不重建节点） */
  private async upgrade() {
    if (await StorageManager.upgradeTitle()) {
      RoleUIManager.updateTitleShow();
      // 升级后 title 已写回：左侧当前档要从「未获得」翻成「已获得」（同战魂/军衔）。
      this.updateCardStates();
      this.refresh();
    }
  }

  /** 建左侧卡片列表（只在首次 open 建一次；以 prefab 的 cardSample 为骨架克隆） */
  private buildList() {
    if (!this.listContent) return;
    // 卡片样式（含你在 prefab 里调的 176 宽）完全来自 card_sample。旧代码把
    // configs/growth.titleUpgradeDialogLayout.list.cardSize（150×46）写回 UITransform，
    // 编辑器里怎么改都会被盖回去；这里不再读那份几何配置。
    const sample = this.view?.cardSampleNode;
    if (!sample || !isValid(sample)) {
      throw new Error("[title-upgrade] TitleUpgradeDialog.prefab incomplete: card_sample 未绑定（卡片样式只能来自 prefab）");
    }
    // 先克隆模板再清空：clearChildren 会销毁 card_sample 本身，之后再读引用就拿不到
    // prefab 里编辑器调好的卡片样式（宽度 / 配色 / 子节点几何）。
    const template = instantiate(sample);
    clearChildren(this.listContent);
    const role = StorageManager.findOnlineRole();
    const currentIndex = titleUpgradeChain.findIndex((item) => item.id === (role?.title ?? 0));
    const reached = (item: TitleLevelConfig) => currentIndex >= 0 ? titleUpgradeChain.indexOf(item) <= currentIndex : item.id <= (role?.title ?? 0);
    this.listCards = titleUpgradeChain.map((item, index) => {
      const activated = reached(item);
      const selected = item.id === this.selectedId;
      const onClick = () => this.selectTitle(item.id);
      const card = this.cloneCard(template, item, index + 1, activated, selected, onClick);
      this.listContent!.addChild(card);
      return card;
    });
    template.destroy();
  }

  /** 从 prefab 卡片样例克隆一张并按数据刷状态（只写业务数据，不碰 UI 几何 / 配色 / 字号） */
  private cloneCard(sample: Node, config: TitleLevelConfig, step: number, activated: boolean, selected: boolean, onClick: () => void) {
    const card = instantiate(sample);
    card.name = `title_card_${config.id}`;
    const cardView = card.getComponent(Card);
    if (!cardView) {
      throw new Error("[title-upgrade] TitleUpgradeDialog.prefab incomplete: card_sample 缺少 Card 组件");
    }
    cardView.applyData(step, config.label, activated ? getText("label_title_active") : getText("label_title_locked"), activated, selected);
    // 卡片 Button（含 SCALE 反馈）烘在 prefab 的 card_sample 实例里，TS 只接线。
    card.on(Node.EventType.TOUCH_END, onClick);
    SoundManager.bindClick(card);
    blockClickThrough(card);
    return card;
  }

  /** 只切卡片数据态；外观值仍取 prefab 的 Card @property，不在 TS 里写颜色 / 字号 / 尺寸。 */
  private paintCard(card: Node, activated: boolean, selected: boolean) {
    card.getComponent(Card)?.setState(activated, selected, activated ? getText("label_title_active") : getText("label_title_locked"));
  }

  /** 重刷全部卡片的已解锁/选中态（升级成功后调用；只切数据态，不建节点） */
  private updateCardStates() {
    const role = StorageManager.findOnlineRole();
    const currentIndex = titleUpgradeChain.findIndex((item) => item.id === (role?.title ?? 0));
    const reached = (index: number) => currentIndex >= 0 ? index <= currentIndex : (titleUpgradeChain[index]?.id ?? 0) <= (role?.title ?? 0);
    this.listCards.forEach((card, index) => {
      const item = titleUpgradeChain[index];
      if (isValid(card) && item) this.paintCard(card, reached(index), item.id === this.selectedId);
    });
  }

  /** 切换选中的称号：只刷两张卡片外观 + 中右两栏，不重建列表 */
  private selectTitle(id: number) {
    if (this.selectedId === id) return;
    const previousIndex = titleUpgradeChain.findIndex((item) => item.id === this.selectedId);
    const nextIndex = titleUpgradeChain.findIndex((item) => item.id === id);
    this.selectedId = id;
    const role = StorageManager.findOnlineRole();
    const currentIndex = titleUpgradeChain.findIndex((item) => item.id === (role?.title ?? 0));
    const reached = (index: number) => currentIndex >= 0 ? index <= currentIndex : (titleUpgradeChain[index]?.id ?? 0) <= (role?.title ?? 0);
    for (const index of [previousIndex, nextIndex]) {
      const card = this.listCards[index];
      const item = titleUpgradeChain[index];
      if (card && isValid(card) && item) this.paintCard(card, reached(index), item.id === this.selectedId);
    }
    this.refresh();
  }

  /** 整体刷新：名牌换帧（同档不重复）、信息/属性/按钮只写文本，不重建节点 */
  private refresh() {
    const role = StorageManager.findOnlineRole();
    const view = this.view;
    if (!role || !view) return;
    if (!titleUpgradeChain.some((item) => item.id === this.selectedId)) this.selectedId = defaultSelectedTitle(role.title);
    const config = getTitleLevel(this.selectedId);
    if (!config) return;

    // 中：名牌动画（播在 prefab 固定的 Sprite 节点上；同档跳过）
    const key = `${config.animation}|${config.animationFrameRate}`;
    if (key !== this.animationKey && view.animationNode && isValid(view.animationNode)) {
      this.animationKey = key;
      const node = view.animationNode;
      void AnimationHelper.loadLoopFrames(config.animation).then((frames) => {
        if (!isValid(node) || !frames.length) return;
        AnimationHelper.playLoopWithFrames("title_loop", node, frames, config.animationFrameRate);
      });
    }

    // 中：信息三行
    const setText = (node: Node | null, value: string) => {
      const label = node?.getComponent(Label);
      if (label) label.string = value;
    };
    setText(view.infoNameNode, config.label);
    setText(view.infoDescNode, config.description);
    const current = getTitleLevel(role.title);
    setText(view.infoCurrentNode, current ? getText("label_title_current", { label: current.label }) : getText("label_title_none"));

    // 右：属性八行只显示当前选中档自身的数值（prefab 里烘的是固定行，这里只写值）
    setText(view.attributeTitleNode, getText("label_growth_attributes"));
    view.attributeRows.forEach((row, index) => {
      const spec = titleAttributeLabels[index];
      if (!spec || !isValid(row)) return;
      const name = row.getChildByName("name")?.getComponent(Label);
      const value = row.getChildByName("value")?.getComponent(Label);
      if (name) name.string = spec.label;
      if (value) value.string = GameUiHelper.formatSoulAttributeValue(config.attributes[spec.key]);
    });

    // 按钮状态与消耗/余额
    const step = nextTitleUpgrade(role.title);
    view.setShowline(layout.showline.text);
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
