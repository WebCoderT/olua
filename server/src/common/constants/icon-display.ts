/**
 * 通用图标展示配置（`icon_display`）的实体类型口径
 *
 * 一条配置按「实体类型 + 行 id」定位：称号读 `titles.id`，特效读 `effects.id`。
 * 资源路径不在配置里 —— 称号仍读 `titles.animation`，特效仍读 `effects.resource`，
 * 这里只统一「这张图怎么在 48×48 槽里演」。
 */
export const ICON_DISPLAY_KIND = {
  TITLE: "title",
  EFFECT: "effect",
} as const;

export type IconDisplayKind = (typeof ICON_DISPLAY_KIND)[keyof typeof ICON_DISPLAY_KIND];

export const ICON_DISPLAY_KINDS: readonly IconDisplayKind[] = Object.values(ICON_DISPLAY_KIND);
