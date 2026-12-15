import { _decorator, Component, Label, Node, Prefab, Sprite } from "cc";
import type { Role } from "../../../entities/Role";
import { Equipment, EQUIPMENT_TYPE } from "../../../types/good";
import type { AttrPointKey } from "../../../types/role";
import { ATTR_POINT_KEYS } from "../../../types/role";
import { equipmentSlots } from "../../../configs/equipments";
import { getEquipment, wornIdOf } from "../../../configs/items";
import { goodShowAttributesLabel } from "../../../configs/good";
import type { BattleAttributes } from "../../../types/common";
import { getText } from "../../../configs/texts";
import { formatAttributeValue } from "../../helpers/parts/item-parts";
import GameUiHelper from "../../helpers/GameUiHelper";
import UiHelper from "../../helpers/UiHelper";
import ToneButton from "../common/ToneButton";
import { bindPointerAction } from "../../utils/input/Pointer";
import CursorManager from "../../core/CursorManager";
import { cursorConfig, getGoodCursorStyle } from "../../../configs/cursor";
import { computeLocalCombat } from "../../../configs/combat-power";

const { ccclass, property } = _decorator;

/** 装备槽的操作回调（右键脱下 / 角标左键一键换上更好的） */
export interface RoleInfoSlotHandlers {
  unequip: (type: EQUIPMENT_TYPE) => void;
  equipBetter: (type: EQUIPMENT_TYPE) => void;
}

/** 属性加点段的回调（「＋」加一点 / 洗点，业务在 RoleInfoDialog；#1851 起加点内联进本弹窗） */
export interface RoleInfoAllocHandlers {
  allocate: (key: AttrPointKey) => void;
  reset: () => void;
}

/**
 * 装备槽类型集合（prefab 子节点名即 EQUIPMENT_TYPE；用于过滤非槽位子件）
 *
 * 不用 `Object.values`：客户端 tsconfig 的 lib 是 es5（#1517 类型检查报 TS2550），
 * 与 `ui/core/storage/role-cache.ts` 遍历同一个枚举的写法保持一致。
 */
const SLOT_TYPES = new Set<string>((Object.keys(EQUIPMENT_TYPE) as Array<keyof typeof EQUIPMENT_TYPE>).map((key) => EQUIPMENT_TYPE[key]));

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
  "combat",
];

/** 行名称：BattleAttributes 六键走显示名表，maxMp / critRate / combat 走专属文案键 */
function attributeLabelOf(key: keyof Role): string {
  if (key === "maxMp") return getText("label_attr_max_mp");
  if (key === "critRate") return getText("label_attr_crit_rate");
  if (key === "combat") return getText("label_attr_combat_power");
  return goodShowAttributesLabel.get(key as keyof BattleAttributes) ?? "";
}

/** 行数值：区间 / 单值走 formatAttributeValue（与背包详情同一口径），暴击率按百分比 */
function attributeValueOf(role: Role, key: keyof Role): string {
  if (key === "critRate") {
    return getText("skill_detail_value_percent", { value: +((role.critRate ?? 0) * 100).toFixed(2) });
  }
  // 战斗力本地现算（2026-12-15）：服务端不再推 combat，按 11 项属性 + 快照权重表算
  if (key === "combat") return String(computeLocalCombat(role));
  return formatAttributeValue(role[key] as readonly number[] | number);
}

/**
 * 角色信息弹窗**本体**组件（#1512 后续：弹窗内容层 prefab 化）
 *
 * 本体是 `ui/prefabs/dialogs/RoleInfoDialog.prefab`，由 Game 场景的
 * `Game.roleInfoDialogPrefab` 静态注入（DialogFrame / NpcDialog 同一套，不走 resources.load）。
 * 弹窗外壳：prefab 根下第一枚子节点就是真的 `DialogFrame` 嵌套实例（#1717 嵌套真壳），
 * 运行时 `BaseDialog.openFrame` 建外层壳后由 `adoptNestedShell` 把整窗行为绑回外层。
 *
 * ## prefab 里能看到什么
 * 编辑器打开 prefab 会看到完整的一张「角色信息」：13 个装备槽（左 5 + 右 5 + 下 3）、
 * 10 行基础属性（含道攻 / 道防）、属性加点段（分隔线 + 段头 + 洗点键）都是**可编辑的实体节点**，运行时
 * 只往这些节点里填数据，不再按配置重建。加点四行是数据驱动的（角色快照），挂进
 * `role_alloc_rows` 容器（#1851）。
 *
 * ## 与旧代码路径的关系
 * #1856 起代码手拼路径整段删除：prefab 未注入或 @property 引用不全是编辑器配置错误，
 * `RoleInfoDialog` 直接 fail fast，不再静默画出第二套样式的弹窗。
 * 装备槽的右键脱装 / 角标一键换装、属性与加点刷新、洗点确认都走同一套数据层。
 */
/**
 * 角色信息弹窗**本体** prefab 的运行时契约（#1517）
 *
 * 与 `DialogFrame.ts` 的 dialogFramePrefab 同一套做法：prefab 里的固定节点名登记在这里，
 * 是单测断言 prefab 结构的单一真相（改层级 / 重命名节点要同步这里，否则守点红）。
 *
 * 组件引用（13 个装备槽分组、属性列表、属性加点段）**不走名字查找**，而是 prefab 序列化的
 * @property；这里只登记 RoleInfoBody 填数据时不得不按名字找的那几处。
 */
export const roleInfoDialogPrefab = {
  nodes: {
    /** 内观容器（RoleInShowView 挂进来；prefab 里自带一块只在编辑器可见的占位） */
    inShowSlot: "in_show_slot",
    /** 属性列表的分组标题（文案见 texts.label_attributes_base） */
    attributeTitle: "role_basic_attributes",
    /** 属性行内的名称与数值（行节点名 = 运行时快照的 key，值是运行时快照） */
    attributeName: "name",
    attributeValue: "value",
    /** 属性加点段的段头标题与可用点数（#1851） */
    allocTitle: "role_alloc_title",
    allocPoints: "role_alloc_points",
    /** 加点四行的容器（静态四行已在 prefab 里，运行时只填数据/绑点击，不再动态建行） */
    allocRows: "role_alloc_rows",
    /** 加点段的静态行容器：四行铺在这里，顺序 = ATTR_POINT_KEYS（#1851 静态化） */
    allocStaticGrid: "role_alloc_static_grid",
  },
};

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
  /** 属性加点段的段标题（#1856 改 @property 引用：getChildByName 层级假设太脆） */
  @property({ type: Node })
  public allocTitleNode: Node | null = null;
  /** 属性加点段：可用点数（`alloc_points` 的 Label 现取） */
  @property({ type: Node })
  public allocPointsNode: Node | null = null;
  /** 加点四行的容器（行是数据驱动的，运行时挂） */
  @property({ type: Node })
  public allocRows: Node | null = null;
  /** 「洗 点」按钮（ToneButton 实例，danger 档；点击走 ConfirmDialog 两步确认） */
  @property({ type: Node })
  public resetButton: Node | null = null;

  /** 槽位节点（按装备槽类型索引） */
  private slots = new Map<EQUIPMENT_TYPE, Node>();
  /** 「更好装备」提示角标（按槽位类型索引；updateSlot 清格子后重挂） */
  private hints = new Map<EQUIPMENT_TYPE, Node>();
  /**
   * 每个槽位上次渲染的装备指纹（id|icon）。缓存复用弹窗时装备没变就整槽跳过，
   * 不再 clearChildren + createGood 重建图标 / 边框 / hover（那是开弹窗卡顿的来源）。
   * 带上 icon 是为了运营改物品图标配置后重开仍能刷新；场景切换 dispose prefab 时随组件一起清。
   */
  private slotRendered = new Map<EQUIPMENT_TYPE, string>();

  /** 可用点数（右对齐；加完点 / 洗点只改这一处） */
  public get allocPoints(): Label | null {
    return this.allocPointsNode?.getComponent(Label) ?? null;
  }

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
      this.attributeList &&
      this.allocTitleNode &&
      this.allocPoints &&
      this.allocRows &&
      this.resetButton
    );
  }

  /** 绑定角色数据：槽位交互、加点段、属性初值（只在弹窗首次打开时调一次） */
  public bind(role: Role, slots: RoleInfoSlotHandlers, alloc: RoleInfoAllocHandlers): void {
    this.bindSlots(role, slots);
    this.bindAlloc(alloc);
    this.updateAttributes(role);
    this.updateAlloc(role);
  }

  /**
   * 缓存复用弹窗时重刷全部数据：不重建节点、不重绑事件（事件在 bindSlots/bindAlloc 里只挂一次）。
   * 13 槽的图标/边框按装备幂等刷新，属性与加点走各自的 dirty check，代价远低于整窗 instantiate。
   */
  public refreshAll(role: Role): void {
    for (const [type] of this.slots) {
      this.updateEquipment(type, role);
    }
    this.updateAttributes(role);
    this.updateAlloc(role);
  }

  /** 单个槽位刷新（换装后由 RoleInfoDialog.updateDialog 调用） */
  public updateEquipment(type: EQUIPMENT_TYPE, role: Role): void {
    const slot = this.slots.get(type);
    if (!slot) return;
    this.fillSlot(type, slot, getEquipment(wornIdOf(role.equipments[type])));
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

  /**
   * 属性加点段刷新（#1851）：可用点数 + 段标题防漂移重写 + 四行就地重建
   *
   * 加点 / 洗点回执与 roleUpdate 快照（另一台设备加点）都走这里：数据每次现读
   * 角色快照，重建出来就是最新状态（不在本地加一 —— 那是第二个真相）。
   * 四行挂在 prefab 的 role_alloc_rows 容器（纵向 Layout 自动排），重开弹窗不丢滚动位
   * —— 根本没有滚动，四行一屏放得下。
   */
  public updateAlloc(role: Role): void {
    if (!this.allocRows) return;
    // 段标题的文案唯一来源仍是 texts（prefab 里烘的是同一份，运行时再写一次防漂移）；
    // #1856 起段标题走 @property 引用，不再 `attributeList.parent.getChildByName` ——
    // 那是「标题与列表同挂 root」的层级假设，prefab 层级一动就静默拿 null
    const allocTitle = this.allocTitleNode?.getComponent(Label);
    if (allocTitle) allocTitle.string = getText("label_role_alloc_title");
    // #1856 dirty check：roleUpdate 快照在战斗中高频到达（hp/mp 每次变化都触发
    // updateAttributes → updateAlloc），四行与点数没变就别拆了重建
    const key = JSON.stringify({ points: role.attrPoints ?? 0, attrs: ATTR_POINT_KEYS.map((k) => role.attrs?.[k] ?? 0) });
    if (key === this.lastAllocKey) return;
    this.lastAllocKey = key;
    if (this.allocPoints) this.allocPoints.string = getText("label_role_alloc_points", { points: role.attrPoints ?? 0 });
    // 静态四行只写两个文本（名称防漂移 + 已分配点数），样式与点击在 prefab / bind 里定死。
    if (this.allocStaticRows) {
      ATTR_POINT_KEYS.forEach((k, i) => {
        const row = this.allocStaticRows![i];
        if (!row) return;
        if (row.name) row.name.string = getText(`label_attr_${k}`);
        if (row.value) row.value.string = String(role.attrs?.[k] ?? 0);
      });
    }
  }

  /** 上次 updateAlloc 渲染的数据指纹（#1856 dirty check；undefined = 首帧必渲染） */
  private lastAllocKey: string | undefined;

  /** 按当前背包刷新所有槽位的「更好装备」角标（RoleInfoDialog.refreshHints 转交） */
  public refreshHints(hasBetter: (type: EQUIPMENT_TYPE) => boolean): void {
    this.hints.forEach((hint, type) => {
      hint.active = hasBetter(type);
    });
  }

  /** 洗点键 + 「＋」回调接线（由 bind 注入，业务在 RoleInfoDialog） */
  private bindAlloc(alloc: RoleInfoAllocHandlers): void {
    this.allocateOf = alloc.allocate;
    // 静态四行：按 prefab 里的固定顺序取（row_1..4 ↔ ATTR_POINT_KEYS），整行点击 = 加一点。
    // 只在这里解析 / 绑定一次，updateAlloc 只填文本（缓存复用不重复绑）。
    const grid = this.allocRows?.getChildByName(roleInfoDialogPrefab.nodes.allocStaticGrid);
    this.allocStaticRows = null;
    if (grid && grid.children.length >= ATTR_POINT_KEYS.length) {
      const rows: Array<{ name: Label | null; value: Label | null }> = [];
      // 每行固定三个子进程：[0] 底板 plate、[1] 名称 name、[2] 数值 value（prefab 烘死的顺序）
      grid.children.slice(0, ATTR_POINT_KEYS.length).forEach((rowNode, i) => {
        const key = ATTR_POINT_KEYS[i];
        rows.push({
          name: rowNode.children[1]?.getComponent(Label) ?? null,
          value: rowNode.children[2]?.getComponent(Label) ?? null,
        });
        bindPointerAction(rowNode, () => this.allocateOf?.(key), this);
      });
      this.allocStaticRows = rows;
    }
    const tone = this.resetButton?.getComponent(ToneButton);
    if (tone) {
      tone.onTap(alloc.reset, this);
      return;
    }
    // ToneButton 组件缺失时仍保证按钮可点（prefab 半残不让弹窗打不开的那条纪律）；
    // 走 bindPointerAction 而不是裸 node.on —— 鼠标通道的命中登记（trackUiPress）在它里面
    const node = this.resetButton;
    if (!node) return;
    bindPointerAction(node, () => alloc.reset(), this);
  }

  /** 由 bind 注入的「＋」回调（静态加点行点击时要用） */
  private allocateOf: ((key: AttrPointKey) => void) | null = null;

  /**
   * prefab 里静态的加点四行（`role_alloc_static_grid_row_1..4`，顺序 = ATTR_POINT_KEYS）。
   * 行样式（大圆角卡片 / 金边 / 白字名 / 金色数值）全在 prefab，运行时只填 name/value
   * 两个 Label 的文本 + 整行点击加点 —— 不再 removeAllChildren + createAttrAllocRow
   * （那是另一套窄行样式，与 prefab 里看到的不一致，#静态化）。
   * bind 时按子节点顺序解析一次；缺件返回 null，updateAlloc 跳过不崩。
   */
  private allocStaticRows: Array<{ name: Label | null; value: Label | null }> | null = null;

  /** 绑定三个分组的槽位（子节点名 = EQUIPMENT_TYPE；缺的槽位不补，prefab 是唯一来源） */
  private bindSlots(role: Role, handlers: RoleInfoSlotHandlers): void {
    this.slots.clear();
    this.hints.clear();
    this.slotRendered.clear();
    this.equipBetterOf = handlers.equipBetter;
    for (const group of [this.leftSlots, this.rightSlots, this.bottomSlots]) {
      if (!group) continue;
      for (const slot of group.children) {
        const type = slot.name as EQUIPMENT_TYPE;
        if (!SLOT_TYPES.has(type)) continue;
        this.slots.set(type, slot);
        bindPointerAction(
          slot,
          (button) => {
            if (button === "right") handlers.unequip(type);
          },
          this,
        );
        this.fillSlot(type, slot, getEquipment(wornIdOf(role.equipments[type])));
      }
    }
  }

  /**
   * 刷新一个槽位的装备图标（「更好装备」角标常驻、只切显隐，#1856）
   *
   * 旧实现每次 clearChildren 整格再重建角标、用 previous 变量手工保存显隐 ——
   * 旧实现与「常驻子节点只切显隐」的通用策略不一致且更绕（#1856 统一成常驻切显隐）；
   * 角标的点击接线也只在首建时做一次。
   */
  private fillSlot(type: EQUIPMENT_TYPE, slot: Node, equipment: Equipment | null): void {
    // 幂等：装备（含图标配置）没变就整槽跳过。首次 / 换装才走下面的重建。
    // 指纹带 id + icon（图标由配置实时解析，运营换图后重开即生效）。
    const fingerprint = equipment ? `${equipment.id}|${equipment.icon ?? ""}` : "";
    if (this.slotRendered.get(type) === fingerprint) return;
    this.slotRendered.set(type, fingerprint);
    const hint = this.hints.get(type) ?? null;
    for (const child of Array.from(slot.children)) {
      if (child !== hint) child.removeFromParent();
    }
    // 槽位名小字（稿 .eslot 的 tiny dim）：prefab 烘的是 06 稿默认名，快照
    // equipmentSlots.label 才是唯一真相（运营改名后重进即生效）
    const label = slot.parent?.getChildByName(`slot_label_${type}`)?.getComponent(Label);
    if (label) {
      const snapshot = equipmentSlots.get(type);
      if (snapshot?.label) label.string = snapshot.label;
    }
    CursorManager.unregisterHover(slot);
    if (equipment) {
      GameUiHelper.createGood(slot, equipment);
      CursorManager.registerHover(slot, cursorConfig.priority.ui, () => getGoodCursorStyle(equipment.type));
    }
    if (!hint) {
      const created = GameUiHelper.createEquipmentUpgradeHint();
      bindPointerAction(
        created,
        (button) => {
          if (button === "left") this.equipBetterOf?.(type);
        },
        this,
      );
      slot.addChild(created);
      this.hints.set(type, created);
    }
    // 槽位底图以服务端下发为准（prefab 里的图只是编辑器预览；运营换图后重开即生效）
    const config = equipmentSlots.get(type);
    const sprite = slot.getComponent(Sprite);
    if (config && sprite) {
      UiHelper.loadSprite(config.imageSrc, (frame) => {
        if (sprite.isValid) sprite.spriteFrame = frame;
      });
    }
  }

  /** 由 bind 注入的一键换装回调（fillSlot 里的角标点击要用） */
  private equipBetterOf: ((type: EQUIPMENT_TYPE) => void) | null = null;
}
