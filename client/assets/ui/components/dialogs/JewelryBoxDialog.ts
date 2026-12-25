import { EventTouch, instantiate, isValid, Label, Node, Prefab } from "cc";
import AnimationHelper from "../../helpers/AnimationHelper";
import LayerManager from "../../core/LayerManager";
import SoundManager from "../../core/SoundManager";
import CursorManager from "../../core/CursorManager";
import StorageManager from "../../core/StorageManager";
import { Draggable } from "../input/Draggable";
import { bindDialogRaiseOnPress } from "../../utils/input/DialogBehavior";
import { blockClickThrough } from "../../utils/input/UiHit";
import { DIALOG_CLOSE_EVENT } from "../../utils/dialog/DialogEvents";
import { bindIcon } from "../../helpers/parts/dialog-primitives";
import GoodSlotView, { GOOD_SLOT_NODE_NAME } from "../common/GoodSlotView";
import { equipmentSlots } from "../../../configs/equipments";
import { getEquipment, wornIdOf } from "../../../configs/items";
import { cursorConfig, getGoodCursorStyle } from "../../../configs/cursor";
import { EQUIPMENT_TYPE } from "../../../types/good";
import type { Role } from "../../../entities/Role";

/**
 * 首饰盒弹窗的背景动画（resources 下 plist 路径，不含扩展名）与循环片段参数
 * 帧动画唯一入口是 AnimationHelper；根节点的可视几何与 CloseButton 位置全烘在
 * `ui/prefabs/dialogs/JewelryBoxDialog.prefab`，这里只播帧、绑事件、进出 UI 层。
 */
const BACKGROUND_ANIMATION = "ui/bgs/plist/sfx_700396_0";
const BACKGROUND_CLIP = "jewelry_box_background";
const BACKGROUND_FRAME_RATE = 12;
const CLOSE_BUTTON_NAME = "CloseButton";
/** 首饰盒槽位容器（prefabs 里可省，直接把 holy_* 槽位挂在根下也认） */
const SLOTS_CONTAINER_NAME = "Slots";
const SLOT_LABEL_PREFIX = "slot_label_";

/**
 * 首饰盒内的装备槽位清单：不写死 10 个 key，由快照 `equipmentSlots` 的
 * `position === "jewelry_box"` 驱动（排除 jewelry_box 入口按钮本身）。
 * prefab 里对应节点名必须与这里的 key 逐字一致（`holy_ring` … `holy_armor`）。
 */
function jewelryBoxSlotKeys(): EQUIPMENT_TYPE[] {
  const keys: EQUIPMENT_TYPE[] = [];
  equipmentSlots.forEach((config, key) => {
    if (key !== EQUIPMENT_TYPE.JEWELRY_BOX && config.position === "jewelry_box") keys.push(key);
  });
  return keys;
}

/**
 * 首饰盒弹窗（无 DialogFrame 外壳：根即背景动画，内嵌一枚 CloseButton）
 *
 * 由 Game 场景的 `jewelryBoxDialogPrefab` 静态注入；缺注入 fail-fast，不退回代码手拼 UI。
 * 打开/关闭由角色信息弹窗的 `jewelry_box` 入口按钮驱动（重复点击即切换），关闭按钮与 ESC
 * 关顶窗事件同样关闭本窗。
 *
 * 无内嵌壳 = 没有 DialogFrame 帮忙接管输入，所以这里自己补齐标准弹窗的两套行为：
 * · 输入独占（touch 通道停冒泡 + mouse 通道命中即中断 + 点弹窗置顶），避免点背景穿到下层 UI；
 * · 背景面板可拖动（挂 Draggable，dragTarget 指向整窗根；CloseButton 是子节点不会被拖）。
 */
export default class JewelryBoxDialog {
  private static prefab: Prefab | null = null;

  public static setPrefab(prefab: Prefab | null): void {
    JewelryBoxDialog.prefab = prefab;
  }

  /** 当前打开的弹窗根（null = 未打开） */
  private node: Node | null = null;

  /** 上一次渲染时的槽位内容指纹（见 signatureOf；空串 = 尚未渲染） */
  private renderedSignature = "";

  /** 点首饰盒按钮：开着就关，关着就开 */
  public toggle(): void {
    if (this.node && isValid(this.node)) this.close();
    else this.open();
  }

  /** 打开弹窗：实例化 prefab → 进 UI 层 → 播背景动画 → 绑关闭按钮 */
  public open(): void {
    if (this.node && isValid(this.node)) return;
    const prefab = JewelryBoxDialog.prefab;
    if (!prefab) {
      throw new Error("[jewelry-box] JewelryBoxDialog.prefab 未注入（Game.scene jewelryBoxDialogPrefab 未绑定）");
    }
    const node = instantiate(prefab) as Node;
    this.node = node;
    this.renderedSignature = "";
    LayerManager.addDialogToUILayer(node);
    // ESC / 统一关顶窗事件
    node.on(DIALOG_CLOSE_EVENT, () => this.close(), this);
    // 输入独占：mouse 通道命中即中断、touch 通道停冒泡、点弹窗浮到最上
    this.setupInputOwnership(node);
    // 背景即面板：整块背景可拖动（CloseButton 是子节点，点它不会拖）
    const draggable = node.getComponent(Draggable) ?? node.addComponent(Draggable);
    draggable.dragTarget = node;
    // 背景动画直接播在根节点（prefab 根自带 Sprite 与 738×518 UITransform）
    AnimationHelper.playLoopAtlas(BACKGROUND_CLIP, node, BACKGROUND_ANIMATION, BACKGROUND_FRAME_RATE);
    const closeButton = node.getChildByName(CLOSE_BUTTON_NAME);
    if (!closeButton) {
      throw new Error(`[jewelry-box] JewelryBoxDialog.prefab 缺 ${CLOSE_BUTTON_NAME} 节点`);
    }
    this.setupInputOwnership(closeButton);
    SoundManager.bindClick(closeButton);
    closeButton.on(Node.EventType.TOUCH_END, () => this.close(), this);
    this.renderSlots(node);
  }

  /** 角色装备变更时由 RoleInfoDialog 调用：弹窗开着就重刷 10 个槽位 */
  public refresh(): void {
    if (this.node && isValid(this.node)) this.renderSlots(this.node);
  }

  /**
   * 槽位内容指纹（角色 id + 十个 holy_* 槽穿着的装备 id）
   *
   * roleUpdate 每秒一帧都会走 RoleInfoDialog.updateAttributes → refresh()：若每帧都无条件
   * fillSlot → GoodSlotView.apply，apply 开头的 closeDetail() 会把正在显示的悬停详情
   * 一秒一次收掉（用户看到「详情弹窗 1~2 秒自动关闭」）。装备没变就整轮跳过，详情保持显示。
   */
  private signatureOf(role: Role, keys: EQUIPMENT_TYPE[]): string {
    return `${role.id}:${keys.map((type) => wornIdOf(role.equipments[type]) ?? "").join(",")}`;
  }

  /**
   * 只读展示首饰盒内的装备：按节点名找 `holy_*` 宿主槽位，把 GoodSlot.prefab 实例化挂进去
   *
   * 静态槽位节点由 `JewelryBoxDialog.prefab` 烘死，节点名 = `EQUIPMENT_TYPE` 的 holy_* 值；
   * 槽位名小字（`slot_label_<key>`）与底图由宿主槽位维护，物品四件交给挂在其下的 GoodSlotView
   * 直接赋值（命中 `equipment/dynamic_jewelry/` 自动播帧动画）。首次渲染实例化一枚并复用，
   * 不重复创建；弹窗关闭时随根节点一起销毁。
   */
  private renderSlots(root: Node): void {
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    const container = root.getChildByName(SLOTS_CONTAINER_NAME) ?? root;
    const keys = jewelryBoxSlotKeys();
    // 同一份穿着重复刷新（roleUpdate 每秒轮询）不重填：GoodSlotView.apply 会主动收起悬停详情
    const signature = this.signatureOf(role, keys);
    if (signature === this.renderedSignature) return;
    this.renderedSignature = signature;
    let matched = 0;
    for (const type of keys) {
      const slot = container.getChildByName(type);
      if (!slot) continue;
      matched++;
      this.fillSlot(type, slot, role);
    }
    if (!matched && keys.length) {
      console.warn(`[jewelry-box] JewelryBoxDialog.prefab 未摆首饰盒槽位（需 ${keys.join(" / ")}）`);
    }
  }

  private fillSlot(type: EQUIPMENT_TYPE, slot: Node, role: Role): void {
    const config = equipmentSlots.get(type);
    const label = slot.getChildByName(`${SLOT_LABEL_PREFIX}${type}`)?.getComponent(Label);
    if (label && config?.label) label.string = config.label;
    // 服务端配了底图就以服务端为准；没配时保留 prefab 烘死的底图，不把它清成透明
    if (config?.imageSrc) bindIcon(slot, config.imageSrc);
    let view = slot.getChildByName(GOOD_SLOT_NODE_NAME)?.getComponent(GoodSlotView)
      ?? slot.getComponent(GoodSlotView);
    if (!view) {
      const goodSlot = GoodSlotView.instantiate();
      goodSlot.name = GOOD_SLOT_NODE_NAME;
      slot.addChild(goodSlot);
      view = goodSlot.getComponent(GoodSlotView)!;
    }
    CursorManager.unregisterHover(slot);
    const worn = role.equipments[type];
    const equipment = getEquipment(wornIdOf(worn));
    view.apply({ good: equipment });
    if (equipment) {
      CursorManager.registerHover(slot, cursorConfig.priority.ui, () => getGoodCursorStyle(equipment.type));
    }
  }

  /**
   * 接管两条输入通道（无 DialogFrame 外壳时照 ConfirmDialog.setupInputOwnership 同款口径）
   *
   * 只调 blockClickThrough 不够：它只在 mouse 通道登记 MOUSE_UP，
   * 而引擎派发鼠标事件时会再模拟一份 TOUCH_START/TOUCH_END；弹窗根没有 TOUCH_* 监听时
   * 这次触摸不会被认领，抬起就会落到下层注册了 TOUCH_END 的 UI（角色弹窗 / 背包格）上 ——
   * 这就是「点首饰盒背景却触发了下层」的原因。touch 通道停冒泡后按下即独占本次触摸。
   */
  private setupInputOwnership(node: Node): void {
    blockClickThrough(node);
    bindDialogRaiseOnPress(node);
    node.on(Node.EventType.TOUCH_START, this.stopTouchBubble, this);
    node.on(Node.EventType.TOUCH_MOVE, this.stopTouchBubble, this);
    node.on(Node.EventType.TOUCH_END, this.stopTouchBubble, this);
    node.on(Node.EventType.TOUCH_CANCEL, this.stopTouchBubble, this);
  }

  /** 停住触摸冒泡，让本次触摸只归本弹窗 */
  private stopTouchBubble(event: EventTouch): void {
    event.propagationStopped = true;
  }

  /** 关闭弹窗（幂等） */
  public close(): void {
    const node = this.node;
    this.node = null;
    this.renderedSignature = "";
    if (!node || !isValid(node)) return;
    AnimationHelper.stopTree(node);
    node.destroy();
  }
}
