import { _decorator, Button, Component, Node, Prefab } from "cc";
import AnimationHelper from "../../helpers/AnimationHelper";
import CursorManager from "../../core/CursorManager";
import { bindIcon } from "../../helpers/parts/dialog-primitives";
import GoodSlotView, { GOOD_SLOT_NODE_NAME } from "../base/GoodSlotView";
import { equipmentSlots } from "../../../configs/equipments";
import { getEquipment, wornIdOf } from "../../../configs/items";
import { cursorConfig, getGoodCursorStyle } from "../../../configs/cursor";
import { EQUIPMENT_TYPE } from "../../../types/good";
import type { Role } from "../../../entities/Role";

const { ccclass, property } = _decorator;

/** 背景动画（resources 下 plist 路径，不含扩展名）与循环片段参数 */
const BACKGROUND_ANIMATION = "ui/bgs/plist/sfx_700396_0";
const BACKGROUND_CLIP = "jewelry_box_background";
const BACKGROUND_FRAME_RATE = 12;

/**
 * 首饰盒弹窗**本体**组件（挂在 `ui/features/role/JewelryBoxDialog.prefab` 根节点）
 *
 * 根即背景动画，`Draggable` / `DialogFocusRaise` 与关闭键、10 个 `holy_*` 槽位全烘在 prefab：
 * 全部引用由编辑器逐项拖入本组件的 `@property`，运行时**不按节点名、不按路径查任何节点**，
 * 缺任一引用直接 fail-fast。本组件只播帧、填槽位数据、绑鼠标样式，
 * 不写静态几何 / 颜色 / 字号 / 图片帧。
 */
@ccclass("JewelryBoxBody")
export default class JewelryBoxBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（RoleInfoBody / FashionBody 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    JewelryBoxBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return JewelryBoxBody.prefab;
  }

  /** 右上角关闭键（`DialogCloseButton.prefab` 实例，编辑器拖入） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;

  /** 10 个首饰盒槽位（节点名 = EQUIPMENT_TYPE 的 holy_* 值，编辑器逐项拖入） */
  @property({ type: Node }) public holyRingNode: Node | null = null;
  @property({ type: Node }) public holyHandNode: Node | null = null;
  @property({ type: Node }) public holyHelmetNode: Node | null = null;
  @property({ type: Node }) public holyNecklaceNode: Node | null = null;
  @property({ type: Node }) public holyBraceletNode: Node | null = null;
  @property({ type: Node }) public holyFingerNode: Node | null = null;
  @property({ type: Node }) public holyBootsNode: Node | null = null;
  @property({ type: Node }) public holyBeltNode: Node | null = null;
  @property({ type: Node }) public holySwordNode: Node | null = null;
  @property({ type: Node }) public holyArmorNode: Node | null = null;

  /** 关闭键的 cc.Button（`DialogCloseButton` 实例现取） */
  public get closeButton(): Button | null {
    return this.closeButtonNode?.getComponent(Button) ?? null;
  }

  /** 槽位 key ↔ @property 字段名（一一对应，与 prefab 拖入的引用同序） */
  private slotEntries(): ReadonlyArray<readonly [EQUIPMENT_TYPE, Node | null]> {
    return [
      [EQUIPMENT_TYPE.HOLY_RING, this.holyRingNode],
      [EQUIPMENT_TYPE.HOLY_HAND, this.holyHandNode],
      [EQUIPMENT_TYPE.HOLY_HELMET, this.holyHelmetNode],
      [EQUIPMENT_TYPE.HOLY_NECKLACE, this.holyNecklaceNode],
      [EQUIPMENT_TYPE.HOLY_BRACELET, this.holyBraceletNode],
      [EQUIPMENT_TYPE.HOLY_FINGER, this.holyFingerNode],
      [EQUIPMENT_TYPE.HOLY_BOOTS, this.holyBootsNode],
      [EQUIPMENT_TYPE.HOLY_BELT, this.holyBeltNode],
      [EQUIPMENT_TYPE.HOLY_SWORD, this.holySwordNode],
      [EQUIPMENT_TYPE.HOLY_ARMOR, this.holyArmorNode],
    ];
  }

  /** `@property` 引用是否齐全（缺一件由控制器 fail-fast，不留手拼兜底） */
  public isComplete(): boolean {
    return this.missingRefs().length === 0;
  }

  /** 缺失的 @property 字段名清单（报错列出具体字段） */
  public missingRefs(): string[] {
    const missing: string[] = [];
    const props: ReadonlyArray<readonly [string, Node | null]> = [
      ["closeButtonNode", this.closeButtonNode],
      ...this.slotEntries(),
    ];
    for (const [name, node] of props) if (!node) missing.push(name);
    if (this.closeButtonNode && !this.closeButton) missing.push("closeButtonNode.cc.Button");
    return missing;
  }

  /** 背景动画必须在弹窗进入 UI 层后播放（同步帧动画早播会取不到 spriteFrame） */
  public playBackground(): void {
    AnimationHelper.playLoopAtlas(BACKGROUND_CLIP, this.node, BACKGROUND_ANIMATION, BACKGROUND_FRAME_RATE);
  }

  /**
   * 槽位内容指纹（角色 id + 十个 holy_* 槽穿着的装备 id）
   *
   * roleUpdate 每秒一帧都会走 RoleInfoDialog.updateAttributes → refresh()：若每帧都无条件
   * fillSlot → GoodSlotView.apply，apply 开头的 closeDetail() 会把正在显示的悬停详情
   * 一秒一次收掉（用户看到「详情弹窗 1~2 秒自动关闭」）。装备没变就整轮跳过，详情保持显示。
   */
  private signatureOf(role: Role): string {
    return `${role.id}:${this.slotEntries()
      .map(([type]) => wornIdOf(role.equipments[type]) ?? "")
      .join(",")}`;
  }

  /** 上一次渲染时的槽位内容指纹（空串 = 尚未渲染） */
  private renderedSignature = "";

  /** 角色装备变更时刷新十个槽位：装备没变就整轮跳过，保住悬停详情 */
  public refresh(role: Role): void {
    const signature = this.signatureOf(role);
    if (signature === this.renderedSignature) return;
    this.renderedSignature = signature;
    for (const [type, slot] of this.slotEntries()) {
      if (!slot) continue;
      this.fillSlot(type, slot, role);
    }
  }

  private fillSlot(type: EQUIPMENT_TYPE, slot: Node, role: Role): void {
    // 服务端配了底图就以服务端为准；没配时保留 prefab 烘死的底图，不把它清成透明
    const config = equipmentSlots.get(type);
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
    const equipment = getEquipment(wornIdOf(role.equipments[type]));
    view.apply({ good: equipment });
    if (equipment) {
      CursorManager.registerHover(slot, cursorConfig.priority.ui, () => getGoodCursorStyle(equipment.type));
    }
  }
}
