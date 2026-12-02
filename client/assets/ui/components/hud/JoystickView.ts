import { _decorator, Component, isValid, Node, Sprite } from "cc";
import { uiImages } from "../../../configs/hudLayout";
import UiHelper from "../../helpers/UiHelper";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 操作摇杆的固定外观（#1632 批 3）
 *
 * 结构只有一份在 `ui/prefabs/hud/Joystick.prefab`：根（本组件）+ 底座 `JoystickBg` + 手柄 `JoystickHandle`。
 * 两张图都来自 resources（`ui/hud/joystick-bg` / `ui/hud/joystick`），prefab 里只放**空 Sprite**，
 * `onLoad` 按路径异步填帧 —— 与技能格图标同一口径（贴图不烘进 prefab，改图只改 configs）。
 *
 * 「手感」不在这里：拖动判定、手柄位移、走/跑解释都在 `components/input/RoleJoystickInput`。
 */
@ccclass("JoystickView")
@executeInEditMode
export default class JoystickView extends Component {
  /** 底座节点（#1795：SpriteSlot 实例，组件从节点上取） */
  @property({ type: Node })
  public backgroundNode: Node | null = null;
  /** 底座 Sprite（触摸命中范围的视觉，尺寸 = 摇杆主体尺寸） */
  public get background(): Sprite | null {
    return this.backgroundNode?.getComponent(Sprite) ?? null;
  }
  /** 手柄节点（#1795：SpriteSlot 实例，组件从节点上取） */
  @property({ type: Node })
  public handleNode: Node | null = null;
  /** 手柄 Sprite（可拖动，拖动位移由输入层写入） */
  public get handle(): Sprite | null {
    return this.handleNode?.getComponent(Sprite) ?? null;
  }

  protected onLoad() {
    this.applyImages();
  }

  /** 缺件判据：任一零件没绑就退回旧路径（不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return Boolean(this.background && this.handle);
  }

  /** 按 configs 的图片路径填帧（编辑器里也看得见，`executeInEditMode`） */
  public applyImages(): void {
    this.loadInto(this.background, uiImages.joystickBackground);
    this.loadInto(this.handle, uiImages.joystickHandle);
  }

  private loadInto(target: Sprite | null, src: string): void {
    if (!target) return;
    UiHelper.loadSprite(src, (frame) => {
      if (!isValid(target)) return;
      target.spriteFrame = frame;
    });
  }
}
