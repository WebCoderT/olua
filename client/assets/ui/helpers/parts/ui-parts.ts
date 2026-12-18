/**
 * 节点视觉操作的薄转发层（#2295 零豁免清理）
 *
 * #2295 起本文件不再直接持有 setPosition / setContentSize / addComponent / spriteFrame
 * 等样式 API：实现迁到 `components/common/NodeVisualOps.ts`（由 #2294 继续收敛到 prefab 组件载体）。
 * 函数签名保持不变，GameUiHelper 默认导出的调用方零改动。
 */
export {
  fitNodeToBox,
  followScreenPoint,
  alignNodeToNode,
  setNodeOpacity,
  updateNodeIcon,
} from "../../components/common/NodeVisualOps";
