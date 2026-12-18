/**
 * 动画组件载体（#2295 从 helpers/AnimationHelper.ts 迁出）
 *
 * 本文件不属于 helpers 范围，留给 #2294 统一收敛到 prefab 组件载体：
 * 到时动画组件随 prefab 烘死，这里只按业务数据起播，运行时不再补挂组件。
 * AnimationHelper 仍负责帧 / 片段 / 播放逻辑，只把「取组件」这一步委托过来。
 */
import { Animation, Node } from "cc";

/** 给尚未挂动画组件的节点补挂 Animation（节点由调用方的 prefab / 实体载体持有） */
export function ensureAnimationComponent(node: Node): Animation {
  return node.addComponent(Animation);
}
