import { mountPrefab, clearIcon } from "../../helpers/parts/dialog-primitives";
import { Animation, Label, Node, isValid } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import AnimationHelper from "../../helpers/AnimationHelper";
import StorageManager from "../../core/StorageManager";
import RoleUIManager from "../../core/RoleUIManager";
import SoundManager from "../../core/SoundManager";

import { blockClickThrough } from "../../utils/input/UiHit";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";
import GrowthWardrobeBody from "./GrowthWardrobeBody";
import TitleWardrobeBody from "../growth-title/TitleWardrobeBody";
import SoulWardrobeBody from "../growth-soul/SoulWardrobeBody";
import Card from "../card/Card";

import { getText } from "../../../configs/texts";
import type { Role } from "../../../entities/Role";
import type { SoulLevelConfig } from "../../../types/soul";
import type { TitleLevelConfig } from "../../../types/title";

/** 总览列表里的档位配置（称号 / 战魂：label / description / attributes 同形） */
type WardrobeLevelConfig = TitleLevelConfig | SoulLevelConfig;

/** 档位键：称号是行 id（UUID 字符串），战魂是阶数（数字） */
type WardrobeKey = string | number;

/**
 * 两个总览弹窗的差异点（称号总览 / 战魂总览共用同一份引擎）
 *
 * 引擎只认这张表：链、配置读取、属性键、动画换帧、各槽位的取值。
 * kind 同时是 StorageManager.wearGrowth 的参数与属性兜底键前缀。
 */
export interface GrowthWardrobeConfig {
  kind: "title" | "soul";
  layout: typeof import("../../../configs/growth").titleWardrobeLayout;
  chain: readonly WardrobeLevelConfig[];
  catalog?: readonly WardrobeLevelConfig[];
  ownedOf?: (role: Role, item: WardrobeLevelConfig) => boolean;
  keyOf: (item: WardrobeLevelConfig) => WardrobeKey;
  getLevel(key: string): WardrobeLevelConfig | null;
  /**
   * 「不佩戴 / 未选择」的哨兵键：称号是空串（没有第 0 档），战魂是 0
   *
   * 引擎里「选中项是不是空卡」一律按它判，不能写 `key > 0`（字符串键比不了大小）。
   */
  emptyKey: WardrobeKey;
  attributeLabels: ReadonlyArray<{ key: string; label: string }>;
  /** 中栏展示物换帧（prefab 的空槽上播，不新建节点；同档跳过由引擎判） */
  playAnimation(node: Node, config: WardrobeLevelConfig, key: string): string;
  progressOf(role: Role): WardrobeKey;
  wornOf(role: Role): WardrobeKey;
  effectiveOf(role: Role): WardrobeKey;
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
 * 成长线总览弹窗引擎
 *
 * 整窗复用（BaseDialog + retainDialogOnClose）：prefab 本体根即整窗，首次 open 建一次，
 * 关闭隐藏、重开只填数据。左侧档位卡用 Game.scene 注入的 Card.prefab 实例化一次，
 * 列表固定展示全量 catalog；中栏动画播在 prefab 固定 Sprite 槽上（同档跳过）；
 * 中栏信息三行 / 属性八行烘在 prefab，运行时只写文本（属性只写 value）；
 * 双按钮只按状态改文字与置灰。
 *
 * 两窗因中栏几何不同（名牌 300×110 / 立绘 300×224、信息行位置不同）各自一份 prefab，
 * 通过 config.bodyKind 选 Body / prefab，缺注入与引用不全分开报错。
 */
export class GrowthWardrobeDialog extends BaseDialog {
  protected retainDialogOnClose = true;

  /** 当前展示档（打开时取当前佩戴 / 生效 / 进度档；点左侧卡片可切换） */
  private selected: WardrobeKey = "";
  /** 左侧卡片池（下标 = catalog 序，首枚 = 「未选择」空卡；只建一次） */
  private listCards: Array<{ node: Node; item: WardrobeLevelConfig | null; index: number; cardView: Card }> = [];
  /** prefab 本体（静态件引用都挂在它身上） */
  private view: GrowthWardrobeBody | null = null;
  /** 当前动画键（同档重开不重复装载；异步帧回来时按令牌防倒灌） */
  private animationKey = "";

  constructor(private readonly config: GrowthWardrobeConfig) {
    super();
  }

  open() {
    this.openStaticRoot(() => this.build(), () => this.reopen());
  }

  protected reset() {
    this.listCards = [];
    this.view = null;
    this.selected = this.config.emptyKey;
    this.animationKey = "";
  }

  /** 首次建窗：挂 prefab + 建一次卡片池 + 接双按钮 + 填数据；整窗形态返回本体根 */
  private build(): Node {
    this.view = this.mountBody();
    const view = this.view;
    view.wearButton?.onTap(() => void this.wear("worn"), this);
    view.effectiveButton?.onTap(() => void this.wear("effective"), this);
    this.buildCardPool();
    this.reopen();
    return view.node;
  }

  /** 重开（缓存命中）：只重置展示档并填数据，不重建任何节点 */
  private reopen() {
    const role = StorageManager.findOnlineRole();
    this.selected = role ? this.defaultSelected(role) : this.config.emptyKey;
    this.refresh();
  }

  /** 挂 prefab：按 config.bodyKind 取对应 Body / prefab，根即整窗并绑关闭键 */
  private mountBody(): GrowthWardrobeBody {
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
    const closeButton = view.closeButton;
    if (!closeButton) {
      node.destroy();
      throw new Error(`[${kindName}] prefab 缺 closeButtonNode：请把根下 DialogCloseButton 拖入 Body 的 @property（fail fast）`);
    }
    bindRootCloseButton(closeButton, node);
    return view;
  }

  /** 用 Card.prefab 建左侧列表池：首枚是未选择空卡，其余按 catalog 全量实例化 */
  private buildCardPool() {
    const view = this.view;
    const content = view?.content;
    if (!content) {
      throw new Error(`[${this.config.kind}-wardrobe] prefab 引用不全：content 未绑定`);
    }
    const prefab = Card.getPrefab();
    if (!prefab) {
      throw new Error(`[${this.config.kind}-wardrobe] Card.prefab 未注入：Game.scene 的 cardPrefab 未绑定（fail fast）`);
    }

    // 先清静态预览 / 旧池；整窗复用时本方法只在首次 build 调一次
    for (const child of content.children.slice()) {
      child.removeFromParent();
      child.destroy();
    }

    const catalog = this.config.catalog ?? this.config.chain;
    const cards: Array<{ node: Node; item: WardrobeLevelConfig | null; index: number; cardView: Card }> = [];
    for (let i = 0; i <= catalog.length; i++) {
      const item = i === 0 ? null : catalog[i - 1];
      const node = mountPrefab(prefab);
      const cardView = node.getComponent(Card);
      if (!cardView) throw new Error(`[${this.config.kind}-wardrobe] Card.prefab 缺 Card 组件`);
      node.name = item ? `${this.config.layout.list.name}_${this.config.keyOf(item)}` : `${this.config.layout.list.name}_none`;
      const key = item ? this.config.keyOf(item) : this.config.emptyKey;
      node.on(Node.EventType.TOUCH_END, () => this.select(key), this);
      SoundManager.bindClick(node);
      blockClickThrough(node);
      content.addChild(node);
      cards.push({ node, item, index: i, cardView });
    }
    this.listCards = cards;
  }

  /** 选中某档：只切展示档并重刷，不重建列表 */
  private select(key: WardrobeKey) {
    if (this.selected === key) return;
    this.selected = key;
    this.refresh();
  }

  /** 佩戴 / 生效（服务端权威） */
  private async wear(slot: "worn" | "effective") {
    const level = this.selected;
    const isEmpty = level === this.config.emptyKey;
    if (isEmpty && slot === "effective") return;
    const role = StorageManager.findOnlineRole();
    const item = isEmpty ? null : this.config.getLevel(String(level));
    if (!isEmpty && (!role || !item || !this.isOwned(role, item))) return;
    if (await StorageManager.wearGrowth(this.config.kind, slot, level)) {
      if (slot === "worn") {
        if (this.config.kind === "title") RoleUIManager.updateTitleShow();
        else RoleUIManager.updateSoulShow();
      }
      this.refresh();
    }
  }

  private defaultSelected(role: Role): WardrobeKey {
    const onChain = (key: WardrobeKey) => key !== this.config.emptyKey && this.config.chain.some((item) => this.config.keyOf(item) === key);
    const worn = this.config.wornOf(role);
    if (onChain(worn)) return worn;
    const effective = this.config.effectiveOf(role);
    if (onChain(effective)) return effective;
    const progress = this.config.progressOf(role);
    if (onChain(progress)) return progress;
    return this.config.emptyKey;
  }

  /** 整体刷新：动画换帧 / 信息 / 属性只写文本，双按钮只改文字与置灰，不建节点 */
  private refresh() {
    const role = StorageManager.findOnlineRole();
    const view = this.view;
    if (!role || !view) return;
    const config = this.selected === this.config.emptyKey ? null : this.config.getLevel(String(this.selected));
    const owned = !!config && this.isOwned(role, config);
    const worn = this.config.wornOf(role);
    const effective = this.config.effectiveOf(role);

    // 左：卡片只按数据刷状态（池只建一次，不重建节点）
    for (const card of this.listCards) {
      if (!isValid(card.node)) continue;
      const key = card.item ? this.config.keyOf(card.item) : this.config.emptyKey;
      const cardOwned = card.item ? this.isOwned(role, card.item) : true;
      const stateText = !card.item
        ? getText("label_wardrobe_state_none")
        : key === worn
          ? getText("label_wardrobe_state_worn")
          : key === effective
            ? getText("label_wardrobe_state_effective")
            : cardOwned
              ? getText("label_wardrobe_state_owned")
              : getText("label_wardrobe_state_locked");
      const label = card.item ? card.item.label : this.config.layout.noneCard.label;
      card.cardView.applyData(card.item ? card.index : 0, label, stateText, cardOwned, key === this.selected);
    }

    // 中：动画槽（与升级弹窗同名的 animationNode；同档跳过、切「不佩戴」清帧停播）
    if (view.animationNode && isValid(view.animationNode)) {
      if (config) {
        this.animationKey = this.config.playAnimation(view.animationNode, config, this.animationKey);
      } else {
        clearWardrobeAnimation(view.animationNode);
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

    // 右：属性八行只写 value（属性标题与行名烘在 prefab，TS 不写静态文字）
    view.attributeValueNodes.forEach((node, index) => {
      const spec = this.config.attributeLabels[index];
      if (!spec || !isValid(node)) return;
      const value = node.getComponent(Label);
      if (value) value.string = config ? GameUiHelper.formatSoulAttributeValue(config.attributes[spec.key] as number | [number, number]) : "-";
    });

    // 双按钮：文案随状态换、置灰走 setInteractable（不改 UI 样式 / 不切三态节点）
    const noneSelected = this.selected === this.config.emptyKey;
    const wearText = noneSelected
      ? getText("label_wardrobe_state_none")
      : this.selected === worn
        ? getText("label_wardrobe_wear_off")
        : getText("label_wardrobe_wear_on");
    const effectiveText = noneSelected
      ? getText("label_wardrobe_state_none")
      : this.selected === effective
        ? getText("label_wardrobe_effective_off")
        : getText("label_wardrobe_effective_on");
    view.wearButton?.setText(wearText);
    view.wearButton?.setInteractable(noneSelected || owned);
    view.effectiveButton?.setText(effectiveText);
    view.effectiveButton?.setInteractable(!noneSelected && owned);
  }

  /** 中栏来源行文案（沿用原判据） */
  private sourceText(role: Role): string {
    const key = this.config.kind === "title" ? "label_wardrobe_source_title" : "label_wardrobe_source_soul";
    if (this.selected === this.config.emptyKey) return getText("label_wardrobe_source_none");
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

  private chainOwned(role: Role, key: WardrobeKey): boolean {
    const progress = this.config.progressOf(role);
    const currentIndex = this.config.chain.findIndex((item) => this.config.keyOf(item) === progress);
    const index = this.config.chain.findIndex((item) => this.config.keyOf(item) === key);
    if (index < 0) return false;
    // 进度不在链上（未激活）时链上一档都没到；键是 UUID，不能比大小，只能比链下标
    return currentIndex >= 0 && index <= currentIndex;
  }

  private isOwned(role: Role, item: WardrobeLevelConfig): boolean {
    if (this.config.ownedOf) return this.config.ownedOf(role, item);
    return this.chainOwned(role, this.config.keyOf(item));
  }
}
