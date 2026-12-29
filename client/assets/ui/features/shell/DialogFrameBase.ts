import { _decorator, Component, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 弹窗骨架公共基座（#1857 批 4 → #2263 静态头部）
 *
 * `DialogFrame`（通用弹窗）与 `WardrobeFrame`（成长线总览）的头部节点引用和行为装配
 * 原本逐字重复，这里收公共段，两个子类只留各自的 prefab 注入、标题节点形态与行为差异。
 *
 * **头部四件（HeadDrag / CloseButton / Title / TitleRule）的摆位与尺寸唯一真相 =
 * 骨架 prefab 及其嵌套实例 override（#2263）**：本类只保留 prefab 节点引用，不再有
 * 几何 @property / 尺寸缓存 / `relayout` / `update` / `setSize`，也不写任何
 * `setPosition` / `setContentSize` / `setAnchorPoint`。编辑器里改 prefab 即改全窗，
 * 运行时零覆写。
 *
 * 刻意**不**把静态 `prefab` 收上来：两骨架是不同 prefab（总览多三栏锚点），
 * 放基类会共用一个静态字段、setPrefab 互相覆盖。
 */
@ccclass("DialogFrameBase")
export default class DialogFrameBase extends Component {
  /** 标题栏拖拽柄（通栏透明条带，挂 Draggable；只有标题栏可拖动弹窗 —— #1090） */
  @property({ type: Node })
  public headDrag: Node | null = null;
  /** 右上角关闭键（点击销毁弹窗） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** 标题下的短金线（FillRect） */
  @property({ type: Node })
  public titleRule: Node | null = null;
}
