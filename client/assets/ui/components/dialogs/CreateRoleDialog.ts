import { _decorator, Component, EditBox, Node } from "cc";
import { InputField } from "../common/InputField";
import ToneButton from "../common/ToneButton";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import { OECCUPATION, SEX } from "../../../types/role";

const { ccclass, property } = _decorator;

/**
 * 创建角色弹窗本体（`ui/prefabs/dialogs/CreateRoleDialog.prefab` 的组件）
 *
 * 标题 / 下划线 / 分组小字 / 两行选项胶囊（选中与未选中两套实体节点）/ 名称输入框（InputField
 * 嵌套实例，矢量底烘在 lib 里）/ 创建与取消按钮（PrimaryButton 实例）全部烘进 prefab。
 * 本组件只做逻辑：`apply()` 绑一次点击、按枚举值切两态 active；选中值可供调用方读取，
 * 名称经 `nameInput` 交给调用方。**不写静态文案、不建节点、不改几何 / 颜色 / 字号**。
 */
@ccclass("CreateRoleDialog")
export default class CreateRoleDialog extends Component {
  /** 性别胶囊（node.name = SEX 枚举值；prefab 内各含 pill_on / pill_off 两态节点） */
  @property({ type: [Node] })
  public sexPills: Node[] = [];
  /** 职业胶囊（node.name = OECCUPATION 枚举值） */
  @property({ type: [Node] })
  public occupationPills: Node[] = [];
  /** 名称输入框（lib/InputField.prefab 实例，组件只从它取 EditBox） */
  @property({ type: Node })
  public nameInputNode: Node | null = null;
  /** 创建按钮（PrimaryButton 实例） */
  @property({ type: Node })
  public createButtonNode: Node | null = null;
  /** 取消按钮（PrimaryButton 实例） */
  @property({ type: Node })
  public cancelButtonNode: Node | null = null;

  private _selectedSex: string = SEX.BOY;
  private _selectedOccupation: string = OECCUPATION.ZHAN;
  private bound = false;
  private onCreate: (() => void) | null = null;
  private onCancel: (() => void) | null = null;

  /** 输入框（调用方只读 .string；EditBox 本体烘在 InputField.prefab） */
  public get nameInput(): EditBox | null {
    return this.nameInputNode?.getComponent(InputField)?.editBox ?? null;
  }
  /** 创建按钮节点（调用方管可用态；外观由 PrimaryButton.prefab 决定） */
  public get createButton(): Node | null {
    return this.createButtonNode;
  }
  public get selectedSex(): string {
    return this._selectedSex;
  }
  public get selectedOccupation(): string {
    return this._selectedOccupation;
  }

  /** `@property` 引用是否齐全（缺一件由调用方 fail-fast，不留手拼兜底） */
  public isComplete(): boolean {
    return this.sexPills.length > 0 && this.occupationPills.length > 0
      && this.nameInputNode != null && this.createButtonNode != null && this.cancelButtonNode != null;
  }

  /**
   * 绑定点击并回到默认选中态：只切 prefab 两态 active，不写任何静态文字
   * （点击音 / 拦穿透在这一次绑定里接好，复用窗口不会重复注册）
   */
  public apply(onCreate: () => void, onCancel: () => void): void {
    this.onCreate = onCreate;
    this.onCancel = onCancel;
    if (!this.bound) {
      this.sexPills.forEach((pill) => {
        SoundManager.bindClick(pill);
        blockClickThrough(pill);
        pill.on(Node.EventType.TOUCH_END, () => this.selectSex(pill.name), this);
      });
      this.occupationPills.forEach((pill) => {
        SoundManager.bindClick(pill);
        blockClickThrough(pill);
        pill.on(Node.EventType.TOUCH_END, () => this.selectOccupation(pill.name), this);
      });
      const create = this.createButtonNode?.getComponent(ToneButton) ?? null;
      const cancel = this.cancelButtonNode?.getComponent(ToneButton) ?? null;
      create?.onTap(() => this.onCreate?.(), this);
      cancel?.onTap(() => this.onCancel?.(), this);
      this.bound = true;
    }
    this.selectSex(SEX.BOY);
    this.selectOccupation(OECCUPATION.ZHAN);
  }

  /** 选性别：枚举 key 来自胶囊节点名，two-state 节点只切 active */
  private selectSex(key: string): void {
    if (this.sexPills.every((pill) => pill.name !== key)) return;
    this._selectedSex = key;
    this.paintPills(this.sexPills, key);
  }

  /** 选职业：枚举 key 来自胶囊节点名 */
  private selectOccupation(key: string): void {
    if (this.occupationPills.every((pill) => pill.name !== key)) return;
    this._selectedOccupation = key;
    this.paintPills(this.occupationPills, key);
  }

  /** 选中 / 未选中两套实体底板与文字都在 prefab 里，运行时只切 active */
  private paintPills(pills: Node[], selectedKey: string): void {
    pills.forEach((pill) => {
      const on = pill.getChildByName("pill_on");
      const off = pill.getChildByName("pill_off");
      if (on) on.active = pill.name === selectedKey;
      if (off) off.active = pill.name !== selectedKey;
    });
  }
}
