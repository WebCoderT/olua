import { _decorator, Component, EditBox } from "cc";
import { trackTextInput } from "../../utils/input/TextInputState";
import UiHelper from "../../helpers/UiHelper";

const { ccclass } = _decorator;

/**
 * 聊天输入框的**视图零件**（ChatBox.prefab 里的 `InputFrame/ChatInput`）
 *
 * #2164：静态外观（底板 / 字号 / 占位色）全在 prefab，本组件只做两件跟引擎/输入态绑定的事：
 * - `trackTextInput`：打字期间全局快捷键与技能让路；
 * - `keepLabelVisibleWhileEditing`：绕开引擎 Web 端把文字画进 DOM input 覆盖层的坑
 *   （本项目 UILayer 每帧跟主角搬，那个覆盖层落位不可靠，见 UiHelper 同款注释）。
 *
 * 业务侧（`ChatDialog`）只通过 `text` / `setPlaceholder()` 读写数据，不碰节点与样式。
 */
@ccclass("ChatInputView")
export default class ChatInputView extends Component {
  private editBox: EditBox | null = null;

  protected onLoad() {
    this.editBox = this.getComponent(EditBox);
    if (!this.editBox) {
      console.warn("[chat] ChatInput 节点缺 EditBox 组件");
      return;
    }
    trackTextInput(this.editBox);
    UiHelper.keepLabelVisibleWhileEditing(this.node, this.editBox);
  }

  /** 当前输入文本（业务层发送时读） */
  public get text(): string {
    return this.editBox?.string ?? "";
  }

  /** 清空输入（发送成功 / 关窗时调） */
  public set text(value: string) {
    if (this.editBox) this.editBox.string = value;
  }

  /** 按当前频道 / 私聊对象写占位文案（数据，不是样式） */
  public setPlaceholder(value: string) {
    if (this.editBox) this.editBox.placeholder = value;
  }
}
