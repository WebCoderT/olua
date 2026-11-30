import { useCallback, useEffect, useState } from "react";
import { ApiError, equipmentsApi } from "../../api";
import type { EquipmentListItem } from "../../api";
import type { AlignSlot, LibraryEquipment } from "./equipment-map";
import { ALIGN_SLOTS, toLibraryEquipment } from "./equipment-map";

export type { AlignSlot, LibraryEquipment } from "./equipment-map";
export { ALIGN_SLOTS, toLibraryEquipment } from "./equipment-map";

/**
 * 对齐工作台的装备清单来自**数据库**（#1614）
 *
 * ===========================================================================
 * 之前读的是什么
 * ===========================================================================
 * `admin/src/data/equip-align.catalog.json` —— 一份由 `tools/gen-equip-align-catalog.cjs`
 * 生成的静态清单（12 件衣服 + 19 把武器 + 2 套裸模）。那个生成器早就不在了，于是清单与
 * `equipments` 表一路脱节，实测「库里 2 件、清单 31 件、交集 0」：
 *
 * - 管理端「装备管理」里新建的装备**永远调不到对齐**（清单里没有这一项）；
 * - 清单里列的 31 件**库里一件都不存在**，调完保存出来的是孤儿行。
 *
 * ===========================================================================
 * 现在的口径（与客户端一致）
 * ===========================================================================
 * `equipments` 行就是**出厂几何**（`out_scale` / `out_positions` / `in_pos_x` / `in_scale_x`…），
 * 客户端 `applyEquipments` 一直在按它渲染；工作台调过的值存 `equip_aligns` / `equip_in_aligns`
 * 覆盖表（`applyEquipAlignRows` 覆写）。这里只负责把「出厂几何」读出来，
 * **不碰保存路径** —— 出厂值 vs 运营微调的分层没有变。
 *
 * 只取 `cloth` / `weapon` 两种部位：对齐 id 的形态只认这两个前缀 + `role:<1|2>`
 * （`EQUIP_ALIGN_ID_PATTERN`），其余部位（头盔 / 鞋 / 戒指…）在客户端没有独立的站立图集与内观图集。
 *
 * 裸模（`role:1` / `role:2`）不是装备，库里没有对应行 —— 出厂值仍在
 * `equip-align.catalog.json` 的 `role` 段（来自客户端 `configs/role.ts`），已调过的值在
 * `equip_aligns` 里，照旧读出来显示。
 *
 * 行 → 条目的纯映射在 `equipment-map.ts`（拆出去是为了单测能直跑，那边零 runtime import）。
 */

/** `size` 上限 100（`PageQueryDto` 的 `@Max`）—— 超过就按页拉满，别指望一次拿全 */
const PAGE_SIZE = 100;
/** 页数兜底：`total` 与实际条数不一致时也一定能停 */
const PAGE_GUARD = 100;

async function fetchSlot(slot: AlignSlot): Promise<LibraryEquipment[]> {
  const out: LibraryEquipment[] = [];
  for (let page = 1; page <= PAGE_GUARD; page += 1) {
    const result = await equipmentsApi.list({ slot, page, size: PAGE_SIZE }, { silent: true });
    out.push(...result.list.map((row) => toLibraryEquipment(row as EquipmentListItem)));
    if (result.list.length === 0 || out.length >= result.total) break;
  }
  return out;
}

/** 拉全量（衣服在前、武器在后 —— 与旧 catalog 的排列一致，列表默认顺序不变） */
export async function loadLibraryEquipments(): Promise<LibraryEquipment[]> {
  const groups = await Promise.all(ALIGN_SLOTS.map(fetchSlot));
  return groups.flat();
}

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

export interface LibraryState {
  items: LibraryEquipment[];
  loading: boolean;
  /** 读取失败的横幅文案（空串 = 没问题） */
  error: string;
  reload: () => void;
}

/**
 * 装备清单的读取状态
 *
 * 与 `useAlignStore` 分开两把 loading：清单读不到时页面要能显示「先去装备管理建装备 / 检查接口」，
 * 而不是拿一份空清单渲染成「全都调过了」。保存路径不受影响。
 */
export function useLibraryEquipments(): LibraryState {
  const [items, setItems] = useState<LibraryEquipment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const reload = useCallback(() => {
    setLoading(true);
    setError("");
    loadLibraryEquipments()
      .then((next) => setItems(next))
      .catch((reason: unknown) => setError(`读取装备清单失败：${errorText(reason)}`))
      .then(() => setLoading(false));
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  return { items, loading, error, reload };
}
