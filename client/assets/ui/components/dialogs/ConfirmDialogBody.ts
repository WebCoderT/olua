import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";

const { ccclass, property } = _decorator;

/** 确认框要写的文案（全部由使用方给，见 `ConfirmDialogOptions`） */
export interface ConfirmDialogTexts {
  /** 左上角眉题（全弹窗统一副标题口径） */
  eyebrow: string;
  /** 面板标题 */
  title: string;
  /** 正文（可换行，高度按内容自适应） */
  message: string;
  /** 「确定」按钮文案 */
  confirm: string;
  /** 「取消」按钮文案 */
  cancel: string;
}

/**
 * 通用确认框**本体**组件（#1578：与 RoleInfoBody / WorldMapBody 同一套 prefab 化做法）
 *
 * 本体是 `ui/prefabs/dialogs/ConfirmDialog.prefab`，由场景的 `confirmDialogPrefab` 字段静态注入
 * （`Game.start` / `RoleSelector.start` 各注入一次 —— 确认框在游戏内与选角页都会用）。
 *
 * 这个弹窗**不走 DialogFrame**：面板是它自己画的，所以整块界面都在本 prefab 里，
 * 编辑器打开就是运行时看到的确认框（遮罩 / 底板 / 眉题 / 标题 / 金线 / 关闭键 / 正文 / 双按钮），
 * 不需要 `editor_preview` 那块示意壳。
 *
 * 本组件只做两件事：**写文案**（`setTexts`）与**报完整性**（`isComplete`）；
 * 点哪个键算什么语义由 `ConfirmDialog` 决定（它拿 `confirmButton` / `cancelButton` 的节点绑回调）。
 */
@ccclass("ConfirmDialogBody")
export default class ConfirmDialogBody extends Component {
  /** 由场景在 start 时把 prefab 注入进来（DialogFrame / WorldMapBody 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    ConfirmDialogBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return ConfirmDialogBody.prefab;
  }

  /** 全屏遮罩（盖满设计分辨率，兼作下层点击的拦截层） */
  @property({ type: Node })
  public mask: Node | null = null;
  /** 居中面板（矢量底板 + 四角铆钉） */
  @property({ type: Node })
  public panel: Node | null = null;
  /** 左上角眉题（`TextLabel.prefab` 的实例根节点，Label 在它自己身上 —— 见下方 getter） */
  @property({ type: Node })
  public eyebrowNode: Node | null = null;
  /** 面板标题（`TextLabel.prefab` 实例） */
  @property({ type: Node })
  public titleNode: Node | null = null;
  /** 标题下的正文（`TextLabel.prefab` 实例，换行 + 高度自适应） */
  @property({ type: Node })
  public messageNode: Node | null = null;
  /** 眉题 Label（#1676：文字统一走 `TextLabel` 实例，引用按节点给、Label 现取） */
  public get eyebrow(): Label | null {
    return this.eyebrowNode?.getComponent(Label) ?? null;
  }
  /** 面板标题 Label */
  public get title(): Label | null {
    return this.titleNode?.getComponent(Label) ?? null;
  }
  /** 正文 Label */
  public get message(): Label | null {
    return this.messageNode?.getComponent(Label) ?? null;
  }
  /** 右上角关闭键（ghost「×」，与「取消」同义） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** `closeButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get closeButton(): ToneButton | null {
    return this.closeButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 「确定」（危险档：不可恢复的操作才用它） */
  @property({ type: Node })
  public confirmButtonNode: Node | null = null;
  /** `confirmButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get confirmButton(): ToneButton | null {
    return this.confirmButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 「取消」（ghost 档） */
  @property({ type: Node })
  public cancelButtonNode: Node | null = null;
  /** `cancelButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get cancelButton(): ToneButton | null {
    return this.cancelButtonNode?.getComponent(ToneButton) ?? null;
  }

  protected onLoad() {
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（#1407 同一口径）
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（缺一个就退回旧路径，避免半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return !!(this.mask && this.panel && this.eyebrow && this.title && this.message && this.closeButton && this.confirmButton && this.cancelButton);
  }

  /** 写五段文案（摆位与样式归 prefab，这里只改字符串） */
  public setTexts(texts: ConfirmDialogTexts): void {
    if (this.eyebrow) this.eyebrow.string = texts.eyebrow;
    if (this.title) this.title.string = texts.title;
    if (this.message) this.message.string = texts.message;
    if (this.confirmButton) this.confirmButton.setText(texts.confirm);
    if (this.cancelButton) this.cancelButton.setText(texts.cancel);
  }
}
