import { _decorator, Component, Node } from "cc";
import ToneButton from "./ToneButton";
import Dot from "./Dot";

const { ccclass, property } = _decorator;

/**
 * 页签按钮单颗（组件库零件，`lib/TabItem.prefab` 的组件）
 *
 * 底板 / 文字 / 两态色调 / 红点全烘在 prefab：根节点是 `lib/PrimaryButton.prefab` 同款结构
 * （UITransform + cc.Button + ToneButton + Sprite + TextLabel 子件），另挂本组件提供页签语义。
 * 本组件只做四件事：写动态文字、切选中 tone、写红点、绑点击；不碰几何 / 字号 / 静态配色。
 *
 * 尺寸烘在 `TabItem.prefab` 的 UITransform；使用者要不同尺寸，走嵌套实例 override（Web 组件库范式）。
 */
@ccclass("TabItemView")
export default class TabItem extends Component {
  /** 红点子件（`lib/Dot.prefab` 实例根节点；没有就不显示红点） */
  @property({ type: Node })
  public dotNode: Node | null = null;

  /** 根节点上的 ToneButton（底板 / 文字两态由它按 prefab 档位处理） */
  public get button(): ToneButton | null {
    return this.node.getComponent(ToneButton) ?? null;
  }
  public get dot(): Dot | null {
    return this.dotNode?.getComponent(Dot) ?? null;
  }

  public isComplete(): boolean {
    return !!this.button && this.button.isComplete();
  }

  /** 写分类名（ToneButton 的 label） */
  public setText(text: string): void {
    this.button?.setText(text);
  }

  /** 切选中态：选中 primary 档、未选中 normal 档 */
  public setActive(active: boolean): void {
    this.button?.setTone(active ? "primary" : "normal");
  }

  /** 写红点（null / 空串 = 隐藏） */
  public setDot(text: string | null): void {
    const dot = this.dot;
    if (!dot) return;
    dot.setText(text);
    dot.setVisible(!!text);
  }

  /** 绑点击（只绑一次由调用方保证；ToneButton.onTap 内部按 interactable 过滤） */
  public onTap(handler: () => void, target?: unknown): void {
    this.button?.onTap(handler, target);
  }
}
