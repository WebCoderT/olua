import { mapsApi } from "./endpoints";
import type { MapSummary } from "./models";

/**
 * 地图名录（管理端跨页共用的「id → 名字」）
 *
 * 地图名现在**只在服务端**（`maps` 表，#573）：客户端与管理端都不许再存一份 ——
 * 之前管理端靠生成物 `MAP_LABELS` 同步读，那种「代码里写死一份名字」正是这次要消掉的东西。
 *
 * 但管理端有几处**同步渲染**读不出异步接口：角色详情里的「所在地图」、实体选择器的地图下拉。
 * 所以这里做一层进程内缓存：登录后拉一次 `GET /admin/maps`，之后同步读；
 * 地图页保存成功后调 `refreshMapCatalog()`，其它页面下次渲染就是新名字。
 *
 * 缓存空的时候返回 id 本身（`mapText("3")` → `"3"`）—— 那一眼能看出「名字没加载」，
 * 而不是显示一个假装正确的空串。
 */
let catalog: MapSummary[] = [];
let loading: Promise<void> | null = null;
/**
 * 首次拉取是否已**落地**（成功或失败都算）
 *
 * 「名录是空的」有两种：还没拉回来 / 库里真的一张图都没有。表单的提示文案要分开
 * （#1555：「正在读取」不该显示成「还没有地图」），所以这里存一个落地信号，
 * 而不是拿 `catalog.length === 0` 猜。
 */
let settled = false;

//#region 加载信号（#1268：与 gameData 同一套，Layout 订阅后落地时整块重渲）

let version = 0;
const listeners = new Set<() => void>();

/** 名录版本号（`useSyncExternalStore` 的 getSnapshot；每次 catalog 落地时 +1） */
export function mapCatalogVersion(): number {
  return version;
}

/** 订阅版本变化（返回退订函数） */
export function subscribeMapCatalog(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

//#endregion

/** 地图 id → 名字（缓存没到时回落 id） */
export function mapText(id: string): string {
  if (!id) return "";
  return catalog.find((item) => item.id === id)?.label || id;
}

/** 全部地图 id（顺序 = 服务端给的 id 数值升序，实体选择器直接拿来当选项） */
export function mapIds(): string[] {
  return catalog.map((item) => item.id);
}

/**
 * 取整条名录项（画布之外的页面要几何信息时用）
 *
 * 传送点放置表单要按**目标图**的尺寸说话（落点必须在 [0,W]×[0,H] 内，且新建时把落点
 * 预置到图心）—— 目标图不一定是当前页这张，`detail` 里没有它的宽高。
 * 名录没加载到就返回 undefined，调用方按「不知道尺寸」处理（只是提示少了数字）。
 */
export function mapSummary(id: string): MapSummary | undefined {
  return catalog.find((item) => item.id === id);
}

/** 名录是否已加载（页面禁用「保存」之类的判据不该用它，只用于展示兜底） */
export function mapCatalogLoaded(): boolean {
  return catalog.length > 0;
}

/**
 * 名录首次拉取是否已落地（成功 / 失败都算；之后 `refreshMapCatalog()` 重拉期间又为 false）
 *
 * 与 `mapCatalogLoaded()` 的区别：那个答「有没有图」，这个答「读没读完」。
 * 异步名单的默认值只能等「读完了」再算 —— 否则会把「还没读到」当成「没有」。
 */
export function mapCatalogReady(): boolean {
  return settled;
}

/**
 * 保证名录已加载（幂等；失败静默 —— 名录只影响「名字显示」，不该挡住后台其它页面）
 *
 * 由 `Layout` 在挂载时调一次：登录后必有布局，那时拉最省事，也不用每个页面各写一遍。
 */
export function ensureMapCatalog(): Promise<void> {
  if (catalog.length) return Promise.resolve();
  if (!loading) {
    // 重拉期间也算「没读完」：订阅者下一次渲染看到的是「正在读」而不是「空库」
    settled = false;
    loading = mapsApi
      .list()
      .then((result) => {
        catalog = result.list;
      })
      .catch(() => {
        // 名录拉不到就按 id 显示：这不是错误状态，只是少了个好听的名字
      })
      .then(() => {
        loading = null;
        settled = true;
        // 通知订阅者（#1268）：已挂载页面读的还是「名录为空」的首渲态（地图名回落 id）
        version += 1;
        for (const listener of listeners) listener();
      });
  }
  return loading;
}

/** 重新拉一次（地图页保存成功后调，让其它页面看到新名字） */
export function refreshMapCatalog(): Promise<void> {
  catalog = [];
  return ensureMapCatalog();
}
