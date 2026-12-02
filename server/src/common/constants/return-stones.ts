/**
 * 回城石（#1780）—— 取值域与新建派生
 *
 * ===========================================================================
 * 这是什么
 * ===========================================================================
 * 背包里可以「使用」的消耗品，使用后把角色送回**某一张安全地图**的复活点。
 * 每颗石头自己带一个目标图（`target_map_id`），所以「回新手村」与「回主城」
 * 是两件不同的道具，分别发放、分别配价。
 *
 * **行本身归运营**：管理端「回城石」页可新建 / 编辑 / 删除。服务端不补任何出厂行 ——
 * 空表就是没配（与升级卷轴 #1604 同一取向）。新建时只填目标图就能建，
 * id / 名称 / 描述由 `returnStoneDraftOf` 派生。
 *
 * ===========================================================================
 * 为什么目标只能是安全地图
 * ===========================================================================
 * 回城石的语义是「回城」，不是「任意传送」：野外图有等级门槛、有 PK、有刷怪，
 * 一张「回野外图」的石头会把 `enterRejectOf` 的等级门槛绕过去（使用即落地），
 * 也会变成比传送点更便宜的跑图手段。所以保存时校验 `maps.type = "0"`，
 * 使用时会**再查一次**（配置改完立刻生效，不依赖保存那一刻的结论）。
 */

/** 单格最多叠多少个（#1780 用户口径：最高 9999） */
export const RETURN_STONE_STACK_MAX = 9_999;

/** 新建时的缺省叠加上限（= 上限；改小是运营的自由） */
export const RETURN_STONE_STACK_DEFAULT = RETURN_STONE_STACK_MAX;

/** 名称 / 描述长度上限（与药品 / 货币道具 / 升级卷轴同一档） */
export const RETURN_STONE_LABEL_MAX = 20;
export const RETURN_STONE_DESCRIPTION_MAX = 200;

/** 单颗售价上限（与其它消耗品同一档） */
export const RETURN_STONE_SELL_PRICE_MAX = 100_000_000;

/** id 形状：小写字母开头，字母数字下划线（与货币道具 / 升级卷轴同一风格） */
export const RETURN_STONE_ID_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;

/** 目标图 id 的长度上限（`maps.id` 是短字符串，DTO 只做防御性封顶） */
export const RETURN_STONE_TARGET_MAP_ID_MAX = 64;

/**
 * 按目标图派生「新建时的缺省字段」（id / 名称 / 描述）
 *
 * id 用 `return_stone_<目标图 id>`：同一张图建第二颗会撞主键（409），
 * 想建两颗就自己填 id —— 这比「自动加序号」好，因为 id 是背包引用的键，
 * 一图一颗是常态，派生值一眼看得懂指的是哪张图。
 *
 * 地图 id 里可能有不适合进 id 的字符（派生图 / 手工改过的 id），统一收成下划线；
 * 收完仍不合法（例如以数字开头的情况不会发生，前缀是字母）时上层会按 400 拒。
 */
export function returnStoneDraftOf(targetMapId: string, mapLabel: string): {
  id: string;
  label: string;
  description: string;
} {
  const safeMapId = String(targetMapId ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_");
  // 名称按 20 字截断：地图名上限 24，加上「回城石·」会超
  const shortLabel = String(mapLabel ?? "").trim().slice(0, RETURN_STONE_LABEL_MAX - 4);
  return {
    id: `return_stone_${safeMapId || "map"}`,
    label: shortLabel ? `回城石·${shortLabel}` : "回城石",
    description: shortLabel
      ? `使用后回到「${shortLabel}」的复活点。`
      : "使用后回到目标安全地图的复活点。",
  };
}
