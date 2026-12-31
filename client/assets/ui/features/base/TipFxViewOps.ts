/**
 * 飘字 / Tip 的运行时视觉操作（#2295 从 helpers/parts/tip-fx.ts 迁出）
 *
 * 本文件保留原实现，不属于 helpers 范围，留给 #2294 收敛到 prefab 组件载体。
 * tip-fx 只做数据转发，不再直接持有 setPosition / new Vec3 / opacity 等样式 API。
 */
import { isValid, Node, tween, Tween, UIOpacity } from "cc";
import { fadeNode, placeAt } from "../../helpers/parts/view-bindings";

/**
 * 飘字字号缩放动画（数据，配在 uiTheme.floatingText.fontScale）：
 * 出生按 from → popDuration 秒内弹到 peak → shrinkDuration 秒内缩回 end → 余下时间稳定在 end。
 * 未配 shrinkDuration 时沿用旧行为：用剩余淡出时间从 peak 缩回 end。
 */
export interface FloatScale {
  from: number;
  peak: number;
  end: number;
  popDuration: number;
  shrinkDuration?: number;
}

/** 把节点等比缩放到指定倍率（保留 z 轴原值；字号本身烘在 prefab，缩放只做动画） */
function applyScale(node: Node, value: number) {
  node.scale = node.scale.clone().set(value, value, node.scale.z);
}

/** 字号随时间变化：从 from 弹到 peak，缩回 end，之后稳定在 end 直到淡出结束 */
function floatScale(node: Node, scale: FloatScale | undefined, totalDuration: number) {
  if (!scale) return;
  const total = Math.max(0, totalDuration);
  const pop = Math.min(Math.max(0, scale.popDuration), total);
  const remaining = total - pop;
  const shrink = Math.min(Math.max(0, scale.shrinkDuration ?? remaining), remaining);
  const vec = (value: number) => node.scale.clone().set(value, value, node.scale.z);
  applyScale(node, scale.from);
  if (pop <= 0) {
    applyScale(node, scale.end);
    return;
  }
  const t = tween(node).to(pop, { scale: vec(scale.peak) });
  if (shrink > 0) t.to(shrink, { scale: vec(scale.end) });
  t.start();
}

/** 飘字上浮 + 字号缩放 + 淡出 + 淡出完自毁 */
export function floatUpFade(
  node: Node,
  opacity: UIOpacity,
  riseDuration: number,
  riseY: number,
  fadeDuration: number,
  scale?: FloatScale,
  onDone?: () => void,
) {
  const target = node.position.clone().set(node.position.x, riseY, 0);
  tween(node)
    .to(riseDuration, { position: target })
    .start();
  floatScale(node, scale, fadeDuration);
  tween(opacity)
    .to(fadeDuration, { opacity: 0 })
    .call(() => {
      node.destroy();
      onDone?.();
    })
    .start();
}

/** 重置一条飘字的不透明度（合并进新内容时从头算） */
export function restartTipVisual(
  node: Node,
  opacity: UIOpacity,
  startY: number,
  riseY: number,
  moveDuration: number,
  fadeDuration: number,
  scale?: FloatScale,
  onDone?: () => void,
) {
  Tween.stopAllByTarget(node);
  Tween.stopAllByTarget(opacity);
  placeAt(node, 0, startY, 0);
  fadeNode(opacity.node, 255);
  tween(node)
    .to(moveDuration, { position: node.position.clone().set(0, riseY, 0) })
    .start();
  floatScale(node, scale, fadeDuration);
  tween(opacity)
    .to(fadeDuration, { opacity: 0 })
    .call(() => {
      if (isValid(node)) node.destroy();
      onDone?.();
    })
    .start();
}

/** 把节点摆到指定局部坐标（数据接口由 view-bindings 提供） */
export function placeNode(node: Node, x: number, y: number) {
  placeAt(node, x, y, 0);
}
