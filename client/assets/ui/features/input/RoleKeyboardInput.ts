import { EventKeyboard, Input, input, KeyCode, Node, Vec2 } from "cc";
import { onKeyboardFocusLost } from "../../utils/input/KeyboardFocusGuard";
import { isTextEditing, onTextEditingChange } from "../../utils/input/TextInputState";

/**
 * 角色键盘操控输入
 * 只负责 WASD/Shift 的按下状态与全局监听（键盘事件必须挂在全局 input 单例上，节点上收不到），
 * 按键状态变化时通过构造注入的回调通知宿主（宿主刷新动作与朝向）
 * 宿主节点销毁时自动移除全局监听，避免重进场景后残留对已销毁节点的引用
 *
 * #2038：键盘失焦（切窗口 / EditBox 抢焦点）会丢 KEY_UP，状态一直停在「按着」——
 * 角色会朝一个方向自己走。失焦时统一清空（见 KeyboardFocusGuard）。
 */
export default class RoleKeyboardInput {
  /** 上（W） */
  private up = false;
  /** 下（S） */
  private down = false;
  /** 左（A） */
  private left = false;
  /** 右（D） */
  private right = false;
  /** 疾跑（Shift） */
  private sprint = false;
  /** 按键状态变化回调（宿主刷新动作与朝向） */
  private onKeysChanged: () => void;
  /** 失焦清键态的取消订阅（销毁时调用，#2038） */
  private offFocusLost: (() => void) | null = null;
  /** 编辑态订阅的退订（销毁时调用，#2041） */
  private offTextEditing: (() => void) | null = null;

  constructor(host: Node, onKeysChanged: () => void) {
    this.onKeysChanged = onKeysChanged;
    input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    input.on(Input.EventType.KEY_UP, this.onKeyUp, this);
    // 失焦清空键态（#2038）：切窗口 / EditBox 抢焦点时 KEY_UP 收不到，
    // 不清的话角色会一直朝一个方向走（方向键状态卡在「按着」）
    this.offFocusLost = onKeyboardFocusLost(() => this.resetKeys());
    // 进入输入框也别带着键态走（#2041）：按着 W 点输入框，原生平台不会触发失焦清态
    this.offTextEditing = onTextEditingChange((editing) => {
      if (editing) this.resetKeys();
    });
    host.once(Node.EventType.NODE_DESTROYED, () => this.destroy());
  }

  /** 是否有方向键按下 */
  get isMoving(): boolean {
    return this.up || this.down || this.left || this.right;
  }

  /** 上（W）是否按下 */
  get isUp(): boolean {
    return this.up;
  }

  /** 下（S）是否按下 */
  get isDown(): boolean {
    return this.down;
  }

  /** 左（A）是否按下 */
  get isLeft(): boolean {
    return this.left;
  }

  /** 右（D）是否按下 */
  get isRight(): boolean {
    return this.right;
  }

  /** 是否按住疾跑键 */
  get isSprinting(): boolean {
    return this.sprint;
  }

  /** 归一化的移动方向（无输入时为零向量） */
  get moveDirection(): Vec2 {
    const direction = Vec2.ZERO.clone().set((this.right ? 1 : 0) - (this.left ? 1 : 0), (this.up ? 1 : 0) - (this.down ? 1 : 0));
    if (direction.length() > 0) direction.normalize();
    return direction;
  }

  /** 移除全局键盘监听（幂等） */
  destroy() {
    input.off(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    input.off(Input.EventType.KEY_UP, this.onKeyUp, this);
    // 失焦订阅也要退（全局监听表是强引用，不退会攥住已销毁的主角组件）
    this.offFocusLost?.();
    this.offFocusLost = null;
    this.offTextEditing?.();
    this.offTextEditing = null;
  }

  /**
   * 清空全部按下的键（键盘失焦时调用，#2038）
   *
   * 状态没变就不回调：失焦是高频事件（切标签页就会触发），不必每次都让宿主刷新动作。
   */
  private resetKeys() {
    if (!this.up && !this.down && !this.left && !this.right && !this.sprint) return;
    this.up = false;
    this.down = false;
    this.left = false;
    this.right = false;
    this.sprint = false;
    this.onKeysChanged();
  }

  /** 按键按下（输入框编辑时让路：WASD 是玩家在打字，不能让角色跟着走，#2041） */
  private onKeyDown(event: EventKeyboard) {
    if (isTextEditing()) return;
    this.setKeyState(event.keyCode, true);
    this.onKeysChanged();
  }

  /** 按键抬起 */
  private onKeyUp(event: EventKeyboard) {
    this.setKeyState(event.keyCode, false);
    this.onKeysChanged();
  }

  /** 按键码对应的按下状态变更 */
  private setKeyState(keyCode: number, pressed: boolean) {
    switch (keyCode) {
      case KeyCode.KEY_W:
        this.up = pressed;
        break;
      case KeyCode.KEY_S:
        this.down = pressed;
        break;
      case KeyCode.KEY_A:
        this.left = pressed;
        break;
      case KeyCode.KEY_D:
        this.right = pressed;
        break;
      case KeyCode.SHIFT_LEFT:
        this.sprint = pressed;
        break;
    }
  }
}
