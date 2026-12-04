import { Node } from "cc";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";

/** 入口 key → 点击回调（key 清单的单一事实 = 本字典，与 BottomBar.ts 的 handlers 字面量同序） */
export type GrowthEntryHandlers = Record<string, () => void>;

/**
 * 成长线入口行（稿 04-hud `.nav-sub`：悬在底部功能按键排正上方的胶囊排，#1381/#1387）
 *
 * #1813：不再 new Node / instantiate —— 两颗胶囊就是 BottomBar.prefab 里 GrowthEntries
 * 锚点下的 2 枚嵌套实例（kind 与文字已在生成器 override 成配置同源的那份），
 * 本类只对它们传数据（kind / 文案）与绑点击回调；缺回调只告警不让整块 HUD 崩（#1357 口径）。
 */
export default class GrowthEntries {
  /** prefab 里的 GrowthEntries 锚点节点（供引用 / 测试） */
  public readonly node: Node;

  /**
   * @param nodes prefab 里 GrowthEntries 下的 5 枚实例（顺序 = 生成器 GROWTH_ENTRIES 快照 =
   *              handlers 字面量键序）；kind 与文字已烘在 prefab（真相源 = prefab 序列化，
   *              #1911 起运行时不再覆写），本类只绑事件与鼠标通道
   */
  constructor(anchor: Node, nodes: Node[], handlers: GrowthEntryHandlers) {
    this.node = anchor;
    Object.keys(handlers).forEach((key, i) => {
      const btn = nodes[i];
      if (!btn) {
        console.warn(`[growth-entries] prefab 缺入口实例: growth_entry_${key}`);
        return;
      }
      // 鼠标通道登记（点击不穿透到世界）+ 点击音 + 回调
      blockClickThrough(btn);
      SoundManager.bindClick(btn);
      btn.on(Node.EventType.TOUCH_END, handlers[key], this);
    });
  }
}
