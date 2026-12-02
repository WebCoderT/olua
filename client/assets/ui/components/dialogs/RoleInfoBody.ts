import { _decorator, Component, Label, Node, Prefab, Sprite } from "cc";
import type { Role } from "../../../entities/Role";
import { Equipment, EQUIPMENT_TYPE } from "../../../types/good";
import { equipmentSlots } from "../../../configs/equipments";
import { getEquipment, wornIdOf } from "../../../configs/items";
import { goodShowAttributesLabel } from "../../../configs/good";
import { roleInfoDialogPrefab } from "../../../configs/layout/dialogs";
import { formatAttributeValue } from "../../helpers/parts/item-parts";
import { getText } from "../../../configs/texts";
import GameUiHelper from "../../helpers/GameUiHelper";
import UiHelper from "../../helpers/UiHelper";
import ToneButton from "../common/ToneButton";
import RatioBar from "../common/RatioBar";
import { nobleDisplayTextOf } from "../../../configs/noble-display";
import { bindPointerAction } from "../../utils/input/Pointer";
import { blockClickThrough } from "../../utils/input/UiHit";
import { clearChildren } from "../../utils/node/NodeTree";
import CursorManager from "../../core/CursorManager";
import { cursorConfig, getGoodCursorStyle } from "../../../configs/cursor";

const { ccclass, property } = _decorator;

/** 角色信息弹窗里装备槽的操作回调（右键脱下 / 角标左键一键换上更好的） */
export interface RoleInfoSlotHandlers {
  unequip: (type: EQUIPMENT_TYPE) => void;
  equipBetter: (type: EQUIPMENT_TYPE) => void;
}

/** 四个入口按钮的点击回调与文案（文案来自 configs/layout/dialogs） */
export interface RoleInfoEntryHandlers {
  attr: () => void;
  social: () => void;
  fashion: () => void;
  /** 转生（#1781）：门槛 / 倍率 / 掉级后的等级都在确认框里说清楚 */
  rebirth: () => void;
  attrText: string;
  socialText: string;
  fashionText: string;
  rebirthText: string;
}

/**
 * 装备槽类型集合（prefab 子节点名即 EQUIPMENT_TYPE；用于过滤非槽位子件）
 *
 * 不用 `Object.values`：客户端 tsconfig 的 lib 是 es5（#1517 类型检查报 TS2550），
 * 与 `ui/core/storage/role-cache.ts` 遍历同一个枚举的写法保持一致。
 */
const SLOT_TYPES = new Set<string>((Object.keys(EQUIPMENT_TYPE) as Array<keyof typeof EQUIPMENT_TYPE>).map((key) => EQUIPMENT_TYPE[key]));

/**
 * 角色信息弹窗**本体**组件（#1512 后续：弹窗内容层 prefab 化）
 *
 * 本体是 `ui/prefabs/dialogs/RoleInfoDialog.prefab`，由 Game 场景的
 * `Game.roleInfoDialogPrefab` 静态注入（DialogFrame / NpcDialog 同一套，不走 resources.load）。
 * 弹窗外壳由 `GameUiHelper.createDialog` 实例化 `DialogFrame.prefab` ——
 * 与 MapPreviewDialog 同口径：这里只承载
 * 「角色信息弹窗独有」的内容层，不复制第二份壳。
 *
 * ## prefab 里能看到什么
 * 编辑器打开 prefab 会看到完整的一张「角色信息」：`editor_preview` 子节点里放的是
 * 仅供预览的底板 / 标题 / 眉题 / 关闭键 / 内观占位与「自动穿戴」勾选行
 * （运行时 `onLoad` 整块隐藏，外壳由 DialogFrame 提供）；真实内容（13 个装备槽、
 * 8 行基础属性、属性 / 社交 / 时装三个入口按钮）全部是**可编辑的实体节点**，
 * 运行时只往这些节点里填数据，不再按配置重建。
 *
 * ## 与旧代码路径的关系
 * `RoleInfoDialog` 优先实例化本 prefab；prefab 未注入或 @property 引用不全时
 * 退回原来的「代码手拼」路径（与 MapPreviewDialog 的降级口径一致，不让弹窗打不开）。
 * 装备槽的右键脱装 / 角标一键换装、属性刷新、入口按钮点击都走同一套数据层。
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
  /** 左侧装备槽分组容器（5 格竖排） */
  @property({ type: Node })
  public leftSlots: Node | null = null;
  /** 右侧装备槽分组容器（5 格竖排） */
  @property({ type: Node })
  public rightSlots: Node | null = null;
  /** 底部装备槽分组容器（3 格横排） */
  @property({ type: Node })
  public bottomSlots: Node | null = null;
  /** 基础属性列表容器（标题 + 8 行；行节点名 = BattleAttributes 的 key） */
  @property({ type: Node })
  public attributeList: Node | null = null;
  /** 「属 性」入口按钮 */
  @property({ type: Node })
  public attrButton: Node | null = null;
  /** 「社 交」入口按钮 */
  @property({ type: Node })
  public socialButton: Node | null = null;
  /** 「时 装」入口按钮 */
  @property({ type: Node })
  public fashionButton: Node | null = null;
  /** 「转 生」入口按钮（#1781；没有下一转时隐藏，不灰着摆一颗点了没反应的按钮） */
  @property({ type: Node })
  public rebirthButton: Node | null = null;

  /**
   * 贵族 / 充值进度 / 转生信息区的五个**数据出口**（#1810）
   *
   * prefab 里摆的是 TextLabel / Circle / RoundPlate / RatioBar 实例，静态外观全归 prefab；
   * 这里只按节点拿组件写字符串 / 传 ratio —— 不 setPosition / setContentSize / 改颜色。
   * 跨 prefab 引用不到实例内部组件，所以一律按 `@property({type: Node})` 拿占位节点现取。
   */
  @property({ type: Node })
  public nobleBadgeGlyphNode: Node | null = null;
  @property({ type: Node })
  public nobleTierNode: Node | null = null;
  @property({ type: Node })
  public nobleProgressNode: Node | null = null;
  @property({ type: Node })
  public nobleRebirthNode: Node | null = null;
  @property({ type: Node })
  public nobleProgressBarNode: Node | null = null;

  /** 槽位节点（按装备槽类型索引） */
  private slots = new Map<EQUIPMENT_TYPE, Node>();
  /** 「更好装备」提示角标（按槽位类型索引；updateSlot 清格子后重挂） */
  private hints = new Map<EQUIPMENT_TYPE, Node>();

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
      this.attrButton &&
      this.socialButton &&
      this.fashionButton &&
      this.rebirthButton &&
      this.nobleBadgeGlyphNode &&
      this.nobleTierNode &&
      this.nobleProgressNode &&
      this.nobleRebirthNode &&
      this.nobleProgressBarNode
    );
  }

  /** 绑定角色数据：槽位交互、入口按钮、属性初值（只在弹窗打开时调一次） */
  public bind(role: Role, entries: RoleInfoEntryHandlers, slots: RoleInfoSlotHandlers): void {
    this.bindEntry(this.attrButton, entries.attrText, entries.attr);
    this.bindEntry(this.socialButton, entries.socialText, entries.social);
    this.bindEntry(this.fashionButton, entries.fashionText, entries.fashion);
    this.bindEntry(this.rebirthButton, entries.rebirthText, entries.rebirth);
    // 没有下一转时**不隐藏**：点了会提示「暂未开放」（见 RoleInfoDialog），
    // 隐藏会让玩家以为这是个 bug —— 找不到入口比看到一句说明更难排查
    this.bindSlots(role, slots);
    this.updateAttributes(role);
  }

  /** 单个槽位刷新（换装后由 RoleInfoDialog.updateDialog 调用） */
  public updateEquipment(type: EQUIPMENT_TYPE, role: Role): void {
    const slot = this.slots.get(type);
    if (!slot) return;
    this.fillSlot(type, slot, getEquipment(wornIdOf(role.equipments[type])));
  }

  /** 属性列表刷新（装备变化 / roleUpdate 快照到达）；节点名见 configs 的 roleInfoDialogPrefab 契约 */
  public updateAttributes(role: Role): void {
    const list = this.attributeList;
    if (!list) return;
    const nodes = roleInfoDialogPrefab.nodes;
    const title = list.getChildByName(nodes.attributeTitle)?.getComponent(Label);
    if (title) title.string = getText("label_attributes_base");
    goodShowAttributesLabel.forEach((labelText, key) => {
      const row = list.getChildByName(key);
      if (!row) return;
      const name = row.getChildByName(nodes.attributeName)?.getComponent(Label);
      if (name) name.string = labelText;
      const value = row.getChildByName(nodes.attributeValue)?.getComponent(Label);
      if (value) value.string = formatAttributeValue(role[key]);
    });
    this.updateNobleInfo(role);
  }

  /**
   * 贵族 / 充值进度 / 转生行（#1810）：只给 prefab 传数据。
   *
   * 文案与比例由 `nobleDisplayTextOf` 从角色快照 + `nobles` 配置段算好，
   * 本方法不创建节点、不改任何几何 / 颜色 / 字号，也不做特权判定。
   */
  public updateNobleInfo(role: Role): void {
    const text = nobleDisplayTextOf(role);
    const setText = (node: Node | null, value: string) => {
      const label = node?.getComponent(Label);
      if (label) label.string = value;
    };
    setText(this.nobleBadgeGlyphNode, text.badge);
    setText(this.nobleTierNode, text.tier);
    setText(this.nobleProgressNode, text.progress);
    setText(this.nobleRebirthNode, text.rebirth);
    this.nobleProgressBarNode?.getComponent(RatioBar)?.setRatio(text.ratio);
  }

  /** 按当前背包刷新所有槽位的「更好装备」角标（RoleInfoDialog.refreshHints 转交） */
  public refreshHints(hasBetter: (type: EQUIPMENT_TYPE) => boolean): void {
    this.hints.forEach((hint, type) => {
      hint.active = hasBetter(type);
    });
  }

  /**
   * 入口按钮：文案与 ghost 档位来自 configs（由调用方传 layout.text），这里只写文案与绑点击
   *
   * 鼠标通道的命中拦截显式补一次（与 ToneButton.start 里那次重复也算幂等）：
   * 组件的 start 接线审计看不见，而这里直接 `node.on(TOUCH_END)` 是明确的点击元素 ——
   * 不登记的话，鼠标点在入口上会穿透到下层 HUD（audit-ui-click-through 第一项就是查这个）。
   */
  private bindEntry(node: Node | null, text: string, handler: () => void): void {
    if (!node) return;
    blockClickThrough(node);
    this.setEntryText(node, text);
    node.on(Node.EventType.TOUCH_END, handler, this);
  }

  /** 入口按钮文案（RoleInfoDialog 传 layout.text；单独开一个方法便于测试断言） */
  public setEntryText(node: Node | null, text: string): void {
    if (!node) return;
    const tone = node.getComponent(ToneButton);
    if (tone) {
      tone.setTone("ghost");
      tone.setText(text);
      return;
    }
    const label = node.getChildByName(`${node.name}_label`)?.getComponent(Label);
    if (label) label.string = text;
  }

  /** 绑定三个分组的槽位（子节点名 = EQUIPMENT_TYPE；缺的槽位不补，prefab 是唯一来源） */
  private bindSlots(role: Role, handlers: RoleInfoSlotHandlers): void {
    this.slots.clear();
    this.hints.clear();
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

  /** 刷新一个槽位的装备图标与「更好装备」角标 */
  private fillSlot(type: EQUIPMENT_TYPE, slot: Node, equipment: Equipment | null): void {
    clearChildren(slot);
    CursorManager.unregisterHover(slot);
    if (equipment) {
      GameUiHelper.createGood(slot, equipment);
      CursorManager.registerHover(slot, cursorConfig.priority.ui, () => getGoodCursorStyle(equipment.type));
    }
    const previous = this.hints.get(type)?.active ?? false;
    const hint = GameUiHelper.createEquipmentUpgradeHint();
    hint.active = previous;
    bindPointerAction(
      hint,
      (button) => {
        if (button === "left") this.equipBetterOf?.(type);
      },
      this,
    );
    slot.addChild(hint);
    this.hints.set(type, hint);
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
