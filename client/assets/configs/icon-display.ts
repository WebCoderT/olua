import type { IconDisplayEntry } from "../ui/utils/net/ApiModels";

/**
 * 通用图标展示配置（快照 `iconDisplay` 段）
 *
 * 按「实体类型 + 行 id」定位一条 48×48 槽的展示口径：静态单图 / 动态帧、
 * 偏移、缩放、帧率、特效动作分组。**只有 GoodSlotView 消费这张表** ——
 * 称号 / 特效实体仍从各自的 animation / resource 拿图源，这里只决定「怎么摆、怎么播」。
 *
 * 采用整表替换：快照每次进游戏拉一次，重拉时旧行不能残留（服务端删了一条配置，
 * 客户端就必须跟着消失，不能靠本地兜底把旧偏移继续贴上）。
 */
export interface IconDisplayConfig {
  animated: boolean;
  offsetX: number;
  offsetY: number;
  scale: number;
  frameRate: number;
  action: string;
}

/** key = `${kind}:${refId}`（与服务端 `icon_display` 的联合主键同口径） */
const table = new Map<string, IconDisplayConfig>();

function keyOf(kind: string, refId: number): string {
  return `${kind}:${refId}`;
}

/** 快照落库：整表替换，缺字段按服务端 DTO 的缺省补 */
export function applyIconDisplayRows(rows: IconDisplayEntry[]): void {
  table.clear();
  for (const row of rows) {
    if (!row || !row.kind || typeof row.refId !== "number") continue;
    table.set(keyOf(row.kind, row.refId), {
      animated: !!row.animated,
      offsetX: Number(row.offsetX) || 0,
      offsetY: Number(row.offsetY) || 0,
      scale: Number(row.scale) > 0 ? Number(row.scale) : 1,
      frameRate: Number(row.frameRate) || 0,
      action: row.action ?? "",
    });
  }
}

/** GoodSlot 查表口：没配就是 undefined，调用方走原有物品图标口径 */
export function iconDisplayOf(kind: string, refId: number): IconDisplayConfig | undefined {
  return table.get(keyOf(kind, refId));
}
