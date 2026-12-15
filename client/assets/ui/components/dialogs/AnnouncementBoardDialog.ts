import { Button, Graphics, Label, Layout, Node, ScrollView, Size, Vec2, instantiate, isValid } from "cc";
import { AnnouncementApi } from "../../utils/net/Api";
import type { AnnouncementView } from "../../../configs/announcement";
import { buildAnnouncementViews } from "../../../configs/announcement";
import { bindNestedShell } from "./dialog-kit";
import { getText } from "../../../configs/texts";
import AnnouncementReadStore from "../../core/AnnouncementReadStore";
import LayerManager from "../../core/LayerManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import SoundManager from "../../core/SoundManager";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import { T } from "../../../configs/tokens";
import { clearChildren } from "../../utils/node/NodeTree";
import AnnouncementBoardBody from "./AnnouncementBoardBody";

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
 */
/** 弹窗布局（#1893 自 configs/layout/dialogs/system.ts 迁入），单组件独享就地内联 */
const layout = {
  name: "announcement_board_dialog",
  title: "公告板",
  size: new Size(600, 480),
  /**
   * 左右两栏（稿 10-announcement 的 `.board-body`）：左 200 列表 + 右 344 详情。
   * 两栏同高 383、中心 y −7（正文区 598×397 的中心 −14 再让出 7）。
   * 左列中心 −179、右列中心 107。
   */
  /** 左：公告条目滚动列表（行高固定，正文在右栏） */
  list: {
    name: "announcement_list",
    position: new Vec2(-179, -7),
    size: new Size(200, 383),
    /** 条目：稿 `.bi` 196×60（标题 22 + 来源行 19 + 上下留白） */
    itemSize: new Size(196, 60),
    /** 条目间距（条目内部的两行文字几何见下面两项） */
    itemGap: T.spacing.sp3,
    itemTitleFontSize: T.fontSize.f13,
    itemMetaFontSize: T.fontSize.f10,
    /** 条目的标题（两行，可换行）与来源行（左对齐） */
    itemTitle: { position: new Vec2(0, 11), size: new Size(174, 22), lineHeight: 18 },
    itemMeta: { position: new Vec2(0, -11), size: new Size(174, 19) },
    /** 未读条目用亮色标题 + 左上圆点，已读压暗（一眼看出哪几条是新的） */
    unreadTitleColor: T.gold[4],
    readTitleColor: T.text[4],
    itemMetaColor: T.text[4],
    /** 条目底（稿 `.bi`：深底 + 一圈弱线 + 圆角；选中时再叠一层金底） */
    itemFill: T.surface.sunken,
    itemBorder: T.line[1],
    itemRadius: T.radius.r2,
    /** 选中条目的底色（Graphics 自绘，不依赖底图） */
    selectedFill: T.gold[1],
    /** 未读圆点（稿 `.dot` 7×7 在条目右侧、纵向居中；相对条目中心） */
    itemDot: { position: new Vec2(84, 0), size: new Size(7, 7) },
  },
  /** 右：选中公告的详情（外框 + 标题 / 级别 · 时间窗 / 分隔线 / 正文滚动区） */
  detail: {
    /** 右栏外框（稿 `.br`：一圈弱线 + 深底 + 圆角） */
    frame: {
      name: "announcement_detail_frame",
      position: new Vec2(107, -7),
      size: new Size(344, 383),
      fill: T.surface.sunken,
      border: T.line[1],
      radius: T.radius.r2,
    },
    title: { name: "announcement_detail_title", position: new Vec2(107, 156), size: new Size(310, 31), fontSize: T.fontSize.f16, color: T.gold[5] },
    /** 级别 · 时间窗（没有选中公告时这里显示空态 / 失败提示） */
    meta: { name: "announcement_detail_meta", position: new Vec2(107, 126), size: new Size(310, 17), fontSize: T.fontSize.f11, color: T.text[4] },
    /** 头部与正文之间的分隔线（稿 `.br-head` 的 border-bottom） */
    divider: { y: 107, color: T.line[1] },  // 宽 = 外框 344 − 2（1px 边框内缩），见生成器
    scroll: { name: "announcement_body_scroll", position: new Vec2(107, -46), size: new Size(342, 305) },
    /** 正文：宽度固定、高度按内容自适应（可换行） */
    body: { name: "announcement_body", fontSize: T.fontSize.f13, lineHeight: 22, width: 310, color: T.text[2] },
  },
};


export default class AnnouncementBoardDialog {
  /** 弹窗根（未打开时为 null；被关闭按钮销毁后由 isValid 判定为失效） */
  private dialog: Node | null = null;
  /** 左栏条目列表的内容容器（每次拉取重建全部条目） */
  private listContent: Node | null = null;
  /** 右栏：标题 / 级别 · 时间窗 / 正文（标题与元信息复用同一个节点改文本，正文每次重建） */
  private detailTitle: Node | null = null;
  private detailMeta: Node | null = null;
  private bodyScroll: Node | null = null;
  private bodyContent: Node | null = null;
  /** 条目的选中底色节点（按公告 id 索引，切换选中只改 active，不重建列表） */
  private highlights = new Map<string, Node>();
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
    const dialog = GameUiHelper.createDialog(layout.name, layout.title, new Vec2(), layout.size);
    // 本体 prefab（#1617 批 4b）：静态件都在里面，缺件时退回手拼（公告拉不到也不该连窗都打不开）
    if (!this.mountPrefab(dialog)) throw new Error("[announcement-board] AnnouncementBoardDialog.prefab not injected: Game.scene announcementBoardDialogPrefab unbound (#1857 fail fast)");
    this.dialog = dialog;
    // #1717 prefab 带真壳时，把内层壳的整窗行为绑到外层 dialog（关闭/拖拽/置顶）
    bindNestedShell(dialog, layout);
    LayerManager.addDialogToUILayer(dialog);
    // 拉取完成前先给一句兜底说明，免得右侧一片空
    this.setDetail("", getText("label_announcement_empty"));
    void this.load();
  }

  /**
   * 挂本体 prefab（#1617 批 4b）
   *
   * 公告板不是 `BaseDialog`（自己 `createDialog`），所以挂载点在这里手写：
   * prefab 实例直接挂到弹窗根上，引用从 `AnnouncementBoardBody` 取。
   */
  private mountPrefab(dialog: Node): boolean {
    const prefab = AnnouncementBoardBody.getPrefab();
    if (!prefab) {
      console.warn("AnnouncementBoardDialog: announcementBoardDialogPrefab 未注入（Game.announcementBoardDialogPrefab），退回代码手拼（#1617）");
      return false;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(AnnouncementBoardBody);
    if (!view || !view.isComplete()) {
      console.warn("AnnouncementBoardDialog: prefab @property 引用不全，退回代码手拼（#1617）");
      node.destroy();
      return false;
    }
    this.listContent = view.listContent;
    this.detailTitle = view.detailTitle ? view.detailTitle.node : null;
    this.detailMeta = view.detailMeta ? view.detailMeta.node : null;
    this.bodyScroll = view.bodyScroll;
    this.bodyContent = view.bodyContent;
    dialog.addChild(node);
    return true;
  }

  /** 关闭并销毁（入口的红点状态不受影响：那一批已经被记为已读了） */
  close() {
    if (this.dialog && isValid(this.dialog)) this.dialog.destroy();
    this.reset();
  }

  /** 清掉所有与弹窗绑定的引用（弹窗销毁/关闭后旧节点全部失效） */
  private reset() {
    this.dialog = null;
    this.listContent = null;
    this.detailTitle = null;
    this.detailMeta = null;
    this.bodyScroll = null;
    this.bodyContent = null;
    this.highlights.clear();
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
      if (!this.isOpen() || !this.listContent) return;
      this.render(buildAnnouncementViews(list, AnnouncementReadStore.getReadIds()));
    } catch {
      if (!this.isOpen()) return;
      clearChildren(this.listContent);
      this.highlights.clear();
      this.setDetail("", getText("label_announcement_load_failed"));
    }
  }

  /** 渲染列表与详情（列表按「重要在前」的顺序重建，选中第一条） */
  private render(views: AnnouncementView[]) {
    this.views = views;
    this.highlights.clear();
    clearChildren(this.listContent);
    views.forEach((view, index) => this.listContent.addChild(this.createItem(view, index)));
    if (views.length === 0) {
      this.setDetail("", getText("label_announcement_empty"));
    } else {
      this.select(views[0].id);
    }
    this.markAllRead(views);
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

  /** 一个公告条目：选中底色 + 未读圆点 + 标题 + 级别 · 时间窗 */
  private createItem(view: AnnouncementView, index: number) {
    const item = layout.list;
    const card = UiHelper.createNode(`${item.name}_item_${index}`, new Vec2(), item.itemSize);
    const button = card.addComponent(Button);
    button.transition = Button.Transition.SCALE;
    // 条目底（稿 `.bi`：深底 + 一圈弱线 + 圆角）
    const base = UiHelper.createNode(`${item.name}_item_base_${index}`, new Vec2(), item.itemSize);
    const baseGraphics = base.addComponent(Graphics);
    UiHelper.paintRoundedPanel(baseGraphics, item.itemSize, item.itemRadius, item.itemFill, item.itemBorder, T.border.width);
    card.addChild(base);
    // 选中底色（先加，压在文字下面；切换选中只改 active，不重建列表）
    const highlight = UiHelper.createNode(`${item.name}_item_selected_${index}`, new Vec2());
    const graphics = highlight.addComponent(Graphics);
    graphics.fillColor = item.selectedFill;
    graphics.roundRect(-item.itemSize.width / 2, -item.itemSize.height / 2, item.itemSize.width, item.itemSize.height, item.itemRadius);
    graphics.fill();
    highlight.active = false;
    card.addChild(highlight);
    this.highlights.set(view.id, highlight);
    // 未读圆点（已读的条目不显示；矢量红点，替代 dot 贴图）
    if (view.unread) {
      const dot = GameUiHelper.createVectorDot(`${item.name}_item_dot_${index}`, T.ember[3], item.itemDot.position, item.itemDot.size);
      card.addChild(dot);
    }
    // 标题（未读用亮色，已读压暗）+ 级别 · 时间窗
    const titleColor = view.unread ? item.unreadTitleColor : item.readTitleColor;
    const titleNode = UiHelper.createLabel(`${item.name}_item_title_${index}`, view.title, titleColor, item.itemTitleFontSize, item.itemTitle.position, item.itemTitle.size, Label.HorizontalAlign.LEFT);
    // 稿的条目标题是**两行**（超出截断）：单行 SHRINK 会把长标题缩成小字，反而更难扫
    const titleLabel = titleNode.getComponent(Label);
    titleLabel.enableWrapText = true;
    titleLabel.lineHeight = item.itemTitle.lineHeight;
    titleLabel.overflow = Label.Overflow.CLAMP;
    card.addChild(titleNode);
    card.addChild(UiHelper.createLabel(`${item.name}_item_meta_${index}`, this.itemMeta(view), item.itemMetaColor, item.itemMetaFontSize, item.itemMeta.position, item.itemMeta.size, Label.HorizontalAlign.LEFT));
    card.on(Node.EventType.TOUCH_END, () => this.select(view.id), this);
    // 点击音（#685）：公告条目是手写按钮
    SoundManager.bindClick(card);
    // 手写的 Button + TOUCH_END（不走 UiHelper.createButton）：鼠标通道也要补一次命中拦截
    blockClickThrough(card);
    return card;
  }

  /** 切换选中：只改底色的 active 与右栏内容（列表不重建） */
  private select(id: string) {
    const view = this.views.filter((item) => item.id === id)[0];
    if (!view) return;
    this.highlights.forEach((node, itemId) => {
      if (isValid(node)) node.active = itemId === id;
    });
    this.setDetail(view.title, this.itemMeta(view));
    if (!this.bodyContent) return;
    const body = layout.detail.body;
    clearChildren(this.bodyContent);
    this.bodyContent.addChild(
      UiHelper.createWrappedLabel(body.name, view.content, body.color, body.fontSize, body.lineHeight, new Vec2(), body.width, Label.HorizontalAlign.LEFT),
    );
    // 换了一条公告就把正文滚回顶部；先强制排版再滚 —— 新正文的高度要等排版后才算出来
    this.bodyContent.getComponent(Layout).updateLayout(true);
    this.bodyScroll.getComponent(ScrollView).scrollToTop(0);
  }

  /** 右栏上半部分：标题与元信息（没有内容时元信息位兼作空态/失败提示） */
  private setDetail(title: string, meta: string) {
    if (this.detailTitle) this.detailTitle.getComponent(Label).string = title;
    if (this.detailMeta) this.detailMeta.getComponent(Label).string = meta;
  }

  /** 条目的第二行：级别 · 时间窗（两段文案各自的模板都在 configs/texts） */
  private itemMeta(view: AnnouncementView): string {
    return getText("label_announcement_item_meta", { level: getText(view.levelTextKey), window: view.timeText });
  }
}
