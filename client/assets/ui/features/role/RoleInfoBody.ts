import { _decorator, Button, Component, Label, Node, Prefab } from "cc";
import type { Role } from "../../../entities/Role";
import { Equipment, EQUIPMENT_TYPE, WornItem } from "../../../types/good";
import { bagMetaOf, getEquipment, wornIdOf } from "../../../configs/items";
import { getText } from "../../../configs/texts";
import { formatAttributeValue } from "../../helpers/parts/item-parts";
import GoodSlotView, { GOOD_SLOT_NODE_NAME } from "../base/GoodSlotView";
import { bindPointerAction } from "../../utils/input/Pointer";
import CursorManager from "../../core/CursorManager";
import { cursorConfig, getGoodCursorStyle } from "../../../configs/cursor";
import { computeLocalCombat } from "../../../configs/combat-power";

const { ccclass, property } = _decorator;

/** 装备槽的操作回调（右键脱下 / 点首饰盒按钮开关弹窗） */
export interface RoleInfoSlotHandlers {
  unequip: (type: EQUIPMENT_TYPE) => void;
  /** 点首饰盒按钮：打开/关闭首饰盒弹窗 */
  toggleJewelryBox: () => void;
}

/**
 * 行数值：区间 / 单值走 formatAttributeValue（与背包详情同一口径），暴击率按百分比
 */
function attributeValueOf(role: Role, key: keyof Role): string {
  // 暴击率 / 破甲是 0~1 比例，暴伤是倍率（1 = 暴击不额外增伤，1.13 = 卡片加了 13 个百分点）——
  // 三者都 ×100 按百分比显示（#2202）；基础暴击倍率已删，兜底必须是 1 而不是旧出厂值 1.5
  if (key === "critRate" || key === "defIgnore") {
    const value = key === "critRate" ? (role.critRate ?? 0) : (role.defIgnore ?? 0);
    return getText("skill_detail_value_percent", { value: +(value * 100).toFixed(2) });
  }
  if (key === "critDamage") {
    return getText("skill_detail_value_percent", { value: +((role.critDamage ?? 1) * 100).toFixed(2) });
  }
  // 战斗力本地现算（2026-12-15）：服务端不再推 combat，按 11 项属性 + 快照权重表算
  if (key === "combat") return String(computeLocalCombat(role));
  return formatAttributeValue(role[key] as readonly number[] | number);
}

/**
 * 角色信息弹窗**本体**组件（#1512 后续：弹窗内容层 prefab 化）
 *
 * 本体是 `ui/features/role/RoleInfoDialog.prefab`，由 Game 场景的
 * `Game.roleInfoDialogPrefab` 静态注入（DialogFrame / NpcDialog 同一套，不走 resources.load）。
 * 弹窗形态：**根即整窗** —— 底板 / `DialogCloseButton` / `Draggable` / `DialogFocusRaise`
 * 全烘在 prefab 根上，运行时由 `BaseDialog.openStaticRoot` 直接以本体根为弹窗，不再套壳。
 *
 * ## 节点契约（用户口径 2026-12-29：全部编辑器逐项拖入）
 * 装备槽、插槽底图、13 行属性**数值**（属性标题与「物理攻击 / 魔法攻击」等行名称文字全烘在
 * prefab 里，运行时一个字都不改）、7 个成长入口、首饰盒入口、右上角关闭键
 * 全部是 `@property`，由编辑器一个个拖给这个组件；运行时**不按节点名、不按路径查任何节点**。
 * 缺任一引用直接 fail-fast，报错列出具体字段名。
 */
@ccclass("RoleInfoBody")
export default class RoleInfoBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    RoleInfoBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return RoleInfoBody.prefab;
  }

  // #region 内观与整窗关闭键
  @property({ type: Node })
  public inShowSlot: Node | null = null;
  /** 角色内观：裸模静态内观节点（烘在 in_show_slot 下，运行时由 RoleInShowView 按 role:1 / role:2 后台配置装图与更新尺寸） */
  @property({ type: Node })
  public bodyInShowNode: Node | null = null;
  /** 角色内观：衣服 / 武器节点（烘在 in_show_slot 下，运行时由 RoleInShowView 接管装静态单图） */
  @property({ type: Node })
  public clothInShowNode: Node | null = null;
  @property({ type: Node })
  public weaponInShowNode: Node | null = null;
  /** 右上角关闭键（`DialogCloseButton.prefab` 实例，编辑器拖入） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** 关闭键的 cc.Button（DialogCloseButton 实例现取） */
  public get closeButton(): Button | null {
    return this.closeButtonNode?.getComponent(Button) ?? null;
  }
  /** 首饰盒入口按钮（jewelry_box 节点，左键开关首饰盒弹窗） */
  @property({ type: Node })
  public jewelryBoxNode: Node | null = null;
  // #endregion

  // #region 9 个装备槽容器 + 各自的 Slot.prefab 插槽底图宿主（含衣服；护肩 / 护腿已移除）
  @property({ type: Node }) public clothSlotNode: Node | null = null;
  @property({ type: Node }) public clothHostNode: Node | null = null;
  @property({ type: Node }) public weaponSlotNode: Node | null = null;
  @property({ type: Node }) public weaponHostNode: Node | null = null;
  @property({ type: Node }) public necklaceSlotNode: Node | null = null;
  @property({ type: Node }) public necklaceHostNode: Node | null = null;
  @property({ type: Node }) public ringSlotNode: Node | null = null;
  @property({ type: Node }) public ringHostNode: Node | null = null;
  @property({ type: Node }) public accessoriesSlotNode: Node | null = null;
  @property({ type: Node }) public accessoriesHostNode: Node | null = null;
  @property({ type: Node }) public helmetSlotNode: Node | null = null;
  @property({ type: Node }) public helmetHostNode: Node | null = null;
  @property({ type: Node }) public beltSlotNode: Node | null = null;
  @property({ type: Node }) public beltHostNode: Node | null = null;
  @property({ type: Node }) public wristbandSlotNode: Node | null = null;
  @property({ type: Node }) public wristbandHostNode: Node | null = null;
  @property({ type: Node }) public shoesSlotNode: Node | null = null;
  @property({ type: Node }) public shoesHostNode: Node | null = null;
  // #endregion

  // #region 13 行属性数值节点（行名称文字烘在 prefab 里，脚本不写）
  @property({ type: Node }) public physicalAttackValueNode: Node | null = null;
  @property({ type: Node }) public magicAttackValueNode: Node | null = null;
  @property({ type: Node }) public taoistAttackValueNode: Node | null = null;
  @property({ type: Node }) public physicalDefenseValueNode: Node | null = null;
  @property({ type: Node }) public magicDefenseValueNode: Node | null = null;
  @property({ type: Node }) public taoistDefenseValueNode: Node | null = null;
  @property({ type: Node }) public maxHpValueNode: Node | null = null;
  @property({ type: Node }) public maxMpValueNode: Node | null = null;
  @property({ type: Node }) public critRateValueNode: Node | null = null;
  @property({ type: Node }) public critDamageValueNode: Node | null = null;
  @property({ type: Node }) public defIgnoreValueNode: Node | null = null;
  @property({ type: Node }) public hpRecoverValueNode: Node | null = null;
  @property({ type: Node }) public combatValueNode: Node | null = null;
  // #endregion

  // #region 成长线入口按钮（entries 下七个 cc.Button 实例）
  @property({ type: Node }) public fashionEntryNode: Node | null = null;
  @property({ type: Node }) public titleEntryNode: Node | null = null;
  @property({ type: Node }) public nobleEntryNode: Node | null = null;
  @property({ type: Node }) public cardEntryNode: Node | null = null;
  @property({ type: Node }) public rankEntryNode: Node | null = null;
  @property({ type: Node }) public rebirthEntryNode: Node | null = null;
  @property({ type: Node }) public warsoulEntryNode: Node | null = null;
  // #endregion

  /** 槽位节点（按装备槽类型索引）—— 是插槽容器，物品内容 GoodSlot 挂在对应 HostNode 下 */
  private slots = new Map<EQUIPMENT_TYPE, Node>();
  /** 每个槽位对应的插槽底图宿主（编辑器拖入） */
  private hosts = new Map<EQUIPMENT_TYPE, Node>();
  /**
   * 每个槽位下的 GoodSlotView（插槽下挂的独立物品格，首次填入时实例化并复用）。
   * 图标 / 边框 / 角标 / 悬停详情全由它负责，这里只管槽位手势与底图。
   */
  private slotViews = new Map<EQUIPMENT_TYPE, GoodSlotView>();
  /**
   * 每个槽位上次渲染的装备指纹（id|icon）。缓存复用弹窗时装备没变就整槽跳过，
   * 不再重建图标 / 边框 / hover（那是开弹窗卡顿的来源）。
   * 带上 icon 是为了运营改物品图标配置后重开仍能刷新；场景切换 dispose prefab 时随组件一起清。
   */
  private slotRendered = new Map<EQUIPMENT_TYPE, string>();

  /** 装备槽对（类型 ↔ 容器节点 ↔ 插槽底图宿主），全部来自 @property */
  private get equipmentSlots(): Array<[EQUIPMENT_TYPE, Node | null, Node | null]> {
    return [
      [EQUIPMENT_TYPE.CLOTH, this.clothSlotNode, this.clothHostNode],
      [EQUIPMENT_TYPE.WEAPON, this.weaponSlotNode, this.weaponHostNode],
      [EQUIPMENT_TYPE.NECKLACE, this.necklaceSlotNode, this.necklaceHostNode],
      [EQUIPMENT_TYPE.RING, this.ringSlotNode, this.ringHostNode],
      [EQUIPMENT_TYPE.ACCESSORIES, this.accessoriesSlotNode, this.accessoriesHostNode],
      [EQUIPMENT_TYPE.HELMET, this.helmetSlotNode, this.helmetHostNode],
      [EQUIPMENT_TYPE.BELT, this.beltSlotNode, this.beltHostNode],
      [EQUIPMENT_TYPE.WRISTBAND, this.wristbandSlotNode, this.wristbandHostNode],
      [EQUIPMENT_TYPE.SHOES, this.shoesSlotNode, this.shoesHostNode],
    ];
  }

  /** 属性行（快照键 ↔ 数值文字节点），全部来自 @property；行名称文字全烘在 prefab 里 */
  private get attributeRows(): Array<[keyof Role, Node | null]> {
    return [
      ["physicalAttack", this.physicalAttackValueNode],
      ["magicAttack", this.magicAttackValueNode],
      ["taoistAttack", this.taoistAttackValueNode],
      ["physicalDefense", this.physicalDefenseValueNode],
      ["magicDefense", this.magicDefenseValueNode],
      ["taoistDefense", this.taoistDefenseValueNode],
      ["maxHp", this.maxHpValueNode],
      ["maxMp", this.maxMpValueNode],
      ["critRate", this.critRateValueNode],
      ["critDamage", this.critDamageValueNode],
      ["defIgnore", this.defIgnoreValueNode],
      ["hpRecover", this.hpRecoverValueNode],
      ["combat", this.combatValueNode],
    ];
  }

  /** 成长线入口对（key ↔ 按钮节点），全部来自 @property */
  public get entryNodes(): Array<[string, Node | null]> {
    return [
      ["fashion", this.fashionEntryNode],
      ["title", this.titleEntryNode],
      ["noble", this.nobleEntryNode],
      ["card", this.cardEntryNode],
      ["rank", this.rankEntryNode],
      ["rebirth", this.rebirthEntryNode],
      ["warsoul", this.warsoulEntryNode],
    ];
  }

  /** 缺失的 @property 字段名（供 fail-fast 精确报出，避免反复猜哪个没拖） */
  public missingRefs(): string[] {
    const missing: string[] = [];
    const check = (name: string, node: Node | null) => {
      if (!node) missing.push(name);
    };
    check("inShowSlot", this.inShowSlot);
    check("bodyInShowNode", this.bodyInShowNode);
    check("clothInShowNode", this.clothInShowNode);
    check("weaponInShowNode", this.weaponInShowNode);
    check("closeButtonNode", this.closeButtonNode);
    check("jewelryBoxNode", this.jewelryBoxNode);
    if (this.closeButtonNode && !this.closeButton) missing.push("closeButtonNode(需 cc.Button)");
    for (const [type, slot, host] of this.equipmentSlots) {
      check(`${type}SlotNode`, slot);
      check(`${type}HostNode`, host);
    }
    for (const [key, valueNode] of this.attributeRows) {
      check(`${key}ValueNode`, valueNode);
    }
    for (const [key, node] of this.entryNodes) check(`${key}EntryNode`, node);
    return missing;
  }

  /** @property 引用是否齐全（缺一件直接 fail-fast，不退回代码手拼） */
  public isComplete(): boolean {
    return this.missingRefs().length === 0;
  }

  /** 绑定角色数据：槽位交互、属性初值（只在弹窗首次打开时调一次） */
  public bind(role: Role, slots: RoleInfoSlotHandlers): void {
    this.bindSlots(role, slots);
    this.updateAttributes(role);
  }

  /**
   * 缓存复用弹窗时重刷全部数据：不重建节点、不重绑事件（事件在 bindSlots 里只挂一次）。
   * 8 槽的图标/边框按装备幂等刷新，代价远低于整窗 instantiate。
   */
  public refreshAll(role: Role): void {
    for (const [type] of this.slots) {
      this.updateEquipment(type, role);
    }
    this.updateAttributes(role);
  }

  /** 单个槽位刷新（换装后由 RoleInfoDialog.updateDialog 调用） */
  public updateEquipment(type: EQUIPMENT_TYPE, role: Role): void {
    const slot = this.slots.get(type);
    const host = this.hosts.get(type);
    if (!slot || !host) return;
    this.fillSlot(type, slot, host, role.equipments[type]);
  }

  /** 基础属性数值刷新（装备变化 / roleUpdate 快照到达）；只写 13 行数值，静态标题与行名一个字都不改 */
  public updateAttributes(role: Role): void {
    for (const [key, valueNode] of this.attributeRows) {
      const value = valueNode?.getComponent(Label);
      if (value) value.string = attributeValueOf(role, key);
    }
  }

  /** 绑定全部装备槽（容器与插槽底图宿主均由编辑器拖入；不按节点名查找） */
  private bindSlots(role: Role, handlers: RoleInfoSlotHandlers): void {
    this.slots.clear();
    this.hosts.clear();
    this.slotRendered.clear();
    this.slotViews.clear();
    // 首饰盒是弹窗入口按钮，不是装备槽：只接左键开关首饰盒弹窗，不填装备 / 不绑右键脱装。
    if (this.jewelryBoxNode) {
      bindPointerAction(
        this.jewelryBoxNode,
        (button) => {
          if (button === "left") handlers.toggleJewelryBox();
        },
        this,
      );
    }
    for (const [type, slot, host] of this.equipmentSlots) {
      if (!slot || !host) continue;
      this.slots.set(type, slot);
      this.hosts.set(type, host);
      bindPointerAction(
        slot,
        (button) => {
          if (button === "right") handlers.unequip(type);
        },
        this,
      );
      this.fillSlot(type, slot, host, role.equipments[type]);
    }
  }

  /** 刷新一个槽位的装备（指纹判重：装备与元数据没变就整槽跳过） */
  private fillSlot(type: EQUIPMENT_TYPE, slot: Node, host: Node, worn: WornItem | null): void {
    // #2220：穿戴件从 #816 起就是 WornItem（带 bound / from），详情弹窗的「已绑定」与
    // 掉落溯源全靠这份 meta —— 背包格子传了、这里此前只取裸 id 没传，于是「穿上就没了」。
    const equipment: Equipment | null = getEquipment(wornIdOf(worn));
    const meta = bagMetaOf(worn);
    // 指纹纳入绑定与溯源：同 id/icon 但来源不同的两件装备互换，也要重建图标并重绑详情。
    const origin = meta.from;
    const metaKey = `${meta.bound === true ? "b" : ""}|${origin?.role ?? ""}|${origin?.monster ?? ""}|${origin?.at ?? ""}`;
    // 幂等：装备（含图标配置 + 元数据）没变就整槽跳过。首次 / 换装才走下面的重建。
    // 指纹带 id + icon（图标由配置实时解析，运营换图后重开即生效）。
    const fingerprint = equipment ? `${equipment.id}|${equipment.icon ?? ""}|${metaKey}` : metaKey;
    if (this.slotRendered.get(type) === fingerprint) return;
    this.slotRendered.set(type, fingerprint);

    // 插槽是插槽、物品是物品：host 是编辑器摆好的底图插槽（prefab 唯一来源，
    // 底图与槽名都不在运行时改写）；GoodSlot 首次填入时实例化挂进去，之后换装只 apply / clear 复用。
    let view = this.slotViews.get(type);
    if (!view) {
      const goodSlot = GoodSlotView.instantiate();
      goodSlot.name = GOOD_SLOT_NODE_NAME;
      host.addChild(goodSlot);
      view = goodSlot.getComponent(GoodSlotView)!;
      if (!view.isComplete()) {
        throw new Error(`[role-info] ${type} 下 ${GOOD_SLOT_NODE_NAME} 四件节点缺 Sprite / Label 组件`);
      }
      this.slotViews.set(type, view);
    }

    CursorManager.unregisterHover(slot);
    if (equipment) {
      // 传 meta（#2220）：穿戴件的绑定与掉落溯源与背包格子同源，详情弹窗据此显示。
      view.apply({ good: equipment, meta });
      CursorManager.registerHover(slot, cursorConfig.priority.ui, () => getGoodCursorStyle(equipment.type));
    } else {
      view.clear();
    }
  }
}
