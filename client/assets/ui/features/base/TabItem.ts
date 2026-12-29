import { _decorator, Component, Sprite, UIOpacity } from "cc";
import ToneButton from "./ToneButton";

const { ccclass } = _decorator;

/** 未选中页签的不透明度（选中 255 / 未选中 140，仅透明度区分） */
const UNSELECTED_OPACITY = 140;

/**
 * 页签按钮单颗（组件库零件，`lib/TabItem.prefab` 的组件）
 *
 * 底板 / 文字 / 红点全烘在 prefab：根节点是 `lib/PrimaryButton.prefab` 同款结构
 * （UITransform + cc.Button + ToneButton + Sprite + TextLabel 子件），另挂本组件提供页签语义。
 * 本组件只做四件事：写动态文字、切选中态、切可用态、写红点、绑点击；不碰几何 / 字号 / 静态配色。
 * 选中态：整颗不透明度 255；未选中态：整颗不透明度 140（不置灰）。
 * 置灰仅用于不允许点击的状态（`setInteractable(false)`：底板 grayscale + disabled 字色 + 拦截点击）。
 *
 * 尺寸烘在 `TabItem.prefab` 的 UITransform；使用者要不同尺寸，走嵌套实例 override（Web 组件库范式）。
 */
@ccclass("TabItemView")
export default class TabItem extends Component {
  /** 根节点上的 ToneButton（底板 / 文字两态由它按 prefab 档位处理） */
  public get button(): ToneButton | null {
    return this.node.getComponent(ToneButton) ?? null;
  }

  public isComplete(): boolean {
    return !!this.button && this.button.isComplete();
  }

  /** 写分类名（ToneButton 的 label） */
  public setText(text: string): void {
    this.button?.setText(text);
  }

  /** 切选中态：只调整颗不透明度（选中 255 / 未选中 140），不置灰、不改色调 */
  public setActive(active: boolean): void {
    const opacity = this.node.getComponent(UIOpacity) ?? this.node.addComponent(UIOpacity);
    opacity.opacity = active ? 255 : UNSELECTED_OPACITY;
  }

  /** 切可用态：不允许点击才置灰底板（disabled 字色与点击拦截由 ToneButton 处理） */
  public setInteractable(on: boolean): void {
    const plate = this.node.getComponent(Sprite);
    if (plate) plate.grayscale = !on;
    this.button?.setInteractable(on);
  }

  /** 写红点（`lib/Dot.prefab` 已移除，暂时放置；待红点节点恢复时再启用） */
  public setDot(_text: string | null): void {
    return;
  }

  /** 绑点击（只绑一次由调用方保证；ToneButton.onTap 内部按 interactable 过滤） */
  public onTap(handler: () => void, target?: unknown): void {
    this.button?.onTap(handler, target);
  }
}
