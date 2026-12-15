import { _decorator, isValid, Label, Node, Prefab, UITransform } from "cc";
import DialogFrameBase from "./DialogFrameBase";
import { Draggable } from "../input/Draggable";
import { bindDialogRaiseOnPress } from "../../utils/input/DialogBehavior";
import { blockClickThrough } from "../../utils/input/UiHit";
import { DIALOG_CLOSE_EVENT } from "../../utils/dialog/DialogEvents";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 通用弹窗骨架组件（#1386 弹窗 prefab 化第一期 → #1857 批 4 公共段收进基类）
 *
 * 骨架本体是 `ui/prefabs/dialogs/DialogFrame.prefab`（改版式在 Cocos 编辑器里改）：
 * 底板（VectorPlate，四角铆钉 + 金线 + 渐变）→ 标题栏拖拽柄 → 左上眉题 → 居中标题 +
 * 44×1 短金线 → 右上关闭键。由 Game 场景的 `Game.dialogFramePrefab` 静态注入
 * （NpcDialog 同款，不走 resources.load），`GameUiHelper.createDialog` 实例化后只写
 * 文案与尺寸 —— **代码对骨架零样式覆写**，摆位全部由基类的几何 @property 承载
 * （prefab 为准，编辑器里改 @property 即全弹窗生效）。
 *
 * 几何重排 / 尺寸 / 编辑器摆位继承 `DialogFrameBase`；这里只留通用弹窗特有的
 * `Label` 形态标题、`bindDialogRoot`（#1717 嵌套真壳）与 DIALOG_CLOSE_EVENT 关闭广播。
 */
/**
 * 骨架 prefab 固定节点名契约（#1386 弹窗 prefab 化第一期；#1895 自 configs/layout/dialogs/frame.ts 迁入）
 *
 * 静态骨架（底板/标题/关闭键/拖拽柄/短金线）与头部摆位几何固化在
 * `ui/prefabs/dialogs/DialogFrame.prefab`（DialogFrame 组件 @property 承载），
 * `GameUiHelper.createDialog` 实例化后只写文案与尺寸；这里登记 prefab 内的**固定节点名**
 * —— 组件引用走 prefab 序列化的 @property 绑定（不走名字查找），本契约是**单测断言
 * prefab 结构的单一真相**（test-dialog-frame-prefab 按它解析，不手抄节点名；
 * prefab 改层级/重命名节点要同步这里）。
 *
 * #1863：运行时几何/配色读点已全部内联进组件
 * （面板皮肤 → VectorPlate、头部几何 → DialogFrameBase、缺省尺寸 → dialog-builder.DIALOG_FRAME_SIZE），
 * 原 `dialogFrame` 布局导出删除 —— 只剩本契约。
 */
export const dialogFramePrefab = {
  nodes: {
    headDrag: "HeadDrag",
    closeButton: "CloseButton",
    title: "Title",
    titleRule: "TitleRule",
  },
};

@ccclass("DialogFrame")
@executeInEditMode
export default class DialogFrame extends DialogFrameBase {
  /** 由 Game 场景在 start 时把 prefab 注入进来（NpcDialog 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    DialogFrame.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return DialogFrame.prefab;
  }

  /**
   * 空宿主 prefab（#2202）：所有标准弹窗统一「本体自带 DialogFrame」后，
   * 运行时只建一个空节点承载本体，不再实例化 DialogFrame.prefab 当外层壳。
   */
  private static hostPrefab: Prefab | null = null;
  public static setHostPrefab(prefab: Prefab | null): void {
    DialogFrame.hostPrefab = prefab;
  }
  public static getHostPrefab(): Prefab | null {
    return DialogFrame.hostPrefab;
  }

  /** 居中标题（本骨架是 Label 直引；WardrobeFrame 是 Node + getter，见基类 titleTarget） */
  @property({ type: Label })
  public titleLabel: Label | null = null;

  /** 标题节点（基类重排用，抹平两种骨架的引用形态） */
  protected titleTarget(): Node | null {
    return this.titleLabel?.node ?? null;
  }

  /**
   * 行为接线的宿主弹窗根（#1717 嵌套真壳）
   *
   * 壳内本体弹窗的 prefab 根 = 内容层，壳是它的第一个子节点（一枚真的 DialogFrame 实例，
   * 让编辑器打开 prefab 就能看到完整弹窗）。运行时 body 会调 `bindDialogRoot(root)` 把
   * 关闭 / 拖拽 / 置顶 / 拦截这些**作用于整窗**的行为改挂到 root —— 否则点 × 只销毁那枚
   * 壳实例节点，内容层还留在界面上。
   *
   * 未绑定时 = 本节点就是弹窗根（createDialog 老路径，行为完全不变）。
   */
  private dialogRoot: Node | null = null;

  /** 把整窗行为改挂到弹窗根（body 组件在 onLoad 里调一次；重复调用幂等） */
  public bindDialogRoot(root: Node | null): void {
    if (this.dialogRoot === root) return;
    if (this.dialogRoot) {
      // 已从旧宿主解绑的情形只可能是重复绑定；启动期宿主都是新实例，不必拆监听
      this.dialogRoot = null;
    }
    this.dialogRoot = root;
    // 尺寸对齐：壳实例 override 的尺寸就是弹窗尺寸，root 应当同尺寸（prefab 已保证）
    if (root) this.setSize(this.getComponent(UITransform)!.contentSize);
  }

  /** 行为接线的目标节点（关闭 / 拖拽 / 置顶都作用于整窗根） */
  private get host(): Node {
    return this.dialogRoot ?? this.node;
  }

  protected start() {
    // 行为接线只在运行时（start 不进编辑器执行路径）
    const root = this.host;
    // 弹窗面板整体在鼠标通道上拦截：点弹窗任意位置（含空白）不穿透到下层 HUD
    blockClickThrough(root);
    // 同屏多弹窗时，点哪个哪个浮到其它弹窗之上（LayerManager.raiseDialog）
    bindDialogRaiseOnPress(root);
    // 拖拽柄拖的是弹窗根（#1090）
    if (this.headDrag) {
      const draggable = this.headDrag.getComponent(Draggable);
      if (draggable) draggable.dragTarget = root;
    }
    // 关闭键点击关整窗：先广播 DIALOG_CLOSE_EVENT 再销毁 —— BaseDialog 监听它先跑 onClose
    // 钩子（退订/清定时器）再自毁；没有监听方（自建面板弹窗）时下面照常销毁，行为与原直 destroy 一致。
    // ESC 关顶窗（LayerManager.closeTopDialog）也广播同一事件，两条关闭路径的收尾语义完全一致。
    // 关闭键自己也在鼠标通道登记一次（原 createVectorButton 的接线口径：
    // Button 只走 touch 通道，鼠标通道不登记则点 × 会穿透到下层 UI）
    if (this.closeButtonNode) {
      blockClickThrough(this.closeButtonNode);
      this.closeButtonNode.on(Node.EventType.TOUCH_END, () => {
        root.emit(DIALOG_CLOSE_EVENT);
        if (isValid(root)) root.destroy();
      });
    }
  }

  /** 写标题文案（只写 string，不碰样式 —— #1359 口径） */
  public setTitle(text: string) {
    if (this.titleLabel) this.titleLabel.string = text;
  }
}
