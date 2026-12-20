import { mountPrefab, clearIcon } from "../../helpers/parts/dialog-primitives";
import { Animation, Label, Node, isValid } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import AnimationHelper from "../../helpers/AnimationHelper";
import StorageManager from "../../core/StorageManager";
import RoleUIManager from "../../core/RoleUIManager";
import SoundManager from "../../core/SoundManager";

import { blockClickThrough } from "../../utils/input/UiHit";
import BaseDialog from "./dialog-kit";
import TabStrip from "./TabStrip";
import TabItem from "./TabItem";
import GrowthWardrobeBody from "./GrowthWardrobeBody";
import TitleWardrobeBody from "./TitleWardrobeBody";
import SoulWardrobeBody from "./SoulWardrobeBody";
import Card from "../common/Card";

import { getText } from "../../../configs/texts";
import type { Role } from "../../../entities/Role";
import type { SoulLevelConfig } from "../../../types/soul";
import type { TitleLevelConfig } from "../../../types/title";

/** 总览列表里的档位配置（称号 / 元神：label / description / attributes 同形） */
type WardrobeLevelConfig = TitleLevelConfig | SoulLevelConfig;

/**
 * 两个总览弹窗的差异点（称号总览 / 元神总览共用同一份引擎）
 *
 * 引擎只认这张表：链、配置读取、属性键、动画换帧、三个槽位的取值。
 * kind 同时是 StorageManager.wearGrowth 的参数与属性兜底键前缀。
 */
export interface GrowthWardrobeConfig {
  kind: "title" | "soul";
  layout: typeof import("../../../configs/growth").titleWardrobeLayout;
  chain: readonly WardrobeLevelConfig[];
  catalog?: readonly WardrobeLevelConfig[];
  ownedOf?: (role: Role, item: WardrobeLevelConfig) => boolean;
  keyOf: (item: WardrobeLevelConfig) => number;
  getLevel(key: number): WardrobeLevelConfig | null;
  attributeLabels: ReadonlyArray<{ key: string; label: string }>;
  /** 中栏展示物换帧（prefab 的空槽上播，不新建节点；同档跳过由引擎判） */
  playAnimation(node: Node, config: WardrobeLevelConfig, key: string): string;
  progressOf(role: Role): number;
  wornOf(role: Role): number;
  effectiveOf(role: Role): number;
  bodyKind: "title" | "soul";
}

/** 动画槽上的装载令牌：异步帧回来时若令牌已换，旧帧必须丢弃（快速切档不能倒灌） */
const ANIMATION_KEY = "__growthWardrobeAnimationKey";

function readAnimationKey(node: Node): string {
  return (node as unknown as Record<string, string | undefined>)[ANIMATION_KEY] ?? "";
}

function writeAnimationKey(node: Node, key: string) {
  (node as unknown as Record<string, string>)[ANIMATION_KEY] = key;
}

/**
 * 在 prefab 的固定动画槽上换帧（不新建节点、不写几何定义）
 *
 * 素材与槽位的适配方式烘在 prefab 的 `Sprite._sizeMode`（称号 CUSTOM 原尺寸、战魂 SCALE_TO_FIT）；
 * TS 只换帧，不写 scale / size / position。切档先清尾帧并改令牌，异步回来只对最新令牌落帧。
 */
export function playWardrobeAnimation(
  node: Node,
  currentKey: string,
  source: string,
  frameRate: number,
  clipName: string,
): string {
  if (!isValid(node)) return currentKey;
  const nextKey = `${source}|${frameRate}`;
  if (nextKey === currentKey) return currentKey;
  clearWardrobeAnimation(node);
  writeAnimationKey(node, nextKey);
  void AnimationHelper.loadLoopFrames(source).then((frames) => {
    if (!isValid(node) || readAnimationKey(node) !== nextKey || !frames.length) return;
    AnimationHelper.playLoopWithFrames(clipName, node, frames, frameRate);
  });
  return nextKey;
}

/** 选中「不佩戴」空卡：停掉循环帧并清掉尾帧，槽位留在 prefab 原位 */
export function clearWardrobeAnimation(node: Node) {
  writeAnimationKey(node, "");
  const animation = node.getComponent(Animation);
  if (animation) animation.stop();
  clearIcon(node);
}

/**
 * 成长线总览弹窗引擎（#2178 按称号升级弹窗做法改造）
 *
 * 整窗复用（BaseDialog + retainDialogOnClose）：外壳 + prefab 本体首次 open 建一次，
 * 关闭隐藏、重开只填数据。左侧卡片从 prefab 的 cardSample 克隆一次，切页签只切 active，
 * 切选中只改卡片数据态；中栏动画播在 prefab 固定 Sprite 槽上（同档跳过）；
 * 中栏信息三行 / 右栏属性八行烘在 prefab，运行时只写文本。
 *
 * 两窗因中栏几何不同（名牌 300×110 / 立绘 300×224、信息行位置不同）各自一份 prefab
 * （#2178），通过 config.bodyKind 选 Body / prefab，缺注入与引用不全分开报错。
 *
 * #2178 起属性列与升级弹窗统一：**只显示选中档自身数值**，不再画差值列。
 */
export class GrowthWardrobeDialog extends BaseDialog {
  protected retainDialogOnClose = true;

  private selected = 0;
  private tab: "all" | "owned" = "all";
  /** 卡片池（下标 = catalog 序，首枚 = 「不佩戴」空卡；只建一次） */
  private listCards: Array<{ node: Node; item: WardrobeLevelConfig | null; index: number; cardView: Card }> = [];
  /** 当前动画键（同档重开不重复装载） */
  private animationKey = "";
  private tabStrip: TabStrip | null = null;
  private tabItems: Map<"all" | "owned", TabItem> | null = null;
  private view: GrowthWardrobeBody | null = null;

  constructor(private readonly config: GrowthWardrobeConfig) {
    super();
  }

  open() {
    this.openFrame(
      { name: this.config.layout.name, title: this.config.layout.title, size: this.config.layout.size },
      () => this.build(),
      () => this.reopen(),
    );
  }

  protected reset() {
    this.listCards = [];
    this.view = null;
    this.tabStrip = null;
    this.tabItems = null;
    this.animationKey = "";
    this.selected = 0;
    this.tab = "all";
  }

  /** 首次建窗：挂 prefab + 建一次卡片池 + 按钮/页签接线 */
  private build() {
    this.view = this.mountPrefab();
    const view = this.view;
    const role = StorageManager.findOnlineRole();
    this.selected = role ? this.defaultSelected(role) : 0;
    const catalog = this.config.catalog ?? this.config.chain;
    const ownedCount = role ? catalog.filter((item) => this.isOwned(role, item)).length : 0;
    const tabTexts = [
      getText("label_wardrobe_tab_all", { count: `${catalog.length}` }),
      getText("label_wardrobe_tab_owned", { count: `${ownedCount}` }),
    ];
    // 页签条（TabsAnchor 实例，文案 / 选中 / 回调一次交全）
    const tabBar = view.tabBar;
    if (tabBar) {
      tabBar.setup({
        keys: ["all", "owned"],
        texts: tabTexts,
        active: this.tab,
        namePrefix: this.config.layout.list.name,
        onSelect: (tab) => this.selectTab(tab),
      });
      const all = tabBar.itemAt(0);
      const owned = tabBar.itemAt(1);
      if (all && owned) this.tabItems = new Map([["all", all], ["owned", owned]]);
    }
    // 双按钮（ToneButton.onTap 自带鼠标通道拦截）
    view.wearButton?.onTap(() => void this.wear("worn"), this);
    view.effectiveButton?.onTap(() => void this.wear("effective"), this);
    this.buildCardPool();
    this.refresh();
  }

  /** 重开（缓存命中）：只重置选中档并填数据，不重建任何节点 */
  private reopen() {
    const role = StorageManager.findOnlineRole();
    this.selected = role ? this.defaultSelected(role) : 0;
    this.refresh();
  }

  /** 挂 prefab：按 config.bodyKind 取对应 Body / prefab，两类失败分开报 */
  private mountPrefab(): GrowthWardrobeBody {
    const isTitle = this.config.bodyKind === "title";
    const prefab = isTitle ? TitleWardrobeBody.getPrefab() : SoulWardrobeBody.getPrefab();
    const kindName = isTitle ? "title-wardrobe" : "soul-wardrobe";
    if (!prefab) {
      throw new Error(`[${kindName}] prefab 未注入：Game.scene 的 ${isTitle ? "titleWardrobeDialogPrefab" : "soulWardrobeDialogPrefab"} 未绑定（fail fast）`);
    }
    const node = mountPrefab(prefab);
    const view = isTitle ? node.getComponent(TitleWardrobeBody) : node.getComponent(SoulWardrobeBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error(`[${kindName}] prefab 引用不全：Body @property 静态槽位未绑齐（fail fast）`);
    }
    this.body!.addChild(node);
    return view;
  }

  /** 卡片池：以 prefab 的 cardSample 为骨架克隆一次；空卡 + 全 catalog 各一张 */
  private buildCardPool() {
    const view = this.view;
    if (!view) return;
    const sample = view.cardSampleNode;
    if (!sample || !isValid(sample)) {
      throw new Error(`[${this.config.kind}-wardrobe] prefab 引用不全：card_sample 未绑定`);
    }
    const template = mountPrefab(sample);
    const content = view.content;
    if (!content) return;
    // 先克隆模板再清空：clearChildren 会销毁 card_sample 本身
    const cards: Node[] = [];
    const catalog = this.config.catalog ?? this.config.chain;
    for (let i = 0; i <= catalog.length; i++) cards.push(mountPrefab(template));
    template.destroy();
    // 清空后挂池（整列建一次；切页签只切 active）
    for (const child of content.children.slice()) {
      child.removeFromParent();
      child.destroy();
    }
    this.listCards = cards.map((node, i) => {
      const item = i === 0 ? null : catalog[i - 1];
      const cardView = node.getComponent(Card);
      if (!cardView) throw new Error(`[${this.config.kind}-wardrobe] prefab 引用不全：card_sample 缺少 Card 组件`);
      node.name = item ? `${this.config.layout.list.name}_${this.config.keyOf(item)}` : `${this.config.layout.list.name}_none`;
      const key = item ? this.config.keyOf(item) : 0;
      node.on(Node.EventType.TOUCH_END, () => this.select(key), this);
      SoundManager.bindClick(node);
      blockClickThrough(node);
      content.addChild(node);
      return { node, item, index: i, cardView };
    });
  }

  /** 重画页签选中态 */
  private paintTabs() {
    if (this.tabStrip) {
      this.tabStrip.paint(this.tab);
      return;
    }
    if (this.tabItems) {
      this.tabItems.get("all")?.setActive(this.tab === "all");
      this.tabItems.get("owned")?.setActive(this.tab === "owned");
    }
  }

  /** 切页签：只重画页签与列表可见性（中右两栏不动） */
  private selectTab(tab: "all" | "owned") {
    if (this.tab === tab) return;
    this.tab = tab;
    this.paintTabs();
    this.applyListVisibility();
  }

  /** 按当前页签切卡片 active（不销毁、不重建） */
  private applyListVisibility() {
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    for (const card of this.listCards) {
      if (!isValid(card.node)) continue;
      card.node.active = card.item === null ? true : this.tab === "all" || this.isOwned(role, card.item);
    }
  }

  /** 选中某档：只切两张卡片数据态 + 中右两栏文本，不重建列表 */
  private select(key: number) {
    if (this.selected === key) return;
    this.selected = key;
    this.refresh();
  }

  /** 佩戴 / 生效（服务端权威） */
  private async wear(slot: "worn" | "effective") {
    const level = this.selected;
    if (level === 0 && slot === "effective") return;
    const role = StorageManager.findOnlineRole();
    const item = level > 0 ? this.config.getLevel(level) : null;
    if (level > 0 && (!role || !item || !this.isOwned(role, item))) return;
    if (await StorageManager.wearGrowth(this.config.kind, slot, level)) {
      if (slot === "worn") {
        if (this.config.kind === "title") RoleUIManager.updateTitleShow();
        else RoleUIManager.updateSoulShow();
      }
      this.refresh();
    }
  }

  private defaultSelected(role: Role): number {
    const onChain = (key: number) => key > 0 && this.config.chain.some((item) => this.config.keyOf(item) === key);
    const worn = this.config.wornOf(role);
    if (onChain(worn)) return worn;
    const effective = this.config.effectiveOf(role);
    if (onChain(effective)) return effective;
    const progress = this.config.progressOf(role);
    if (onChain(progress)) return progress;
    return 0;
  }

  /** 整体刷新：卡片状态 / 动画换帧 / 信息 / 属性 / 按钮只填数据，不建节点 */
  private refresh() {
    const role = StorageManager.findOnlineRole();
    const view = this.view;
    if (!role || !view) return;
    const config = this.selected > 0 ? this.config.getLevel(this.selected) : null;
    const progress = this.config.progressOf(role);
    const currentIndex = this.config.chain.findIndex((item) => this.config.keyOf(item) === progress);
    const owned = (item: WardrobeLevelConfig) =>
      this.config.ownedOf ? this.config.ownedOf(role, item) : currentIndex >= 0 ? this.config.chain.indexOf(item) <= currentIndex : this.config.keyOf(item) <= progress;
    const worn = this.config.wornOf(role);
    const effective = this.config.effectiveOf(role);

    // 左卡片：逐张刷数据态（不重建）
    for (const card of this.listCards) {
      if (!isValid(card.node)) continue;
      const key = card.item ? this.config.keyOf(card.item) : 0;
      const isOwned = card.item ? owned(card.item) : true;
      const stateText = !card.item
        ? getText("label_wardrobe_state_none")
        : key === worn
          ? getText("label_wardrobe_state_worn")
          : key === effective
            ? getText("label_wardrobe_state_effective")
            : isOwned
              ? getText("label_wardrobe_state_owned")
              : getText("label_wardrobe_state_locked");
      const label = card.item ? card.item.label : this.config.layout.noneCard.label;
      card.cardView.applyData(card.item ? card.index : 0, label, stateText, isOwned, key === this.selected);
    }
    this.applyListVisibility();

    // 中：动画换帧（prefab 的固定 Sprite 槽；同档跳过，空卡清尾帧）
    const animationNode = view.animationNode;
    if (animationNode && isValid(animationNode)) {
      if (config) {
        this.animationKey = this.config.playAnimation(animationNode, config, this.animationKey);
      } else if (this.animationKey) {
        clearWardrobeAnimation(animationNode);
        this.animationKey = "";
      }
    }

    // 中：信息三行（prefab 里烘的 TextLabel，只写文本）
    const setText = (node: Node | null, value: string) => {
      const label = node?.getComponent(Label);
      if (label) label.string = value;
    };
    setText(view.infoNameNode, config?.label ?? "");
    setText(view.infoDescNode, config?.description ?? "");
    setText(view.infoCurrentNode, this.sourceText(role));

    // 右：属性只显示选中档自身数值（prefab 里烘固定行，只写值）
    setText(view.attributeTitleNode, getText("label_growth_attributes"));
    view.attributeRows.forEach((row, index) => {
      const spec = this.config.attributeLabels[index];
      if (!spec || !isValid(row)) return;
      const name = row.getChildByName("name")?.getComponent(Label);
      const value = row.getChildByName("value")?.getComponent(Label);
      if (name) name.string = spec.label;
      if (value) value.string = config ? GameUiHelper.formatSoulAttributeValue(config.attributes[spec.key] as number | [number, number]) : "-";
    });

    // 双按钮状态（文案随状态换；置灰走组件 setInteractable，不改 UI 样式）
    const selectedOwned = this.selected === 0 || (!!config && this.isOwned(role, config));
    // 双按钮三态烘在 prefab：这里只按状态切 active（文案全来自 prefab），置灰走组件数据接口
    if (view.wearButton) view.wearButton.setInteractable(selectedOwned);
    if (view.effectiveButton) view.effectiveButton.setInteractable(selectedOwned);
    GameUiHelper.activateGrowthButtonState(
      { normal: view.wearButtonNode, worn: view.wearButtonWornNode, hide: view.wearButtonHideNode },
      this.selected === 0 ? "hide" : this.selected === worn ? "worn" : "normal",
      this.config.kind + "-wardrobe-wear",
    );
    GameUiHelper.activateGrowthButtonState(
      { normal: view.effectiveButtonNode, on: view.effectiveButtonOnNode },
      this.selected > 0 && this.selected === effective ? "on" : "normal",
      this.config.kind + "-wardrobe-effective",
    );
  }

  /** 中栏来源行文案（沿用原判据） */
  private sourceText(role: Role): string {
    const key = this.config.kind === "title" ? "label_wardrobe_source_title" : "label_wardrobe_source_soul";
    if (this.selected === 0) return getText("label_wardrobe_source_none");
    const index = this.config.chain.findIndex((item) => this.config.keyOf(item) === this.selected);
    if (index < 0) return getText("label_wardrobe_source_locked");
    const worn = this.config.wornOf(role);
    const effective = this.config.effectiveOf(role);
    const state =
      this.selected === worn && this.selected === effective
        ? getText("label_wardrobe_state_both")
        : this.selected === worn
          ? getText("label_wardrobe_state_worn")
          : this.selected === effective
            ? getText("label_wardrobe_state_effective")
            : this.chainOwned(role, this.selected)
              ? getText("label_wardrobe_state_owned")
              : getText("label_wardrobe_state_locked");
    return getText(key, { index: `${index + 1}`, state });
  }

  private chainOwned(role: Role, key: number): boolean {
    const progress = this.config.progressOf(role);
    const currentIndex = this.config.chain.findIndex((item) => this.config.keyOf(item) === progress);
    const index = this.config.chain.findIndex((item) => this.config.keyOf(item) === key);
    if (index < 0) return false;
    return currentIndex >= 0 ? index <= currentIndex : key <= progress;
  }

  private isOwned(role: Role, item: WardrobeLevelConfig): boolean {
    if (this.config.ownedOf) return this.config.ownedOf(role, item);
    return this.chainOwned(role, this.config.keyOf(item));
  }
}
