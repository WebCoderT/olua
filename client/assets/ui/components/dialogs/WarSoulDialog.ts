import { Button, instantiate, isValid, Label, Node, Sprite } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import AnimationHelper from "../../helpers/AnimationHelper";
import StorageManager from "../../core/StorageManager";
import RoleUIManager from "../../core/RoleUIManager";
import { getSoulLevel, nextSoulUpgrade, soulUpgradeChain, soulAttributeLabels } from "../../../configs/game-config";
import type { SoulLevelConfig } from "../../../types/soul";
import { warSoulDialogLayout } from "../../../configs/growth";
import { getText } from "../../../configs/texts";
import { clearChildren } from "../../utils/node/NodeTree";
import { blockClickThrough } from "../../utils/input/UiHit";
import SoundManager from "../../core/SoundManager";
import Card from "../common/Card";
import WarSoulBody from "./WarSoulBody";
import BaseDialog from "./dialog-kit";

/** 弹窗布局（尺寸与各栏位置、配色统一见 configs/growth.warSoulDialogLayout） */
const layout = warSoulDialogLayout;

/** 打开时默认选中的阶：当前已获得且在链上 → 它自己；否则链首 */
function defaultSelectedLevel(current: number): number {
  if (soulUpgradeChain.some((config) => config.level === current)) return current;
  return soulUpgradeChain[0]?.level ?? Math.max(1, current);
}

/**
 * 战魂弹窗（左中右三栏，结构与称号/军衔弹窗一致）
 *
 * 整窗复用（#2164，背包/商城同款）：外壳 + prefab 本体在首次 open 建一次，关闭只隐藏、重开只填数据。
 * 左侧卡片从 prefab 的 cardSample 克隆一次，切选中只改两张卡片外观；中栏战魂动画播在 prefab 的固定
 * Sprite 节点上（同档跳过重复加载，方图按槽位等比缩放避免溢出）；静态件样式（信息三行 / 属性八行 /
 * 卡片样例）烘在 `WarSoulDialog.prefab` 里，编辑器所见即所得。
 */
export default class WarSoulDialog extends BaseDialog {
  /** 关闭只隐藏：整窗与卡片池留给下次重开复用；场景切图销毁后 openFrame 自动重建 */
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
    this.selectedLevel = defaultSelectedLevel(role?.soulOfWar ?? 0);
    this.refresh();
  }

  /** prefab 路径：实例化本体并接管静态件引用（两类失败分开报，#1857 fail fast） */
  private mountPrefab(): WarSoulBody {
    const prefab = WarSoulBody.getPrefab();
    if (!prefab) {
      throw new Error("[war-soul] WarSoulDialog.prefab not injected: Game.scene warSoulDialogPrefab unbound (#1857 fail fast)");
    }
    const node = instantiate(prefab);
    const view = node.getComponent(WarSoulBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[war-soul] WarSoulDialog.prefab incomplete: WarSoulBody @property 引用不全（检查 prefab 的静态槽位绑定，#1857 fail fast）");
    }
    this.body!.addChild(node);
    return view;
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

  /** 建左侧卡片列表（只在首次 open 建一次；以 prefab 的 cardSample 为骨架克隆） */
  private buildList() {
    if (!this.listContent) return;
    // 卡片样式（宽度 / 配色 / 子节点几何）完全来自 card_sample，不再读
    // configs/growth.list.cardSize 回写 UITransform（编辑器里怎么改都会被盖回去）。
    const sample = this.view?.cardSampleNode;
    if (!sample || !isValid(sample)) {
      throw new Error("[war-soul] WarSoulDialog.prefab incomplete: card_sample 未绑定（卡片样式只能来自 prefab）");
    }
    // 先克隆模板再清空：clearChildren 会销毁 card_sample 本身，之后再读引用就拿不到
    // prefab 里编辑器调好的卡片样式。
    const template = instantiate(sample);
    clearChildren(this.listContent);
    const role = StorageManager.findOnlineRole();
    const currentIndex = soulUpgradeChain.findIndex((item) => item.level === role?.soulOfWar);
    const reached = (item: SoulLevelConfig) => currentIndex >= 0 ? soulUpgradeChain.indexOf(item) <= currentIndex : item.level <= (role?.soulOfWar ?? 0);
    this.listCards = soulUpgradeChain.map((item, index) => {
      const activated = reached(item);
      const selected = item.level === this.selectedLevel;
      const onClick = () => this.selectLevel(item.level);
      const card = this.cloneCard(template, item, index + 1, activated, selected, onClick);
      this.listContent!.addChild(card);
      return card;
    });
    template.destroy();
  }

  /** 从 prefab 卡片样例克隆一张并按数据刷状态（只写业务数据，不碰 UI 几何 / 配色 / 字号） */
  private cloneCard(sample: Node, config: SoulLevelConfig, step: number, activated: boolean, selected: boolean, onClick: () => void) {
    const card = instantiate(sample);
    card.name = `soul_card_${config.level}`;
    const cardView = card.getComponent(Card);
    if (!cardView) {
      throw new Error("[war-soul] WarSoulDialog.prefab incomplete: card_sample 缺少 Card 组件");
    }
    cardView.applyData(step, config.label, activated ? getText("label_soul_active") : getText("label_soul_locked"), activated, selected);
    const button = card.addComponent(Button);
    button.transition = Button.Transition.SCALE;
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

    // 中：战魂动画（播在 prefab 固定的 Sprite 节点上；同档跳过；方图按槽位等比缩放避免溢出中栏）
    const key = `${config.animation}|${config.animationFrameRate}`;
    if (key !== this.animationKey && view.animationNode && isValid(view.animationNode)) {
      this.animationKey = key;
      const node = view.animationNode;
      void AnimationHelper.loadLoopFrames(config.animation).then((frames) => {
        if (!isValid(node) || !frames.length) return;
        // 帧图集是整格方图：RAW 会按原始像素把节点撑到 800 见方，按 prefab 槽位等比缩放，
        // 否则立绘溢出中栏、压住左右两栏与底部信息（#1111）。这是动画播放的尺寸适配，不是 UI 定义。
        const raw = frames[0]?.originalSize ?? frames[0]?.rect?.size;
        if (raw && raw.width > 0 && raw.height > 0) {
          const scale = Math.min(layout.animation.size.width / raw.width, layout.animation.size.height / raw.height);
          node.setScale(scale, scale, 1);
        }
        AnimationHelper.playLoopWithFrames("soul_stand", node, frames, config.animationFrameRate);
      });
    }

    // 中：信息三行
    const setText = (node: Node | null, value: string) => {
      const label = node?.getComponent(Label);
      if (label) label.string = value;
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
      if (name) name.string = spec.label;
      if (value) value.string = GameUiHelper.formatSoulAttributeValue(config.attributes[spec.key]);
    });

    // 按钮状态与消耗/余额
    const step = nextSoulUpgrade(role.soulOfWar);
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
