/**
 * 成就分类唯一权威（键集 + 中文名）
 *
 * 服务端 DTO 校验与玩家侧分类展示都从这里派生：
 * `GET /achievements/me` 与领取回执把 `categories` 一并下发给客户端，
 * 客户端照单渲染、不在前端存任何后端可改的分类数据。
 *
 * 左侧分类列表不含「全部」：打开默认选中第一项（等级），
 * 想看全部成就可走底部总进度与一键领取（按全量成就统计）。
 */
export const ACHIEVEMENT_CATEGORY_KEYS = ["level", "rebirth", "combat", "kill"] as const;

export type AchievementCategoryKey = (typeof ACHIEVEMENT_CATEGORY_KEYS)[number];

export const ACHIEVEMENT_CATEGORY_LABELS: Record<AchievementCategoryKey, string> = {
  level: "等级",
  rebirth: "转生",
  combat: "战斗力",
  kill: "击杀",
};

/** 左侧分类列表的完整选项（与服务端成就分类枚举同源，顺序即客户端显示顺序） */
export const ACHIEVEMENT_CATEGORY_OPTIONS: ReadonlyArray<{ key: string; label: string }> =
  ACHIEVEMENT_CATEGORY_KEYS.map((key) => ({ key, label: ACHIEVEMENT_CATEGORY_LABELS[key] }));
