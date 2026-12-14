import { useCallback, useEffect, useState } from "react";
import catalogJson from "../../data/equip-align.catalog.json";
import { ApiError, fashionsApi } from "../../api";
import type { LibraryEquipment } from "./equipment-map";
import type { Vec2 } from "./model";

/**
 * 时装对齐清单（#2088）
 *
 * 与装备一样，工作台条目来自**数据库**（`fashions` 表）；只取有外观 / 内观资源的行，
 * 没素材的时装摆不上画布。与时装页共用 `fashionsApi.list`，不在这里手抄 id 清单。
 *
 * 出厂几何：时装表还没有几何列，基线沿用「男角色默认身体」的 8 向站位（静态清单
 * `role` 段，与客户端 `configs/role.ts` 同源）。没有覆盖行时客户端也是按角色性别的
 * 默认身体摆，所以工作台初值与游戏一致；调过的值存 `equip_aligns` / `equip_in_aligns`，
 * id 前缀 `fashion:`，与装备互不干扰。
 */

/** `PageQueryDto.size` 上限 100；按页拉满，别指望一次拿全 */
const PAGE_SIZE = 100;
const PAGE_GUARD = 100;

/** 男角色默认身体的 8 向站位（值与客户端 `roleDefaultCloths` 同源） */
const CATALOG = catalogJson as unknown as { role: { id: string; outPositions: number[][] }[] };
const DEFAULT_OUT_POSITIONS: Vec2[] = (CATALOG.role.find((row) => row.id === "1")?.outPositions ?? []).map(
  (point) => [point[0], point[1]] as Vec2,
);

/** 一条时装 → 工作台条目（形状与 `LibraryEquipment` 一致，复用两页的构造逻辑） */
export function toFashionItem(row: { id: string; label: string; inRes: string; outRes: string }): LibraryEquipment {
  return {
    key: row.id,
    slot: "fashion",
    label: row.label,
    out: row.outRes,
    atlas: row.outRes,
    in: row.inRes,
    outScale: 1,
    outPositions: DEFAULT_OUT_POSITIONS.map((point) => [point[0], point[1]] as Vec2),
    manual: true,
    inScale: [1, 1],
    inPosition: [0, 0],
  };
}

/** 拉全量时装（只留至少有一套素材的行） */
export async function loadLibraryFashions(): Promise<LibraryEquipment[]> {
  const out: LibraryEquipment[] = [];
  for (let page = 1; page <= PAGE_GUARD; page += 1) {
    const result = await fashionsApi.list({ page, size: PAGE_SIZE }, { silent: true });
    for (const row of result.list) {
      if (!row.outRes && !row.inRes) continue;
      out.push(toFashionItem(row));
    }
    if (result.list.length === 0 || out.length >= result.total) break;
  }
  return out;
}

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

export interface FashionLibraryState {
  items: LibraryEquipment[];
  loading: boolean;
  error: string;
  reload: () => void;
}

/** 与时装页独立的读取状态：读不到时页面明说，不把空清单渲染成「全都调过了」 */
export function useLibraryFashions(): FashionLibraryState {
  const [items, setItems] = useState<LibraryEquipment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const reload = useCallback(() => {
    setLoading(true);
    setError("");
    loadLibraryFashions()
      .then((next) => setItems(next))
      .catch((reason: unknown) => setError(`读取时装清单失败：${errorText(reason)}`))
      .then(() => setLoading(false));
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  return { items, loading, error, reload };
}
