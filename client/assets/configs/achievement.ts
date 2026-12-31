/**
 * 成就面板的文案 / 展示模板（#401）
 *
 * 成就弹窗由左侧分类列表（`AchievementDialog.prefab` 的 `achievement_class`）与右侧成就列表组成：
 * 分类清单（键 + 中文名）与成就数据全部由服务端接口下发，客户端不存任何后端可改的数据；
 * 本文件只留行内按钮的四态文字、隐藏成就提示与浮动提示，行 / 分类项 prefab 只留静态骨架。
 */

/**
 * 一条成就奖励的展示模板（物品名由客户端快照查，这里只放格式）
 *
 * 这里只留**带参模板**（progress）、**按钮状态字**、**隐藏提示**与**浮动提示**（领取反馈）——
 * 后者是飘字，非静态界面件。
 */
export const achievementTexts = {
  /** 进度：{progress}/{target}（带参模板，运行时填数；斜杠格式烘在 prefab 布局里） */
  progress: "{progress}/{target}",
  /** 行内唯一按钮的四态文字（只有 claimable 可点） */
  rowState: {
    claimable: "领取",
    busy: "领取中",
    claimed: "已领取",
    locked: "未达成",
  },
  /** 隐藏成就未达成时的描述提示（不剧透达成条件） */
  hiddenHint: "达成后揭晓",
  /** 领取反馈（飘字，非静态界面件） */
  claimSuccess: "成就奖励已领取",
  /** 背包满时服务端把整份奖励转成邮件（#429），这里只负责告诉玩家去哪儿拿 */
  claimMail: "背包已满，奖励已发至邮箱",
  claimBagFull: "背包放不下，先清出格子再来领",
  claimFailed: "领取失败，稍后再试",
  /** 一键领取的反馈飘字 */
  claimAllSuccess: "成就奖励已全部领取",
  claimNone: "暂无可领取的成就奖励",
  /** 奖励含称号时的飘字（{name} 从服务端下发的称号快照查） */
  claimWithTitle: "成就奖励已领取，获得称号「{name}」",
  claimAllWithTitle: "成就奖励已全部领取，获得称号「{name}」",
};

/** 套用带参模板（唯一的字符串替换口） */
function fill(template: string, params: Record<string, string | number>): string {
  let out = template;
  Object.keys(params).forEach((key) => {
    out = out.split(`{${key}}`).join(`${params[key]}`);
  });
  return out;
}

/** 进度文本（{progress} / {target} 由服务端已钳好的值填，客户端不再算） */
export function formatAchievementProgress(progress: number, target: number): string {
  return fill(achievementTexts.progress, { progress, target });
}
