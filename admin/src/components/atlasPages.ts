/**
 * 图集分页候选（#1664）
 *
 * ## 为什么要单独一份
 *
 * 项目的动画图集有三种磁盘形态，分页规则却只有一条（客户端 `AnimationHelper.atlasPagePaths`）：
 * 同一个动画被切多页时是 `1102@0` / `1102@1`，传入 `1102` 或 `1102@0` **都要拼成整条**。
 * 管理端原来两处各写一份：
 * - `FrameAnimation` 只认单页（`base.plist` / `base/同名.plist`）→ 选出来是基名时直接「无图」；
 * - `effectAtlas` 硬编码 `@0..@5`（探满 6 个 404 才退），且与前者顺序不一致。
 *
 * 这里按客户端口径收成一处：**先探 `@0`，命中才继续 `@1`…，缺一页即停；一页都没命中
 * 才退回不带页码的两种形态**。普通图集只多一个 404，多页图集按需探。
 *
 * ## 两种候选的分工
 *
 * - `pages`：`目录/名字@n`。命中任意一页就**只用**这一族 —— 客户端也不会把不带页码的
 *   `名字.plist` 混进来（那是另一个资源）。
 * - `plain`：不带页码的三种写法，按「Cocos 图集目录约定 → 路径即基名 → 目录/同名」顺序：
 *   `title/13009/13009`（目录里放同名图集）、`equipment/clothes/in/001`（路径即基名）、
 *   `title/13009/13009` 的另一种拼法。
 *
 * **自包含、零 import**：`tools/test-atlas-paging.ts` 用 node 直跑它（ESM 不容忍无扩展名的
 * 相对 import），管理端两个加载器直接引。
 */

/** 最多探到第几页（客户端按目录索引取全部同族页；管理端只能盲探，8 页远高于实测的 2 页） */
export const MAX_ATLAS_PAGES = 8;

export type AtlasCandidates = {
  /** 分页名（`effect/skill/1102@0`…），按页号升序；缺页即停 */
  pages: string[];
  /** 不带页码的形态，仅当一页都没命中时才试 */
  plain: string[];
};

/** 去掉首尾斜杠 */
function trimSlashes(value: string): string {
  return value.replace(/^\/+|\/+$/g, "");
}

/**
 * 一个图集值拆成「分页候选 + 不带页码候选」
 *
 * 传入 `effect/skill/1102` 与 `effect/skill/1102@0` 得到**同一组 pages** —— 这正是客户端
 * `atlasPagePaths` 的行为（`page.split("@")[0]` 后按 `name@` 前缀匹配）。
 */
export function atlasCandidates(atlasPath: string): AtlasCandidates {
  const base = trimSlashes(atlasPath);
  // 空值不产出候选：否则会拼出 `@0` / `/` 这种路径去请求，日志里全是莫名其妙的 404
  if (!base) return { pages: [], plain: [] };
  const slash = base.lastIndexOf("/");
  const dir = slash < 0 ? "" : base.slice(0, slash);
  const page = slash < 0 ? base : base.slice(slash + 1);
  const name = page.split("@")[0];
  const prefix = dir ? `${dir}/` : "";
  const pages: string[] = [];
  if (name) {
    for (let index = 0; index < MAX_ATLAS_PAGES; index += 1) pages.push(`${prefix}${name}@${index}`);
  }
  // 三种不带页码的写法：目录里放同名图集 / 路径即基名 / 再兜一次同名
  const plain: string[] = [];
  for (const candidate of [`${prefix}${name}`, base, `${base}/${name}`]) {
    if (candidate && !plain.includes(candidate)) plain.push(candidate);
  }
  return { pages, plain };
}
