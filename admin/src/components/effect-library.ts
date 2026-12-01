import { skillEffectsApi } from "../api";
import type { SkillEffect } from "../api";

/**
 * 「技能特效」记录的页面级缓存（技能页的「动作伴随特效」+ 状态页身上特效共用；#1742）
 *
 * 两处都要一份「全部记录」的下拉，而这两个页面各自的弹窗会反复打开 —— 每次现拉一遍
 * 会让「改完一条特效再回来选」变成一串重复请求。所以缓存放在这里（模块级，不跟着
 * 组件卸载清），只在**写操作之后**由 `invalidateSkillEffects()` 主动失效。
 *
 * 失败**不缓存**：特效页刚建完 / 接口恢复之后，下一次打开弹窗就该能选到最新记录。
 */

/**
 * 单页条数 = 接口上限（服务端 `PageQueryDto` 的 `@Max(100)`）
 *
 * 别往大改：`size=200` 不是「一次拉得更多」，是**整页 400**（连 `data` 都没有），
 * 页面上看到的就是「特效库读取失败」。记录超过一页时靠下面的翻页取全量。
 */
const PAGE_SIZE = 100;

/** 翻页上限（1000 条）：真到这么多该给选择器加搜索，而不是继续翻 */
const MAX_PAGES = 10;

let cache: SkillEffect[] | null = null;
let task: Promise<SkillEffect[]> | null = null;

/**
 * 取全量记录（按 updatedAt 倒序，跨页拼接）
 *
 * 判据用 `total`：`all.length < total` 就继续翻。两个早退条件都要留 ——
 * 只看 `list.length < PAGE_SIZE` 会在「total 算多了」时多打空请求，
 * 只看 `total` 又会在「后端把 total 算错」时翻满 MAX_PAGES，所以上限封在循环上。
 */
async function fetchAll(): Promise<SkillEffect[]> {
  const all: SkillEffect[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result = await skillEffectsApi.list({ page, size: PAGE_SIZE, sort: "updatedAt", order: "desc" });
    all.push(...result.list);
    if (all.length >= result.total || result.list.length < PAGE_SIZE) return all;
  }
  return all;
}

/** 一次拉全量记录（跨页拼接；同一时刻只有一个请求在飞） */
export function loadSkillEffects(): Promise<SkillEffect[]> {
  if (cache) return Promise.resolve(cache);
  if (task) return task;
  task = fetchAll()
    .then((list) => {
      cache = list;
      task = null;
      return list;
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
