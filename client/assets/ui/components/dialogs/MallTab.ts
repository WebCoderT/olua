import { _decorator, Component, Label, Node } from "cc";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 商城分类页签（`ui/prefabs/dialogs/MallTab.prefab` 的组件）
 *
 * 分类数量由运营在管理端增删，所以页签是「一枚 prefab 实例化 N 份」；
 * 但页签自身的两态底板 / 两档字色 / 尺寸 / 字号全烘在 prefab 里，
 * `apply()` 只写动态分类名、切 active、绑一次点击（#2213 P0）。
 */
@ccclass("MallTab")
export default class MallTab extends Component {
  @property({ type: Node })
  public bgNode: Node | null = null;
  @property({ type: Node })
  public bgActiveNode: Node | null = null;
  @property({ type: Node })
  public labelNode: Node | null = null;
  @property({ type: Node })
  public labelActiveNode: Node | null = null;

  public get label(): Label | null {
    return this.labelNode?.getComponent(Label) ?? null;
  }
  public get labelActive(): Label | null {
    return this.labelActiveNode?.getComponent(Label) ?? null;
  }

  private onTapHandler: (() => void) | null = null;
  private bound = false;

  public isComplete(): boolean {
    return !!(this.bgNode && this.bgActiveNode && this.label && this.labelActive);
  }

  /** 分类名是动态数据（服务端快照），两态外观只读 prefab */
  public apply(text: string, active: boolean, onTap: () => void): void {
    this.ensureBound();
    this.onTapHandler = onTap;
    if (this.label) this.label.string = text;
    if (this.labelActive) this.labelActive.string = text;
    if (this.bgNode) this.bgNode.active = !active;
    if (this.bgActiveNode) this.bgActiveNode.active = active;
    if (this.labelNode) this.labelNode.active = !active;
    if (this.labelActiveNode) this.labelActiveNode.active = active;
  }

  /** 点击只绑一次：切分类 / 重开弹窗都只换回调字段，不重复注册 */
  private ensureBound(): void {
    if (this.bound) return;
    this.bound = true;
    if (!this.node) return;
    this.node.on(Node.EventType.TOUCH_END, () => this.onTapHandler?.(), this);
    SoundManager.bindClick(this.node);
    blockClickThrough(this.node);
  }
}
