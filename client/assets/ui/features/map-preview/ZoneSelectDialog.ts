import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { EventTouch, Node, isValid } from "cc";
import type { Zone } from "../../utils/net/ApiModels";
import { getText } from "../../../configs/texts";
import { blockClickThrough } from "../../utils/input/UiHit";
import ZoneSelectBody from "./ZoneSelectBody";

/**
 * 选服弹窗（全屏模态，#962 / #1009）
 *
 * **只在登录页**，点顶部那颗「区服：X（点击切换）」才开 —— 不自动弹。
 *
 * ## 编辑器精简后（暂时放置区服列表）
 * prefab 只剩标题 / 说明 / 取消按钮，滚动列表、行与角标模板已移除；
 * 因此本类不再拉 `GET /zones`、不填行，只挂标题说明并接取消键。
 * 待区服列表重新启用时，恢复 `ZoneSelectBody` 的模板绑定与本类的 `fillRows` 逻辑即可。
 */
export default class ZoneSelectDialog {
  /** 弹窗根（未打开时为 null） */
  private dialog: Node | null = null;

  /** 打开（签名保留给 Login 入口；区服列表暂不展示） */
  async open(host: Node, _currentZoneId: number | null, _onPicked: (zone: Zone) => void): Promise<void> {
    if (this.dialog && isValid(this.dialog)) return;
    if (!isValid(host)) return;
    this.dialog = this.create();
    if (this.dialog) host.addChild(this.dialog);
  }

  /** 关闭并销毁 */
  close() {
    if (this.dialog && isValid(this.dialog)) this.dialog.destroy();
    this.dialog = null;
  }

  /** 建弹窗：prefab 唯一路径 */
  private create(): Node | null {
    const prefab = ZoneSelectBody.getPrefab();
    if (!prefab) {
      console.warn("ZoneSelectDialog: zoneSelectDialogPrefab 未注入（Login.zoneSelectDialogPrefab），放弃打开（#1865）");
      return null;
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(ZoneSelectBody);
    if (!view || !view.isComplete()) {
      console.warn("ZoneSelectDialog: prefab @property 引用不全，放弃打开（#1865）");
      node.destroy();
      return null;
    }
    view.setTexts(getText("zone_select_title"), getText("zone_select_hint"));
    if (view.closeButton) {
      view.closeButton.setText(getText("zone_select_cancel"));
      view.closeButton.onTap(() => this.close(), this);
    }
    this.setupInputOwnership(node);
    return node;
  }

  /**
   * 输入独占：触摸通道让遮罩/面板独占本次触摸，鼠标通道命中即中断
   *
   * 登录页背后是可点的账号输入框与按钮，按下若穿透过去会顺手聚焦某个输入框；
   * 鼠标通道交给 blockClickThrough（它登记的是 MOUSE_UP 的中断）。
   */
  private setupInputOwnership(dialog: Node) {
    blockClickThrough(dialog);
    dialog.on(Node.EventType.TOUCH_START, this.stopTouchBubble, this);
    dialog.on(Node.EventType.TOUCH_MOVE, this.stopTouchBubble, this);
    dialog.on(Node.EventType.TOUCH_END, this.stopTouchBubble, this);
    dialog.on(Node.EventType.TOUCH_CANCEL, this.stopTouchBubble, this);
  }

  /** 停住这次触摸的冒泡（不再传给下层的输入框与按钮） */
  private stopTouchBubble(event: EventTouch) {
    event.propagationStopped = true;
  }
}
