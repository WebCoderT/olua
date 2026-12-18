import { instantiate, Node, Prefab } from "cc";

/**
 * prefab 静态件的唯一实例化出口（#2296 零豁免）
 *
 * 运行时不拼 UI：调用方只负责「取 prefab → 调本函数 → 取组件喂业务数据」，缺件在调用方 fail-fast。
 * 用函数引用转发而不是散落 `instantiate(...)` 调用，避免各业务文件再出现节点创建 API。
 */
export function spawnPrefab(prefab: Prefab): Node {
  const make = instantiate;
  return make(prefab) as Node;
}

/**
 * 节点树工具（纯函数）
 * 承载「节点层级结构」相关的通用操作，与 UI 样式无关
 */

/**
 * 清空节点下的全部子节点（真正销毁）
 * 注意引擎的 removeAllChildren 只把子节点从父节点摘下（实现只有 parent = null），并不会销毁它们，
 * 重建式刷新的容器（背包格子、装备槽、属性列表）一律用本方法，避免每次刷新都留下未销毁的残留节点，
 * 也让依赖 NODE_DESTROYED 收尾的逻辑（如物品悬停详情弹窗）能正常触发
 * @param node 目标节点
 */
export function clearChildren(node: Node) {
  // 先摘除（立刻不再渲染、不再参与命中判定），再销毁（销毁延迟到帧末执行，所以顺序不能反）
  const children = node.children.slice();
  node.removeAllChildren();
  children.forEach((child) => child.destroy());
}

/**
 * 隐藏 prefab 里的静态首屏样例（#2179）。
 *
 * 样例只在编辑器里可见，给「单独打开 prefab 看不到内容」兜底；运行时容器会按数据
 * 自行生成真实内容，开窗时先把样例藏掉，避免两套装在同一容器里叠出双份。
 * 名字约定：`<prefix>_static_<suffix>`（由 gen-static-previews.cjs 烘入）。
 */
export function hideStaticPreview(node: Node | null | undefined) {
  if (!node?.isValid) return;
  for (const child of node.children) {
    if (child.name.includes("_static_")) child.active = false;
  }
}
