/**
 * 图片帧资源加载（#2295 从 helpers/UiHelper.ts 迁出）
 *
 * 换图是数据：静态槽位由 prefab 持有，这里只负责把 resources 下的图片子资源加载成帧。
 * 本文件不属于 helpers 范围，留给 #2294 统一收敛到 prefab 烘死静态帧 / 数据接口。
 */
import { SpriteFrame, resources } from "cc";

/** Cocos 导入器对图片资源生成的子资源名 */
const FRAME_SUBRESOURCE = "spriteFrame";

/**
 * 帧缓存：src → SpriteFrame
 *
 * 掉落物铺地、背包格、状态图标、地图点位都会反复取同一批图标。Cocos 的 resources 虽
 * 有底层资源缓存，但每次 load 仍要走路径解析 + 回调排队；一批掉落落地时这些开销叠加
 * 就是肉眼可见的卡顿。命中缓存直接同步回调，图标加载变成一次 Map 查询。
 */
const frameCache = new Map<string, SpriteFrame>();
/** 同一 src 的并发 load 合并：回调排队，避免一批掉落为同一图标发 N 次 resources.load */
const loadingCallbacks = new Map<string, Array<(frame: SpriteFrame) => void>>();

/** 加载一张图片帧并回调（错误只打一次日志，不创建节点、不写静态样式） */
export function loadSpriteFrame(src: string, onLoad: (frame: SpriteFrame) => void): void {
  // 命中缓存：同步回调（调用方只是 setImage，同步语义与异步一致，且少了排队抖动）
  const cached = frameCache.get(src);
  if (cached) {
    onLoad(cached);
    return;
  }
  // 同一 src 已在加载：把回调挂到队列，等首次 load 完成一起通知
  const waiting = loadingCallbacks.get(src);
  if (waiting) {
    waiting.push(onLoad);
    return;
  }
  loadingCallbacks.set(src, [onLoad]);
  resources.load(`${src}/${FRAME_SUBRESOURCE}`, SpriteFrame, (err, loaded) => {
    const callbacks = loadingCallbacks.get(src) ?? [];
    loadingCallbacks.delete(src);
    if (err) {
      console.error(err.message);
      return;
    }
    if (!loaded) return;
    frameCache.set(src, loaded);
    for (const cb of callbacks) cb(loaded);
  });
}
