/**
 * 成就面板的文案 / 分类（#401）
 *
 * 成就面板的文案 / 分类（#401）。几何布局在 `AchievementDialog.ts` 组件常量
 * （#1895 自 configs/layout/dialogs/achievement.ts 内联，configs/layout 清零队列收尾）。
 */

/** 分类页签顺序（与 `achievement_data` 的 category 同值；页签名与它一一对应） */
export const achievementCategories = ["battle", "growth", "explore"] as const;
export type AchievementCategory = (typeof achievementCategories)[number];

/**
 * 一条成就奖励的展示模板（物品名由客户端快照查，这里只放格式）
 *
 * 静态文案（按钮 / 状态字 / 空态 / 隐藏提示）已烘进 prefab：
 * - 行内「领取 / 已领取 / 未达成 / 领取中 / 达成后揭晓」烘在 `AchievementRow.prefab`；
 * - 空态三行烘在 `AchievementDialog.prefab`。运行时只切 active、不写这些字。
 * 这里只留**带参模板**（summary / progress）与**浮动提示**（领取反馈）—— 后者是飘字，非静态界面件。
 */
export const achievementTexts = {
  /** 顶部小结：{achieved} 已达成 / {total} 总数 / {claimed} 已领（带参模板，运行时填数） */
  summary: "已达成 {achieved} / {total}　已领 {claimed}",
  /** 进度：{progress}/{target}（带参模板，运行时填数；斜杠格式烘在 prefab 布局里） */
  progress: "{progress}/{target}",
  /** 领取反馈（飘字，非静态界面件） */
  claimSuccess: "成就奖励已领取",
  /** 背包满时服务端把整份奖励转成邮件（#429），这里只负责告诉玩家去哪儿拿 */
  claimMail: "背包已满，奖励已发至邮箱",
  claimBagFull: "背包放不下，先清出格子再来领",
  claimFailed: "领取失败，稍后再试",
};

/** 套用带参模板（唯一的字符串替换口，两个模板都在这里用） */
function fill(template: string, params: Record<string, string | number>): string {
  let out = template;
  Object.keys(params).forEach((key) => {
    out = out.split(`{${key}}`).join(`${params[key]}`);
  });
  return out;
}

/** 顶部小结文本（{achieved} / {total} / {claimed} 由服务端快照填） */
export function formatAchievementSummary(summary: { total: number; achieved: number; claimed: number }): string {
  return fill(achievementTexts.summary, summary);
}

/** 进度文本（{progress}/{target} 由服务端已钳好的值填，客户端不再算） */
export function formatAchievementProgress(progress: number, target: number): string {
  return fill(achievementTexts.progress, { progress, target });
}
