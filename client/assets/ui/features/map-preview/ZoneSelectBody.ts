import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../base/ToneButton";

const { ccclass, property } = _decorator;

/**
 * 选服弹窗 prefab 的节点名契约（#1865 内联，原 configs/layout/dialogs/world.ts zoneSelectDialogPrefab）
 *
 * 编辑器精简后仅保留标题 / 说明 / 取消按钮；区服列表与行/角标模板已移除，
 * 运行时不再克隆行，仅展示标题说明与取消入口（待区服列表重新启用时恢复模板绑定与填充逻辑）。
 */
export const zoneSelectDialogPrefab = {
  name: "ZoneSelectDialog",
  nodes: {
    mask: "zone_select_mask",
    panel: "zone_select_panel",
    title: "zone_select_title",
    hint: "zone_select_hint",
    close: "zone_select_close_button",
  },
};

/**
 * 选服弹窗**本体**组件（#1586 批 2c：与 ConfirmDialogBody / MapTeleportBody 同一套 prefab 化做法）
 *
 * 本体是 `ui/features/map-preview/ZoneSelectDialog.prefab`，由 Login 场景的 `Login.zoneSelectDialogPrefab`
 * 静态注入。本组件只写标题 / 说明文案并把取消按钮接到关闭。
 */
@ccclass("ZoneSelectBody")
export default class ZoneSelectBody extends Component {
  /** 由 Login 场景在 start 时把 prefab 注入进来（DialogFrame / WorldMapBody 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    ZoneSelectBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return ZoneSelectBody.prefab;
  }

  /** 标题（文案来自 texts.ts，prefab 里是编辑器占位） */
  @property({ type: Node })
  public titleNode: Node | null = null;
  /** `title` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get title(): Label | null {
    return this.titleNode?.getComponent(Label) ?? null;
  }
  /** 说明行（同上） */
  @property({ type: Node })
  public hintNode: Node | null = null;
  /** `hint` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get hint(): Label | null {
    return this.hintNode?.getComponent(Label) ?? null;
  }
  /** 取消按钮 */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** `closeButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get closeButton(): ToneButton | null {
    return this.closeButtonNode?.getComponent(ToneButton) ?? null;
  }

  /** @property 引用是否齐全（缺一个就放弃打开，避免半残 prefab） */
  public isComplete(): boolean {
    return !!(this.title && this.hint && this.closeButton);
  }

  /** 写标题与说明（文案的唯一真相在 texts.ts，prefab 里只是编辑器占位） */
  public setTexts(title: string, hint: string): void {
    if (this.title) this.title.string = title;
    if (this.hint) this.hint.string = hint;
  }
}
