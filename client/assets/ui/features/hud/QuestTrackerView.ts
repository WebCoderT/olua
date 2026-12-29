import { _decorator, Component, Label, Node, Prefab } from "cc";

const { ccclass, property } = _decorator;

/**
 * 任务追踪栏的外观契约（`ui/features/hud/QuestTracker.prefab` 的组件）
 *
 * 结构只有一份在 prefab：根（本组件）+ 标题 `QuestHeadTitle` + 底板 +
 * 动态行容器 `list`（挂 Layout）。行模板由 `rowPrefab`（`hud/QuestRow.prefab`）
 * 在编辑器里绑定；运行时只 instantiate 模板并写动态文字，不拼装静态节点。
 */
@ccclass("QuestTrackerView")
export default class QuestTrackerView extends Component {
  /** 标题（「任务」） */
  @property({ type: Node })
  public titleLabelNode: Node | null = null;
  public get titleLabel(): Label | null {
    return this.titleLabelNode?.getComponent(Label) ?? null;
  }
  /** 动态行容器（`list`，prefab 里已挂 Layout） */
  @property(Node)
  public listNode: Node | null = null;
  /** 任务行模板（`ui/features/hud/QuestRow.prefab`） */
  @property({ type: Prefab })
  public rowPrefab: Prefab | null = null;

  /** 缺件判据：任一零件没绑就整块不显示（样式全归 prefab，不再有代码兜底） */
  public isComplete(): boolean {
    return Boolean(this.titleLabel && this.listNode && this.rowPrefab);
  }
}
