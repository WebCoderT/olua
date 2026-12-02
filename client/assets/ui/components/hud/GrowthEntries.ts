import { Label, Node } from "cc";
import SoundManager from "../../core/SoundManager";
import { growthEntryButton } from "../../../configs/layout/hud";
import { blockClickThrough } from "../../utils/input/UiHit";
import GrowthEntryButton from "./GrowthEntryButton";

/** 入口 key → 点击回调（key 见 `growthEntryButton.entries`，改名要同步那里） */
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

  /** @param nodes prefab 里 GrowthEntries 下的 2 枚实例（顺序 = growthEntryButton.entries） */
  constructor(anchor: Node, nodes: Node[], handlers: GrowthEntryHandlers) {
    this.node = anchor;
    const entries = growthEntryButton.entries;
    entries.forEach((entry, i) => {
      const btn = nodes[i];
      if (!btn) {
        console.warn(`[growth-entries] prefab 缺入口实例: growth_entry_${entry.key}`);
        return;
      }
      // 图标：kind 由配置传入（prefab 里已烘同一份值），改写后立即重画
      const look = btn.getComponent(GrowthEntryButton);
      if (look) {
        look.kind = entry.kind;
        look.repaint();
      } else {
        console.warn("[growth-entries] 实例缺 GrowthEntryButton 组件，图标用 prefab 缺省");
      }
      // 名称：label 由配置传入（prefab 里已烘同一份值，数据幂等）
      const labelComp = btn.getChildByPath(growthEntryButton.labelNode)?.getComponent(Label) as Label | undefined;
      if (labelComp) labelComp.string = entry.label;
      else console.warn(`[growth-entries] 实例缺文字节点: ${growthEntryButton.labelNode}`);
      // 鼠标通道登记（点击不穿透到世界）+ 点击音 + 回调
      blockClickThrough(btn);
      SoundManager.bindClick(btn);
      const handler = handlers[entry.key];
      if (handler) btn.on(Node.EventType.TOUCH_END, handler, this);
      else console.warn(`[growth-entries] 入口 ${entry.key} 没有接点击回调`);
    });
  }
}
