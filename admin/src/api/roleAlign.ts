/**
 * 裸模（`role:1` 男 / `role:2` 女）的**当前**对齐几何：库里保存的优先，没有才用出厂值
 *
 * ## 这个文件解决什么
 *
 * 「裸模站哪儿」有两份数据：客户端 `configs/role.ts` 的 `roleDefaultCloths`（出厂值）与
 * 库里 `equip_aligns` 的 `role:<性别>` 两行（对齐工作台调过的值）。客户端进图时
 * `apply-snapshot` 的 `applyEquipAlignRows` 用后者**覆盖**前者 —— 所以游戏里看到的是后者。
 *
 * 管理端的所有「以裸模为参考物」的预览（技能特效工作台 #1656、特效挂点工作台 #1652）
 * 必须读同一份，否则运营对着偏了的参考物调数值，进游戏整体错位且不报错。
 *
 * ## 约定
 *
 * - **同步读**（`roleAlignOf`）：预览是逐帧重画的，不能异步；`Layout` 登录后调一次
 *   `ensureRoleAlign()` 预拉，之后都是内存读；
 * - **读不到就用出厂值**（不报错、不挡操作）：没调过裸模是常态，出厂值就是正确值；
 * - **保存 / 重置后要作废**（`invalidateRoleAlign`）：对齐工作台把裸模调完，本进程的缓存
 *   还是旧的，页面上的参考物会停在旧位置。作废后下一次 `ensureRoleAlign()` 重拉
 *   （已在预览的工作台不会被踢动，下次挂载才换新值）。
 */

import { pickRoleAlign } from "../components/roleAlignGeometry";
import type { RoleAlignGeometry, RoleAlignPoint, RoleAlignSource } from "../components/roleAlignGeometry";
import catalogJson from "../data/equip-align.catalog.json";
import { equipAlignsApi } from "./endpoints";

/** 裸模性别码（= `equip_aligns` 的 `role:<码>`）：1 男 / 2 女，与 `game-enums` 的 SEX 同值 */
export type RoleAlignSex = "1" | "2";

/** 对齐清单里的裸模段（出厂值；`role.ts` 被 `tools/audit-shared-data` 逐值盯着） */
interface CatalogRoleRow {
  id: string;
  outPositions: number[][];
}

const CATALOG_ROLES = (catalogJson as unknown as { role: CatalogRoleRow[] }).role;

function fallbackOf(sex: RoleAlignSex): RoleAlignPoint[] {
  const row = CATALOG_ROLES.find((entry) => entry.id === sex);
  return (row?.outPositions ?? []).map(([x, y]) => [x, y] as RoleAlignPoint);
}

/** 出厂值（客户端 `role.ts` 的同价副本，由审计守着不漂） */
const FALLBACKS: Record<RoleAlignSex, RoleAlignPoint[]> = { "1": fallbackOf("1"), "2": fallbackOf("2") };

/** 库里已保存的裸模行（按性别；没有 key = 没调过） */
let saved: Partial<Record<RoleAlignSex, RoleAlignSource>> = {};
let loaded = false;
let loading: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();

function bump(): void {
  version += 1;
  for (const listener of listeners) listener();
}

/** 缓存版本号（`useSyncExternalStore` 的 getSnapshot；数据落地时 +1） */
export function roleAlignVersion(): number {
  return version;
}

/** 订阅版本变化（返回退订函数） */
export function subscribeRoleAlign(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 保证裸模几何已加载（幂等；失败静默回落出厂值）
 *
 * 失败静默的理由：参考物偏一点也要让人能继续调特效，不该用错误横幅挡路；下次调用会再试。
 */
export function ensureRoleAlign(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!loading) {
    loading = equipAlignsApi
      .list({ silent: true })
      .then((result) => {
        const next: Partial<Record<RoleAlignSex, RoleAlignSource>> = {};
        for (const row of result.list) {
          if (row.id === "role:1") next["1"] = row;
          else if (row.id === "role:2") next["2"] = row;
        }
        saved = next;
        loaded = true;
        bump();
      })
      .catch(() => {
        // 读不到就按出厂值摆：这不是错误状态，只是少了一份「已调」
      })
      .finally(() => {
        loading = null;
      });
  }
  return loading;
}

/** 当前几何（同步；没调过 / 还没读到 → 出厂值） */
export function roleAlignOf(sex: RoleAlignSex = "1"): RoleAlignGeometry {
  return pickRoleAlign(saved[sex], FALLBACKS[sex]);
}

/** 对齐工作台保存 / 重置裸模之后调：下次 `ensureRoleAlign()` 重新拉 */
export function invalidateRoleAlign(): void {
  loaded = false;
}
