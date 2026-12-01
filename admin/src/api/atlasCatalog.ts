import { soulsApi, titlesApi } from "./endpoints";

/**
 * 动画图集清单（称号 / 战魂「动画资源」选择器的候选）
 *
 * ===========================================================================
 * 为什么不写在弹窗里现拉
 * ===========================================================================
 * #1643 第一版是 `GameConfigDialog` 打开时 `useEffect` 调 `GET /admin/{titles,souls}/animations`：
 * 每次打开先闪一下「正在读素材清单…」，运营看到的动作是「在读接口」，而不是
 * 「把素材放进去 → 从清单里挑一个」。#1646 改成与地图名录（`mapCatalog.ts`）、
 * 游戏数据字典（`gameData.ts`）同一个套路 —— **登录后预拉一次，之后同步读**：
 *
 * - `Layout` 挂载时 `ensureAtlasCatalog()`，两个域并行拉，失败静默（只影响能不能选，不挡页面）；
 * - 弹窗里 `atlasKeys(kind)` 同步取，选择器第一帧就是完整网格（`IconField` 的 `atlasKeys`），没有加载态；
 * - **每次打开弹窗重扫一次**（`refreshAtlasCatalog()`，#1700）：素材放进 resources 之后
 *   重开弹窗即可见，不再要求运营记得点某个「重扫」按钮。
 *
 * key 形如 `title/13009` / `soul/boss/20001`（相对 resources、去扩展名）。清单只列
 * 「`<名>.plist` + 同名 `.png` 都在」的图集对 —— 判据在服务端，这里不重复实现。
 */

/** 有动画资源的两个域（军衔的外观是头顶一行红字，没有图集） */
export type AtlasKind = "title" | "soul";

interface AtlasEntry {
  /** 可选图集 key（已按路径排序，服务端排的） */
  keys: string[];
}

/** `null` = 还没读到 / 读失败 —— 字段退回图片清单 / 手填，不要当成「没有素材」 */
const entries: Record<AtlasKind, AtlasEntry | null> = { title: null, soul: null };
const errors: Record<AtlasKind, string> = { title: "", soul: "" };
let loading: Promise<void> | null = null;

//#region 加载信号（与 mapCatalog 同一套：Layout 订阅版本，落地时整块重渲）

let version = 0;
const listeners = new Set<() => void>();

/** 清单版本号（`useSyncExternalStore` 的 getSnapshot） */
export function atlasCatalogVersion(): number {
  return version;
}

/** 订阅版本变化（返回退订函数） */
export function subscribeAtlasCatalog(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify(): void {
  version += 1;
  for (const listener of listeners) listener();
}

//#endregion

/** 某域的可选 key（`null` = 清单还没落地 → 调用方退回图片清单 / 手填） */
export function atlasKeys(kind: AtlasKind): string[] | null {
  return entries[kind]?.keys ?? null;
}

/** 某域的失败原因（空串 = 没失败；重扫成功后清空） */
export function atlasError(kind: AtlasKind): string {
  return errors[kind];
}

/** 拉一个域；失败只记原因，不影响另一个域，也不抛出去（清单不是保存的前置条件） */
async function loadKind(kind: AtlasKind): Promise<void> {
  const api = kind === "soul" ? soulsApi : titlesApi;
  try {
    const result = await api.animations();
    entries[kind] = { keys: result.keys ?? [] };
    errors[kind] = "";
  } catch (reason) {
    // 保留上一份清单（重扫失败时不该把能选的网格变成手填框），只把原因摆出来
    errors[kind] = reason instanceof Error ? reason.message : String(reason);
  }
}

/**
 * 保证清单已加载（幂等；`Layout` 挂载时调一次，弹窗打开时也兜底调一次）
 *
 * 判据是「两份是否都到手」而不是「拉过一次」：预拉失败最常见的原因是服务端正在重启，
 * 记成「已拉过」就再也不会重试了，弹窗会永远退化成手填框。
 * 失败静默：动画清单只影响选择器的候选集，不该挡住任何页面 —— 字段里有手填兜底。
 */
export function ensureAtlasCatalog(): Promise<void> {
  if (entries.title && entries.soul) return Promise.resolve();
  return loadAll();
}

function loadAll(): Promise<void> {
  if (!loading) {
    loading = Promise.all([loadKind("title"), loadKind("soul")]).then(() => {
      loading = null;
      notify();
    });
  }
  return loading;
}

/**
 * 重新扫一遍（素材放进 resources 之后调）
 *
 * 不先清空旧清单：重扫期间网格保留上一次的结果 —— 把网格瞬间清空才是惊吓。
 * 落地后新 key 直接替换，订阅者重渲一次。
 */
export function refreshAtlasCatalog(): Promise<void> {
  // 强制重来（`ensureAtlasCatalog()` 在「两份都到手」时会直接返回）
  loading = null;
  return loadAll();
}
