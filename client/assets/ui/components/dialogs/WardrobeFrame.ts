import { _decorator, Label, Node, Prefab } from "cc";
import DialogFrameBase from "./DialogFrameBase";
import { Draggable } from "../input/Draggable";
import { bindDialogRaiseOnPress } from "../../utils/input/DialogBehavior";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 成长线总览弹窗骨架组件（#1406，#1386 弹窗 prefab 化的延续 → #1857 批 4 公共段收进基类）
 *
 * 骨架本体是 `ui/prefabs/dialogs/WardrobeFrame.prefab`（880×540，改版式在 Cocos 编辑器里改）：
 * 底板（VectorPlate，四角铆钉 + 金线 + 渐变）→ 标题栏拖拽柄 → 左上眉题 → 居中标题 +
 * 44×1 短金线 → 右上关闭键 → **三栏内容锚点**（左列表 / 中预览 / 右属性）→ 底部按钮排锚点。
 * 由 Game 场景的 `Game.wardrobeFramePrefab` 静态注入（与 DialogFrame / NpcDialog 同款，
 * 不走 resources.load）。两个总览弹窗（称号 / 元神）共用这一份骨架，**代码只写文案与动态内容**。
 *
 * 几何重排 / 尺寸 / 编辑器摆位继承 `DialogFrameBase`（两骨架同一套公式）；这里只留
 * 总览特有的三栏锚点、`Node` + getter 形态的标题，以及关闭键直销毁的老行为路径。
 * 与通用骨架的 `bindDialogRoot` / DIALOG_CLOSE_EVENT（#1717）刻意保持原样 —— 总览的嵌套壳
 * 由 `dialog-kit.adoptNestedShell` 收养，改关闭口径会碰两处，暂不动。
 */
@ccclass("WardrobeFrame")
@executeInEditMode
export default class WardrobeFrame extends DialogFrameBase {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    WardrobeFrame.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return WardrobeFrame.prefab;
  }

  /** 居中标题 */
  @property({ type: Node })
  public titleLabelNode: Node | null = null;
  /** `titleLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get titleLabel(): Label | null {
    return this.titleLabelNode?.getComponent(Label) ?? null;
  }

  /** 左栏内容锚点：列表滚动区 + 顶部页签的挂点（216×392） */
  @property({ type: Node })
  public listSlot: Node | null = null;
  /** 中栏锚点：预览动画 / 名称 / 描述 / 来源行的挂点（368×392，prefab 自带底框） */
  @property({ type: Node })
  public centerSlot: Node | null = null;
  /** 右栏锚点：属性对比列的挂点（224×392） */
  @property({ type: Node })
  public sideSlot: Node | null = null;
  /** 右栏底部双按钮排锚点（佩戴外显 / 属性生效，224×46） */
  @property({ type: Node })
  public buttonRowSlot: Node | null = null;

  /** 标题节点（基类重排用；本骨架是 Node 直引） */
  protected titleTarget(): Node | null {
    return this.titleLabelNode;
  }

  protected start() {
    // 行为接线只在运行时（start 不进编辑器执行路径）
    // 弹窗面板整体在鼠标通道上拦截：点弹窗任意位置（含空白）不穿透到下层 HUD
    blockClickThrough(this.node);
    // 同屏多弹窗时，点哪个哪个浮到其它弹窗之上（LayerManager.raiseDialog）
    bindDialogRaiseOnPress(this.node);
    // 拖拽柄拖的是弹窗根（#1090）
    if (this.headDrag) {
      const draggable = this.headDrag.getComponent(Draggable);
      if (draggable) draggable.dragTarget = this.node;
    }
    // 关闭键点击销毁整窗；关闭键自己也在鼠标通道登记一次（点 × 不穿透到下层 UI）
    if (this.closeButtonNode) {
      blockClickThrough(this.closeButtonNode);
      this.closeButtonNode.on(Node.EventType.TOUCH_END, () => this.node.destroy());
    }
  }

  /** 写标题文案（只写 string，不碰样式） */
  public setTitle(text: string) {
    if (this.titleLabel) this.titleLabel.string = text;
  }
}
