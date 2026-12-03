import {EventTouch, isValid, Node} from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import { SocialApi } from "../../utils/net/Api";
import { blockClickThrough } from "../../utils/input/UiHit";
import ReportDialogBody from "./ReportDialogBody";

/** 打开举报框的入参 */
export interface ReportDialogOptions {
  /** 被举报的角色 id（举报只认 id：入口都在「附近」列表里，那里本来就有） */
  targetRoleId: string;
  /** 被举报的角色名（只用于标题） */
  targetName: string;
  /** 提交成功后的回调（面板自己先关掉再回调） */
  onSubmitted?: () => void;
}

/**
 * 举报弹窗（#398）
 *
 * ## 为什么是弹窗而不是面板里选
 * 举报是一次性的低频操作：选类别 → 可留空说明 → 提交。做成常驻面板等于给它一个不该有的分量，
 * 而它本质上是一个「确认框 + 一个下拉」。
 *
 * ## 只提交、不判断
 * 这里不判「这个人该不该被举报」，也不看对方是否已被处理 —— 提交之后就是管理端人工的事。
 * 唯一的本地校验是「类别必选」（默认已经选好第一项，玩家不用先点再交）。
 *
 * ## 输入独占
 * 与确认框同一套：全屏遮罩 + 触摸通道停冒泡 + 鼠标通道命中即中断，
 * 否则在输入框里打字会穿透到下层（点地面走路 / 点到背包格子）。
 *
 * ## prefab（#1586 批 2c）与「门面」
 * 界面本体来自 `ui/prefabs/dialogs/ReportDialog.prefab`（Game 场景注入）。prefab 实例化出来的
 * 是 `Node`、内容挂在 `ReportDialogBody` 组件上，**类继承拿不到那个实例** —— 所以这个类不再是
 * `extends Node`，而是**门面**：持有 `node`（整块弹窗根），交互组件 `ReportDialogBody` 挂在它上面，
 * 对外只保留 `static open` 与 `close`（`SocialDialog` 的调用点零改动）。
 *
 * 交互状态（选中类别 / 输入框）在 Body 里；门面只负责「发请求 + 关自己 + 回调」。
 * prefab 未注入或引用不全时直接抛错（fail fast，#1857 批 2），提交仍走同一份 `submit`。
 */
export default class ReportDialog {
  /** 整块弹窗的根节点（prefab 实例或代码手拼） */
  public readonly node: Node;

  private readonly targetRoleId: string;
  private readonly onSubmitted?: () => void;

  constructor(options: ReportDialogOptions) {
    this.targetRoleId = options.targetRoleId;
    this.onSubmitted = options.onSubmitted;

    const mounted = ReportDialogBody.mount(options.targetName, {
      onSubmit: (category, reason) => void this.submit(category, reason),
      onCancel: () => this.close(),
    });
    if (mounted) {
      this.node = mounted.node;
    } else {
      throw new Error("[report] ReportDialog.prefab not injected: Game.scene reportDialogPrefab unbound (#1857 fail fast)");
    }
    // 与确认框同一套输入独占：触摸停冒泡 + 鼠标命中即中断 + 按下时浮到最上层
    // （Body.onLoad 已登记过一次鼠标通道，这里幂等；冒泡必须在这里停，组件里不做）
    blockClickThrough(this.node);
    GameUiHelper.bindDialogRaiseOnPress(this.node);
    this.node.on(Node.EventType.TOUCH_START, this.stopTouchBubble, this);
    this.node.on(Node.EventType.TOUCH_MOVE, this.stopTouchBubble, this);
    this.node.on(Node.EventType.TOUCH_END, this.stopTouchBubble, this);
    this.node.on(Node.EventType.TOUCH_CANCEL, this.stopTouchBubble, this);
  }

  /** 打开举报框（挂到 UI 层顶层；与确认框同一个入口） */
  static open(options: ReportDialogOptions): void {
    LayerManager.addDialogToUILayer(new ReportDialog(options).node);
  }

  /** 关闭并销毁 */
  close(): void {
    if (isValid(this.node)) this.node.destroy();
  }

  /** 提交举报（先关自己再回调，失败保持打开可重试） */
  private async submit(category: string, reason: string): Promise<void> {
    try {
      await SocialApi.report({ roleId: this.targetRoleId, category, reason });
      this.close();
      this.onSubmitted?.();
    } catch {
      /* 失败保持打开：类别与说明没丢，可以直接再点一次 */
    }
  }

  private stopTouchBubble(event: EventTouch) {
    event.propagationStopped = true;
  }
}
