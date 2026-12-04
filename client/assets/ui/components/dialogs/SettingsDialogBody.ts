import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";

const { ccclass, property } = _decorator;

/** 一行动作的文案（名称同时写在行内按钮上，见旧工厂 `SettingsDialog.createActionRow` 的口径） */
export interface SettingsRowTexts {
  /** 行名称（左侧主文字 = 按钮文案） */
  name: string;
  /** 行说明（名称下方一行小字） */
  desc: string;
}

/**
 * 设置弹窗**本体**组件（#1582 批 2b：与 RoleInfoBody / WorldMapBody 同一套 prefab 化做法）
 *
 * 本体是 `ui/prefabs/dialogs/SettingsDialog.prefab`，由 Game 场景的
 * `Game.settingsDialogPrefab` 静态注入（DialogFrame / WorldMapBody 同款，不走 resources.load）。
 * 外壳与眉题仍由 `BaseDialog.openFrame` → `DialogFrame.prefab` 提供 —— 这里只承载
 * 外壳**里面**的内容层：两行动作（每行 = 玻璃底板 + 名称 + 说明 + 行内按钮）。
 *
 * ## prefab 里能看到什么
 * 打开 prefab 看到的就是运行时那张设置框：`editor_preview` 是真外壳（底板 / 标题 / 眉题 /
 * 关闭键 / 标题金线），两行是**真实节点**（不是示意）—— 它们本来就是静态内容，不需要再 mock 一份。
 * 运行时 `onLoad` 把 `editor_preview` 整块隐藏（否则会和 DialogFrame 的真外壳叠成两层）。
 *
 * 本组件只做两件事：**写文案**（`setTexts`）与**报完整性**（`isComplete`）；
 * 点哪一行算什么语义由 `SettingsDialog` 决定（它拿 `selectButton` / `logoutButton` 绑回调）。
 */
/**
 * 设置弹窗 prefab 的运行时契约（#1582 批 2b）
 *
 * 结构在 `ui/prefabs/dialogs/SettingsDialog.prefab`（`SettingsDialogBody` 的 @property 承载引用），
 * 这里登记**固定节点名**——单测按它解析 prefab，不手抄节点名；改层级/重命名要同步这里。
 */
export const settingsDialogPrefab = {
  name: "SettingsDialog",
  nodes: {
    /** 仅编辑器可见的外壳示意（运行时 Body.onLoad 整块隐藏） */
    /** 「选择角色」行（行容器 / 玻璃底板 / 名称 / 说明 / 行内按钮） */
    selectRow: "settings_select_row",
    selectPlate: "settings_select_row_plate",
    selectName: "settings_select_name",
    selectDesc: "settings_select_desc",
    selectButton: "settings_select_button",
    /** 「退出登录」行（同上五件） */
    logoutRow: "settings_logout_row",
    logoutPlate: "settings_logout_row_plate",
    logoutName: "settings_logout_name",
    logoutDesc: "settings_logout_desc",
    logoutButton: "settings_logout_button",
  },
};

@ccclass("SettingsDialogBody")
export default class SettingsDialogBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame / WorldMapBody 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    SettingsDialogBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return SettingsDialogBody.prefab;
  }

  /** 「选择角色」行名称 */
  @property({ type: Node })
  public selectNameNode: Node | null = null;
  /** `selectName` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get selectName(): Label | null {
    return this.selectNameNode?.getComponent(Label) ?? null;
  }
  /** 「选择角色」行说明 */
  @property({ type: Node })
  public selectDescNode: Node | null = null;
  /** `selectDesc` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get selectDesc(): Label | null {
    return this.selectDescNode?.getComponent(Label) ?? null;
  }
  /** 「选择角色」行内按钮（金键：常规主动作，点了直接执行） */
  @property({ type: Node })
  public selectButtonNode: Node | null = null;
  /** `selectButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get selectButton(): ToneButton | null {
    return this.selectButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 「退出登录」行名称 */
  @property({ type: Node })
  public logoutNameNode: Node | null = null;
  /** `logoutName` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get logoutName(): Label | null {
    return this.logoutNameNode?.getComponent(Label) ?? null;
  }
  /** 「退出登录」行说明 */
  @property({ type: Node })
  public logoutDescNode: Node | null = null;
  /** `logoutDesc` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get logoutDesc(): Label | null {
    return this.logoutDescNode?.getComponent(Label) ?? null;
  }
  /** 「退出登录」行内按钮（危险档：点了还要过一次确认框） */
  @property({ type: Node })
  public logoutButtonNode: Node | null = null;
  /** `logoutButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get logoutButton(): ToneButton | null {
    return this.logoutButtonNode?.getComponent(ToneButton) ?? null;
  }

  protected onLoad() {
    // 预览块只在编辑器里看；运行时外壳由 DialogFrame 提供，留着会叠一层假底板 / 假标题
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（#1407 同一口径）
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（缺一个就退回旧路径，避免半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return !!(this.selectName && this.selectDesc && this.selectButton && this.logoutName && this.logoutDesc && this.logoutButton);
  }

  /** 写两行文案（摆位与样式归 prefab，这里只改字符串；按钮文案 = 行名称） */
  public setTexts(select: SettingsRowTexts, logout: SettingsRowTexts): void {
    if (this.selectName) this.selectName.string = select.name;
    if (this.selectDesc) this.selectDesc.string = select.desc;
    if (this.selectButton) this.selectButton.setText(select.name);
    if (this.logoutName) this.logoutName.string = logout.name;
    if (this.logoutDesc) this.logoutDesc.string = logout.desc;
    if (this.logoutButton) this.logoutButton.setText(logout.name);
  }
}
