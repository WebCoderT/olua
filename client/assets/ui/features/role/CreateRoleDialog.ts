import { _decorator, Button, Component, EditBox, Node } from "cc";
import { InputField } from "../base/InputField";
import ToneButton from "../base/ToneButton";
import Tab from "../base/Tab";
import { OECCUPATION, SEX } from "../../../types/role";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/** 性别页签顺序（= prefab 里 sex_options 下 TabItem 子节点从左到右的顺序） */
const SEX_TAB_KEYS: readonly SEX[] = [SEX.BOY, SEX.GRIL];
/** 职业页签顺序（= prefab 里 occupation_options 下 TabItem 子节点从左到右的顺序） */
const OCCUPATION_TAB_KEYS: readonly OECCUPATION[] = [OECCUPATION.ZHAN, OECCUPATION.FA, OECCUPATION.DAO];

/**
 * 创建角色弹窗本体（`ui/features/role/CreateRoleDialog.prefab` 的组件）
 *
 * 标题 / 下划线 / 分组小字 / 两行页签（`lib/Tab.prefab` 嵌套实例，子 TabItem 固定挂在 prefab）/
 * 名称输入框（InputField 嵌套实例，矢量底烘在 lib 里）/ 创建按钮（PrimaryButton 实例）与
 * 关闭按钮（DialogCloseButton 实例）全部烘进 prefab，根节点挂 Draggable 可拖动弹窗。
 * 本组件只做逻辑：`apply()` 把页签接上业务枚举键、绑一次点击，选中态由 TabItem 切原色 /
 * 置灰；选中值可供调用方读取，名称经 `nameInput` 交给调用方。
 * **不写静态文案、不建节点、不改几何 / 颜色 / 字号**。
 */
@ccclass("CreateRoleDialog")
export default class CreateRoleDialog extends Component {
  /** 性别页签栏（lib/Tab.prefab 实例，子 TabItem 顺序 = SEX_TAB_KEYS） */
  @property({ type: Node })
  public sexTabNode: Node | null = null;
  /** 职业页签栏（lib/Tab.prefab 实例，子 TabItem 顺序 = OCCUPATION_TAB_KEYS） */
  @property({ type: Node })
  public occupationTabNode: Node | null = null;
  /** 名称输入框（lib/InputField.prefab 实例，组件只从它取 EditBox） */
  @property({ type: Node })
  public nameInputNode: Node | null = null;
  /** 创建按钮（PrimaryButton 实例） */
  @property({ type: Node })
  public createButtonNode: Node | null = null;
  /** 关闭按钮（DialogCloseButton 实例，带 cc.Button） */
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

  private get sexTab(): Tab | null {
    return this.sexTabNode?.getComponent(Tab) ?? null;
  }
  private get occupationTab(): Tab | null {
    return this.occupationTabNode?.getComponent(Tab) ?? null;
  }

  /** 关闭按钮上的 cc.Button（`DialogCloseButton.prefab` 烘死；缺件即 prefab 绑定不全） */
  private get closeButton(): Button | null {
    return this.cancelButtonNode?.getComponent(Button) ?? null;
  }

  /** `@property` 引用是否齐全（缺一件由调用方 fail-fast，不留手拼兜底） */
  public isComplete(): boolean {
    return this.sexTab != null && this.occupationTab != null
      && this.nameInputNode != null && this.createButtonNode != null && this.closeButton != null;
  }

  /**
   * 绑定页签与按钮点击，并回到默认选中态：只接事件与切 prefab 两态，不写任何静态文字
   * （点击音 / 拦穿透在 ToneButton、SoundManager.bindClick 与这一次绑定里接好，复用窗口不会重复注册）
   */
  public apply(onCreate: () => void, onCancel: () => void): void {
    this.onCreate = onCreate;
    this.onCancel = onCancel;
    const sexTab = this.sexTab;
    const occupationTab = this.occupationTab;
    if (!sexTab || !occupationTab) {
      throw new Error("[create-role-dialog] 缺少 sexTabNode / occupationTabNode 绑定");
    }
    const close = this.closeButton;
    if (!close) {
      throw new Error("[create-role-dialog] cancelButtonNode 缺 cc.Button（请挂 DialogCloseButton.prefab 并拖入）");
    }
    if (!this.bound) {
      sexTab.setupMounted({ keys: SEX_TAB_KEYS, onSelect: (key) => this.selectSex(key) });
      occupationTab.setupMounted({
        keys: OCCUPATION_TAB_KEYS,
        onSelect: (key) => this.selectOccupation(key),
      });
      const create = this.createButtonNode?.getComponent(ToneButton) ?? null;
      create?.onTap(() => this.onCreate?.(), this);
      SoundManager.bindClick(close.node);
      blockClickThrough(close.node);
      close.node.on(Button.EventType.CLICK, () => this.onCancel?.(), this);
      this.bound = true;
    }
    this.selectSex(SEX.BOY);
    this.selectOccupation(OECCUPATION.ZHAN);
  }

  /** 选性别：业务键来自页签槽位顺序，选中态交给 TabItem（选中原色 / 未选中置灰） */
  private selectSex(key: string): void {
    if ((SEX_TAB_KEYS as readonly string[]).indexOf(key) < 0) return;
    this._selectedSex = key;
    this.sexTab?.paint(key as SEX);
  }

  /** 选职业：业务键来自页签槽位顺序 */
  private selectOccupation(key: string): void {
    if ((OCCUPATION_TAB_KEYS as readonly string[]).indexOf(key) < 0) return;
    this._selectedOccupation = key;
    this.occupationTab?.paint(key as OECCUPATION);
  }
}
