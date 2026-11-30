import { _decorator, Component, Node } from "cc";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 状态图标条的固定外观（#1632 批 3）
 *
 * 结构只有一份在 `ui/prefabs/hud/StatusIconBar.prefab`：根（本组件）+ 图标行 `StatusIcons`
 * （横向 `Layout`：间距、方向、对齐都在 prefab 里，改排列不用改代码）。
 * **图标本身仍是运行时生成**（数量与顺序随状态增删变，见 StatusIconBar.updateStatuses）。
 */
@ccclass("StatusIconBarView")
@executeInEditMode
export default class StatusIconBarView extends Component {
  /** 图标行容器（横向 Layout，图标从左往右排） */
  @property(Node)
  public row: Node | null = null;

  /** 缺件判据：行容器没绑就退回旧路径（不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return Boolean(this.row);
  }
}
