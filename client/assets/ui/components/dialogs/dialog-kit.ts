/**
 * 弹窗共用件（与 tab-kit 同层）：标准弹窗的开关骨架 + 列表空态 + 1px 横向分隔线
 *
 * BaseDialog 收编各弹窗 open/close 的逐字重复（#1115 批次 4）：
 * toggle（重复点即关）→ 清残留引用 → createDialog 骨架 → 防穿透 → 进 UI 图层
 * → body 容器 → build 回调 → onOpen 钩子；关闭统一 onClose 钩子 → 销毁 → 清引用。
 * 子类只写差异：自己的 layout、body 里建什么、订阅与定时器放 onOpen/onClose。
 */
import { Color, Graphics, Node, Size, Vec2, isValid } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import DialogFrame from "./DialogFrame";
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
 * 在一个已建好的 dialog 里，把本体自带的壳实例绑到整窗根（#1717）。
 *
 * BaseDialog.openFrame 统一调用：build() 之后扫描 dialog 子树里的 DialogFrame 实例，
 * 排除 createDialog 建的外层壳（它就是 dialog 自己挂的那枚），把其余的（body prefab 里
 * 那枚可见壳）的整窗行为改挂到 dialog。内层壳的不透明底板盖住外层壳 = 编辑器所见即所得。
 * 没有壳实例时是空操作 —— 老 prefab / 手拼路径行为完全不变。
 *
 * @param dialog 整窗根（createDialog 的返回值）
 */
export function adoptNestedShell(dialog: Node): void {
  const frames = dialog.getComponentsInChildren(DialogFrame);
  for (const frame of frames) {
    if (frame.node === dialog) continue; // createDialog 挂在外层 dialog 自己的那枚：行为已作用本节点
    frame.bindDialogRoot(dialog);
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

  /** 打开（重复点即关闭）。返回 true = 本次打开了（少数调用方要据此刷新） */
  protected openFrame(config: DialogFrameConfig, build: (dialog: Node, body: Node) => void): boolean {
    if (this.dialog && isValid(this.dialog) && this.dialog.active) {
      this.close();
      return false;
    }
    // 弹窗已在场景切换中被销毁时清残留状态（与各弹窗原 reset 语义一致）
    if (this.dialog && !isValid(this.dialog)) {
      this.reset();
      this.dialog = null;
      this.body = null;
    }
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

  /** 关闭：钩子先行（退订 / 清定时器），再销毁并清引用 */
  close() {
    this.onClose();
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
 * 1px 横向分隔线（横贯给定宽度，居中锚点）
 *
 * ⚠️ 用 fill 画矩形而不是 stroke：Graphics 的 1px 描边在 web 构建里整条不渲染（引擎坑，
 * 见 dialog-builder.drawGlassPlate 与 tab-kit 同款注释）。
 */
export function createHDivider(name: string, width: number, color: Color): Node {
  const node = UiHelper.createNode(name, new Vec2(), new Size(width, 1));
  const graphics = node.addComponent(Graphics);
  graphics.fillColor = color;
  graphics.rect(-width / 2, -0.5, width, 1);
  graphics.fill();
  return node;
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
