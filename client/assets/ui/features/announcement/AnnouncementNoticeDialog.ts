import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { EventTouch, isValid, Node } from "cc";
import { AnnouncementApi } from "../../utils/net/Api";
import type { AnnouncementView } from "../../../configs/announcement";
import { buildAnnouncementViews, pickNoticeAnnouncements } from "../../../configs/announcement";
import { getText } from "../../../configs/texts";
import { blockClickThrough } from "../../utils/input/UiHit";
import { hideStaticPreview } from "../../utils/node/NodeTree";
import AnnouncementNoticeBody from "./AnnouncementNoticeBody";

/** 弹窗根名（prefab 根是类名，这里保持历史节点名给排查用） */
const DIALOG_NAME = "announcement_notice_dialog";

/**
 * 登录页公告提醒（全屏模态）
 *
 * 只在「有生效中的重要公告」时才建节点挂上去；一条都没有（或拉取失败）**静默返回** ——
 * 登录页不该因为公告系统出问题多一个空弹窗，何况此时还没登录、也无从告知玩家（拉取走 silent）。
 *
 * 与游戏内公告板（AnnouncementBoardDialog）有意不同的两点：
 * 1. **不按已读过滤**：停机维护这类公告，玩家每次进游戏前都该看到 —— 判据就是「有没有重要公告」；
 * 2. 挂载点由调用方给：登录场景从不调 LayerManager.initLayer，那个 UI 图层容器根本不在场景树里
 *    （见 GameUiHelper.mountFloatingTip 的说明），挂上去既不渲染也不响应。所以弹窗挂在
 *    登录场景自己的节点上，输入独占也只用「遮罩 TOUCH_* 停冒泡 + 鼠标通道登记」这一套，
 *    不依赖弹窗层级的置顶（登录场景里本来就只有它一个弹窗）。
 *
 * ## prefab 化（#1578 → #2213）
 * 界面本体是 `ui/features/announcement/AnnouncementNoticeDialog.prefab`（遮罩 / 底板 / 眉题 / 标题 /
 * 滚动列表 / 条目模板 / 「知道了」），由 `Login.announcementNoticePrefab` 注入
 * （这个弹窗只挂在登录场景，`Game` 不在场）。滚动区（Mask + ScrollView + Layout 间距）与
 * 静态示例条目都烘在 prefab 里；本类只拉数据、克隆模板写动态文案、绑事件。
 * 缺 prefab / 缺件直接抛错，不再保留手拼兜底。
 */
export default class AnnouncementNoticeDialog {
  /** 弹窗根（未打开时为 null） */
  private dialog: Node | null = null;

  /** 打开：拉取公告 → 只有存在重要公告才挂到 host 上 */
  async open(host: Node): Promise<void> {
    if (this.dialog && isValid(this.dialog)) return;
    let views: AnnouncementView[];
    try {
      const list = await AnnouncementApi.active({ silent: true });
      // 已读记录这里刻意不参与（见类注释第 1 条）：读到的 id 传空数组
      views = pickNoticeAnnouncements(buildAnnouncementViews(list, []));
    } catch {
      return;
    }
    if (views.length === 0) return;
    // 拉取期间可能已经切走场景（登录成功 → Loading → 选角），此时不再建节点
    if (!isValid(host)) return;
    this.dialog = this.create(views);
    host.addChild(this.dialog);
  }

  /** 关闭并销毁 */
  close() {
    if (this.dialog && isValid(this.dialog)) this.dialog.destroy();
    this.dialog = null;
  }

  /** 组装弹窗：prefab 缺件即抛错，运行时只填动态数据 / 切 active / 绑事件 */
  private create(views: AnnouncementView[]): Node {
    const prefab = AnnouncementNoticeBody.getPrefab();
    if (!prefab) throw new Error("[announcement-notice] AnnouncementNoticeDialog.prefab 未注入（Login.announcementNoticePrefab）");
    const root = mountPrefab(prefab);
    const view = root.getComponent(AnnouncementNoticeBody);
    if (!view || !view.isComplete()) {
      root.destroy();
      throw new Error("[announcement-notice] AnnouncementNoticeBody @property 引用不全（list / listContent 等）");
    }
    root.name = DIALOG_NAME;
    this.buildList(views, view);
    view.confirmButton!.onTap(() => this.close(), this);
    this.setupInputOwnership(root);
    return root;
  }

  /** 列表：滚动区与条目间距全在 prefab，这里只隐藏静态样例并按模板克隆条目写三段文案 */
  private buildList(views: AnnouncementView[], view: AnnouncementNoticeBody) {
    const content = view.listContent!;
    hideStaticPreview(content);
    views.forEach((announcement, index) => {
      const item = view.cloneItem(`${DIALOG_NAME}_item_${index}`);
      if (!item) return;
      view.setItemTexts(item, { title: announcement.title, meta: this.itemMeta(announcement), body: announcement.content });
      content.addChild(item);
    });
  }

  /** 第二行：级别 · 时间窗（两段文案各自的模板都在 configs/texts） */
  private itemMeta(view: AnnouncementView): string {
    return getText("label_announcement_item_meta", { level: getText(view.levelTextKey), window: view.timeText });
  }

  /**
   * 输入独占：触摸通道让遮罩/面板独占本次触摸，鼠标通道命中即中断
   *
   * 触摸通道必须自己接管：登录页背后是可输入的账号/密码框，按下若穿透过去会弹出软键盘；
   * 鼠标通道交给 blockClickThrough（它登记的是 MOUSE_UP 的中断 + 把抬起交还世界侧）。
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
