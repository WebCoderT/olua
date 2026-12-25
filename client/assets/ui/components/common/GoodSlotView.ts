import { _decorator, Component, isValid, Label, Node, Prefab, Sprite, Vec3 } from "cc";
import { ANIMATED_ICON_ROOT } from "./GoodIconView";
import AnimationHelper from "../../helpers/AnimationHelper";
import UiHelper from "../../helpers/UiHelper";
import { borderResource, resolveEquipmentBorder } from "../../../configs/border";
import { DEFAULT_APPEARANCE_EFFECT, type AppearanceEffect } from "../../../configs/appearance";
import { iconDisplayOf } from "../../../configs/icon-display";
import { getStackBadge } from "../../../configs/items";
import { isEquipment, type Goods } from "../../../types/good";
import { bindPointerAction, type PointerButton } from "../../utils/input/Pointer";
import { spawnFromPrefab } from "../../helpers/parts/view-bindings";
import { bindGoodHoverDetail } from "../../helpers/parts/dialog-builder";
import type { GoodDetailSlotOptions } from "../../helpers/parts/item-parts";
import { markClickThrough } from "../../utils/input/UiHit";

/** GoodSlot 实例在宿主槽位（背包格 / 首饰盒 holy_* / 商城卡）下的固定节点名 */
export const GOOD_SLOT_NODE_NAME = "good_slot";

const { ccclass, property } = _decorator;

const ICON_CLIP_PREFIX = "good_slot_icon_";
const BORDER_CLIP_PREFIX = "good_slot_border_";
const FRAME_RATE = 10;
/** 特效预览缺省帧率（沿用旧 NoblePrivilegeCard 的 EFFECT_PREVIEW_FPS） */
const EFFECT_FRAME_RATE = 12;

/** 物品槽图标对齐缺省值（原图尺寸居中）；来自快照装备字段，与内外观对齐工作台无关 */
const DEFAULT_ICON_OFFSET = 0;
const DEFAULT_ICON_SCALE = 1;

function alignedNumber(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/**
 * 把装备在管理端「物品槽对齐」调好的偏移与缩放直接应用到 `good_icon` 节点
 *
 * `good_icon` 在 GoodSlot.prefab 里是 48×48 中心锚点、Sprite sizeMode = RAW（按原图尺寸绘制），
 * 所以这里只动节点 position / scale，就能让原图按运营调好的位置与比例落在格子中间。
 * 动画帧走 AnimationHelper 播在同一节点上，同样受这份偏移与缩放影响。
 */
function setIconAlignment(node: Node, offsetX: number, offsetY: number, scale: number): void {
  node.setPosition(new Vec3(offsetX, offsetY, 0));
  node.setScale(new Vec3(scale, scale, 1));
}

function resetIconAlignment(node: Node): void {
  setIconAlignment(node, DEFAULT_ICON_OFFSET, DEFAULT_ICON_OFFSET, DEFAULT_ICON_SCALE);
}

/**
 * 把装备外观页配的边框效果应用到 `equipment_border`（恢复历史 applyEffectToNode 口径）
 *
 * x / y 是相对槽中心的偏移（y 向上），scale 是倍率。prefab 里 equipment_border 是 48×48
 * 中心锚点、Sprite sizeMode = CUSTOM（0）：帧图按 UITransform 缩到 48×48，与管理端
 * 「contain 缩进 48×48 图标槽」同一口径。这里改节点 scale 即可等比放大整个绘制结果，
 * 改 contentSize 会打破这条口径。每次 apply 前先复位，避免从带偏移的旧边框切到无配置边框时残留。
 *
 * 与 good_icon 的对齐是两套独立数据：iconDisplay / 装备 iconScale 只管图标，
 * 边框这里管的是 equipmentAppearance.effect（或礼品的 borderEffect），互不串味。
 */
function applyBorderEffect(node: Node, effect: AppearanceEffect): void {
  node.setPosition(new Vec3(effect.x, effect.y, 0));
  node.setScale(new Vec3(effect.scale, effect.scale, 1));
}

function resetBorderEffect(node: Node): void {
  applyBorderEffect(node, DEFAULT_APPEARANCE_EFFECT);
}

function applyIconAlignment(node: Node, good: Goods): void {
  if (!isEquipment(good)) {
    resetIconAlignment(node);
    return;
  }
  setIconAlignment(
    node,
    alignedNumber(good.iconOffsetX, DEFAULT_ICON_OFFSET),
    alignedNumber(good.iconOffsetY, DEFAULT_ICON_OFFSET),
    alignedNumber(good.iconScale, DEFAULT_ICON_SCALE),
  );
}

/**
 * 非物品图标的定位信息（称号 / 特效等）
 *
 * 资源路径仍由实体自己带（称号 animation / 特效 resource），配置表里只存
 * 「这张图怎么在 48×48 槽里显示」。GoodSlot 是唯一读快照 `iconDisplay` 的地方：
 * 传了 iconRef 就按 kind + refId 查表，查不到才回退到物品图标的旧口径。
 */
export interface GoodSlotIconRef {
  /** 实体类型，与服务端 `icon_display.kind` 同口径：title / effect */
  kind: string;
  /** 实体行 id（称号 id / 特效 id） */
  refId: number;
  /** resources 相对路径（目录或图集，不含扩展名） */
  src: string;
}

/** 统一物品格的数据（不含底图与换装提示：底图由宿主槽位自带） */
export interface GoodSlotData extends GoodDetailSlotOptions {
  /** null = 空槽，清掉图标 / 边框 / 角标 / 冷却，不碰宿主底图 */
  good: Goods | null;
  count?: number;
  /** 冷却文案，直接写到 good_cooldown 的 Label */
  cooldownText?: string;
  /** 非物品图标：按实体类型 + id 从快照读展示配置（动态/静态、偏移、缩放、帧率、动作） */
  iconRef?: GoodSlotIconRef;
  /**
   * 宿主指定的边框 key override（如技能右键开启自动释放后的边框，2026-12-26）
   *
   * 传了就只认这个 key（合法形状 `border-<编号>` 才显示），不走 `good.borderKey` / 装备品质边框；
   * 传空串 / undefined 则回落到物品自身的边框口径。
   */
  borderKey?: string;
  /** 上项边框 key 的显示效果（由快照按边框清单取；缺省 = 默认适配） */
  borderEffect?: AppearanceEffect;
  /**
   * 自定义悬停详情（技能 / 称号 / 特效 / 时装等非物品图标）：传了就用它弹详情弹窗，
   * 不传则走默认物品详情组装。detailKey 用于复用窗口的换格判重。
   */
  detail?: import("../dialogs/GoodDetailBody").GoodDetailData;
  detailKey?: string;
}

/** 宿主注入的交互；物品格本身不写死业务（首饰盒只读、背包拖拽等全由宿主决定） */
export interface GoodSlotHandlers {
  onLeftClick?: () => void;
  onRightClick?: () => void;
  onHover?: () => void;
}

/**
 * 通用物品格 `ui/prefabs/lib/GoodSlot.prefab` 的数据绑定器
 *
 * prefab 只摆四件静态节点，组件直接挂在这些节点上：
 * · `good_icon`       → Sprite
 * · `equipment_border`→ Sprite
 * · `good_stack_badge`→ Label
 * · `good_cooldown`   → Label
 *
 * 不含槽位底图，也不含部位名与换装提示 —— 底图与部位名由宿主槽位（背包格 / 身上装备槽 /
 * 首饰盒 holy_* / 商城 / 抽奖）各自维护，GoodSlot 只作为物品内容实例嵌进去，互不冲突。
 *
 * 这里只往已有 Sprite / Label 直接赋值，不 new Node、不 addComponent(UI)、不改颜色效果；
 * good_icon 的 position / scale 按服务端下发的对齐数据设置（48×48 格、原图尺寸居中，
 * 与内外观对齐工作台无关）。装备仍读它自己的 iconOffsetX/Y/Scale；称号 / 特效等非物品图标
 * 传 iconRef（实体类型 + id），由这里**唯一**读取快照 `iconDisplay` 段，按配置决定静态单图
 * 还是帧动画、偏移、缩放、帧率、动作分组。客户端不再硬编码「哪个实体是动态」。
 * 所有动画帧都走唯一入口 AnimationHelper，挂在 good_icon 本身，不新增节点；静态图标与
 * 品质边框直接写进对应 Sprite。
 * 鼠标移入默认走 `bindGoodHoverDetail` 打开统一物品详情弹窗；宿主需要自定义详情时传 `onHover` 接管。
 */
@ccclass("GoodSlotView")
export default class GoodSlotView extends Component {
  /** 由 Game 场景在 start 时静态注入（与 GoodIconView / JewelryBoxDialog 同一口径） */
  private static prefab: Prefab | null = null;

  public static setPrefab(prefab: Prefab | null): void {
    GoodSlotView.prefab = prefab;
  }

  public static getPrefab(): Prefab | null {
    return GoodSlotView.prefab;
  }

  /** 实例化一份通用物品格并校验四件静态节点（缺注入 / 缺组件 fail-fast，不手拼 UI） */
  public static instantiate(): Node {
    const prefab = GoodSlotView.prefab;
    if (!prefab || !isValid(prefab)) {
      throw new Error("[good-slot] GoodSlot.prefab 未注入：请确认 Game 场景 goodSlotPrefab 已绑定");
    }
    const node = spawnFromPrefab(prefab);
    const view = node.getComponent(GoodSlotView);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[good-slot] GoodSlot.prefab 缺 GoodSlotView 或四件静态节点的 Sprite / Label 组件");
    }
    return node;
  }

  /** 实例化一份通用物品格并按数据填好（业务卡内嵌 GoodSlot 时用） */
  public static spawn(data: GoodSlotData, handlers?: GoodSlotHandlers): Node {
    const node = GoodSlotView.instantiate();
    node.getComponent(GoodSlotView)!.apply(data, handlers);
    return node;
  }

  @property({ type: Node }) public iconNode: Node | null = null;
  @property({ type: Node }) public borderNode: Node | null = null;
  @property({ type: Node }) public badgeNode: Node | null = null;
  @property({ type: Node }) public cooldownNode: Node | null = null;

  /** 宿主交互引用（事件在 onLoad 只绑一次） */
  private handlers: GoodSlotHandlers = {};
  /** 异步图标 / 边框加载的作废令牌，避免快速换装串帧 */
  private iconToken: object = {};
  private borderToken: object = {};
  /** 鼠标移入详情的卸载句柄（apply / 销毁 / 清槽时解绑，避免留在失效节点上） */
  private detailDetach: (() => void) | null = null;

  public isComplete(): boolean {
    return Boolean(
      this.iconNode?.getComponent(Sprite) &&
      this.borderNode?.getComponent(Sprite) &&
      this.badgeNode?.getComponent(Label) &&
      this.cooldownNode?.getComponent(Label),
    );
  }

  protected onLoad(): void {
    bindPointerAction(this.node, (button) => this.dispatchClick(button), this);
    this.node.on(Node.EventType.MOUSE_ENTER, () => this.handlers.onHover?.(), this);
    // 角标 / 冷却是纯展示：不参与「点是否落在 UI 上」的判定（幂等，与 GoodIconView 同口径）
    if (this.badgeNode) markClickThrough(this.badgeNode);
    if (this.cooldownNode) markClickThrough(this.cooldownNode);
  }

  protected onDestroy(): void {
    this.closeDetail();
  }

  /** 填入 / 重载物品：只给四件已有组件赋值，幂等且停掉上一次的帧动画 */
  public apply(data: GoodSlotData, handlers: GoodSlotHandlers = {}): void {
    if (!this.isComplete()) {
      throw new Error("[good-slot] GoodSlotView 四件节点缺 Sprite / Label 组件（good_icon / equipment_border / good_stack_badge / good_cooldown）");
    }
    this.closeDetail();
    this.handlers = handlers;
    this.iconToken = {};
    this.borderToken = {};
    AnimationHelper.stopTree(this.iconNode!);
    AnimationHelper.stopTree(this.borderNode!);

    const iconSprite = this.iconNode!.getComponent(Sprite)!;
    const borderSprite = this.borderNode!.getComponent(Sprite)!;
    const badgeLabel = this.badgeNode!.getComponent(Label)!;
    const cooldownLabel = this.cooldownNode!.getComponent(Label)!;
    iconSprite.spriteFrame = null;
    borderSprite.spriteFrame = null;
    badgeLabel.string = "";
    cooldownLabel.string = data.cooldownText ?? "";
    for (const node of [this.iconNode!, this.borderNode!, this.badgeNode!]) node.active = false;
    this.cooldownNode!.active = Boolean(data.cooldownText);
    // 复位上一件装备的物品槽对齐与边框效果，避免空槽或换到非装备时残留偏移 / 缩放
    resetIconAlignment(this.iconNode!);
    resetBorderEffect(this.borderNode!);
    if (!data.good) return;

    this.fillIcon(this.iconNode!, iconSprite, data.good, data);
    this.fillBorder(this.borderNode!, borderSprite, data.good, data.borderKey, data.borderEffect);
    const badge = getStackBadge(data.good, data.count);
    if (badge) {
      badgeLabel.string = badge.text;
      this.badgeNode!.active = true;
    }
    // 默认鼠标移入打开统一物品详情弹窗（以本格 48×48 为定位锚点）；
    // 宿主传了 onHover 即自行接管详情，避免同一件物品弹两次
    if (!handlers.onHover) {
      this.detailDetach = bindGoodHoverDetail(this.node, data.good, {
        detailAnchor: this.node,
        meta: data.meta,
        detail: data.detail,
        detailKey: data.detailKey,
      });
    }
  }

  /** 清空物品内容（不碰宿主底图与部位名） */
  public clear(): void {
    this.apply({ good: null });
  }

  /**
   * 只写冷却显示（背包每帧调用）：不重建图标 / 边框 / 详情，避免逐帧停帧动画与闪图
   * @param text 空串 / null = 就绪，恢复图标原样并收起倒计时
   */
  public setCooldown(text: string | null): void {
    if (!this.isComplete()) return;
    const label = this.cooldownNode!.getComponent(Label)!;
    const icon = this.iconNode!.getComponent(Sprite)!;
    const cooling = Boolean(text);
    icon.grayscale = cooling;
    label.string = text ?? "";
    this.cooldownNode!.active = cooling;
  }

  /** 拖拽压暗源格图标用（节点缺失即报错，不给静默 null 让拖动哑火） */
  public getIconNode(): Node {
    if (!this.iconNode || !isValid(this.iconNode)) {
      throw new Error("[good-slot] 缺 good_icon 节点，无法绑定拖拽源");
    }
    return this.iconNode;
  }

  private closeDetail(): void {
    this.detailDetach?.();
    this.detailDetach = null;
  }

  private fillIcon(node: Node, sprite: Sprite, good: Goods, data: GoodSlotData): void {
    const token = this.iconToken;
    node.active = true;
    const ref = data.iconRef;
    const config = ref ? iconDisplayOf(ref.kind, ref.refId) : undefined;
    // 48×48 槽内对齐：非物品图标一律听服务端配置；没有配置行的物品仍走自己的装备对齐字段
    if (config) {
      setIconAlignment(node, config.offsetX, config.offsetY, config.scale);
    } else {
      applyIconAlignment(node, good);
    }
    const src = ref?.src ?? good.icon ?? "";

    // 服务端下发的动态 / 静态口径：GoodSlot 不判断「哪类实体该动」，只读配置里的 animated。
    // 特效图集按 action 分组取帧，称号这类目录 / 整包图集走 loadLoopFrames —— 这是资源
    // 加载方式的差别（kind 只决定用哪个 AnimationHelper 入口），不是动态/静态的开关。
    if (config?.animated && ref) {
      const defaultRate = ref.kind === "effect" ? EFFECT_FRAME_RATE : FRAME_RATE;
      const frameRate = config.frameRate > 0 ? config.frameRate : defaultRate;
      const clip = `${ICON_CLIP_PREFIX}${ref.kind}_${ref.refId}_${src}_${config.action}`;
      if (ref.kind === "effect") {
        AnimationHelper.loadFramesForEffect(src, config.action).then((frames) => {
          if (this.iconToken !== token || !isValid(node, true) || !frames.length) return;
          AnimationHelper.playFramesWithMode(clip, node, frames, "loop", frames.length / frameRate, 0);
        });
      } else {
        AnimationHelper.loadLoopFrames(src).then((frames) => {
          if (this.iconToken !== token || !isValid(node, true) || !frames.length) return;
          AnimationHelper.playLoopWithFrames(clip, node, frames, frameRate);
        });
      }
      return;
    }

    // 显式静态（配置说静态，或没配置的物品）走单图；装备的动态首饰图仍按路径前缀兼容，
    // 老调用方一个字都不用改。
    const explicitStatic = !!config || !!ref;
    if (!explicitStatic && src.startsWith(ANIMATED_ICON_ROOT)) {
      AnimationHelper.loadFramesFromAtlas(src).then((frames) => {
        if (this.iconToken !== token || !isValid(node, true) || !frames.length) return;
        AnimationHelper.playLoopAtlas(`${ICON_CLIP_PREFIX}${src}`, node, src, FRAME_RATE);
      });
    } else if (src) {
      UiHelper.loadSprite(src, (frame) => {
        if (this.iconToken !== token || !isValid(node) || !isValid(sprite)) return;
        sprite.spriteFrame = frame;
      });
    }
  }

  /** 只刷新边框（右键切换自动释放时调用，不重建图标 / 详情悬停） */
  public setBorderKey(key?: string, effect?: AppearanceEffect): void {
    if (!this.isComplete()) return;
    const node = this.borderNode!;
    const sprite = node.getComponent(Sprite)!;
    AnimationHelper.stopTree(node);
    sprite.spriteFrame = null;
    node.active = false;
    resetBorderEffect(node);
    this.borderToken = {};
    const trimmed = (key ?? "").trim();
    this.applyBorderPick(node, sprite, trimmed ? { key: trimmed, effect: effect ?? DEFAULT_APPEARANCE_EFFECT } : null);
  }

  private fillBorder(node: Node, sprite: Sprite, good: Goods, borderKey?: string, borderEffect?: AppearanceEffect): void {
    const trimmed = (borderKey ?? "").trim();
    const resolved = trimmed
      ? borderResource(trimmed)
        ? { key: trimmed, effect: borderEffect ?? DEFAULT_APPEARANCE_EFFECT }
        : null
      : isEquipment(good)
        ? resolveEquipmentBorder(good)
        : good.borderKey
          ? { key: good.borderKey, effect: good.borderEffect ?? { x: 0, y: 0, scale: 1 } }
          : null;
    this.applyBorderPick(node, sprite, resolved);
  }

  private applyBorderPick(node: Node, sprite: Sprite, resolved: { key: string; effect: AppearanceEffect } | null): void {
    const resource = resolved ? borderResource(resolved.key) : null;
    if (!resource || !resolved) return;
    // 偏移 / 缩放来自装备外观配置，或服务端快照按 borderKey 从边框清单注入的 borderEffect（礼包 / 物品）
    applyBorderEffect(node, resolved.effect ?? DEFAULT_APPEARANCE_EFFECT);
    const token = this.borderToken;
    node.active = true;
    AnimationHelper.loadFramesFromAtlas(resource.atlas).then((frames) => {
      if (this.borderToken !== token || !isValid(node, true) || !isValid(sprite) || !frames.length) return;
      if (frames.length === 1) {
        sprite.spriteFrame = frames[0];
      } else {
        AnimationHelper.playLoopAtlas(`${BORDER_CLIP_PREFIX}${resolved.key}`, node, resource.atlas, FRAME_RATE);
      }
    });
  }

  private dispatchClick(button: PointerButton): void {
    if (button === "left") this.handlers.onLeftClick?.();
    else this.handlers.onRightClick?.();
  }
}
