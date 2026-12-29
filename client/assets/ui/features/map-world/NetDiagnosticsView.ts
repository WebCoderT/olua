import { _decorator, Component, Label, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 网络诊断文本视图（`ui/features/map-world/NetDiagnostics.prefab` 的组件，#2284）
 *
 * 左上角坐标、字号 18、行高 22、字色 rgba(120,200,255,230) 与文本框全烘在 prefab，
 * 编辑器打开即可见；这里只持有文本节点引用，`setText` 写**动态**诊断字符串，
 * 不写任何静态几何 / 颜色 / 字号（#2213 用户硬规则）。
 */
@ccclass("NetDiagnosticsView")
export default class NetDiagnosticsView extends Component {
  /** 诊断文本节点（TextLabel 实例；宿主只拿节点，Label 在 prefab 里） */
  @property({ type: Node })
  public labelNode: Node | null = null;

  /** 文本组件（实例内部组件从节点现取） */
  public get label(): Label | null {
    return this.labelNode?.getComponent(Label) ?? null;
  }

  /** prefab 引用是否齐全（缺一件由调用方 fail-fast，不留运行时手拼兜底） */
  public isComplete(): boolean {
    return !!this.label;
  }

  /** 只写动态诊断文本（内容来自 NetDiagnostics.summary()，不是界面静态文案） */
  public setText(text: string): void {
    if (this.label) this.label.string = text;
  }
}
