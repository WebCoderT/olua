import { _decorator, Component, Label, Node, Sprite, SpriteFrame } from "cc";
import UiHelper from "../../helpers/UiHelper";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import { uiImages } from "../../../configs/images";
import { setImage } from "../../helpers/parts/view-bindings";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 勾选开关（prefab 静态件）
 *
 * 根节点、文字、勾选框都由 `lib/CheckToggle.prefab` 摆好；这里只做三件数据/事件的事：
 * 回填勾选态、整行点击切态、把当前态换成两态贴图。宿主只读 `isChecked()` /
 * 调 `setChecked()` / 用 `onToggleChange()` 接回调，不在这里拼 UI。
 */
@ccclass("CheckToggle")
@executeInEditMode
export default class CheckToggle extends Component {
  /** 勾选框贴图槽（`lib/SpriteSlot.prefab` 实例，运行时换两态帧） */
  @property({ type: Node })
  public checkNode: Node | null = null;
  /** 行文字（`lib/TextLabel.prefab` 实例，文本由 `text` 属性传入） */
  @property({ type: Node })
  public labelNode: Node | null = null;
  /** 行文字（prefab override 提供；代码不写中文文案） */
  @property
  public text = "";
  /** 初始勾选态（prefab override / 宿主回填） */
  @property
  public checked = false;

  private checkSprite: Sprite | null = null;
  private label: Label | null = null;
  private uncheckedFrame: SpriteFrame | null = null;
  private checkedFrame: SpriteFrame | null = null;
  private handler: ((checked: boolean) => void) | null = null;
  private handlerTarget: unknown = null;

  protected onLoad() {
    this.checkSprite = this.checkNode?.getComponent(Sprite) ?? null;
    this.label = this.labelNode?.getComponent(Label) ?? null;
    if (this.label) this.label.string = this.text;
    // 整行可点：点击音 + 鼠标通道拦截与 CheckRow 同口径（防穿透到世界）
    blockClickThrough(this.node);
    SoundManager.bindClick(this.node);
    this.node.on(Node.EventType.TOUCH_END, this.onTap, this);
    this.loadFrames();
    this.applySprite();
  }

  protected onDestroy() {
    this.node.off(Node.EventType.TOUCH_END, this.onTap, this);
    this.handler = null;
    this.handlerTarget = null;
  }

  private loadFrames() {
    UiHelper.loadSprite(uiImages.loginCheckboxIcon, (frame) => {
      this.uncheckedFrame = frame;
      this.applySprite();
    });
    UiHelper.loadSprite(uiImages.loginCheckboxCheckedIcon, (frame) => {
      this.checkedFrame = frame;
      this.applySprite();
    });
  }

  private applySprite() {
    if (!this.checkSprite) return;
    const frame = this.checked ? this.checkedFrame : this.uncheckedFrame;
    if (frame) setImage(this.checkSprite, frame);
  }

  private onTap() {
    this.setChecked(!this.checked);
    if (this.handler) this.handler.call(this.handlerTarget, this.checked);
  }

  /** 当前勾选态 */
  public isChecked(): boolean {
    return this.checked;
  }

  /** 回填勾选态（不触发回调，避免打开弹窗时把偏好写回去） */
  public setChecked(checked: boolean): void {
    this.checked = !!checked;
    this.applySprite();
  }

  /** 覆写行文字（prefab 已烘初始文案，这里只给数据驱动的调用方留出口） */
  public setText(text: string): void {
    this.text = text;
    if (this.label) this.label.string = text;
  }

  /** 登记唯一回调（重复调用覆盖，避免弹窗复用时叠监听） */
  public onToggleChange(handler: (checked: boolean) => void, target?: unknown): void {
    this.handler = handler;
    this.handlerTarget = target ?? null;
  }
}
