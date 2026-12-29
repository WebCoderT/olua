import { Node } from "cc";
import AutoBattle from "../../core/AutoBattle";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import AutoFightButtonView from "./AutoFightButtonView";

/**
 * 自动挂机开关按钮（#1813：不再 new Node / instantiate —— 外观就是 BottomBar.prefab 里
 * AutoFight 锚点下的那颗嵌套实例（底板 / 图标槽 / 文字都在 prefab，且不随状态变），
 * 本类只把点击绑在实例节点上，并按挂机状态把文案交给 View 切「挂机中 / 挂机」。
 *
 * 点击切换 AutoBattle 的挂机状态；文案随状态切换由 AutoBattle 回调同步
 * （挂机在别处被关闭时也能刷新）。
 */
export default class AutoFightButton {
  /** prefab 里的实例节点 */
  public readonly node: Node;
  /** 外观数据接口（缺件时是 null：点击仍生效，样式停在 prefab 缺省） */
  private view: AutoFightButtonView | null;

  constructor(node: Node) {
    this.node = node;
    const view = node.getComponent(AutoFightButtonView);
    if (view && view.isComplete()) this.view = view;
    else {
      console.warn("[auto-fight] 实例缺 AutoFightButtonView 或零件未绑，样式停在 prefab 缺省");
      this.view = null;
    }
    node.on(Node.EventType.TOUCH_END, this.onToggle, this);
    // 点击音（#685）：挂机开关也是按钮
    SoundManager.bindClick(node);
    blockClickThrough(node);
    // 场景销毁时注销状态回调，避免残留对已销毁按钮的引用
    node.once(Node.EventType.NODE_DESTROYED, () => AutoBattle.setHangStateListener(null));
    this.refresh(AutoBattle.isHangEnabled());
    AutoBattle.setHangStateListener((enabled) => this.refresh(enabled));
  }

  /** 点击：切换挂机开关（状态与外观由 AutoBattle 回调统一刷新） */
  private onToggle() {
    AutoBattle.setHangEnabled(!AutoBattle.isHangEnabled());
  }

  /** 按挂机状态切换文案（开 = 挂机中 / 关 = 挂机）；边框 / 外圈 / 图标色由 prefab 定，不随状态变 */
  private refresh(enabled: boolean) {
    this.view?.setEnabled(enabled);
  }
}
