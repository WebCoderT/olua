import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";

const { ccclass, property } = _decorator;

/** 死亡弹窗要写的文案（标题 / 一句说明 / 两枚复活键，全部来自 `deathDialogLayout`） */
export interface DeathDialogTexts {
  eyebrow: string;
  title: string;
  subtitle: string;
  reviveInPlace: string;
  reviveSafe: string;
}

/**
 * 死亡遮罩弹窗**本体**组件（#1578）
 *
 * 本体是 `ui/prefabs/dialogs/DeathDialog.prefab`，由 `Game.confirmDialogPrefab` 同款的场景字段注入。
 * 与确认框一样，这个弹窗不走 DialogFrame，整块界面（遮罩 / 深底面板 / 上半暗朱亮带 / 描边 /
 * 眉题 / 标题 / 说明 / 两枚复活键）都在 prefab 里 —— 编辑器打开即运行时所见。
 *
 * 面板是**三层节点**而不是一张现画的图：`death_panel_base`（深底）/ `death_panel_band`（上半亮带）/
 * `death_panel_border`（2px 描边）。旧工厂用一次 `Graphics` 连画三笔，拆成三个 `RoundRect` 载体
 * 是为了让这三层在 prefab 里可选中、可改色（绘制顺序仍是底 → 带 → 描边，与旧工厂同序）。
 */
@ccclass("DeathDialogBody")
export default class DeathDialogBody extends Component {
  /** 由场景在 start 时把 prefab 注入进来（DialogFrame / WorldMapBody 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    DeathDialogBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return DeathDialogBody.prefab;
  }

  /** 全屏遮罩（黑色半透明：死亡期间挡住世界点击） */
  @property({ type: Node })
  public mask: Node | null = null;
  /** 死亡面板（560×260，容器：三层底板 + 文案 + 按钮都在它下面） */
  @property({ type: Node })
  public panel: Node | null = null;
  /** 左上角眉题 */
  @property({ type: Node })
  public eyebrowNode: Node | null = null;
  /** `eyebrow` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get eyebrow(): Label | null {
    return this.eyebrowNode?.getComponent(Label) ?? null;
  }
  /** 「您已死亡」 */
  @property({ type: Node })
  public titleNode: Node | null = null;
  /** `title` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get title(): Label | null {
    return this.titleNode?.getComponent(Label) ?? null;
  }
  /** 标题下的一句说明（复活代价与去处） */
  @property({ type: Node })
  public subtitleNode: Node | null = null;
  /** `subtitle` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get subtitle(): Label | null {
    return this.subtitleNode?.getComponent(Label) ?? null;
  }
  /** 原地复活（主行动档） */
  @property({ type: Node })
  public reviveInPlaceButtonNode: Node | null = null;
  /** `reviveInPlaceButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get reviveInPlaceButton(): ToneButton | null {
    return this.reviveInPlaceButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 安全复活（ghost 档） */
  @property({ type: Node })
  public reviveSafeButtonNode: Node | null = null;
  /** `reviveSafeButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get reviveSafeButton(): ToneButton | null {
    return this.reviveSafeButtonNode?.getComponent(ToneButton) ?? null;
  }

  protected onLoad() {
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（#1407 同一口径）
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（缺一个就退回旧路径） */
  public isComplete(): boolean {
    return !!(this.mask && this.panel && this.eyebrow && this.title && this.subtitle && this.reviveInPlaceButton && this.reviveSafeButton);
  }

  /** 写文案（摆位与配色归 prefab，这里只改字符串） */
  public setTexts(texts: DeathDialogTexts): void {
    if (this.eyebrow) this.eyebrow.string = texts.eyebrow;
    if (this.title) this.title.string = texts.title;
    if (this.subtitle) this.subtitle.string = texts.subtitle;
    if (this.reviveInPlaceButton) this.reviveInPlaceButton.setText(texts.reviveInPlace);
    if (this.reviveSafeButton) this.reviveSafeButton.setText(texts.reviveSafe);
  }
}
