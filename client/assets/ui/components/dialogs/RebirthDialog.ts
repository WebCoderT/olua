import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { Label, Node, isValid } from "cc";
import StorageManager from "../../core/StorageManager";
import SoundManager from "../../core/SoundManager";
import { getRebirthStage, nextRebirthStage, rebirthStages, titleAttributeLabels } from "../../../configs/game-config";
import { getItem } from "../../../configs/items";
import { uiImages } from "../../../configs/images";
import type { RebirthStageConfig } from "../../../types/rebirth";
import { GOOD_TYPE, type Goods, type Material } from "../../../types/good";
import type { RebirthCost } from "../../../ui/utils/net/ApiModels";
import { rebirthDialogLayout } from "../../../configs/growth";
import { getText } from "../../../configs/texts";
import { blockClickThrough } from "../../utils/input/UiHit";
import GoodSlotView, { GOOD_SLOT_NODE_NAME } from "../common/GoodSlotView";
import Slot from "../common/Slot";
import Card from "../common/Card";
import RebirthBody from "./RebirthBody";
import BaseDialog from "./dialog-kit";
import openRebirthConfirm from "./rebirth-confirm";

/** 弹窗布局（尺寸与各栏位置、配色统一见 configs/growth.rebirthDialogLayout） */
const layout = rebirthDialogLayout;
/** 右栏三行顺序与 prefab 烘的 attr_row_0..2 一致（文案键归一到 texts） */
const ATTR_LABEL_KEYS = ["label_rebirth_attr_need", "label_rebirth_attr_total", "label_rebirth_attr_after"];

interface RebirthCardRef {
  node: Node;
  stage: RebirthStageConfig;
  card: Card;
}

/**
 * 打开时默认选中的转：**玩家的下一转**（还没转 / 还没配时回落到最后一转，再没有就 1）
 *
 * 玩家点开这个窗十有八九是来转生的，选中态要落在他真正能操作的那一档上；
 * 列表本身仍从第 1 转排起（要看历史往上翻）。
 */
function defaultSelectedTimes(reborn: number): number {
  const next = nextRebirthStage(reborn);
  if (next) return next.times;
  const last = rebirthStages[rebirthStages.length - 1];
  if (last) return last.times;
  return Math.max(1, reborn + 1);
}

/** 独立的「转生费用」在材料槽里的展示物品（账本货币不在物品总表，图标与名字仍取自快照/文案） */
function bindGoldGood(): Material {
  return {
    id: "bindGold",
    type: GOOD_TYPE.MATERIAL,
    label: getText("rebirth_cost_bind_gold"),
    description: "",
    icon: uiImages.bindGold,
    level: 0,
    sellPirce: 0,
    stackable: true,
  };
}

/** 管理端一条所需道具 → GoodSlot 展示数据（副本置 stackable 只为稳定显示所需数量角标，不改物品总表） */
function costGood(cost: RebirthCost): Goods | null {
  const item = getItem(cost.id);
  return item ? { ...item, stackable: true } : null;
}

/** 同 id 合并，避免重复清单项各自通过而合计不足 */
function mergeCosts(costs: ReadonlyArray<RebirthCost>): RebirthCost[] {
  const merged: RebirthCost[] = [];
  const byId = new Map<string, RebirthCost>();
  for (const cost of costs) {
    const found = byId.get(cost.id);
    if (found) {
      found.count += cost.count;
    } else {
      const copy: RebirthCost = { ...cost, count: Math.max(0, Math.floor(Number(cost.count) || 0)) };
      byId.set(copy.id, copy);
      merged.push(copy);
    }
  }
  return merged;
}

/**
 * 当前角色相对这一转「转生费用 + 所需道具」的缺口文案（纯读角色存档，用于错误提示与按钮置灰）
 *
 * 服务端 `consumeRebirthCosts` 才是权威：独立费用读账本 `bindGold`，
 * 物品道具从背包 (`bag`) 按 id 汇总数量；这里只做同样的只读预检。
 */
function missingCostLines(
  bindGoldCost: number,
  costs: ReadonlyArray<RebirthCost>,
  role: NonNullable<ReturnType<typeof StorageManager.findOnlineRole>>,
): string[] {
  const bagCount = new Map<string, number>();
  for (const row of role.bag ?? []) {
    for (const cell of row ?? []) {
      if (!cell || !cell.id) continue;
      bagCount.set(cell.id, (bagCount.get(cell.id) ?? 0) + (Number(cell.count) || 0));
    }
  }
  const lines: string[] = [];
  const fee = Math.max(0, Math.floor(bindGoldCost) || 0);
  const bindGold = Number(role.bindGold) || 0;
  if (bindGold < fee) {
    lines.push(getText("rebirth_cost_shortage", { name: getText("rebirth_cost_bind_gold"), need: fee, have: bindGold }));
  }
  for (const cost of mergeCosts(costs)) {
    const have = bagCount.get(cost.id) ?? 0;
    if (have >= cost.count) continue;
    const name = getItem(cost.id)?.label ?? cost.id;
    lines.push(getText("rebirth_cost_shortage", { name, need: cost.count, have }));
  }
  return lines;
}

/**
 * 转生弹窗（#1787；#2178 按称号升级弹窗口径静态化）
 *
 * 整窗复用（`BaseDialog + retainDialogOnClose`）：外壳 + prefab 本体首次 open 建一次，
 * 关闭隐藏、重开只填数据。左侧转数卡用 Card.prefab 实例化一次，切选中只改卡片数据态；
 * 中栏徽记 / 信息三行 / 右栏三行属性 / 消耗两行 / 转生按钮全部烘在 prefab 里，运行时只写文本。
 * 转生材料区按管理端 `bindGoldCost` + `costs` 逐项实例化 `Slot.prefab`，再往每个槽里挂一枚 `GoodSlot.prefab`。
 *
 * 数据来源分两层，**别混**：
 * - 列表与「这一转要几级 / 乘多少 / 要哪些材料」读**配置快照**（`rebirthStages`，运营在管理端改完下次进游戏生效）；
 * - 「能不能转」与按钮亮灰读**角色快照**（`role.nextRebirth` 服务端算好的下一转 + 角色账本 / 背包里的材料），
 *   点下去还要再弹确认框，最终由服务端判（乐观锁 + 等级 + 道具原子扣减）。
 *
 * 入口：管理端把 NPC 的点击功能配成 `rebirth`（`configs/npcClicks` 路由到本窗），
 * 或角色信息弹窗的「转 生」按钮。prefab 未注入 / 引用不全 fail fast，不留空壳。
 */
export default class RebirthDialog extends BaseDialog {
  protected retainDialogOnClose = true;

  /** 当前预览的转数（点击左侧卡片切换） */
  private selectedTimes = 1;
  /** 卡片池（下标 = rebirthStages 序；只建一次） */
  private cards: RebirthCardRef[] = [];
  /** prefab 本体（静态件引用都挂在它身上） */
  private view: RebirthBody | null = null;
  /** 材料槽已按哪份 costs 建好（清单不变就不重建，避免每次刷新停帧动画闪图） */
  private costSignature = "";

  /** 打开弹窗（重复点即关；关闭只隐藏，重开走 reopen 只填数据） */
  open() {
    this.openFrame(
      { name: layout.name, title: layout.title, size: layout.size },
      () => this.build(),
      () => this.reopen(),
    );
  }

  protected reset() {
    this.selectedTimes = 1;
    this.cards = [];
    this.view = null;
    this.costSignature = "";
  }

  /** 首次建窗：挂 prefab + 建一次卡片池 + 接按钮 */
  private build() {
    this.view = this.mountPrefab();
    this.view.upgradeButton?.onTap(() => this.rebirth(), this);
    this.buildCardPool();
    this.reopen();
  }

  /** 缓存命中重开：只重置选中档并填数据，不重建任何节点 */
  private reopen() {
    this.selectedTimes = defaultSelectedTimes(StorageManager.findOnlineRole()?.reborn ?? 0);
    this.refresh();
  }

  /** 挂 prefab：未注入与引用不全分开报错（fail fast） */
  private mountPrefab(): RebirthBody {
    const prefab = RebirthBody.getPrefab();
    if (!prefab) {
      throw new Error("[rebirth] RebirthDialog.prefab 未注入：Game.scene rebirthDialogPrefab 未绑定（fail fast）");
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(RebirthBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[rebirth] RebirthDialog.prefab 引用不全：RebirthBody @property 静态槽位未绑齐（fail fast）");
    }
    this.body!.addChild(node);
    return view;
  }

  /** 卡片池：卡片实例来自 Card.prefab；切选中只改数据态 */
  private buildCardPool() {
    const view = this.view;
    const content = view?.content;
    if (!content) {
      throw new Error("[rebirth] RebirthDialog.prefab 引用不全：list_content 未绑定");
    }
    const prefab = Card.getPrefab();
    if (!prefab) {
      throw new Error("[rebirth] Card.prefab 未注入：Game.scene cardPrefab 未绑定（fail fast）");
    }
    for (const child of content.children.slice()) {
      child.removeFromParent();
      child.destroy();
    }
    this.cards = rebirthStages.map((stage) => {
      const node = mountPrefab(prefab);
      const card = node.getComponent(Card);
      if (!card) throw new Error("[rebirth] Card.prefab 缺 Card 组件（fail fast）");
      node.name = `rebirth_card_${stage.times}`;
      node.on(Node.EventType.TOUCH_END, () => this.select(stage.times), this);
      SoundManager.bindClick(node);
      blockClickThrough(node);
      content.addChild(node);
      return { node, stage, card };
    });
  }

  /** 点转生：走现有确认框，成功后原地刷新（选中档回到新的下一转） */
  private rebirth() {
    openRebirthConfirm(() => {
      this.selectedTimes = defaultSelectedTimes(StorageManager.findOnlineRole()?.reborn ?? 0);
      this.refresh();
    });
  }

  /** 切换预览转数：只改两张卡片的数据态 + 中右两栏文本 */
  private select(times: number) {
    if (this.selectedTimes === times) return;
    this.selectedTimes = times;
    this.refresh();
  }

  /**
   * 按管理端配置的「转生费用 + 所需道具」重建横向槽位：一项 = 一个 Slot.prefab + 一枚 GoodSlot.prefab
   *
   * 费用（绑定元宝）排在最前，之后是后台物品配置里挑的道具；插槽底图与物品内容始终分开
   * （同背包格 / 详情弹窗口径）；槽位几何与横向 Layout 全烘在 prefab，这里只实例化、命名、填物品数据，
   * 不建节点也不改样式。
   */
  private refreshConditionSlots(bindGoldCost: number, costs: ReadonlyArray<RebirthCost>) {
    const view = this.view;
    const container = view?.conditionItemsNode;
    if (!view || !container) {
      throw new Error("[rebirth] RebirthDialog.prefab 引用不全：condition_items 未绑定");
    }
    const signature = JSON.stringify({ bindGoldCost, costs });
    if (signature === this.costSignature) return;
    this.costSignature = signature;
    for (const child of container.children.slice()) {
      child.removeFromParent();
      child.destroy();
    }
    const slots: Array<{ good: Goods | null; count: number }> = [];
    const fee = Math.max(0, Math.floor(bindGoldCost) || 0);
    if (fee > 0) slots.push({ good: bindGoldGood(), count: fee });
    for (const cost of costs) {
      slots.push({ good: costGood(cost), count: cost.count });
    }
    slots.forEach((entry, index) => {
      const slot = Slot.instantiate();
      slot.name = `rebirth_cost_slot_${index}`;
      container.addChild(slot);
      const goodSlot = GoodSlotView.instantiate();
      goodSlot.name = GOOD_SLOT_NODE_NAME;
      slot.addChild(goodSlot);
      // 材料槽只是「所需清单」，不弹悬停详情（绑定元宝也不是物品总表里的真实商品）
      goodSlot.getComponent(GoodSlotView)!.apply(
        { good: entry.good, count: entry.count },
        { onHover: () => {} },
      );
    });
  }

  /** 整体刷新：卡片状态 / 徽记 / 信息 / 属性 / 消耗与按钮只填数据，不建节点 */
  private refresh() {
    const role = StorageManager.findOnlineRole();
    const view = this.view;
    if (!role || !view) return;
    if (!getRebirthStage(this.selectedTimes)) this.selectedTimes = defaultSelectedTimes(role.reborn);
    const config = getRebirthStage(this.selectedTimes);
    const setText = (node: Node | null, value: string) => {
      const label = node?.getComponent(Label);
      if (label) label.string = value;
    };

    // 左卡片：转过的亮起，选中态只切数据（样式全来自 prefab）
    for (const item of this.cards) {
      if (!isValid(item.node)) continue;
      const reached = item.stage.times <= role.reborn;
      item.card.applyData(
        item.stage.times,
        item.stage.label,
        reached ? getText("label_rebirth_active") : getText("label_rebirth_locked"),
        reached,
        item.stage.times === this.selectedTimes,
      );
    }

    // 中：信息三行
    setText(view.infoNameNode, config ? config.label : getText("rebirth_stage_missing"));
    setText(view.infoDescNode, config ? getText("rebirth_stage_desc", { need: config.levelNeed }) : "");
    setText(
      view.infoCurrentNode,
      role.reborn > 0 ? getText("rebirth_stage_current", { reborn: role.reborn, total: role.totalLevel }) : getText("rebirth_stage_none"),
    );

    // 右：前 3 行是转生门槛 / 累计等级 / 转生后等级，后 5 行沿用称号进阶的八行属性栏
    setText(view.attributeTitleNode, getText("label_rebirth_bonus"));
    const labels = [
      ...ATTR_LABEL_KEYS.map((key) => getText(key)),
      ...titleAttributeLabels.map((spec) => spec.label),
    ];
    const values = [
      config ? `${config.levelNeed}` : "-",
      `${role.totalLevel}`,
      config && config.times === role.reborn + 1 ? "1" : getText("label_rebirth_attr_after_none"),
      "-", "-", "-", "-", "-",
    ];
    view.attributeRows.forEach((row, index) => {
      if (!isValid(row)) return;
      const name = row.getChildByName("name")?.getComponent(Label);
      const value = row.getChildByName("value")?.getComponent(Label);
      if (name) name.string = labels[index] ?? "";
      if (value) value.string = values[index] ?? "-";
    });

    // 按钮与消耗区（单按钮：只改文字与置灰，不切三态节点）
    const bindGoldCost = config?.bindGoldCost ?? 0;
    const costs = config?.costs ?? [];
    this.refreshConditionSlots(bindGoldCost, costs);
    const shortage = missingCostLines(bindGoldCost, costs, role);
    if (view.errors) view.errors.string = shortage.join("；");
    const step = role.nextRebirth ?? null;
    const enabled = !!step && !!config && shortage.length === 0;
    const state = !config ? "locked" : step ? "next" : "maxed";
    const buttonText = state === "next"
      ? getText("label_growth_upgrade_action")
      : state === "maxed"
        ? getText("label_growth_maxed_action")
        : getText("label_growth_locked_action");
    view.upgradeButton?.setText(buttonText);
    view.upgradeButton?.setInteractable(enabled);
    if (view.costValue) view.costValue.string = config ? getText("label_level_value", { level: config.levelNeed }) : getText("label_growth_cost_none");
    if (view.balanceValue) view.balanceValue.string = `${role.level}`;
  }
}
