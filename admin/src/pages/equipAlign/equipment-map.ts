import type { Vec2 } from "./model";

/**
 * 装备行 → 工作台条目的纯映射（#1614）
 *
 * 从 `equipment-source.ts` 里拆出来，只为能被单测直跑：
 * `tools/test-equip-align-library.ts` 用 `node --experimental-strip-types` 加载本文件，
 * 而 `equipment-source.ts` 会 `import react` / `../../api`（网络层），node 解析不了无扩展名的引用。
 *
 * 这里**零 runtime import**（`Vec2` 是 `import type`，strip 之后整条消失）—— 改这个文件时别
 * 顺手引入常量，否则那条单测会以「找不到模块」红掉，看起来像测试坏了。
 */

/** 参与对齐的部位（与 `EQUIP_ALIGN_ID_PATTERN` 的装备前缀一致；时装不是装备槽，单独追加） */
export const ALIGN_SLOTS = ["cloth", "weapon"] as const;
export type AlignSlot = (typeof ALIGN_SLOTS)[number];
/** 工作台条目可用的全部前缀（时装按 `fashion:<id>` 存同一张覆盖表） */
export type AlignItemSlot = AlignSlot | "fashion";

/** 服务端 `GET /admin/equipments` 行里本模块用到的字段（只声明用到的，免得抄整个 DTO） */
export interface AlignEquipmentRow {
  id: string;
  slot: string;
  label: string;
  /** 性别码：1 男 / 2 女 / 0 全性别（内观对齐时自动匹配对应裸模） */
  sex?: string;
  outAtlas: string;
  inAtlas: string;
  outScale: number;
  outPositions: { x: number; y: number }[];
  inScaleX: number;
  inScaleY: number;
  inPosX: number;
  inPosY: number;
}

/**
 * 库内一件可对齐的装备
 *
 * 字段刻意做成与 catalog 条目**同形**（`key` / `label` / `out` / `atlas` / `in` / `outScale` /
 * `outPositions` / `manual` / `inScale` / `inPosition`）—— 两页的构造逻辑（`itemsOfKind` /
 * `itemsFromCatalog`）就不用各写一套「从行取字段」的映射，也就不会在上面再漂一次。
 */
export interface LibraryEquipment {
  key: string;
  slot: AlignItemSlot;
  label: string;
  /** 性别码：1 男 / 2 女 / 0 全性别（对齐时据此匹配 role:1 / role:2） */
  sex?: string;
  /** 外观图集（客户端字段名 `out`；与 `atlas` 同一值，工作台两处都用过） */
  out: string;
  atlas: string;
  /** 内观图集 */
  in: string;
  outScale: number;
  outPositions: Vec2[];
  /** 出厂值一律 `false`（= 没手调过）；衣服的绝对位置语义由页面按 kind 给 `fallbackManual` */
  manual: boolean;
  inScale: [number, number];
  inPosition: Vec2;
}

function positiveOr(value: number, fallback: number): number {
  return value > 0 ? value : fallback;
}

/**
 * 映射一行装备
 *
 * 三个兜底都是为了「一行填错不该把画布搞崩」：缩放 0 / 负数当 1（乘 0 会让整张图消失），
 * 位置缺省当 0。**不在这里补 8 个方向的长度** —— 那是 `normalizePositions` 的活，
 * 页面构造时统一做（这里补会与它有两套口径）。
 */
export function toLibraryEquipment(row: AlignEquipmentRow): LibraryEquipment {
  return {
    key: row.id,
    slot: row.slot as AlignSlot,
    label: row.label,
    sex: row.sex,
    out: row.outAtlas,
    atlas: row.outAtlas,
    in: row.inAtlas,
    outScale: positiveOr(row.outScale, 1),
    outPositions: (row.outPositions ?? []).map((point) => [point.x, point.y] as Vec2),
    manual: false,
    inScale: [positiveOr(row.inScaleX, 1), positiveOr(row.inScaleY, 1)],
    inPosition: [row.inPosX, row.inPosY],
  };
}
