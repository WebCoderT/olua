/**
 * 成长窗「晋升消耗」共享逻辑（转生 RebirthDialog / 军衔·称号·战魂升级窗同口径）
 *
 * 四个弹窗的消耗清单同构（管理端 `costs`：`{ kind:"item", id, count }[]`）：一项材料 = 一个
 * `Slot.prefab` 打底 + 一枚 `GoodSlot.prefab` 承载物品内容；缺口提示只读角色快照
 * （绑定元宝账本 + 背包按 id 汇总），服务端的原子扣减才是权威。
 * 各窗各写一份容易走岔（改文案 / 合并口径时漏改一处），抽在这里共用。
 */
import { Node } from "cc";
import { getItem } from "../../../configs/items";
import { getText } from "../../../configs/texts";
import type { Goods } from "../../../types/good";
import GoodSlotView, { GOOD_SLOT_NODE_NAME } from "../../components/common/GoodSlotView";
import Slot from "../../components/common/Slot";
import type StorageManager from "../../core/StorageManager";

/** 管理端配置的一条所需道具（转生 RebirthCost / 军衔·称号·战魂 ItemCost 同构，只取 id 与数量） */
interface CostItem {
  id: string;
  count: number;
}

/** 缺口预检读到的角色快照形状（与 RebirthDialog 原参数一致） */
type CostRole = NonNullable<ReturnType<typeof StorageManager.findOnlineRole>>;

/** 管理端一条所需道具 → GoodSlot 展示数据（副本置 stackable 只为稳定显示所需数量角标，不改物品总表） */
function costGood(cost: CostItem): Goods | null {
  const item = getItem(cost.id);
  return item ? { ...item, stackable: true } : null;
}

/** 同 id 合并，避免重复清单项各自通过而合计不足 */
function mergeCosts(costs: ReadonlyArray<CostItem>): CostItem[] {
  const merged: CostItem[] = [];
  const byId = new Map<string, CostItem>();
  for (const cost of costs) {
    const found = byId.get(cost.id);
    if (found) {
      found.count += Number(cost.count) || 0;
    } else {
      const copy = { id: cost.id, count: Math.max(0, Math.floor(Number(cost.count) || 0)) };
      byId.set(copy.id, copy);
      merged.push(copy);
    }
  }
  return merged;
}

/** 某一项道具的缺口（name = 物品表里的显示名；缺件时 name 回落 id；type 别名以兼容 getText params） */
export type CostShortage = {
  name: string;
  need: number;
  have: number;
};

/** 当前角色相对所需道具清单的缺口（纯读角色快照：背包 `bag` 按 id 汇总；同 id 合并合计） */
export function missingCostItems(costs: ReadonlyArray<CostItem>, role: CostRole): CostShortage[] {
  const bagCount = new Map<string, number>();
  for (const row of role.bag ?? []) {
    for (const cell of row ?? []) {
      if (!cell || !cell.id) continue;
      bagCount.set(cell.id, (bagCount.get(cell.id) ?? 0) + (Number(cell.count) || 0));
    }
  }
  const shortage: CostShortage[] = [];
  for (const cost of mergeCosts(costs)) {
    const have = bagCount.get(cost.id) ?? 0;
    if (have >= cost.count) continue;
    const name = getItem(cost.id)?.label ?? cost.id;
    shortage.push({ name, need: cost.count, have });
  }
  return shortage;
}

/**
 * 当前角色相对这一档「绑定元宝费用 + 所需道具」的缺口文案（纯读角色快照）
 *
 * 独立费用读账本 `bindGold`，物品道具从背包 (`bag`) 按 id 汇总数量；
 * 返回每一项缺口一行（共用「{name}不足（需 {need} / 有 {have}）」文案，键名沿用转生首用）。
 */
export function missingCostLines(bindGoldCost: number, costs: ReadonlyArray<CostItem>, role: CostRole): string[] {
  const lines: string[] = [];
  const fee = Math.max(0, Math.floor(bindGoldCost) || 0);
  const bindGold = Number(role.bindGold) || 0;
  if (bindGold < fee) {
    lines.push(getText("rebirth_cost_shortage", { name: getText("rebirth_cost_bind_gold"), need: fee, have: bindGold }));
  }
  for (const item of missingCostItems(costs, role)) {
    lines.push(getText("rebirth_cost_shortage", item));
  }
  return lines;
}

/**
 * 按 costs 重建横向材料槽：一项 = 一个 Slot.prefab + 一枚 GoodSlot.prefab
 *
 * 只摆后台物品配置里挑的道具；插槽底图与物品内容始终分开（同背包格 / 详情弹窗口径），
 * 槽位几何与横向 Layout 全烘在宿主 prefab，这里只实例化、命名、填物品数据，不建节点也不改样式。
 * 不传 handlers：走 GoodSlotView 内建悬停详情（bindGoodHoverDetail），鼠标移入即弹统一物品详情。
 */
export function fillCostSlots(container: Node, costs: ReadonlyArray<CostItem>, slotNamePrefix: string): void {
  for (const child of container.children.slice()) {
    child.removeFromParent();
    child.destroy();
  }
  costs.forEach((cost, index) => {
    const slot = Slot.instantiate();
    slot.name = `${slotNamePrefix}_${index}`;
    container.addChild(slot);
    const goodSlot = GoodSlotView.instantiate();
    goodSlot.name = GOOD_SLOT_NODE_NAME;
    slot.addChild(goodSlot);
    goodSlot.getComponent(GoodSlotView)!.apply({ good: costGood(cost), count: cost.count });
  });
}
