/**
 * 传送点常量（#1472）
 *
 * 放 `common/` 而不是某个模块的 dto 里：传送点拆成「模板（game-config 域）」与
 * 「地图放置（map 域）」两层后，两个域都要用同一套长度 / 形状口径 —— 而
 * `audit-server-boundaries` 不允许地图域反向 import game-config 的 DTO。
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
