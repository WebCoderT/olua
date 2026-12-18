import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { EventTouch, Node, isValid } from "cc";
import { ZoneApi } from "../../utils/net/Api";
import type { Zone } from "../../utils/net/ApiModels";
import { describeError } from "../../utils/net/ApiError";
import { getText } from "../../../configs/texts";
import GameUiHelper from "../../helpers/GameUiHelper";
import ZoneStore from "../../core/ZoneStore";
import { blockClickThrough } from "../../utils/input/UiHit";
import { hideStaticPreview } from "../../utils/node/NodeTree";
import ZoneSelectBody, { type ZoneRowView } from "./ZoneSelectBody";

/**
 * 选服弹窗（全屏模态，#962 / #1009）
 *
 * ## 在哪打开、什么时候
 * **只在登录页**，点顶部那颗「区服：X（点击切换）」才开 —— 不自动弹（登录页一进来就弹窗
 * 会挡住账号输入，也会变成肌肉记忆）。单区服连入口都不给点：点了也是它。
 *
 * ## 为什么数据源是公共的 `GET /zones` 而不是 `/zones/mine`
 * 登录前**没有令牌**，`mine` 会 401。所以这里只能拿公共活区列表：区名 / 状态 / 推荐，
 * 没有「我在这区有几个角色」（那要鉴权）。角色数也不是选区的依据 —— 进哪个区由玩家自己定，
 * 进去以后再拉角色列表（见 Login.loadZones 与 Login.submit）。
 *
 * ## 选了之后不落服务端
 * 登录前没有令牌，**只写本机记录**（ZoneStore）。真正 `POST /zones/select` 在登录成功之后
 * （Login.submit → applyZone）：那时才有身份，服务端也才是权威。
 *
 * ## 进不去的区照样列出来
 * 维护中 / 已关闭的区**置灰但仍占一行**，点了给一句提示（不是静默无反应）。让它们从列表里
 * 消失，玩家会以为「我的区被删了」—— 这正是最该说清楚的时候。
 *
 * ## prefab 是唯一实现（#1865，与 MapTeleportDialog #1788 同口径）
 * 界面本体来自 `ui/prefabs/dialogs/ZoneSelectDialog.prefab`（Login 场景注入）：遮罩 / 面板 /
 * 标题说明 / 滚动列表 / 取消键 / 行与角标两份模板。这里只剩「拉数据 → 按 zones 填行」。
 * 没有「代码手拼」的降级路径了 —— prefab 未注入或引用不全时只提示并放弃打开，
 * 不再悄悄换一套画法（两条实现改 prefab 时不会跟着变）。
 */
export default class ZoneSelectDialog {
  /** 弹窗根（未打开时为 null） */
  private dialog: Node | null = null;
  /** 选好之后的回调（ZoneStore 已更新） */
  private onPicked: ((zone: Zone) => void) | null = null;

  /**
   * 打开
   *
   * @param host 挂载点。登录场景没有 UI 图层容器（从不调 LayerManager.initLayer），
   *   所以挂它自己的节点上 —— 与 AnnouncementNoticeDialog 同一个原因。
   * @param currentZoneId 当前选中的区（登录页已选好的那个）：它那行高亮并标「上次在」
   * @param onPicked 选好之后的回调（调用方刷新顶部区名）
   */
  async open(host: Node, currentZoneId: number | null, onPicked: (zone: Zone) => void): Promise<void> {
    // 已经开着就不重开（连点顶部那颗「区服」不该叠出两个弹窗）
    if (this.dialog && isValid(this.dialog)) return;
    let zones: Zone[];
    try {
      // 不走 silent：拉不到要让玩家知道（网络层统一飘字），静默会让人以为点坏了
      zones = await ZoneApi.list();
    } catch (error) {
      console.warn(`[ZoneSelect] 区服列表拉取失败：${describeError(error)}`);
      return;
    }
    // 拉取期间可能已经切走场景（登录成功进了选角），此时不再建节点
    if (!isValid(host)) return;
    this.onPicked = onPicked;
    this.dialog = this.create(zones, currentZoneId);
    if (this.dialog) host.addChild(this.dialog);
  }

  /** 关闭并销毁 */
  close() {
    if (this.dialog && isValid(this.dialog)) this.dialog.destroy();
    this.dialog = null;
    this.onPicked = null;
  }

  /**
   * 建弹窗：prefab 唯一路径
   *
   * @returns prefab 未注入 / 引用不全时 `null`（open 不挂载，只靠告警暴露场景配置错误）
   */
  private create(zones: Zone[], currentZoneId: number | null): Node | null {
    const prefab = ZoneSelectBody.getPrefab();
    if (!prefab) {
      console.warn("ZoneSelectDialog: zoneSelectDialogPrefab 未注入（Login.zoneSelectDialogPrefab），放弃打开（#1865）");
      return null;
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(ZoneSelectBody);
    if (!view || !view.isComplete() || !view.content) {
      console.warn("ZoneSelectDialog: prefab @property 引用不全，放弃打开（#1865）");
      node.destroy();
      return null;
    }
    view.setTexts(getText("zone_select_title"), getText("zone_select_hint"));
    if (view.closeButton) {
      view.closeButton.setText(getText("zone_select_cancel"));
      view.closeButton.onTap(() => this.close(), this);
    }
    hideStaticPreview(view.content);
    this.fillRows(zones, currentZoneId, view.content, (zone) => view.createRow(zone.id));
    this.setupInputOwnership(node);
    return node;
  }

  /**
   * 按 zones 把行填进内容容器
   *
   * @param content 纵向 Layout 的内容容器
   * @param makeRow 行的生产方（prefab 模板克隆）；状态由这里统一算好再传进去
   */
  private fillRows(
    zones: Zone[],
    currentZoneId: number | null,
    content: Node,
    makeRow: (zone: Zone, playable: boolean, current: boolean) => ZoneRowView | null,
  ): void {
    zones.forEach((zone) => {
      const current = zone.id === currentZoneId;
      const playable = zone.status === "open";
      const row = makeRow(zone, playable, current);
      if (!row) return;
      row.setName(zone.name, !playable);
      row.setMeta(this.metaText(zone));
      row.paint(playable, current);
      // 角标从右往左摆：先「上次在」再「推荐」（两个都有的区，「上次在」贴右）
      if (current) row.addTag(getText("zone_tag_current"));
      if (zone.recommended) row.addTag(getText("zone_tag_recommended"));
      row.onTap(() => this.pick(zone));
      content.addChild(row.node);
    });
  }

  /** 中间那列的文案：只写状态（登录前拿不到角色数） */
  private metaText(zone: Zone): string {
    if (zone.status === "open") return getText("zone_status_open");
    return getText(zone.status === "closed" ? "zone_status_closed" : "zone_status_maintenance");
  }

  /**
   * 选一个区
   *
   * 进不去的区先挡下来（本地判断，不浪费一次往返）；能进就**只写本机记录**并回调刷新区名。
   * 真正落到服务端是登录成功之后（Login.submit → applyZone 的 `POST /zones/select`）——
   * 登录前没有令牌，这里也不该假装切成功了。
   */
  private pick(zone: Zone): void {
    if (zone.status !== "open") {
      GameUiHelper.createTip(zone.status === "closed" ? "zone_closed_tip" : "zone_unavailable_tip");
      return;
    }
    ZoneStore.set(zone.id, zone.name);
    const onPicked = this.onPicked;
    this.close();
    GameUiHelper.createTip("zone_picked_tip", { zone: zone.name });
    onPicked?.(zone);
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
