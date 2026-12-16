import { effectsApi } from "../api";
import type { Effect } from "../api";
import { countConfiguredEffectDirections, normalizeEffectOffsets } from "../../../server/src/common/constants/effect";
import type { AssociationCandidate } from "./entity/AssociationPicker";

/**
 * 「特效管理」记录的页面级缓存（技能页的「动作伴随特效」+ 状态页身上特效共用；#1742）
 *
 * 两处都要一份「全部记录」的下拉，而这两个页面各自的弹窗会反复打开 —— 每次现拉一遍
 * 会让「改完一条特效再回来选」变成一串重复请求。所以缓存放在这里（模块级，不跟着
 * 组件卸载清），只在**写操作之后**由 `invalidateEffects()` 主动失效。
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

let cache: Effect[] | null = null;
let task: Promise<Effect[]> | null = null;

/**
 * 取全量记录（按 updatedAt 倒序，跨页拼接）
 *
 * 判据用 `total`：`all.length < total` 就继续翻。两个早退条件都要留 ——
 * 只看 `list.length < PAGE_SIZE` 会在「total 算多了」时多打空请求，
 * 只看 `total` 又会在「后端把 total 算错」时翻满 MAX_PAGES，所以上限封在循环上。
 */
async function fetchAll(): Promise<Effect[]> {
  const all: Effect[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result = await effectsApi.list({ page, size: PAGE_SIZE, sort: "updatedAt", order: "desc" });
    all.push(...result.list);
    if (all.length >= result.total || result.list.length < PAGE_SIZE) return all;
  }
  return all;
}

/** 一次拉全量记录（跨页拼接；同一时刻只有一个请求在飞） */
export function loadEffects(): Promise<Effect[]> {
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
export function invalidateEffects(): void {
  cache = null;
  task = null;
}

/* ===========================================================================
 * 关联候选源（#1964）：技能 / 状态 / 贵族挑特效共用的可视化候选与当前值解析
 *
 * 挑选弹窗（`AssociationPicker`）走**服务端翻页**，不再把全量记录拉进前端过滤；
 * 这里只保留两件小事：
 * - `effectAssociationLoader`：把特效记录映射成候选（动画预览带 action 分组，
 *   与客户端 `loadFramesForEffect` 同口径 —— 弹窗里看到的循环就是游戏里会播的那组）；
 * - `resolveEffectById`：把已保存的 id 解析回候选（走上面的全量缓存，特效量级小）。
 * =========================================================================== */

const PLAY_MODE_LABELS: Record<Effect["playMode"], string> = {
  once: "播一次",
  loop: "循环",
  hold_last: "停尾帧",
};

/** 特效记录 → 关联候选（弹窗网格与字段预览共用同一个映射，长得必然一致） */
export function effectCandidateOf(row: Effect): AssociationCandidate {
  const directions = countConfiguredEffectDirections(normalizeEffectOffsets(row.offsets));
  return {
    id: String(row.id),
    label: row.name || row.resource,
    note: [
      `${row.resource}${row.action ? `/${row.action}` : ""}`,
      PLAY_MODE_LABELS[row.playMode],
      directions > 0 ? `${directions} 方向偏移` : "",
      row.scale !== 1 ? `缩放 ${row.scale}` : "",
    ]
      .filter(Boolean)
      .join(" · "),
    image: row.resource ? { frame: row.resource, animate: true, action: row.action || "" } : undefined,
  };
}

/** 关联选择弹窗的特效候选源：服务端翻页 + 关键字（名称 / 资源路径模糊匹配） */
export async function effectAssociationLoader(
  page: number,
  size: number,
  keyword: string,
): Promise<{ list: AssociationCandidate[]; total: number }> {
  const result = await effectsApi.list({ page, size, keyword: keyword || undefined, sort: "updatedAt", order: "desc" });
  return { list: result.list.map(effectCandidateOf), total: result.total };
}

/** 把已保存的特效 id 解析回候选（走页面级缓存；查不到 = null，字段照实显示 id 标黄） */
export async function resolveEffectById(id: string): Promise<AssociationCandidate | null> {
  const rows = await loadEffects();
  const row = rows.find((item) => String(item.id) === id);
  return row ? effectCandidateOf(row) : null;
}

/**
 * 按 id 取完整特效记录（#2216 续区域落点预览）：候选 `AssociationCandidate` 只带
 * 图 / 名字 / action，不带 `scale` / `offsets` / `resource` 之外的几何，预览要按客户端
 * 口径摆放特效必须用这一份原始记录。同样走页面级缓存，查不到返回 null。
 */
export async function findEffectById(id: string): Promise<Effect | null> {
  if (!id || id === "0") return null;
  const rows = await loadEffects();
  return rows.find((item) => String(item.id) === id) ?? null;
}
