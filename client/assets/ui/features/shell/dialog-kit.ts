/**
 * 弹窗共用件（与 tab-kit 同层）：标准弹窗的开关骨架 + 列表空态
 *
 * BaseDialog 收编各弹窗 open/close 的逐字重复（#1115 批次 4）：
 * toggle（重复点即关）→ 清残留引用 → createDialog 骨架 → 防穿透 → 进 UI 图层
 * → body 容器 → build 回调 → onOpen 钩子；关闭统一 onClose 钩子 → 销毁 → 清引用。
 * 子类只写差异：自己的 layout、body 里建什么、订阅与定时器放 onOpen/onClose。
 */
import { Button, EventTouch, Node, Vec2, instantiate, isValid } from "cc";
import { containerNode } from "../../helpers/parts/view-bindings";
import GameUiHelper from "../../helpers/GameUiHelper";
import DialogFrame from "./DialogFrame";
import LayerManager from "../../core/LayerManager";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import { DIALOG_CLOSE_EVENT } from "../../utils/dialog/DialogEvents";
import ConfirmDialog from "./ConfirmDialog";
import { getText } from "../../../configs/texts";

/**
 * 建一枚不带任何文案 / 尺寸覆写的空宿主（#2202 静壳体）
 *
 * 标题与尺寸都由本体 prefab 内嵌的 DialogFrame 烘死 —— 调用方只给节点名，
 * 不再把静态文案当数据传进来覆盖（邮件窗 #静态文字烘进 prefab）。
 */
export function createStaticDialogHost(name: string): Node {
  const prefab = DialogFrame.getHostPrefab();
  if (!prefab) {
    throw new Error("DialogHost.prefab is not injected (Game.dialogHostPrefab unbound, #2202)");
  }
  const host = instantiate(prefab);
  host.name = name;
  return host;
}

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
 * 把本体 prefab 内嵌的那枚 DialogFrame 绑成整窗壳（#2202 统一形态）
 *
 * 全站标准弹窗只有一套壳：本体 prefab 里那枚真的 DialogFrame 实例。运行时建的空宿主
 * （DialogHost.prefab）只承载与置顶，不画任何像素 —— 不再出现「先建外层壳、再拆外层壳」
 * 的双壳时序，也不会出现内层实例没展开时壳整块消失。
 *
 * 整窗行为（关闭 / 拖拽 / 置顶）由 DialogFrame.bindDialogRoot 改挂到宿主根。
 *
 * ⚠️ 2026-12-16 全局静态化口径：标题与尺寸是静态外观，唯一真相在本体 prefab 内嵌壳的
 * override（编辑器所见即运行时所得）。#2263 起头部四件的摆位/尺寸也全烘在 prefab，
 * `bindDialogRoot` 只改行为宿主，不再重排；这里**不写** config.title / config.size——
 * 那两个字段属历史遗留，只是宿主行为容器的尺寸仍在 createDialog 里用（宿主无视觉像素，不算样式）。
 */
export function bindNestedShell(dialog: Node, config: DialogFrameConfig): void {
  const frame = dialog.getComponentInChildren(DialogFrame);
  if (!frame) {
    throw new Error(`[${config.name}] 本体 prefab 未内嵌 DialogFrame（#2202：标准弹窗统一内嵌壳）`);
  }
  frame.bindDialogRoot(dialog);
}

/**
 * 接管「本体 prefab 根即整窗」的输入与关闭行为（不再套 DialogFrame / DialogHost 壳）
 *
 * 静态外观（底板 / 关闭键 / Draggable / DialogFocusRaise）全烘在 prefab 里：
 * 本函数只补两条输入通道的独占（mouse 命中即中断、touch 停冒泡）与统一关闭广播
 * （ESC 与 × 同一路径）；聚焦提层由编辑器挂在根节点上的 `DialogFocusRaise` 负责。
 */
export function mountDialogRoot(node: Node, onClose: () => void): void {
  blockClickThrough(node);
  const stopTouchBubble = (event: EventTouch) => {
    event.propagationStopped = true;
  };
  node.on(Node.EventType.TOUCH_START, stopTouchBubble);
  node.on(Node.EventType.TOUCH_MOVE, stopTouchBubble);
  node.on(Node.EventType.TOUCH_END, stopTouchBubble);
  node.on(Node.EventType.TOUCH_CANCEL, stopTouchBubble);
  node.on(DIALOG_CLOSE_EVENT, onClose);
  LayerManager.addDialogToUILayer(node);
}

/** 整窗弹窗的右上角关闭键（`DialogCloseButton.prefab` 的 cc.Button，走统一关闭广播） */
export function bindRootCloseButton(button: Button, dialog: Node): void {
  SoundManager.bindClick(button.node);
  blockClickThrough(button.node);
  button.node.on(Button.EventType.CLICK, () => dialog.emit(DIALOG_CLOSE_EVENT));
}

/** 弹窗骨架入参：name/title/size 必给（#1673 页脚已整体退役；眉题按铁律 2 已删） */
export interface DialogFrameConfig {
  name: string;
  title: string;
  size: { width: number; height: number };
}

export default abstract class BaseDialog {
  /** 弹窗根（openFrame/closeFrame 维护；子类不再自己声明） */
  protected dialog: Node | null = null;
  /** 内容容器（挂在骨架下，子类往里建内容） */
  protected body: Node | null = null;
  /**
   * 关闭时保留整窗节点、下次打开直接复用（默认 false = 老行为：destroy + 重建）
   *
   * 给节点多、每次重建有明显首帧开销的弹窗用（背包 77 格 + 满包物品节点）。
   * 保留时 close() 只隐藏、不跑 reset()：刷新由 reopen 回调负责；场景切换把节点销毁后，
   * openFrame 仍会按老路径重建。
   */
  protected retainDialogOnClose = false;

  /**
   * 打开（重复点即关闭）。返回 true = 本次打开了（少数调用方要据此刷新）。
   *
   * ⚠️ 旧路径：仍把 config.title / config.size 写进壳；新弹窗按五之十 C 走
   * createStaticDialogHost + mountShellBody，标题与尺寸只读 prefab。
   */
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
    this.dialog = GameUiHelper.createDialog(config.name, config.title, Vec2.ZERO.clone(), config.size);
    // 弹窗整体吃掉点击：否则点在卡片之间的空隙会穿透到下层 UI（见 audit-ui-click-through）
    blockClickThrough(this.dialog);
    LayerManager.addDialogToUILayer(this.dialog);
    // × 关闭键与 ESC 关顶窗都先广播 DIALOG_CLOSE_EVENT 再销毁（#1408）：在这里接住它走本类的
    // close()，保证 onClose 钩子（退订/清定时器）不被跳过 —— 直 destroy 会漏掉它们。
    // 监听随节点销毁自动回收，close() 里再 destroy 一次由 isValid 挡住，不会双销毁。
    this.dialog.on(DIALOG_CLOSE_EVENT, () => this.close());
    this.body = containerNode(`${config.name}_body`);
    this.dialog.addChild(this.body);
    build(this.dialog, this.body);
    // #2202：唯一的内嵌壳接管整窗行为；宿主根不画像素，也不再拆第二层壳
    bindNestedShell(this.dialog, config);
    this.onOpen();
    return true;
  }

  /**
   * 静态壳打开（#2293 零豁免）：标题与尺寸只读本体 prefab 内嵌的 DialogFrame override。
   *
   * 与 openFrame 的生命周期完全一致，只是宿主改为 createStaticDialogHost（零像素空壳），
   * 不再把 name/title/size 当参数传进来覆盖节点。子类在 build 回调里实例化本体 prefab 并
   * 调 mountShellBody(node, dialog) 把内嵌壳绑成整窗行为宿主。
   */
  protected openStatic(
    name: string,
    build: (dialog: Node, body: Node) => void,
    reopen?: (dialog: Node, body: Node) => void,
  ): boolean {
    if (this.dialog && isValid(this.dialog)) {
      if (this.dialog.active) {
        this.close();
        return false;
      }
      this.dialog.active = true;
      LayerManager.addDialogToUILayer(this.dialog);
      if (reopen) reopen(this.dialog, this.body!);
      this.onOpen();
      return true;
    }
    this.reset();
    this.dialog = createStaticDialogHost(name);
    blockClickThrough(this.dialog);
    LayerManager.addDialogToUILayer(this.dialog);
    this.dialog.on(DIALOG_CLOSE_EVENT, () => this.close());
    const body = this.dialog.getChildByName("dialog_body");
    if (!body) throw new Error(`[${name}] DialogHost.prefab 缺静态 dialog_body 槽（#2298 fail-fast）`);
    this.body = body;
    build(this.dialog, this.body);
    this.onOpen();
    return true;
  }

  /**
   * 整窗 prefab 打开（本体即弹窗根，无内嵌壳、无空宿主）
   *
   * build 回调实例化本体 prefab 并返回根节点（底板 / 关闭键 / Draggable 均在 prefab 里）；
   * 基类接管整窗输入与 DIALOG_CLOSE_EVENT，生命周期与 openFrame / openStatic 一致。
   */
  protected openStaticRoot(build: () => Node, reopen?: (dialog: Node) => void): boolean {
    if (this.dialog && isValid(this.dialog)) {
      if (this.dialog.active) {
        this.close();
        return false;
      }
      this.dialog.active = true;
      LayerManager.addDialogToUILayer(this.dialog);
      if (reopen) reopen(this.dialog);
      this.onOpen();
      return true;
    }
    this.reset();
    const node = build();
    this.dialog = node;
    this.body = null;
    mountDialogRoot(node, () => this.close());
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

/**
 * #2213：原 `createListEmpty` / `ListEmptyStyle` 已下线 —— 空态文字烘进本体 prefab
 * （`leaderboard_empty` / `party_empty`），运行时只写 string、切 active。
 */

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
