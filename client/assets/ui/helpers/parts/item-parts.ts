/**
 * 物品与装备的纯数据 / 逻辑零件（#2281 运行时 UI 收敛后）
 *
 * 静态 UI 工厂已全部下线：掉落物 / 物品图标 / 装备边框 / 数量角标 / 冷却 / 升级特效 /
 * 拖动视觉 / 角色内观 / 仓库格子全由 prefab 持有，运行时只允许 instantiate + View 数据接口
 * （见 components/common/DropItemView.ts、GoodIconView.ts、ItemFxView.ts）。
 *
 * 本文件只保留不依赖节点生命周期的数据：布局常量、格式化、包围盒计算、静态格收集 —— 它们不是静态几何，按 #2213 P1 第二批要求原样保留。
 */

import { Color, isValid, Node, Sprite } from "cc";
import { getText } from "../../../configs/texts";
import { EQUIP_BLANK_FRAME_MAX_AREA, isBlankFrame } from "../../../configs/animation";
import { bagRow, bagCol, warehouseRow, warehouseCol } from "../../../configs/role";
import type { Equipment } from "../../../types/good";
import type { BagCellMeta } from "../../../configs/items";
import { GOOD_COOLDOWN_NODE_NAME } from "../../core/storage/item-cooldown";
import { T } from "../../../configs/hudLayout";

/**
 * 掉落物的数据常量（#1861 内联；#2295 零豁免清理）
 *
 * 视图骨架与所有几何 / 字号 / 配色都烘在 `ui/prefabs/lib/DropItem.prefab`，
 * 这里只留调用方真正读取的数据：颜色 token（由 View 从 prefab 读实际色值）与图标偏移。
 * 旧版 iconSize / name / owner 等样式字段已删除（无调用方）。
 */
export const DROP_ITEM = {
  iconOffsetY: 7,
  nameColor: Color.WHITE,
  countColor: Color.WHITE,
};

/**
 * 物品详情弹窗的数据常量（原 configs/layout/dialogs/economy.ts 的 goodDetailLayout）
 *
 * 悬停背包格 / 商城卡 / NPC 商店卡时的详情弹窗（dialog-builder 的悬停复用窗口）。
 * 节点几何 / 字号 / 配色已烘进 `ui/prefabs/dialogs/GoodDetailDialog.prefab`（#2295 零豁免），
 * 这里只留业务调用方真正读取的数据：对比方向的色 token 与摆位参数。
 */
export const GOOD_DETAIL = {
  name: "good_detail",
  size: { width: 240, height: 200 },
  compare: {
    gainColor: T.jade,
    lossColor: T.ember[4],
    sameColor: T.text[3],
  },
  placement: { gap: 8, screenMargin: 8 },
};

/** `Slot.prefab` / `GoodIcon.prefab` 里预置的物品内容件（禁止运行时创建，打开背包只填数据） */
export const BAG_SLOT_CONTENT = {
  icon: "good_icon",
  border: "equipment_border",
  badge: "good_stack_badge",
  cooldown: GOOD_COOLDOWN_NODE_NAME,
} as const;

/**
 * 衣服内观的最小数据源（#377）
 *
 * 装备（Equipment）与时装（fashionClothes.FashionDataEntry）都满足：时装只有内观资源，
 * 没有位置/缩放这些几何参数（缺省即不缩放、不旋转、居中），所以这里全部可选。
 */
export type ClothInShowSource = {
  in?: string;
  inPosition?: { x: number; y: number };
  inScaleX?: number;
  inScaleY?: number;
  inRotate?: number;
};

/** 物品图标 View 的可选数据（Ctrl 对比的数据源 + 绑定 / 溯源元数据） */
export interface GoodDetailSlotOptions {
  compareWornProvider?: () => Equipment | null;
  meta?: BagCellMeta;
}

/** 属性值格式化：区间两端相同只显示一个数，不同才显示区间 */
export function formatAttributeValue(value: readonly number[] | number): string {
  if (typeof value === "number") return String(value);
  return value[0] === value[1] ? String(value[0]) : `${value[0]} - ${value[1]}`;
}

/** 掉落时间的展示格式（月日 + 时分；非法值返回空串，调用方整行不显示） */
export function formatOriginTime(at: number): string {
  if (!Number.isFinite(at) || at <= 0) return "";
  const date = new Date(at);
  const pad = (value: number) => `00${value}`.slice(-2);
  return getText("label_good_detail_origin_time_format", {
    month: date.getMonth() + 1,
    day: date.getDate(),
    hour: pad(date.getHours()),
    minute: pad(date.getMinutes()),
  });
}

/**
 * 读一个精灵节点**当前帧**的内容 bbox（节点本地坐标，y 向上）
 *
 * 帧是裁剪过的（TexturePacker 的 spriteOffset → 引擎 SpriteFrame.offset，两者同号同值），
 * 所以「内容中心」不等于节点中心：要按裁剪偏移还原。空帧按「素材未就绪」处理（返回 null）。
 */
export function spriteContentBox(node: Node | null): { cx: number; cy: number; w: number; h: number } | null {
  if (!node || !isValid(node)) return null;
  const frame = node.getComponent(Sprite)?.spriteFrame;
  if (!frame) return null;
  const rect = frame.getRect();
  const offset = frame.offset;
  if (isBlankFrame(rect.width, rect.height, EQUIP_BLANK_FRAME_MAX_AREA)) return null;
  return { cx: offset.x, cy: offset.y, w: rect.width, h: rect.height };
}

/**
 * 取回 prefab 里全量静态烘好的背包格子（**不动态生成**）
 *
 * `BagDialog.prefab` 的 `bag_grid_slot` 下静态摆着 6 行 × 11 列 Slot 实例；运行时只按
 * 固定名字取回复用。缺任何一格直接报错，不再回退旧工厂生成。
 */
export function collectStaticBagCells(parent: Node): Node[][] {
  const cells: Node[][] = [];
  for (let row = 0; row < bagRow; row++) {
    const rowNode = parent.children.find((c) => c.name === `bag_row_${row}`);
    if (!rowNode) throw new Error(`背包静态格子缺失：找不到 bag_row_${row}（禁止运行时生成格子）`);
    cells[row] = [];
    for (let col = 0; col < bagCol; col++) {
      const cell = rowNode.children.find((c) => c.name === `bag_slot_${row}_${col}`);
      if (!cell) throw new Error(`背包静态格子缺失：找不到 bag_slot_${row}_${col}（禁止运行时生成格子）`);
      cells[row][col] = cell;
    }
  }
  return cells;
}

/**
 * 取回 `ui/prefabs/lib/WarehouseGrid.prefab` 里全量静态烘好的仓库格子（#2281）
 *
 * 28 行 × 11 列全在 prefab 里，运行时只按固定名字取回复用；缺任何一格直接报错。
 */
export function collectStaticWarehouseCells(parent: Node): Node[][] {
  const cells: Node[][] = [];
  for (let row = 0; row < warehouseRow; row++) {
    const rowNode = parent.children.find((c) => c.name === `warehouse_row_${row}`);
    if (!rowNode) throw new Error(`仓库静态格子缺失：找不到 warehouse_row_${row}（禁止运行时生成格子）`);
    cells[row] = [];
    for (let col = 0; col < warehouseCol; col++) {
      const cell = rowNode.children.find((c) => c.name === `warehouse_slot_${row}_${col}`);
      if (!cell) throw new Error(`仓库静态格子缺失：找不到 warehouse_slot_${row}_${col}（禁止运行时生成格子）`);
      cells[row][col] = cell;
    }
  }
  return cells;
}
