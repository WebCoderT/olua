import { Equipment } from "../types/good";
import type { AppearanceEffect } from "../types/appearance";
import type { BorderAssignment, BorderResource, CustomBorderAssignment } from "../types/border";
import { getEquipmentBaseKey } from "./equipments";
import { DEFAULT_APPEARANCE_EFFECT, parseAppearanceEffect } from "./appearance";

/** 一条边框指派：用哪个图集（key）+ 怎么显示（effect，#700；缺省 = 默认适配） */
export interface BorderPick {
  key: string;
  effect: AppearanceEffect;
}

/**
 * 装备边框（品质光效框）
 *
 * 素材：resources/effect/border 下的图集（`border-<编号>.plist` + 同名 png，整包 8~12 帧循环），
 * 显示在背包格子与身上装备槽的物品图标上（唯一挂点 = GameUiHelper.createGood，见 applyEquipmentBorder）。
 *
 * ## key 即路径（#1595）
 * 这里**没有素材白名单**：`border-30135` 的加载路径就是 `effect/border/border-30135`，
 * 与地图 `map/<id>`、怪物 `monster/out/<id>` 同口径 —— 素材放进资源包就能用，
 * 加一张边框不必再改 TS 清单重打包。key 的形状与服务端
 * `EQUIPMENT_APPEARANCE_LIMITS.borderKeySource` 同一把尺子（`^border-\d+$`）；
 * 「资源包里到底有没有这张图集」由 `tools/audit-resource-refs.cjs` 拿库里的 key 点名磁盘守住
 * （客户端运行时拿不到目录列表，只能拼路径 + 加载失败时安静跳过）。
 *
 * ## #695：映射表搬到服务端了
 * 「哪个前后缀组合用哪个边框」「哪件特殊装备单独用哪个」是**运营内容**，来自配置快照的
 * `equipmentAppearance` 段（出厂值在 `server/src/common/constants/equipment-appearance`，
 * 运营在管理端「装备外观」页改），由 `applyEquipmentAppearance()` 重建两张映射。
 * 快照到达前映射是**空的** —— 边框整个不显示（与音效 / 引导同一口径：没有本地兜底表）。
 *
 * 本文件保留的是**客户端自己的那一半**：映射表（空表起步、快照重建）与 key → 加载路径的换算。
 * 素材长什么样见 tools/border-preview.png（编号索引图，重新生成方式见该目录下的说明）。
 */

/** 边框 key 的形状（与服务端 `EQUIPMENT_APPEARANCE_LIMITS.borderKeySource` 同一把尺子） */
const BORDER_KEY_PATTERN = /^border-\d+$/;

/**
 * 边框 key → 资源（形状不合法返回 null）
 *
 * 路径是纯拼接（key 就是图集文件名），没有本地清单可查 —— 与 `map/<id>` 同一取向。
 * 返回 null 只代表「这不像一个边框 key」，不代表资源一定在包里（后者归资源审计管）。
 */
export function borderResource(key: string): BorderResource | null {
  if (!BORDER_KEY_PATTERN.test(key)) return null;
  return { key, atlas: `effect/border/${key}` };
}

/**
 * 前后缀组合 → 边框指派（键 = `${prefix}|${suffix}`；值带 effect，#700）
 *
 * 快照到达前为空（#695：映射来自服务端，见文件头）；`applyEquipmentAppearance()` 重建。
 */
export const prefixSuffixBorders = new Map<string, BorderPick>();

/**
 * 特殊装备的自定义边框（key = 物品 id 或基础件 key；**优先于**前后缀表）
 *
 * 快照到达前为空（#695）；`applyEquipmentAppearance()` 重建。
 */
export const customEquipmentBorders = new Map<string, BorderPick>();

/**
 * 应用快照的 `equipmentAppearance` 段（`apply-snapshot` 用）—— 重建两张映射
 *
 * 只认「**形状合法**」的边框 key：服务端 DTO 用同一套格式校验过一遍，这里再卡一次形状
 * （手改库 / 老快照的脏 key 别进映射）。形状对但资源包里没有的编号，加载时图集失败、
 * 边框不显示 —— 那种「配了没打的编号」由资源审计点名，不在运行时猜。
 * 组合覆盖度不要求齐全（#1621）：服务端的映射表是稀疏的，没配的组合查不到映射 ⇒
 * 边框不显示 —— 那是**合法的配置状态**（运营想把某个品质的边框关掉就不配那一格），
 * 别在这里偷偷兜一个「上一档的边框」或出厂值。
 */
export function applyEquipmentAppearance(data: unknown): void {
  if (!data || typeof data !== "object") return;
  const source = data as Record<string, unknown>;

  // —— 前后缀映射表 ——
  prefixSuffixBorders.clear();
  if (Array.isArray(source.borders)) {
    for (const row of source.borders) {
      if (!row || typeof row !== "object") continue;
      const item = row as Record<string, unknown>;
      const prefix = Number(item.prefix);
      const suffix = Number(item.suffix);
      const key = typeof item.key === "string" ? item.key : "";
      if (!borderResource(key)) {
        if (key) console.warn(`[border] 跳过组合 ${prefix}|${suffix}：边框「${key}」不是合法的边框 key（应为 border-<编号>）`);
        continue;
      }
      // effect 坏只丢效果（回落默认），映射本身保留
      const effect = parseAppearanceEffect(item.effect, (message) => console.warn(`[border] 组合 ${prefix}|${suffix} 的 ${message}`));
      prefixSuffixBorders.set(`${prefix}|${suffix}`, { key, effect: effect ?? DEFAULT_APPEARANCE_EFFECT });
    }
  }

  // —— 特殊装备自定义表 ——
  customEquipmentBorders.clear();
  if (Array.isArray(source.customBorders)) {
    for (const row of source.customBorders) {
      if (!row || typeof row !== "object") continue;
      const item = row as Record<string, unknown>;
      const equipment = typeof item.equipment === "string" ? item.equipment : "";
      const key = typeof item.key === "string" ? item.key : "";
      if (!equipment) continue;
      if (!borderResource(key)) {
        console.warn(`[border] 跳过自定义 ${equipment}：边框「${key}」不是合法的边框 key（应为 border-<编号>）`);
        continue;
      }
      const effect = parseAppearanceEffect(item.effect, (message) => console.warn(`[border] 自定义 ${equipment} 的 ${message}`));
      customEquipmentBorders.set(equipment, { key, effect: effect ?? DEFAULT_APPEARANCE_EFFECT });
    }
  }
}

/**
 * 解析装备应显示的边框指派（不显示返回 null）
 *
 * 1. 自定义表：先按物品 id 精确命中，再按基础件 key 命中（命中但 key 形状不合法 = 配置错误，回退前后缀表）；
 * 2. 前后缀组合表：按 `${prefix}|${suffix}` 查（前后缀异常时查不到，返回 null 不显示）。
 *
 * 只读装备对象自带的 prefix / suffix / id（背包、装备槽解析出的物品都带 id），不反查总表
 */
export function resolveEquipmentBorder(equipment: Equipment | null | undefined): BorderPick | null {
  if (!equipment) return null;
  const id = equipment.id ?? "";
  const custom = customEquipmentBorders.get(id) ?? customEquipmentBorders.get(getEquipmentBaseKey(id));
  if (custom) {
    if (borderResource(custom.key)) return custom;
    console.warn(`[border] 自定义边框 key 不合法：${id} → ${custom.key}，回退前后缀表`);
  }
  return prefixSuffixBorders.get(`${equipment.prefix}|${equipment.suffix}`) ?? null;
}

/**
 * 取装备应显示的边框 key（不显示返回 null）
 *
 * `resolveEquipmentBorder` 的 key 快捷方式（渲染层大多要连 effect 一起拿，那个走 resolve）
 */
export function getEquipmentBorderKey(equipment: Equipment | null | undefined): string | null {
  return resolveEquipmentBorder(equipment)?.key ?? null;
}

/**
 * 前后缀组合表用到的全部边框资源（去重、按映射表顺序）
 * 预加载用（见 ui/core/PreloadManager）：进图前把它们全部载入，背包/角色弹窗一开边框就在
 */
export function getAssignedBorders(): BorderResource[] {
  const result: BorderResource[] = [];
  const seen = new Set<string>();
  prefixSuffixBorders.forEach((pick) => {
    if (seen.has(pick.key)) return;
    const resource = borderResource(pick.key);
    if (!resource) return;
    seen.add(pick.key);
    result.push(resource);
  });
  return result;
}

/** 类型再出口（历史 import 路径兼容：`configs/border` 曾是这些类型的唯一出口） */
export type { BorderAssignment, BorderResource, CustomBorderAssignment };
