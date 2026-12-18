/**
 * 飘字 / Tip 的运行时视觉操作（#2295 从 helpers/parts/tip-fx.ts 迁出）
 *
 * 本文件保留原实现，不属于 helpers 范围，留给 #2294 收敛到 prefab 组件载体。
 * tip-fx 只做数据转发，不再直接持有 setPosition / new Vec3 / opacity 等样式 API。
 */
import { isValid, Node, tween, Tween, UIOpacity } from "cc";
import { fadeNode, placeAt } from "../../helpers/parts/view-bindings";

/** 飘字上浮 + 淡出 + 淡出完自毁 */
export function floatUpFade(node: Node, opacity: UIOpacity, riseDuration: number, riseY: number, fadeDuration: number, onDone?: () => void) {
  const target = node.position.clone().set(node.position.x, riseY, 0);
  tween(node)
    .to(riseDuration, { position: target })
    .start();
  tween(opacity)
    .to(fadeDuration, { opacity: 0 })
    .call(() => {
      node.destroy();
      onDone?.();
    })
    .start();
}

/** 重置一条飘字的不透明度（合并进新内容时从头算） */
export function restartTipVisual(node: Node, opacity: UIOpacity, startY: number, riseY: number, moveDuration: number, fadeDuration: number, onDone?: () => void) {
  Tween.stopAllByTarget(node);
  Tween.stopAllByTarget(opacity);
  placeAt(node, 0, startY, 0);
  fadeNode(opacity.node, 255);
  tween(node)
    .to(moveDuration, { position: node.position.clone().set(0, riseY, 0) })
    .start();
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
