import { EventTouch, Node, Size, UITransform, Vec2, instantiate } from "cc";
import { T } from "../../../configs/layout/tokens";

import GameUiHelper from "../../helpers/GameUiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import { designResolution } from "../../utils/layout/ScreenLayout";
import ConfirmDialogBody from "./ConfirmDialogBody";

/** 确认框的文案与回调（文案由使用方从 configs/texts 取，见 BagDialog 的拖出销毁） */
export interface ConfirmDialogOptions {
  /** 标题（面板上部） */
  title: string;
  /** 正文（说明这次操作的对象与后果，可换行） */
  message: string;
  /** 「确定」按钮文案 */
  confirmText: string;
  /** 「取消」按钮文案 */
  cancelText: string;
  /** 点「确定」（确认框已先关闭，这里直接执行不可恢复的操作） */
  onConfirm: () => void;
  /** 点「取消」（确认框已先关闭，数据保持原样） */
  onCancel: () => void;
}

/**
 * 通用确认框（自身即全屏模态节点，由使用方挂到 UI 层顶层）
 *
 * 用途：给「不可恢复的操作」一个明确的二选一 —— 确定执行 / 取消放弃。
 * 与「再点一次确认」（回收、丢弃模式、删角色）的分工：那套适合**按钮/格子本身还能再点一次**的场景，
 * 不新增节点；而「拖到背包弹窗外面松手」是一次性动作、没有可以再点的对象，只能靠确认框。
 *
 * 为什么必须自己接管输入（两层都要）：
 * · 触摸通道：面板/遮罩自身注册 TOUCH_* 并在回调里停冒泡，按下遮罩即独占本次触摸 ——
 *   否则一次按下会穿过遮罩落到下面的背包格子（格子注册了 TOUCH_START，会开始拖物品）；
 * · 鼠标通道：blockClickThrough 命中即中断，下层 UI（背包按钮）与世界（点地面走路）都收不到这次点击。
 * 全屏尺寸 = 设计分辨率（见 ScreenLayout.designResolution）：本作只有一个分辨率，遮罩正好盖满屏幕。
 *
 * 点遮罩空白处**不做任何事**：销毁类操作必须明确选择，别让「随手点一下」被当成取消/确定。
 *
 * ## prefab 化（#1578）
 * 界面本体是 `ui/prefabs/dialogs/ConfirmDialog.prefab`（遮罩 / 底板 / 眉题 / 标题 / 金线 /
 * 关闭键 / 正文 / 双按钮），由场景的 `confirmDialogPrefab` 字段静态注入
 * （游戏内由 `Game.start` 注入，选角页由 `RoleSelector.start` 注入）。
 * 本类只剩「全屏节点 + 输入归属 + 回调」，几何与配色全在 prefab（编辑器里可改）。
 * 未注入或 @property 引用不全时直接抛错（fail fast，#1857 批 2）—— 宁可暴露绑定缺失，也不画第二套确认框。
 */
/** 弹窗布局（#1893 自 configs/layout/dialogs/system.ts 迁入），单组件独享就地内联 */
const layout = {
  name: "confirm_dialog",
  /** 遮罩颜色（黑色半透明，盖住整个屏幕并挡住下层点击；与死亡遮罩同色） */
  maskColor: T.surface.scrim,
  /** 居中面板：尺寸（矢量底板 + 四角铆钉，见 createDialogPanel） */
  panel: { name: "confirm_panel", size: new Size(420, 210) },
  /** 标题（稿 20-overlay .panel-title：亮字居中 + 44×1 金下划线；字号随 2026-11-18 拍板统一 12 号） */
  title: { name: "confirm_title", position: new Vec2(0, 72), size: new Size(360, 26), fontSize: T.fontSize.f12, color: T.text[1] },
  titleUnderline: { position: new Vec2(0, 47), size: new Size(44, 1) },
  /** 右上角关闭按钮（稿 .panel-close：30×30，右缘 12 / 顶缘 10；点它 = 取消） */
  closeButton: { name: "confirm_close_button", position: new Vec2(183, 80), size: new Size(30, 30), fontSize: T.fontSize.f18 },
  /** 正文：宽度固定、高度按内容自适应（稿 .body p：f14 居中、行高 26 ≈ 1.9） */
  message: { name: "confirm_message", position: new Vec2(0, 6), width: 336, fontSize: T.fontSize.f14, lineHeight: 26, color: T.text[2] },
  /** 双按钮（稿 .acts：各宽 110 高 40、间隙 14、整体距底缘约 21；确定 = 危险朱红，取消 = ghost） */
  confirmButton: { name: "confirm_ok_button", position: new Vec2(-62, -64), size: new Size(110, 40), fontSize: T.fontSize.f14 },
  cancelButton: { name: "confirm_cancel_button", position: new Vec2(62, -64), size: new Size(110, 40), fontSize: T.fontSize.f14 },
};


export default class ConfirmDialog extends Node {
  /** 点「确定」的回调（构造时注入，见 ConfirmDialogOptions） */
  private handleConfirm: () => void;
  /** 点「取消」的回调 */
  private handleCancel: () => void;

  constructor(options: ConfirmDialogOptions) {
    // 几何与配色见本文件内联 layout（组件里不写坐标与尺寸）
    super(layout.name);
    this.handleConfirm = options.onConfirm;
    this.handleCancel = options.onCancel;
    // 全屏尺寸 = 设计分辨率：遮罩覆盖整个屏幕，兼作下层点击的拦截层
    const screenSize = designResolution;
    this.addComponent(UITransform).setContentSize(screenSize.width, screenSize.height);
    if (!this.mountPrefab(options)) throw new Error("[confirm] ConfirmDialog.prefab not injected: Game.scene confirmDialogPrefab unbound (#1857 fail fast)");
    this.setupInputOwnership();
  }

  /**
   * prefab 路径：实例化本体、写文案、绑三枚键
   *
   * @returns true = 走成了；false = 未注入 / 引用不全（调用方退回旧工厂）
   */
  private mountPrefab(options: ConfirmDialogOptions): boolean {
    const prefab = ConfirmDialogBody.getPrefab();
    if (!prefab) {
      console.warn("[confirm-dialog] ConfirmDialog.prefab 未注入：请确认场景的 confirmDialogPrefab 字段已绑定，本次按旧工厂绘制");
      return false;
    }
    const root = instantiate(prefab);
    const view = root.getComponent(ConfirmDialogBody);
    if (!view || !view.isComplete()) {
      console.warn("[confirm-dialog] ConfirmDialog.prefab 引用不全：请检查 ConfirmDialogBody 的 @property，本次按旧工厂绘制");
      root.destroy();
      return false;
    }
    root.name = `${layout.name}_body`;
    this.addChild(root);
    view.setTexts({
      title: options.title,
      message: options.message,
      confirm: options.confirmText,
      cancel: options.cancelText,
    });
    // 关闭键与「取消」同义：点哪个都不动数据
    view.closeButton!.onTap(() => this.finish(this.handleCancel), this);
    view.confirmButton!.onTap(() => this.finish(this.handleConfirm), this);
    view.cancelButton!.onTap(() => this.finish(this.handleCancel), this);
    return true;
  }

  private finish(handler: () => void) {
    this.destroy();
    handler();
  }

  /** 遮罩接管输入：触摸通道独占本次触摸 + 鼠标通道命中即中断（见类注释） */
  private setupInputOwnership() {
    blockClickThrough(this);
    // 同屏多弹窗时点哪个哪个浮到其它弹窗之上（确认框是全屏模态，本来就在最上，这里与其它弹窗同一套口径）
    GameUiHelper.bindDialogRaiseOnPress(this);
    this.on(Node.EventType.TOUCH_START, this.stopTouchBubble, this);
    this.on(Node.EventType.TOUCH_MOVE, this.stopTouchBubble, this);
    this.on(Node.EventType.TOUCH_END, this.stopTouchBubble, this);
    this.on(Node.EventType.TOUCH_CANCEL, this.stopTouchBubble, this);
  }

  /** 停住这次触摸的冒泡（不再传给下层的背包格子与弹窗拖动） */
  private stopTouchBubble(event: EventTouch) {
    event.propagationStopped = true;
  }
}
