/**
 * 传送点常量（#1472）
 *
 * 放 `common/` 而不是某个模块的 dto 里：传送点拆成「模板（game-config 域）」与
 * 「地图放置（map 域）」两层后，两个域都要用同一套长度 / 形状口径 —— 而
 * `audit-server-boundaries` 不允许地图域反向 import game-config 的 DTO。
 *
 * 末尾的 `defaultTeleportStand` 也住在这里（#1649）：它是这几条偏移常量唯一的用法，
 * 且必须**不 import 任何相对文件** —— `tools/test-teleport-stand.ts` 用
 * `node --experimental-strip-types` 直跑，ESM 解析不容忍无扩展名的相对 import。
 */

/** 名字 / 显示名长度上限（与 NPC / 刷怪区名称同一档） */
export const TELEPORT_LABEL_MAX = 50;

/**
 * 动画帧文件格式（#1439）：客户端特效图集路径，相对 resources、去扩展名，
 * 如 `effect/light/light-1`。只校验形状（`effect/` 前缀 + 无 `..` 逃逸），
 * **不校验素材存在** —— 与装备背景 key 同口径：填错的 key 客户端跳过不播。
 */
export const TELEPORT_EFFECT_PATTERN = /^effect\/[\w@][\w@/-]*$/;
export const TELEPORT_EFFECT_MAX = 120;

/**
 * 素材目录形状：`teleport/` 下的一套图集（如 `teleport/00001`）
 *
 * 传送点的素材归 `client/assets/resources/teleport/` 一处（#1472），管理端的选择器也
 * 锁定这个根目录 —— 所以这里把「前缀」写进校验：手写请求塞个 `item/potion/xxx`
 * 会被 400 挡在库外，而不是存进去之后客户端静默不显示。
 */
export const TELEPORT_SRC_PATTERN = /^teleport\/[\w@][\w@/-]*$/;
export const TELEPORT_SRC_MAX = 200;

/**
 * 进门站位相对门的默认偏移（#1587）
 *
 * 落点 = 目标图那扇回程门的「进门站位」。默认摆在门脚**下方**（世界坐标 y 减小）
 * `TELEPORT_STAND_OFFSET`：门的挡位盒是 100×60、从脚底往上 60（`POINT_COLLIDER_SIZE`
 * + `POINT_COLLIDER_OFFSET`），角色身子从脚底往上 36（圆 r=18、偏移 18）—— 48 正好
 * 让角色整个站在盒外，落地不会被物理推开。
 */
export const TELEPORT_STAND_OFFSET = 48;

/**
 * 门贴地图下边缘放不下站位时的备用方向（#1587）
 *
 * 站到门**后面**（世界坐标 y 增大）：挡位盒到门脚上方 60，再留一个身位的余量。
 * 两边都放不下（图比门还矮，几乎不会发生）才退回门坐标。
 */
export const TELEPORT_STAND_BACK_OFFSET = 72;

/** 地图尺寸（只要宽高；`MapPixelSize` 六个字段结构兼容，直接传也行） */
export interface StandMapSize {
  width: number;
  height: number;
}

/** 世界坐标点（原点左上、y 轴向上为负，与库表和 DTO 同构） */
export interface StandPoint {
  cx: number;
  cy: number;
}

/**
 * 门位置 → 默认进门站位（#1587 立规则 · #1649 两端共用）
 *
 * 「进门站位」= 别的图传到这扇门时玩家站的地方（`map_teleports.land_x / land_y`）。
 * 默认摆在门脚**正下方**，避开门的挡位盒（`POINT_COLLIDER_SIZE` 100×60、从脚底往上 60：
 * 角色身子从脚底往上 36，48 正好整个站在盒外，落地不会被物理推开）；贴地图下边缘放不下
 * 就翻到门后，两边都放不下（图比门还矮）才退回门坐标。
 *
 * ## 为什么两端共用这一份
 *
 * 管理端「放置传送点」表单要在**提交前**把默认值填进输入框给人看（#1649：以前是空框 +
 * placeholder「自动：门下方 48」，运营看不到真实值，想微调得先保存再回来编辑）。页面自己
 * 再实现一遍同样的规则就是第二个口径 —— 一旦算得不一样，会出现「表单显示 A、落库是 B」
 * 这种最难查的偏差。所以：
 *
 * - 服务端写入时，请求没带 `landX / landY` 就回落到它（`map.service.standOf`）；
 * - 管理端新建时用它算预填值，直引本文件（与 `admin/src/api/gameData.ts` 直引
 *   `common/constants/game-enums` 同一种做法，不走 HTTP、不复制常量）。
 *
 * 入参/出参都是**世界坐标**；画布是 Tiled 口径（y 向下为正），换算只在调用点做（`cy = -y`）。
 *
 * 三段顺序不能换，结果一定落在图内：能走到第 3 段的点本身已经过 `requirePointInBounds`。
 */
export function defaultTeleportStand(point: StandPoint, mapSize: StandMapSize): StandPoint {
  const down = round2(point.cy - TELEPORT_STAND_OFFSET);
  if (down >= -mapSize.height) return { cx: point.cx, cy: down };
  const up = round2(point.cy + TELEPORT_STAND_BACK_OFFSET);
  if (up <= 0) return { cx: point.cx, cy: up };
  return { cx: point.cx, cy: point.cy };
}

/** 两位小数（与 `map.service.round2` 同一口径：画布拖出来是浮点，表里存两位就够） */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
