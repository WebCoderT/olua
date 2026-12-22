import { _decorator, Component, Label, Node, Prefab } from "cc";
import type { Role } from "../../../entities/Role";
import { Equipment, EQUIPMENT_TYPE, WornItem } from "../../../types/good";
import { bagMetaOf, getEquipment, wornIdOf } from "../../../configs/items";
import { goodShowAttributesLabel } from "../../../configs/good";
import type { BattleAttributes } from "../../../types/common";
import { getText } from "../../../configs/texts";
import { formatAttributeValue } from "../../helpers/parts/item-parts";
import GoodSlotView, { GOOD_SLOT_NODE_NAME } from "../common/GoodSlotView";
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
 * 装备槽类型集合（prefab 子节点名即 EQUIPMENT_TYPE；用于过滤非槽位子件）
 *
 * `jewelry_box` 已从装备槽改为首饰盒弹窗入口按钮，不承载装备穿戴 / 脱装，
 * 因此从装备槽集合中剔除；`EQUIPMENT_TYPE` 枚举本身不动（三端契约与角色存档仍含该键）。
 *
 * 不用 `Object.values`：客户端 tsconfig 的 lib 是 es5（#1517 类型检查报 TS2550），
 * 与 `ui/core/storage/role-cache.ts` 遍历同一个枚举的写法保持一致。
 */
const SLOT_TYPES = new Set<string>(
  (Object.keys(EQUIPMENT_TYPE) as Array<keyof typeof EQUIPMENT_TYPE>)
    .map((key) => EQUIPMENT_TYPE[key])
    .filter((type) => type !== EQUIPMENT_TYPE.JEWELRY_BOX),
);

/**
 * 右栏「基础属性」的行键与文案来源（#1851，06 稿 8 行；道攻 / 道防同批补齐）
 *
 * 行节点名 = 快照键；maxMp / critRate / combat 是 BattleAttributes 表外键
 * （Role 快照字段，roleUpdate 帧带回），文案与数值各有专属口径。
 * 攻击 / 防御三系各自成组（物→魔→道），战斗力恒在末行（数值色 jade）。
 */
const ROLE_ATTRIBUTE_ROWS: Array<keyof Role> = [
  "physicalAttack",
  "magicAttack",
  "taoistAttack",
  "physicalDefense",
  "magicDefense",
  "taoistDefense",
  "maxHp",
  "maxMp",
  "critRate",
  // #2202：暴伤 / 破甲 / 回血三行，紧跟暴击率；帧里都有值（破甲本批新接）
  "critDamage",
  "defIgnore",
  "hpRecover",
  "combat",
];

/** 行名称：BattleAttributes 六键走显示名表，maxMp / critRate / combat 走专属文案键 */
function attributeLabelOf(key: keyof Role): string {
  if (key === "maxMp") return getText("label_attr_max_mp");
  if (key === "critRate") return getText("label_attr_crit_rate");
  if (key === "critDamage") return getText("label_attr_crit_damage");
  if (key === "defIgnore") return getText("label_attr_def_ignore");
  if (key === "combat") return getText("label_attr_combat_power");
  return goodShowAttributesLabel.get(key as keyof BattleAttributes) ?? "";
}

/** 行数值：区间 / 单值走 formatAttributeValue（与背包详情同一口径），暴击率按百分比 */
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
 * 角色信息弹窗**本体** prefab 的运行时契约（#1517）
 * prefab 里固定节点名登记在此，是单测断言 prefab 结构的单一真相。
 * 组件引用走 prefab 序列化的 @property；这里只登记填数据时得按名字找的那几处。
 */
export const roleInfoDialogPrefab = {
  nodes: {
    inShowSlot: "in_show_slot",
    attributeTitle: "role_basic_attributes",
    attributeName: "name",
    attributeValue: "value",
  },
};

/**
 * 角色信息弹窗**本体**组件（#1512 后续：弹窗内容层 prefab 化）
 *
 * 本体是 `ui/prefabs/dialogs/RoleInfoDialog.prefab`，由 Game 场景的
 * `Game.roleInfoDialogPrefab` 静态注入（DialogFrame / NpcDialog 同一套，不走 resources.load）。
 * 弹窗外壳：prefab 根下第一枚子节点就是真的 `DialogFrame` 嵌套实例（#1717 嵌套真壳），
 * 运行时 `BaseDialog.openFrame` 建外层壳后由 `adoptNestedShell` 把整窗行为绑回外层。
 *
 * ## prefab 里能看到什么
 * 编辑器打开 prefab 会看到完整的一张「角色信息」：12 个装备槽（左 5 + 右 5 + 下 2）
 * + 1 枚首饰盒弹窗入口按钮、10 行基础属性（含道攻 / 道防）都是**可编辑的实体节点**，
 * 运行时只往这些节点里填数据。
 * prefab 里的加点段是历史遗留（功能已删除），不再被代码引用。
 *
 * ## 与旧代码路径的关系
 * #1856 起代码手拼路径整段删除：prefab 未注入或 @property 引用不全是编辑器配置错误，
 * `RoleInfoDialog` 直接 fail fast，不再静默画出第二套样式的弹窗。
 * 装备槽的右键脱装、属性刷新都走同一套数据层。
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

  @property({ type: Node })
  public inShowSlot: Node | null = null;
  /** 角色内观：衣服 / 武器节点（烘在 in_show_slot 下，运行时由 RoleInShowView 接管播帧） */
  @property({ type: Node })
  public clothInShowNode: Node | null = null;
  @property({ type: Node })
  public weaponInShowNode: Node | null = null;
  /** 左侧装备槽分组容器（5 格竖排） */
  @property({ type: Node })
  public leftSlots: Node | null = null;
  /** 右侧装备槽分组容器（5 格竖排） */
  @property({ type: Node })
  public rightSlots: Node | null = null;
  /** 底部装备槽分组容器（3 格横排） */
  @property({ type: Node })
  public bottomSlots: Node | null = null;
  /** 基础属性列表容器（标题 + 10 行；行节点名 = 运行时快照的 key） */
  @property({ type: Node })
  public attributeList: Node | null = null;

  /** 槽位节点（按装备槽类型索引）—— 是插槽底图，物品内容 GoodSlot 作为子节点挂进去 */
  private slots = new Map<EQUIPMENT_TYPE, Node>();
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


  protected onLoad() {
    // 预览块只在编辑器里看；运行时外壳由 DialogFrame 提供，留着会叠一层假底板/假标题
  }

  /** @property 引用是否齐全（缺一个就退回旧路径，避免半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return !!(
      this.inShowSlot &&
      this.leftSlots &&
      this.rightSlots &&
      this.bottomSlots &&
      this.attributeList
    );
  }

  /** 绑定角色数据：槽位交互、属性初值（只在弹窗首次打开时调一次） */
  public bind(role: Role, slots: RoleInfoSlotHandlers): void {
    this.bindSlots(role, slots);
    this.updateAttributes(role);
  }

  /**
   * 缓存复用弹窗时重刷全部数据：不重建节点、不重绑事件（事件在 bindSlots 里只挂一次）。
   * 12 槽的图标/边框按装备幂等刷新，代价远低于整窗 instantiate。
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
    if (!slot) return;
    this.fillSlot(type, slot, role.equipments[type]);
  }

  /** 基础属性刷新（装备变化 / roleUpdate 快照到达）；节点名见本文件的 roleInfoDialogPrefab 契约 */
  public updateAttributes(role: Role): void {
    const list = this.attributeList;
    if (!list) return;
    const nodes = roleInfoDialogPrefab.nodes;
    const title = list.getChildByName(nodes.attributeTitle)?.getComponent(Label);
    if (title) title.string = getText("label_attributes_base");
    ROLE_ATTRIBUTE_ROWS.forEach((key) => {
      const row = list.getChildByName(key);
      if (!row) return;
      const name = row.getChildByName(nodes.attributeName)?.getComponent(Label);
      if (name) name.string = attributeLabelOf(key);
      const value = row.getChildByName(nodes.attributeValue)?.getComponent(Label);
      if (value) value.string = attributeValueOf(role, key);
    });
  }

  /** 绑定三个分组的槽位（子节点名 = EQUIPMENT_TYPE；缺的槽位不补，prefab 是唯一来源） */
  private bindSlots(role: Role, handlers: RoleInfoSlotHandlers): void {
    this.slots.clear();
    this.slotRendered.clear();
    this.slotViews.clear();
    for (const group of [this.leftSlots, this.rightSlots, this.bottomSlots]) {
      if (!group) continue;
      for (const slot of group.children) {
        const name = slot.name as EQUIPMENT_TYPE;
        // 首饰盒是弹窗入口按钮，不是装备槽：只接左键开关首饰盒弹窗，不填装备 / 不绑右键脱装。
        if (name === EQUIPMENT_TYPE.JEWELRY_BOX) {
          bindPointerAction(
            slot,
            (button) => {
              if (button === "left") handlers.toggleJewelryBox();
            },
            this,
          );
          continue;
        }
        if (!SLOT_TYPES.has(name)) continue;
        const type = name;
        this.slots.set(type, slot);
        bindPointerAction(
          slot,
          (button) => {
            if (button === "right") handlers.unequip(type);
          },
          this,
        );
        this.fillSlot(type, slot, role.equipments[type]);
      }
    }
  }

  /**
   * 图标插槽宿主：槽容器（如 shinguard）下编辑器摆的 `slot_<type>` 嵌套实例（Slot.prefab 底图）。
   * 按具名节点读，prefab 是唯一来源；底图与槽名都是静态件，运行时不写、不覆盖。
   */
  private slotHostOf(slot: Node, type: EQUIPMENT_TYPE): Node {
    const host = slot.getChildByName(`slot_${type}`);
    if (!host) {
      throw new Error(`[role-info] ${type} 槽下缺 slot_${type} 插槽实例，prefab 配置错误`);
    }
    return host;
  }

  /** 刷新一个槽位的装备（指纹判重：装备与元数据没变就整槽跳过） */
  private fillSlot(type: EQUIPMENT_TYPE, slot: Node, worn: WornItem | null): void {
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

    // 插槽是插槽、物品是物品：slot_<type> 是编辑器摆好的底图插槽（prefab 唯一来源，
    // 底图与槽名都不在运行时改写）；GoodSlot 首次填入时实例化挂进去，之后换装只 apply / clear 复用。
    const host = this.slotHostOf(slot, type);
    let view = this.slotViews.get(type);
    if (!view) {
      const existing = host.getChildByName(GOOD_SLOT_NODE_NAME)?.getComponent(GoodSlotView);
      if (existing) {
        view = existing;
      } else {
        const goodSlot = GoodSlotView.instantiate();
        goodSlot.name = GOOD_SLOT_NODE_NAME;
        host.addChild(goodSlot);
        view = goodSlot.getComponent(GoodSlotView)!;
      }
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
