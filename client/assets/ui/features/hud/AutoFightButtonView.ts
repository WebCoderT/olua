import { _decorator, Component, Label, Node } from "cc";
import { getText } from "../../../configs/texts";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 自动挂机开关按钮的固定外观（#1632 批 1）
 *
 * 结构只有一份在 `ui/features/hud/AutoFightButton.prefab`：
 * 根（静态底板 PNG + 本组件）+ 图标槽 `AutoFightIcon`（静态 PNG）+ 文字 `Label`（TextLabel 实例）。
 *
 * **状态只由文字体现**（用户口径 2026-12-13）：开 = 「挂机中」、关 = 「挂机」。
 * 底板边框 / 外圈金晕 / 图标换色那套随状态变的显示效果已下线 —— 底板与图标的颜色、尺寸
 * 全部烘在 prefab 里，代码不再碰（改版式直接改 prefab）。
 *
 * 只管「长什么样」：点击与挂机状态同步在门面 `AutoFightButton` 里。
 */
@ccclass("AutoFightButtonView")
@executeInEditMode
export default class AutoFightButtonView extends Component {
  /** 「挂机」/「挂机中」文字 */
  @property({ type: Node })
  public labelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get label(): Label | null {
    return this.labelNode?.getComponent(Label) ?? null;
  }

  protected onLoad() {
    // 编辑器里按「关」态起手，与运行时未开挂机的初值一致
    this.setEnabled(false);
  }

  /** 缺件判据：文字没绑就什么都不做（不许半残 prefab 打开后报错） */
  public isComplete(): boolean {
    return Boolean(this.label);
  }

  /** 按挂机状态切换文案：开 = 「挂机中」、关 = 「挂机」（其它外观一律不动） */
  public setEnabled(enabled: boolean): void {
    if (!this.label) return;
    this.label.string = enabled ? getText("auto_fight_button_on") : getText("auto_fight_button_idle");
  }
}
