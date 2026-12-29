import { _decorator, Component, Node } from "cc";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 选中怪物指示器的固定外观（#1632 批 3）
 *
 * 结构只有一份在 `ui/features/map-world/MonsterSelectIndicator.prefab`：根（本组件）+ 光圈 `monster_select_effect`。
 * 光圈是图集帧动画（`selectIndicator.atlas` 异步加载后循环播），prefab 里只放**空 Sprite**，
 * 帧由 `AnimationHelper.playLoopWithFrames` 塞进去 —— 与技能格图标同一口径。
 *
 * 节点名 `monster_select_effect` 是动画名（`playLoopWithFrames(name, ...)` 的首参），**改名要同步**。
 */
@ccclass("MonsterSelectIndicatorView")
@executeInEditMode
export default class MonsterSelectIndicatorView extends Component {
  /** 光圈精灵节点（图集帧动画的载体，锚点居中、原始尺寸） */
  @property(Node)
  public effect: Node | null = null;

  /** 缺件判据：光圈没绑就退回旧路径（不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return Boolean(this.effect);
  }
}
