/**
 * 弹窗共用件（与 tab-kit 同层）：标准弹窗的开关骨架 + 列表空态
 *
 * BaseDialog 收编各弹窗 open/close 的逐字重复（#1115 批次 4）：
 * toggle（重复点即关）→ 清残留引用 → createDialog 骨架 → 防穿透 → 进 UI 图层
 * → body 容器 → build 回调 → onOpen 钩子；关闭统一 onClose 钩子 → 销毁 → 清引用。
 * 子类只写差异：自己的 layout、body 里建什么、订阅与定时器放 onOpen/onClose。
 */
import { Color, Graphics, Node, Size, Vec2, isValid } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import VectorPlate from "../common/VectorPlate";
import DialogFrame, { dialogFramePrefab } from "./DialogFrame";
import LayerManager from "../../core/LayerManager";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import { DIALOG_CLOSE_EVENT } from "../../utils/dialog/DialogEvents";
import ConfirmDialog from "./ConfirmDialog";
import { getText } from "../../../configs/texts";

/**
 * 把「带壳实例」的本体节点装配成可直接入 UI 层的 dialog（#1717 嵌套真壳）
 *
 * 壳内本体弹窗的 prefab 根下第一枚子节点是一枚真的 `DialogFrame` 嵌套实例 —— 编辑器里
 * 打开 prefab 就能看到完整外壳（底板 / 标题 / 关闭键），不再飘在空白上。运行时不再另建壳：
 * 本函数找出那枚壳，把整窗行为（关闭 / 拖拽 / 置顶 / 拦截）改挂到 body 根上，然后把 root
 * 直接当 dialog 用。Body 组件的 `@property` 引用的是 root 下的内容节点，完全不受影响。
 *
 * 文案与尺寸烘在实例的 propertyOverrides 里（与 layout 同源），运行时零覆写 —— 编辑器里
 * 看到的标题 / 眉题 / 尺寸就是真机那一份。
 *
 * @returns body 根（已绑壳）；没有壳实例时返回 null（走旧 createDialog 路径）
 */
export function mountShellBody(body: Node, hostDialog: Node = body): Node | null {
  const frame = body.getComponentInChildren(DialogFrame);
  if (!frame) return null;
  // body 作为 dialog 子节点时（BaseDialog 路径），整窗行为要作用于外层 dialog：
  // 点 × 销毁整窗而不是只销毁本体内那枚壳实例。默认 body 自身即 dialog（样板路径）。
  frame.bindDialogRoot(hostDialog);
  return body;
}

/**
 * 在一个已建好的 dialog 里，把本体自带的壳实例绑到整窗根（#1717），并拆掉外层壳的重复节点。
 *
 * BaseDialog.openFrame 统一调用：build() 之后扫描 dialog 子树里的 DialogFrame 实例，
 * 排除 createDialog 建的外层壳（它就是 dialog 自己挂的那枚），把其余的（body prefab 里
 * 那枚可见壳）的整窗行为改挂到 dialog。内层壳的不透明底板盖住外层壳 = 编辑器所见即所得。
 *
 * 但盖住不等于没有：外层 dialog 自己还是 DialogFrame.prefab 的实例，根节点上带着
 * VectorPlate 底板、还带着 HeadDrag / CloseButton / Title / TitleRule 四枚节点；层级里于是
 * 出现两套壳（截图里的 bag_dialog 外层一套、bag_dialog_body/BagDialog/dialog_frame 里一套）。
 * 只删四枚节点不够 —— 底板画在**根节点自己**的 Graphics 上，内层壳一拖开后面就露出这块空板。
 * 确认存在内层真壳后，这里停掉并销毁外层根节点上的底板（VectorPlate + 它创建的 Graphics），
 * 删掉外层四枚节点，并把外层 DialogFrame 组件停用 / 摘引用，避免它的 start() 再给已删节点
 * 接拖拽与关闭。没有壳实例时是空操作 —— 老 prefab / 手拼路径行为完全不变。
 *
 * @param dialog 整窗根（createDialog 的返回值）
 */
export function adoptNestedShell(dialog: Node): void {
  const frames = dialog.getComponentsInChildren(DialogFrame);
  const outer = frames.find((frame) => frame.node === dialog);
  const nested = frames.filter((frame) => frame.node !== dialog);
  if (!nested.length) return; // 没有内层真壳：外层壳是唯一一套，不能删
  for (const frame of nested) frame.bindDialogRoot(dialog);

  if (outer) {
    // 先停用外层组件，挡住它随后 start() 里对 HeadDrag / CloseButton 的行为接线
    outer.enabled = false;
    outer.headDrag = null;
    outer.closeButtonNode = null;
    outer.titleRule = null;
    outer.titleLabel = null;
    // 底板画在 dialog 根节点自己的 Graphics 上（VectorPlate.onLoad 取/建 Graphics）。
    // 外层保留 UITransform 供 blockClickThrough / 内层 setSize 用，但必须撤销这块底板，
    // 否则内层真壳拖开后露出一块空板 = 截图里的「后面还有一层」。
    const plate = dialog.getComponent(VectorPlate);
    if (plate) {
      plate.enabled = false;
      const g = dialog.getComponent(Graphics);
      if (g) {
        g.clear();
        g.destroy();
      }
      plate.destroy();
    }
  }
  // 只删 dialog 直接子节点里属于外壳的那几枚（内层壳挂在 body 下，不会被误伤）。
  // TitleRule 若挂在 Title 下，会随 Title 一起删掉。
  const shellNames = [
    dialogFramePrefab.nodes.headDrag,
    dialogFramePrefab.nodes.closeButton,
    dialogFramePrefab.nodes.title,
    dialogFramePrefab.nodes.titleRule,
  ];
  for (const child of dialog.children.slice()) {
    if (shellNames.indexOf(child.name) < 0) continue;
    child.removeFromParent();
    child.destroy();
  }
}

/** 弹窗骨架入参：name/title/size 必给（#1673 页脚已整体退役；眉题按铁律 2 已删） */
export interface DialogFrameConfig {
  name: string;
  title: string;
  size: Size;
}

export default abstract class BaseDialog {
  /** 弹窗根（openFrame/closeFrame 维护；子类不再自己声明） */
  protected dialog: Node | null = null;
  /** 内容容器（挂在骨架下，子类往里建内容） */
  protected body: Node | null = null;
  /**
   * 关闭时保留整窗节点、下次打开直接复用（默认 false = 老行为：destroy + 重建）
   *
   * 给节点多、每次重建有明显首帧开销的弹窗用（背包 66 格 + 满包物品节点）。
   * 保留时 close() 只隐藏、不跑 reset()：刷新由 reopen 回调负责；场景切换把节点销毁后，
   * openFrame 仍会按老路径重建。
   */
  protected retainDialogOnClose = false;

  /** 打开（重复点即关闭）。返回 true = 本次打开了（少数调用方要据此刷新） */
  protected openFrame(
    config: DialogFrameConfig,
    build: (dialog: Node, body: Node) => void,
    reopen?: (dialog: Node, body: Node) => void,
  ): boolean {
    if (this.dialog && isValid(this.dialog)) {
      if (this.dialog.active) {
        this.close();
        return false;
      }
      // 缓存复用：节点还在 UI 层，只是被隐藏过；重新挂到最上层并只做数据刷新
      this.dialog.active = true;
      LayerManager.addDialogToUILayer(this.dialog);
      if (reopen) reopen(this.dialog, this.body!);
      this.onOpen();
      return true;
    }
    // 弹窗已在场景切换中被销毁时清残留状态（与各弹窗原 reset 语义一致）
    this.reset();
    this.dialog = GameUiHelper.createDialog(config.name, config.title, new Vec2(), config.size);
    // 弹窗整体吃掉点击：否则点在卡片之间的空隙会穿透到下层 UI（见 audit-ui-click-through）
    blockClickThrough(this.dialog);
    LayerManager.addDialogToUILayer(this.dialog);
    // × 关闭键与 ESC 关顶窗都先广播 DIALOG_CLOSE_EVENT 再销毁（#1408）：在这里接住它走本类的
    // close()，保证 onClose 钩子（退订/清定时器）不被跳过 —— 直 destroy 会漏掉它们。
    // 监听随节点销毁自动回收，close() 里再 destroy 一次由 isValid 挡住，不会双销毁。
    this.dialog.on(DIALOG_CLOSE_EVENT, () => this.close());
    this.body = UiHelper.createGroupNode(`${config.name}_body`, new Vec2());
    this.dialog.addChild(this.body);
    build(this.dialog, this.body);
    // #1717：本体 prefab 若带真壳实例，把它的整窗行为绑到外层 dialog（关闭 / 拖拽 / 置顶）
    adoptNestedShell(this.dialog);
    this.onOpen();
    return true;
  }

  /** 关闭：钩子先行（退订 / 清定时器），再销毁并清引用；保留型弹窗只隐藏，不销毁 */
  close() {
    this.onClose();
    if (this.retainDialogOnClose && this.dialog && isValid(this.dialog)) {
      this.dialog.active = false;
      return;
    }
    if (this.dialog && isValid(this.dialog)) this.dialog.destroy();
    this.dialog = null;
    this.body = null;
    this.reset();
  }

  /** 打开后的钩子（订阅 Store、初始刷新等）；关闭时由 onClose 成对退订 */
  protected onOpen(): void {}

  /** 关闭前的钩子（退订 / 清定时器 / 清 armed 状态） */
  protected onClose(): void {}

  /** 子类残留状态清理（reset 语义）；默认无操作 */
  protected reset(): void {}
}

/** 列表空态样式：灰字配色与字号 + 行宽（给足高度，否则纵向 Layout 量出来是 0） */
export interface ListEmptyStyle {
  color: Color;
  fontSize: number;
  width: number;
  height: number;
}

/** 列表空态：一行灰字（六个弹窗的同款实现收编，#1115 批次 4） */
export function createListEmpty(name: string, text: string, style: ListEmptyStyle): Node {
  return UiHelper.createLabel(name, text, style.color, style.fontSize, new Vec2(), new Size(style.width, style.height));
}


/**
 * 二次确认框宿主（#1857 批 6）：社交三件（好友 / 队伍 / 帮会）「同一时刻只留一个确认框」的同构段。
 *
 * 三件都要「弹不可逆操作的二选一 → 关窗/再弹一个前收掉旧的」这一套，原先逐字复制了
 * `confirmDialog` 字段 + `confirm`/`closeConfirm` 两个方法（jscpd ≥120 token 命中）。
 * 用组合而非继承：SocialDialog/PartyDialog 继承 BaseDialog、GuildPanel 是普通类，
 * 三者没有公共基类，组合件让谁都能持有一份，且不碰三件各自的继承体系与 prefab 序列化。
 *
 * 行为与原逐字副本完全一致：确定/取消都由 ConfirmDialog 关掉自己后再回调，回调先把
 * 宿主引用清空；`closeConfirm()` 幂等（isValid 挡住重复销毁）。
 */
export class ConfirmHost {
  private dialog: Node | null = null;

  /** 弹一个确认框（同一时刻只留一个；确定/取消都由 ConfirmDialog 关掉自己后再回调） */
  confirm(title: string, message: string, onConfirm: () => void): void {
    this.closeConfirm();
    const dialog = new ConfirmDialog({
      title,
      message,
      confirmText: getText("label_confirm_ok"),
      cancelText: getText("label_confirm_cancel"),
      onConfirm: () => {
        this.dialog = null;
        onConfirm();
      },
      onCancel: () => {
        this.dialog = null;
      },
    });
    this.dialog = dialog;
    LayerManager.addDialogToUILayer(dialog);
  }

  /** 收掉确认框（关弹窗 / 再弹一个之前调用；没开着时什么也不做） */
  closeConfirm(): void {
    if (this.dialog && isValid(this.dialog)) this.dialog.destroy();
    this.dialog = null;
  }
}
