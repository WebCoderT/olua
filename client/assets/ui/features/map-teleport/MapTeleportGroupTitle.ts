import { _decorator, Component, Label, Node } from "cc";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 分组标题（`ui/features/map-teleport/MapTeleportGroupTitle.prefab` 的根组件；#1791）
 *
 * 一行字（`TextLabel` 实例）的容器。文案收成 props：格子/标题变成嵌套实例后，
 * 弹窗改不到实例内部那层 `TextLabel` 的 `_string`（两层 override 未验证，见
 * `tools/audit-text-label.cjs` 的 ALLOW 注释）—— 与 `ToneButton.text` 同一套做法。
 *
 * `executeInEditMode`：编辑器里按 props 显示分组名，打开弹窗 prefab 就能看到「安全地图 /
 * 野外地图 / Boss地图」三个真标题，而不是三行占位字。
 */
@ccclass("MapTeleportGroupTitle")
@executeInEditMode
export default class MapTeleportGroupTitle extends Component {
  /** 文字子件（`TextLabel.prefab` 实例根节点；Label 现取） */
  @property({ type: Node })
  public label: Node | null = null;

  /** 分组名（弹窗按服务端分组 override 这个字段） */
  @property
  public title = "";

  private applied = "";

  protected onLoad() {
    this.apply();
  }

  protected update() {
    this.apply();
  }

  /** 写分组名（`MapTeleportBody` 刷内容时调它） */
  public setTitle(title: string): void {
    this.title = title;
    this.apply();
  }

  private apply(): void {
    if (this.title === this.applied) return;
    this.applied = this.title;
    const label = this.label?.getComponent(Label);
    if (label) label.string = this.title;
  }
}
