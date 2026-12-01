import { skillEffectsApi } from "../api";
import type { SkillEffect } from "../api";

/**
 * 「技能特效」记录的页面级缓存（技能页四个槽位 + 状态页身上特效共用）
 *
 * 两处都要一份「全部记录」的下拉，而这两个页面各自的弹窗会反复打开 —— 每次现拉一遍
 * 会让「改完一条特效再回来选」变成一串重复请求。所以缓存放在这里（模块级，不跟着
 * 组件卸载清），只在**写操作之后**由 `invalidateSkillEffects()` 主动失效。
 *
 * 失败**不缓存**：特效页刚建完 / 接口恢复之后，下一次打开弹窗就该能选到最新记录。
 */

let cache: SkillEffect[] | null = null;
let task: Promise<SkillEffect[]> | null = null;

/**
 * 一次拉全量记录
 *
 * `size` 取 200（接口上限），远超当前记录数；真超过之后下拉会缺记录 —— 那时该做的
 * 是给这个选择器加搜索，而不是把上限悄悄提到 1000（一次几百条 JSON 进表单不值得）。
 */
export function loadSkillEffects(): Promise<SkillEffect[]> {
  if (cache) return Promise.resolve(cache);
  if (task) return task;
  task = skillEffectsApi
    .list({ page: 1, size: 200, sort: "updatedAt", order: "desc" })
    .then((result) => {
      cache = result.list;
      task = null;
      return result.list;
    })
    .catch((error: unknown) => {
      task = null;
      throw error;
    });
  return task;
}

/** 新建 / 编辑 / 删除完特效后调它，下次打开弹窗能选到最新记录 */
export function invalidateSkillEffects(): void {
  cache = null;
  task = null;
}
