import { isValid, Node } from "cc";
import ActivityService from "../../core/storage/activity-service";
import { bindPointerAction } from "../../utils/input/Pointer";
import ActivityEntryButton from "./ActivityEntryButton";

/**
 * 客户端活动入口控制器（专门应对活动，接受编辑器传进来的按钮节点）
 *
 * 用法：用户在编辑器把若干活动按钮节点拖进 `Game.activityEntryButtons` 数组，
 * Game 启动时调用 `new ActivityEntryManager(buttons).bind()`：
 * - 每个按钮上挂 `ActivityEntryButton`（自带固定 key 与专属弹窗 prefab）；
 * - 控制器读 `GET /roles/:id/activities` 返回的**开启活动**，按住 key 匹配 → 切 active；
 * - 点击时再复核一次最新活动（后台刚关掉的活动不会误开弹窗），通过后由按钮打开弹窗；
 * - 弹窗内部再按同一个 activityKey 从 `GET /roles/:id/lottery` 取该活动的奖池大奖数据。
 *
 * 控制器不含任何活动名称 / key 的硬编码，新增活动只加按钮脚本实例与后台配置行。
 */
export default class ActivityEntryManager {
  private entries: ActivityEntryButton[] = [];

  constructor(buttonNodes: ReadonlyArray<Node | null> = []) {
    for (const node of buttonNodes) {
      if (!node || !isValid(node)) continue;
      const entry = node.getComponent(ActivityEntryButton);
      if (!entry) {
        throw new Error(`[activity-entry] 按钮「${node.name}」缺 ActivityEntryButton 脚本`);
      }
      this.entries.push(entry);
    }
  }

  /** 绑定点击并首次拉取开启活动；按钮缺失脚本时抛错暴露接线错误 */
  bind(): void {
    for (const entry of this.entries) {
      if (!entry.isComplete()) {
        throw new Error(`[activity-entry] 活动按钮「${entry.node.name}」缺 ActivityEntryButton 的 activityKey / dialogPrefab 绑定`);
      }
      // 默认先隐藏，读到后台开启活动才显示（不闪无效入口）
      entry.setVisible(false);
      bindPointerAction(entry.node, () => void this.openEntry(entry), this);
    }
    void this.refresh();
  }

  /** 重新拉取开启活动并刷新全部按钮显隐（进游戏 / 重连 / 切图后可调用） */
  async refresh(): Promise<void> {
    const active = await ActivityService.loadActivities();
    const keys = new Set((active ?? []).map((row) => row.key));
    for (const entry of this.entries) {
      if (!isValid(entry.node)) continue;
      entry.setVisible(active !== null && keys.has(entry.activityKey.trim()));
    }
  }

  /** 点击入口：先复核活动仍开启，再打开该活动的专属弹窗 */
  private async openEntry(entry: ActivityEntryButton): Promise<void> {
    if (!isValid(entry.node) || !entry.isComplete()) return;
    const active = await ActivityService.loadActivities();
    const stillOpen = active !== null && active.some((row) => row.key === entry.activityKey.trim());
    entry.setVisible(stillOpen);
    if (!stillOpen) return;
    entry.open();
  }

  /** 场景销毁时清引用（按钮节点随 UI 层一起销毁，无外部订阅要退） */
  dispose(): void {
    this.entries = [];
  }
}
