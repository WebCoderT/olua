import { _decorator, Component, isValid, Label, Node, Sprite } from "cc";
import AnimationHelper from "../../helpers/AnimationHelper";
import HoverTipManager from "../../core/HoverTipManager";
import UiHelper from "../../helpers/UiHelper";
import { trackUiPress } from "../../utils/input/Pointer";

const { ccclass, property } = _decorator;

/** 特效预览缺省帧率（沿用原 NobleDialog 的 EFFECT_PREVIEW_FPS） */
const EFFECT_PREVIEW_FPS = 12;

/**
 * 贵族特权卡的动态数据（底板 / 图标槽 / glyph / 两态文字 / 悬停命中都在 prefab）
 *
 * 数据仍来自快照 `nobleTiers` / `statuses`，服务端权威口径不变；这里只接调用方拼好的展示值。
 */
export interface NoblePrivilegeCardData {
  /** 是否激活：只切 prefab 里的两态根节点，不改颜色 / 透明度 */
  active: boolean;
  /** 没动画时展示的首字 glyph（动态文本） */
  glyph: string;
  /** 卡面标题（动态文本） */
  title: string;
  /** 卡面描述（动态文本） */
  description: string;
  /** 悬停详情行（动态文本，调用方按各自 tag 拼好） */
  hoverRows: string[];
  hoverDescription?: string;
  hoverIcon?: string;
  /** 状态图标 resources 路径（有则填进 prefab 的 SpriteSlot） */
  icon?: string;
  /** 称号名牌动画目录（有则循环播在 prefab 的图标槽上） */
  animation?: string;
  /** 特效资源路径（有则循环播在 prefab 的图标槽上） */
  effect?: string;
  action?: string;
  frameRate?: number;
}

/**
 * 贵族右栏的一张特权卡（`ui/prefabs/dialogs/NoblePrivilegeCard.prefab` 的组件）
 *
 * 改前由 `NobleDialog.makeAnimationPreview` / `makePrivilegeIcon` / `inactiveLabel`
 * 在运行时 new Node / createGlassPlate / createLabel / addComponent(Sprite) / setScale 拼出来。
 * 现在底板、图标 / 动画槽、glyph、未激活态、标题 / 描述两态与悬停命中全烘进 prefab；
 * `apply()` 只写动态文本、切两态 active、绑一次悬停（#1810 用户硬规则），
 * 异步帧只写 prefab 槽位上的 SpriteFrame，不触碰几何 / 字号 / 静态配色。
 */
@ccclass("NoblePrivilegeCard")
export default class NoblePrivilegeCard extends Component {
  @property({ type: Node }) public activeRootNode: Node | null = null;
  @property({ type: Node }) public inactiveRootNode: Node | null = null;
  @property({ type: Node }) public iconSlotNode: Node | null = null;
  @property({ type: Node }) public glyphNode: Node | null = null;
  @property({ type: Node }) public titleNode: Node | null = null;
  @property({ type: Node }) public descNode: Node | null = null;

  public get glyphLabel(): Label | null { return this.glyphNode?.getComponent(Label) ?? null; }
  public get titleLabel(): Label | null { return this.titleNode?.getComponent(Label) ?? null; }
  public get descLabel(): Label | null { return this.descNode?.getComponent(Label) ?? null; }
  public get iconSprite(): Sprite | null { return this.iconSlotNode?.getComponent(Sprite) ?? null; }

  /** @property 引用是否齐全（缺一件由调用方 fail-fast，不留手拼兜底） */
  public isComplete(): boolean {
    return !!(
      this.activeRootNode && this.inactiveRootNode && this.iconSprite &&
      this.glyphLabel && this.titleLabel && this.descLabel
    );
  }

  private hover: { title: string; icon?: string; rows: string[]; description?: string } | null = null;
  private bound = false;
  private previewToken = "";

  /** 只写动态文本 / 切 prefab 两态 active / 绑一次悬停；帧异步回填到 prefab 的图标槽 */
  public apply(data: NoblePrivilegeCardData): void {
    this.hover = data.active
      ? { title: data.title, icon: data.hoverIcon, rows: data.hoverRows, description: data.hoverDescription }
      : null;
    if (this.activeRootNode) this.activeRootNode.active = data.active;
    if (this.inactiveRootNode) this.inactiveRootNode.active = !data.active;
    if (data.active) {
      if (this.glyphLabel) this.glyphLabel.string = data.glyph;
      if (this.titleLabel) this.titleLabel.string = data.title;
      if (this.descLabel) this.descLabel.string = data.description;
      this.showPreview(data);
    } else {
      AnimationHelper.stopTree(this.iconSlotNode);
      this.previewToken = "";
    }
    this.ensureHoverBound();
  }

  /** 图标 / 动画槽的内容替换：几何与 sizeMode 全在 prefab，这里只塞资源 */
  private showPreview(data: NoblePrivilegeCardData): void {
    const sprite = this.iconSprite;
    if (!sprite) return;
    AnimationHelper.stopTree(this.iconSlotNode);
    const token = `${data.animation || data.effect || data.icon || ""}:${data.action || ""}`;
    this.previewToken = token;
    const useSlot = () => {
      if (!isValid(this.node) || !this.iconSlotNode?.isValid || this.previewToken !== token) return false;
      this.iconSlotNode.active = true;
      if (this.glyphNode) this.glyphNode.active = false;
      return true;
    };
    if (data.animation) {
      void AnimationHelper.loadLoopFrames(data.animation).then((frames) => {
        if (!useSlot() || !frames.length) return;
        const rate = data.frameRate && data.frameRate > 0 ? data.frameRate : EFFECT_PREVIEW_FPS;
        AnimationHelper.playLoopWithFrames(token, this.iconSlotNode!, frames, rate);
      });
      return;
    }
    if (data.effect) {
      void AnimationHelper.loadFramesForEffect(data.effect, data.action ?? "").then((frames) => {
        if (!useSlot() || !frames.length) return;
        AnimationHelper.playFramesWithMode(token, this.iconSlotNode!, frames, "loop", frames.length / EFFECT_PREVIEW_FPS, 0);
      });
      return;
    }
    if (data.icon) {
      if (!useSlot()) return;
      UiHelper.loadSprite(data.icon, (frame) => {
        if (isValid(sprite.node)) sprite.spriteFrame = frame;
      });
      return;
    }
    // 没有可用资源就回到 prefab 里烘好的 glyph（同样只切 active）
    sprite.spriteFrame = null;
    if (this.iconSlotNode) this.iconSlotNode.active = false;
    if (this.glyphNode) this.glyphNode.active = true;
  }

  /** 悬停只绑一次；回调按当前数据取，不闭包旧档位 */
  private ensureHoverBound(): void {
    if (this.bound) return;
    this.bound = true;
    trackUiPress(this.node);
    this.node.on(Node.EventType.MOUSE_ENTER, () => {
      if (this.hover) HoverTipManager.showCustom(this.hover, this.node);
    }, this);
    this.node.on(Node.EventType.MOUSE_LEAVE, () => HoverTipManager.hide(), this);
    this.node.once(Node.EventType.NODE_DESTROYED, () => HoverTipManager.hide(), this);
  }
}
