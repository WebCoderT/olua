import { _decorator, Component, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 竖向滚动区（`ui/features/base/ScrollArea.prefab` 的根组件；#1795）
 *
 * ## 为什么要有这枚组件
 *
 * 滚动区是「视口 + 内容容器」的一对节点：视口挂 `cc.Mask` / `cc.ScrollView`，
 * 内容容器顶对齐 + 纵向 `cc.Layout`。这对搭档以前在 22 份弹窗里各写一遍
 * （`*_list` + `*_list_content`，连 `_segments` / `bounceDuration` 都是一样的）。
 *
 * 现在这一对只在 `lib/ScrollArea.prefab` 里定义一次，宿主拿到的是一枚**实例**：
 * 占位节点没有 `_children`，所以：
 * - 内容容器在 prefab 内部（`ScrollAreaContent`），宿主通过本组件拿它；
 * - 宿主往里摆行时走 `mountedChildren` 的两段 `localID`（实例根 → 内容容器），
 *   见 `client/tools/lib/lib-parts.cjs` 的 `addScrollArea()`。
 *
 * ## 不做什么
 *
 * 不建行、不管空态、不写尺寸与间距 —— 行模板与间距是宿主的（间距走实例 override
 * 打到 prefab 内部的 `cc.Layout` 上）。这里只把「内容容器」这一份引用交出去。
 */
@ccclass("ScrollArea")
export default class ScrollArea extends Component {
  /** 内容容器（`ScrollAreaContent`：顶对齐 + 纵向 Layout；行往它下面挂） */
  @property({ type: Node })
  public content: Node | null = null;
}
