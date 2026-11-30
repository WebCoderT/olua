import { Equipment } from "../types/good";
import type { AppearanceEffect } from "../types/appearance";
import type { CustomDetailBackgroundAssignment, DetailBackgroundAssignment, DetailBackgroundResource } from "../types/background";
import { getEquipmentBaseKey } from "./equipments";
import { DEFAULT_APPEARANCE_EFFECT, parseAppearanceEffect } from "./appearance";

/** 一条详情背景指派：用哪个帧序列目录（key）+ 怎么显示（effect，#700；缺省 = 铺满弹窗面板） */
export interface BackgroundPick {
  key: string;
  effect: AppearanceEffect;
}

/**
 * 装备详情背景（品质背景动画）
 *
 * 素材：resources/effect/background 下的图集（`bg-<编号>.plist` + 同名 png，整包 6~20 帧循环），
 * 播放在物品详情弹窗自身的精灵上（唯一挂点 = GameUiHelper.createGoodDetailDialog，见 applyEquipmentDetailBackground）。
 *
 * ## key 即路径（#1595）
 * 这里**没有素材白名单**：`bg-16000` 的加载路径就是 `effect/background/bg-16000`，
 * 与地图 `map/<id>`、怪物 `monster/out/<id>` 同口径 —— 素材放进资源包就能用，
 * 加一个背景不必再改 TS 清单重打包。key 的形状与服务端
 * `EQUIPMENT_APPEARANCE_LIMITS.backgroundKeySource` 同一把尺子（`^bg-\d+$`）；
 * 「资源包里到底有没有这张图集」由 `tools/audit-resource-refs.cjs` 拿库里的 key 点名磁盘守住
 * （客户端运行时拿不到目录列表，只能拼路径 + 加载失败时保持静态底图）。
 *
 * ## #695：映射表搬到服务端了
 * 「哪个前后缀组合用哪个背景」「哪件特殊装备单独用哪个」是**运营内容**，来自配置快照的
 * `equipmentAppearance` 段（出厂值在 `server/src/common/constants/equipment-appearance`，
 * 运营在管理端「装备外观」页改），由 `applyEquipmentDetailBackgrounds()` 重建两张映射。
 * 快照到达前映射是**空的** —— 详情弹窗保持静态底图（没有本地兜底表）。
 *
 * 本文件保留的是**客户端自己的那一半**：映射表（空表起步、快照重建）与 key → 加载路径的换算。
 */

/** 背景 key 的形状（与服务端 `EQUIPMENT_APPEARANCE_LIMITS.backgroundKeySource` 同一把尺子） */
const BACKGROUND_KEY_PATTERN = /^bg-\d+$/;

/**
 * 背景 key → 资源（形状不合法返回 null）
 *
 * 路径是纯拼接（key 就是图集名），没有本地清单可查 —— 与 `map/<id>` 同一取向。
 * 返回 null 只代表「这不像一个背景 key」，不代表资源一定在包里（后者归资源审计管）。
 */
export function detailBackgroundResource(key: string): DetailBackgroundResource | null {
  if (!BACKGROUND_KEY_PATTERN.test(key)) return null;
  return { key, dir: `effect/background/${key}` };
}

/**
 * 前后缀组合 → 详情背景指派（键 = `${prefix}|${suffix}`；值带 effect，#700）
 *
 * 快照到达前为空（#695：映射来自服务端，见文件头）；`applyEquipmentDetailBackgrounds()` 重建。
 */
export const prefixSuffixDetailBackgrounds = new Map<string, BackgroundPick>();

/**
 * 特殊装备的自定义详情背景（key = 物品 id 或基础件 key；**优先于**前后缀表）
 *
 * 快照到达前为空（#695）；`applyEquipmentDetailBackgrounds()` 重建。
 */
export const customEquipmentDetailBackgrounds = new Map<string, BackgroundPick>();

/**
 * 应用快照的 `equipmentAppearance` 段（`apply-snapshot` 用）—— 重建两张映射
 *
 * 只认「**形状合法**」的背景 key：服务端 DTO 用同一套格式校验过一遍，这里再卡一次形状
 * （手改库 / 老快照的脏 key 别进映射）。形状对但资源包里没有的编号，帧序列加载失败、
 * 弹窗保持静态底图 —— 那种「配了没打的编号」由资源审计点名，不在运行时猜。
 * 组合覆盖度（15 条是否齐全）由服务端保证：缺的组合查不到映射，弹窗保持静态底图。
 */
export function applyEquipmentDetailBackgrounds(data: unknown): void {
  if (!data || typeof data !== "object") return;
  const source = data as Record<string, unknown>;

  // —— 前后缀映射表 ——
  prefixSuffixDetailBackgrounds.clear();
  if (Array.isArray(source.backgrounds)) {
    for (const row of source.backgrounds) {
      if (!row || typeof row !== "object") continue;
      const item = row as Record<string, unknown>;
      const prefix = Number(item.prefix);
      const suffix = Number(item.suffix);
      const key = typeof item.key === "string" ? item.key : "";
      if (!detailBackgroundResource(key)) {
        if (key) console.warn(`[detail-background] 跳过组合 ${prefix}|${suffix}：背景「${key}」不是合法的背景 key（应为 bg-<编号>）`);
        continue;
      }
      // effect 坏只丢效果（回落默认），映射本身保留
      const effect = parseAppearanceEffect(item.effect, (message) => console.warn(`[detail-background] 组合 ${prefix}|${suffix} 的 ${message}`));
      prefixSuffixDetailBackgrounds.set(`${prefix}|${suffix}`, { key, effect: effect ?? DEFAULT_APPEARANCE_EFFECT });
    }
  }

  // —— 特殊装备自定义表 ——
  customEquipmentDetailBackgrounds.clear();
  if (Array.isArray(source.customBackgrounds)) {
    for (const row of source.customBackgrounds) {
      if (!row || typeof row !== "object") continue;
      const item = row as Record<string, unknown>;
      const equipment = typeof item.equipment === "string" ? item.equipment : "";
      const key = typeof item.key === "string" ? item.key : "";
      if (!equipment) continue;
      if (!detailBackgroundResource(key)) {
        console.warn(`[detail-background] 跳过自定义 ${equipment}：背景「${key}」不是合法的背景 key（应为 bg-<编号>）`);
        continue;
      }
      const effect = parseAppearanceEffect(item.effect, (message) => console.warn(`[detail-background] 自定义 ${equipment} 的 ${message}`));
      customEquipmentDetailBackgrounds.set(equipment, { key, effect: effect ?? DEFAULT_APPEARANCE_EFFECT });
    }
  }
}

/**
 * 解析装备详情应显示的背景指派（不显示返回 null，详情弹窗保持静态底图）
 *
 * 1. 自定义表：先按物品 id 精确命中，再按基础件 key 命中（命中但 key 形状不合法 = 配置错误，回退前后缀表）；
 * 2. 前后缀组合表：按 `${prefix}|${suffix}` 查（前后缀异常时查不到，返回 null 不显示）。
 *
 * 只读装备对象自带的 prefix / suffix / id（背包、装备槽解析出的物品都带 id），不反查总表
 */
export function resolveEquipmentDetailBackground(equipment: Equipment | null | undefined): BackgroundPick | null {
  if (!equipment) return null;
  const id = equipment.id ?? "";
  const custom = customEquipmentDetailBackgrounds.get(id) ?? customEquipmentDetailBackgrounds.get(getEquipmentBaseKey(id));
  if (custom) {
    if (detailBackgroundResource(custom.key)) return custom;
    console.warn(`[detail-background] 自定义详情背景 key 不合法：${id} → ${custom.key}，回退前后缀表`);
  }
  return prefixSuffixDetailBackgrounds.get(`${equipment.prefix}|${equipment.suffix}`) ?? null;
}

/**
 * 取装备详情应显示的背景 key（不显示返回 null，详情弹窗保持静态底图）
 *
 * `resolveEquipmentDetailBackground` 的 key 快捷方式（渲染层要连 effect 一起拿，那个走 resolve）
 */
export function getEquipmentDetailBackgroundKey(equipment: Equipment | null | undefined): string | null {
  return resolveEquipmentDetailBackground(equipment)?.key ?? null;
}

/**
 * 前后缀组合表用到的全部背景资源（去重、按映射表顺序）
 * 预加载用（见 ui/core/PreloadManager）：进图前把它们全部载入，详情弹窗一开背景动画就在
 */
export function getAssignedDetailBackgrounds(): DetailBackgroundResource[] {
  const result: DetailBackgroundResource[] = [];
  const seen = new Set<string>();
  prefixSuffixDetailBackgrounds.forEach((pick) => {
    if (seen.has(pick.key)) return;
    const resource = detailBackgroundResource(pick.key);
    if (!resource) return;
    seen.add(pick.key);
    result.push(resource);
  });
  return result;
}

/** 类型再出口（历史 import 路径兼容） */
export type { DetailBackgroundAssignment, DetailBackgroundResource, CustomDetailBackgroundAssignment };
