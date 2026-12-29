import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { Layout, Node, ScrollView, isValid } from "cc";
import { AnnouncementApi } from "../../utils/net/Api";
import type { AnnouncementView } from "../../../configs/announcement";
import { buildAnnouncementViews } from "../../../configs/announcement";
import { createStaticDialogHost, mountShellBody } from "../shell/dialog-kit";
import { getText } from "../../../configs/texts";
import AnnouncementReadStore from "../../core/AnnouncementReadStore";
import LayerManager from "../../core/LayerManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import { hideStaticPreview } from "../../utils/node/NodeTree";
import AnnouncementBoardBody from "./AnnouncementBoardBody";
import AnnouncementItem from "./AnnouncementItem";

/** 空宿主的名字：标题 / 尺寸 / 底板全在本体 prefab 的内嵌壳里 */
const DIALOG_NAME = "announcement_board_dialog";

/**
 * 游戏内公告板（左列表 + 右详情）
 *
 * 数据来源是带令牌的 `GET /announcements/mine`（#963）：服务端按**在线角色所在区**返回
 * 「全服 + 本区」两批，客户端不自己判断生效与否、也不自己挑区（那套判据与区推导都在服务端，
 * 见 announcement.repository 的 ACTIVE_SQL 与 RolesService.onlineZoneOf）。
 *
 * 登录页那个提醒弹窗用的是**另一条**接口 `GET /announcements/active`：那时还没有令牌，
 * 服务端只能给全服公告 —— 本板的「本区」公告在登录页是看不到的，这是有意的。
 *
 * 未读标记的口径：拉回来的那批公告各自与**本地已读记录**（AnnouncementReadStore）比对，
 * 只影响展示（亮色标题 + 圆点）。打开公告板即把这一批全部记为已读，但**标记发生在渲染之后**，
 * 所以本次打开仍然看得到哪几条是新的；已读数同时回调给入口（小地图的未读红点）。
 *
 * 拉取失败走 silent（失败不弹全局提示），改为在右栏给一句兜底说明：公告拉不到不该打断游戏。
 *
 * #2223：卡片与正文骨架全在 prefab，本类只做数据 / 显隐 / 事件；条目按数量池化，
 * 换公告只换数据与点击目标，不再逐条销毁重建。
 */
export default class AnnouncementBoardDialog {
  /** 弹窗根（未打开时为 null；被关闭按钮销毁后由 isValid 判定为失效） */
  private dialog: Node | null = null;
  /** 本体 prefab 上的组件（标题 / 正文 / prefab 引用都从它取） */
  private view: AnnouncementBoardBody | null = null;
  /** 左栏条目列表的内容容器 */
  private listContent: Node | null = null;
  /** 右栏：正文滚动区与内容容器（换正文后强制排版 + 滚回顶部） */
  private bodyScroll: Node | null = null;
  private bodyContent: Node | null = null;
  /** 条目池：只增不减，切公告只换数据与显隐 */
  private items: AnnouncementItem[] = [];
  /** 本次拉到的公告（渲染数据） */
  private views: AnnouncementView[] = [];
  /** 未读条数变化的回调（入口小红点由持有方画，本类不关心红点长什么样） */
  private onUnreadChange: ((unread: number) => void) | null;

  constructor(onUnreadChange?: (unread: number) => void) {
    this.onUnreadChange = onUnreadChange ?? null;
  }

  /** 打开 / 再点一次关闭 */
  open() {
    if (this.isOpen()) {
      this.close();
      return;
    }
    // 场景切换时弹窗会被连带销毁，这里清理失效引用（否则会一直以为它还开着）
    if (this.dialog && !isValid(this.dialog)) this.reset();
    const host = createStaticDialogHost(DIALOG_NAME);
    blockClickThrough(host);
    LayerManager.addDialogToUILayer(host);
    this.dialog = host;
    this.mountPrefab(host);
    // 拉取完成前先给一句兜底说明，免得右侧一片空
    this.view?.setDetail("", getText("label_announcement_empty"));
    this.view?.setBody("");
    void this.load();
  }

  /**
   * 挂本体 prefab：缺注入 / 缺件直接抛错，不留手拼兜底
   *
   * 公告板不是 `BaseDialog`（自己建空宿主），所以挂载点在这里手写：
   * 本体 prefab 直接挂到空宿主上，引用从 `AnnouncementBoardBody` 取。
   */
  private mountPrefab(host: Node): void {
    const prefab = AnnouncementBoardBody.getPrefab();
    if (!prefab) throw new Error("[announcement-board] AnnouncementBoardDialog.prefab 未注入（Game.announcementBoardDialogPrefab）");
    const node = mountPrefab(prefab);
    const view = node.getComponent(AnnouncementBoardBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[announcement-board] AnnouncementBoardBody @property 引用不全（itemPrefab / bodyLabelNode 等）");
    }
    this.view = view;
    this.listContent = view.listContent;
    this.bodyScroll = view.bodyScroll;
    this.bodyContent = view.bodyContent;
    host.addChild(node);
    blockClickThrough(node);
    // 列表里的嵌套样例只在编辑器可见，运行时由条目池顶替
    hideStaticPreview(this.listContent);
    // 内嵌壳只把开关 / 拖拽 / 置顶接到宿主，不写标题与尺寸（那两样在 prefab 里）
    mountShellBody(node, host);
  }

  /** 关闭并销毁（入口的红点状态不受影响：那一批已经被记为已读了） */
  close() {
    if (this.dialog && isValid(this.dialog)) this.dialog.destroy();
    this.reset();
  }

  /** 清掉所有与弹窗绑定的引用（弹窗销毁/关闭后旧节点全部失效） */
  private reset() {
    this.dialog = null;
    this.view = null;
    this.listContent = null;
    this.bodyScroll = null;
    this.bodyContent = null;
    this.items = [];
    this.views = [];
  }

  private isOpen(): boolean {
    return Boolean(this.dialog && isValid(this.dialog) && this.dialog.active);
  }

  /** 拉取生效中公告并渲染（失败在右栏给说明，红点保持原状） */
  private async load() {
    try {
      const list = await AnnouncementApi.mine({ silent: true });
      // 拉取期间可能已经关掉弹窗或切了场景：此时不再碰节点
      if (!this.isOpen() || !this.view || !this.listContent) return;
      this.render(buildAnnouncementViews(list, AnnouncementReadStore.getReadIds()));
    } catch {
      if (!this.isOpen() || !this.view) return;
      this.hideItems();
      this.view.setDetail("", getText("label_announcement_load_failed"));
      this.view.setBody("");
    }
  }

  /** 渲染列表与详情（按「重要在前」的顺序填条目池，选中第一条） */
  private render(views: AnnouncementView[]) {
    const view = this.view;
    const prefab = view?.itemPrefab;
    if (!view || !prefab || !this.listContent) return;
    this.views = views;
    this.ensureItemPool(views.length, prefab);
    this.items.forEach((item, index) => {
      if (!isValid(item.node)) return;
      const data = views[index];
      if (!data) {
        item.node.active = false;
        return;
      }
      item.node.active = true;
      item.apply(
        { title: data.title, meta: this.itemMeta(data), unread: data.unread, selected: false },
        () => this.select(data.id),
      );
    });
    if (views.length === 0) {
      view.setDetail("", getText("label_announcement_empty"));
      view.setBody("");
    } else {
      this.select(views[0].id);
    }
    this.markAllRead(views);
  }

  /** 按需补足条目池：新的 instantiate，已有的只复用；不销毁任何旧条目 */
  private ensureItemPool(count: number, prefab: AnnouncementBoardBody["itemPrefab"]): void {
    if (!this.listContent || !prefab) return;
    while (this.items.length < count) {
      const node = mountPrefab(prefab);
      const item = node.getComponent(AnnouncementItem);
      if (!item || !item.isComplete()) {
        node.destroy();
        throw new Error("[announcement-board] AnnouncementItem @property 引用不全（两态底板 / 两档标题 / 元信息 / 圆点）");
      }
      item.node.active = false;
      this.listContent.addChild(node);
      this.items.push(item);
    }
  }

  /** 全部隐藏（拉取失败时用；不销毁条目，下次拉取可直接复用） */
  private hideItems(): void {
    this.items.forEach((item) => {
      if (isValid(item.node)) item.node.active = false;
    });
  }

  /**
   * 打开公告板即把这一批生效中的公告全部记为已读
   *
   * 整批而不是逐条：列表上一次性就能看到全部标题，做成「点开哪条才算哪条已读」只会让未读红点
   * 永远留着（玩家扫一眼标题就知道和自己有没有关系）。调用点固定在**渲染之后**，
   * 本次打开仍然能看到哪几条是新的。
   */
  private markAllRead(views: readonly AnnouncementView[]) {
    const ids: string[] = [];
    views.forEach((view) => ids.push(view.id));
    AnnouncementReadStore.markRead(ids, ids);
    this.onUnreadChange?.(0);
  }

  /** 切换选中：只切条目 prefab 的两态底板 active 与右栏内容，列表不重建 */
  private select(id: string) {
    const view = this.views.filter((item) => item.id === id)[0];
    if (!view) return;
    this.items.forEach((item, index) => {
      const current = this.views[index];
      item.setSelected(!!current && current.id === id);
    });
    this.view?.setDetail(view.title, this.itemMeta(view));
    this.view?.setBody(view.content);
    // 换了一条公告就把正文滚回顶部；先强制排版再滚 —— 新正文的高度要等排版后才算出来
    this.bodyContent?.getComponent(Layout)?.updateLayout(true);
    this.bodyScroll?.getComponent(ScrollView)?.scrollToTop(0);
  }

  /** 条目的第二行：级别 · 时间窗（两段文案各自的模板都在 configs/texts） */
  private itemMeta(view: AnnouncementView): string {
    return getText("label_announcement_item_meta", { level: getText(view.levelTextKey), window: view.timeText });
  }
}
