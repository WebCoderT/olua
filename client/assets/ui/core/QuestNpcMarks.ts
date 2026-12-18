import { plainPoint, plainPoint3, engineVec3 } from "../utils/map/MapPointMath";
import { instantiate, isValid, Node, Prefab } from "cc";
import QuestStore from "./QuestStore";
import LayerManager from "./LayerManager";
import QuestNpcMark from "./QuestNpcMark";

const MARK = {
  name: "quest_npc_mark",
  /** 相对 NPC 世界坐标的头顶偏移（地图层逻辑位移，唯一保留的运行时位置写入） */
  offset: plainPoint(0, 181),
};

/**
 * NPC 头顶的任务标记（#396：`!` 可接 / `?` 可交付）
 *
 * ## 为什么不在 NPC 节点里挂
 * `GameUiHelper.createNpcNode` 建的是纵向 FlexCol（名字 + 立绘），往里塞子节点会被布局重排；
 * 而 NPC 是静止的，所以这里在地图层单独放一枚 prefab 实例，位置 = NPC 世界坐标 + offset。
 *
 * ## 谁更新
 * 订阅 `QuestStore.onChange` 就地切两态（没有可接/可交付就整块隐藏）。
 * 每个 NPC 一次订阅 —— NPC 数量是地图级常量（二十来个），不值得做共享广播。
 *
 * ## prefab 唯一真相（#2230 / #2213）
 * 字号 20、40×26 文本框与金 `!` / 玉 `?` 两档颜色都烘在 `QuestNpcMark.prefab`；
 * 这里只 instantiate + 摆位 + 调 `apply()`，不再 `createLabel` / `label.color`。
 */
export default class QuestNpcMarks {
  /** Game 场景注入的标记 prefab（编辑器里可见静态件，缺注入直接 fail-fast） */
  private static prefab: Prefab | null = null;
  /** npcId → 标记实例、组件与退订函数（reset 时统一清） */
  private static marks = new Map<string, { node: Node; view: QuestNpcMark; unsubscribe: () => void }>();

  /** 场景组合根注入 prefab（不 resources.load，缺注入时 attach 直接抛错） */
  static setPrefab(prefab: Prefab | null): void {
    this.prefab = prefab;
  }

  /** 给一个已落位的 NPC 节点挂标记（MapObjectSpawner 在设完世界坐标后调用） */
  static attach(npcNode: Node, npcId: string): void {
    this.detach(npcId);
    if (!this.prefab) throw new Error("[quest-npc-mark] QuestNpcMark.prefab 未注入");
    const node = instantiate(this.prefab);
    node.name = `${MARK.name}_${npcId}`;
    const view = node.getComponent(QuestNpcMark);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[quest-npc-mark] QuestNpcMark @property 引用不全");
    }
    // 与 NPC 同一个世界坐标，再按配置抬到头顶
    const origin = npcNode.getWorldPosition();
    node.setWorldPosition(engineVec3(plainPoint3(origin.x + MARK.offset.x, origin.y + MARK.offset.y, origin.z)));
    LayerManager.addToMapLayer(node);
    const unsubscribe = QuestStore.onChange(() => this.paint(npcId));
    this.marks.set(npcId, { node, view, unsubscribe });
    this.paint(npcId);
  }

  /** 清掉全部标记（切图 / 退出游戏：Game.destroy 调用） */
  static reset(): void {
    // Array.from 而不是 `[...keys()]`：babel loose 下展开迭代器等于不展开（#471）
    for (const npcId of Array.from(this.marks.keys())) this.detach(npcId);
  }

  /** 按当前状态刷新一个 NPC 的标记（只切 active，不写任何外观） */
  private static paint(npcId: string): void {
    const entry = this.marks.get(npcId);
    if (!entry || !isValid(entry.node)) return;
    entry.view.apply(QuestStore.markOf(npcId));
  }

  /** 摘掉一个 NPC 的标记（重复挂 / 重进图先摘干净） */
  private static detach(npcId: string): void {
    const entry = this.marks.get(npcId);
    if (!entry) return;
    entry.unsubscribe();
    if (isValid(entry.node)) entry.node.destroy();
    this.marks.delete(npcId);
  }
}
