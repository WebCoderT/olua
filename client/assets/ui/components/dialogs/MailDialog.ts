import { Button, Color, Graphics, Label, Layout, Node, ScrollView, Size, UITransform, UIOpacity, Vec2, instantiate, isValid } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import MailStore from "../../core/MailStore";
import type { MailClaimAllOutcome } from "../../core/MailStore";
import SoundManager from "../../core/SoundManager";
import UiHelper from "../../helpers/UiHelper";
import { items } from "../../../configs/items";
import { T } from "../../../configs/tokens";
import { mailChannels, mailKindLabels, mailTexts as texts } from "../../../configs/mail";
import type { ToneKey } from "../../../configs/sizes";
import type { MailChannelKey } from "../../../configs/mail";
import { blockClickThrough } from "../../utils/input/UiHit";
import { clearChildren, hideStaticPreview } from "../../utils/node/NodeTree";
import type { MailView } from "../../utils/net/ApiModels";
import MailBody from "./MailBody";
import TabStrip from "./TabStrip";
import ToneButton from "../common/ToneButton";
import { createRoundedPanel } from "./tab-kit";
import { bindNestedShell } from "./dialog-kit";
import ConfirmDialog from "./ConfirmDialog";
import { getText } from "../../../configs/texts";

/** 业务码（与 `common/constants/biz-code` 同值）：背包满 / 已领 / 附件没领不能删 */
const CODE_BAG_FULL = 20012;
const CODE_ALREADY_CLAIMED = 50142;
const CODE_UNCLAIMED = 50143;

/**
 * 池化行的固定子件名（翻页后同一行显示另一封，节点名不能带邮件 id）
 * 事件闭包只绑一次，当前邮件 id / 数据挂行节点上，回调时现取（同商城 goodOnCard）。
 */
const ROW_CHILD = {
  title: "mail_title",
  desc: "mail_desc",
  flag: "mail_flag",
  metaKind: "mail_meta_kind",
  metaTime: "mail_meta_time",
  action: "mail_action",
  actionLabel: "mail_action_label",
  remove: "mail_remove",
  removeLabel: "mail_remove_label",
} as const;

type MailRowNode = Node & {
  __mailId?: string;
  __mailRow?: MailView | null;
  __mailBusy?: boolean;
  __removable?: boolean;
  __plateG?: Graphics;
  __flagG?: Graphics;
  __actionG?: Graphics;
  __removeG?: Graphics;
};

/**
 * 弹窗布局（原 configs/layout/dialogs/mail.ts 的 mailDialogLayout，#1879 整块内联）
 *
 * 09-mail 稿，面板 600×480。手拼兜底路径仍在役（renderTabs / createRow / createFlag 等），
 * 所以全套值都得留组件。prefab 几何真相在 gen-mail-mall-prefabs.cjs 的 MailDialog region。
 *
 * 四段竖排：小结行（左「未读 N · 待领 N」+ 右两颗按钮）→ 频道页签 → 列表 → 空态提示。
 * 几何按面板 450 高算：头部下沿 195 → 小结中心 164 → 页签中心 128 → 列表 324 高（中心 -60，顶 102 / 底 -222）
 * → 面板底 -240。
 */
const layout = {
  name: "mail_dialog",
  title: texts.title,
  size: new Size(600, 480),
  /** 顶部小结（左对齐，宽 240：内缘距面板边 20 → 中心 -160） */
  summary: {
    position: new Vec2(-160, 164),
    size: new Size(240, 22),
    fontSize: T.fontSize.f12,
    color: T.text[3],
  },
  /** 一键领取（中，金键）：只领**当前频道**的（「全部」页签下 = 领全部） */
  claimAll: {
    position: new Vec2(156, 164),
    size: new Size(88, 28),
    radius: T.radius.r2,
    fill: T.gold[2],
    disabledFill: T.surface[4],
    textColor: T.text.onGold,
    disabledTextColor: T.text[4],
    fontSize: T.fontSize.f12,
  },
  /** 公告入口（右，次要键）：公告板从邮件面板打开，一颗图标一个消息中心 */
  announcement: {
    position: new Vec2(244, 164),
    size: new Size(72, 28),
    radius: T.radius.r2,
    fill: T.surface[3],
    textColor: T.text[2],
    fontSize: T.fontSize.f12,
  },
  /**
   * 频道页签行（#436）
   *
   * 五个页签按 `mailChannels` 顺序横排：宽度 = tabs.width，间距 = gap，整行居中。
   * 角标画在页签右上角（红底白字，>9 显示「9+」）—— 用角标而不是把数字拼进标题，
   * 是因为标题长度会随未读数抖动，五个页签一起抖最难看的。
   */
  tabs: {
    /** 上边界让给小结点（169±11），下边界不能压到列表（列表顶 112） */
    y: 128,
    width: 84,
    height: 26,
    gap: T.spacing.sp2,
    radius: T.radius.r2,
    fill: T.surface[2],
    activeFill: T.gold[3],
    textColor: T.text[3],
    activeTextColor: T.text.onGold,
    fontSize: T.fontSize.f12,
    dotFill: T.ember[2],
    dotRadius: 8,
    dotFontSize: T.fontSize.f10,
    dotTextColor: T.text.onEmber,
    /** 角标上限：超过就换成「9+」那种写法（两位数会把小圆点撑变形） */
    dotCap: 9,
    /** 角标相对页签右上角的外扩量（不贴边才看得出是「附在页签上」） */
    dotOffset: new Vec2(14, 10),
  },
  /** 邮件列表（宽 556 = 内容宽 560 减滚动条 4） */
  list: {
    name: "mail_list",
    position: new Vec2(0, -60),
    size: new Size(558, 324),
  },
  /**
   * 分页（#2214 治打开卡顿）：一屏只摆 pageSize 行，翻页条挂在列表视口下（不受 Layout 排列）。
   *
   * 行高 62 + 间距 6 = 68；视口高 324 → 4 行占 266，余下 58 给翻页条（y=-140）。
   * 节点数从「全量邮件 × 8」降到「固定 4 行 × 8 + 5 件翻页条」——邮件再多也不涨。
   */
  pagination: {
    pageSize: 4,
    /** 翻页条相对列表视口中心的位置（视口高 324，底沿 -162，翻页条放底部往上 22） */
    y: -140,
    buttonSize: new Size(64, 24),
    fontSize: T.fontSize.f12,
    /** 首/上/下/末的 x（页码胶囊居中在 0） */
    firstX: -200,
    prevX: -130,
    nextX: 130,
    lastX: 200,
  },
  /** 一封邮件（稿 `.mrow`：未读点 + 标题/附件 + 来源与时间 + 两枚按钮） */
  row: {
    size: new Size(552, 62),
    gap: T.spacing.sp3,
    radius: T.radius.r2,
    fill: T.surface[2],
    border: T.line[1],
    /** 未读的行底色偏亮 + 金边（与「已读」一眼分得开） */
    unreadFill: T.surface[3],
    unreadBorder: T.line[3],
    /** 未读标记点（左）：未读 = 金色实心，已读 = 一圈弱线空心 */
    flagPosition: new Vec2(-260, 0),
    flagSize: new Size(7, 7),
    flagColor: T.gold[4],
    flagOffColor: T.line[1],
    titlePosition: new Vec2(-82, 14),
    titleSize: new Size(330, 20),
    titleFontSize: T.fontSize.f13,
    titleColor: T.text[2],
    unreadTitleColor: T.gold[5],
    descPosition: new Vec2(-82, -8),
    descSize: new Size(330, 16),
    descFontSize: T.fontSize.f11,
    descColor: T.text[3],
    /** 来源与时间（右对齐两行，贴在按钮组左边） */
    metaPosition: new Vec2(140, 0),
    metaSize: new Size(100, 34),
    metaFontSize: T.fontSize.f10,
    metaColor: T.text[4],
    /** 领取按钮（上） */
    actionPosition: new Vec2(232, 12),
    actionSize: new Size(64, 22),
    actionRadius: T.radius.r1,
    actionFontSize: T.fontSize.f10,
    claimFill: T.jadeDeep,
    claimedFill: T.surface[4],
    actionTextColor: T.text.onEmber,
    lockedTextColor: T.text[4],
    /** 删除按钮（下）：附件没领时是灰的（点了也只飘一句提示） */
    removePosition: new Vec2(232, -14),
    removeSize: new Size(64, 20),
    removeRadius: T.radius.r1,
    removeFill: T.surface[3],
    removeDisabledFill: T.surface[2],
    removeTextColor: T.text[2],
    removeDisabledTextColor: T.text[4],
    removeFontSize: T.fontSize.f10,
  },
};

/** 弹窗对外要的两件事：未读数回给入口红点、公告板由持有方打开 */
export interface MailDialogOptions {
  /** 未读数变化（入口小红点由持有方画，本类不关心红点长什么样） */
  onUnreadChange?: (unread: number) => void;
  /** 打开公告板（公告板块从邮件面板进，见 SmallMap 的入口注释） */
  onOpenAnnouncement?: () => void;
}

/**
 * 邮件面板（#429，频道化 #436）
 *
 * ## 一行一封，不做「左列表 + 右详情」
 * 邮件的正文通常就一两句（系统通知 / 成就奖励说明），附件也能压成一行摘要 ——
 * 再拆成左右两栏只会让「领取」这一件事多两次点击。列表里做三件事就够：
 * 点行标已读、点「领取」领附件、点「删除」删掉。
 *
 * ## 频道页签只筛不请求
 * 服务端一次给全量 + 每个频道的角标，切页签是纯本地动作（见 `MailStore.setChannel`）：
 * 不闪加载态、不会「切回全部要重拉」。角标画在页签右上角，红点口径与入口一致（全量）。
 *
 * ## 一键领取跟着页签走
 * 在「奖励」页签点一键领取只领奖励那栏 —— 玩家清包时只想清奖励，不该顺手动到社交消息。
 *
 * ## 领取失败不清列表
 * 背包满（20012）时只飘一句「先清出格子」，邮件原样留着；玩家清完再点一次即可。
 * 把列表清空或者把邮件藏起来，会让人以为奖励丢了。
 *
 * ## 已领的邮件也能删
 * 附件没领的删不掉（服务端 50143，客户端先把按钮画灰并给提示）——
 * 「删邮件」这个动作不该有替玩家扔掉奖励的可能。
 */
export default class MailDialog {
  private dialog: Node | null = null;
  /** 内容容器（数据变化时清空重画；**prefab 路径为 null** —— 内容都在实体节点上） */
  private body: Node | null = null;
  /** MailStore 订阅（打开期间有效） */
  private unsubscribe: (() => void) | null = null;
  /** prefab 本体（缺件时为 null，走手拼旧路径，#1627） */
  private view: MailBody | null = null;
  /** 频道页签条（#1681：`TabsAnchor` 实例的组件；prefab 路径才有） */
  private tabBar: TabStrip | null = null;
  /** 删除确认框（全屏模态，挂 UI 层顶层；同一时刻最多一个） */
  private removeConfirm: ConfirmDialog | null = null;
  private readonly options: MailDialogOptions;

  //#region 分页与行池（#2214 治打开卡顿，同商城卡片池）

  /** 当前页（0 基） */
  private page = 0;
  /** 当前筛选下的总页数（至少 1） */
  private pageCount = 1;
  /**
   * 行池：一次建满 pageSize 行骨架，翻页 / 切频道只 fillRow 填数据 + 显隐。
   *
   * 事件闭包在 buildRow 里绑一次，回调按行上挂的 mailId 现取当前邮件 —— 与商城
   * `goodOnCard` 同一个防串页口径（旧 createRow 每次带 id 闭包，池化后不能再用）。
   */
  private rows: Node[] = [];
  /** 行池挂在哪个内容容器下（prefab 路径 = view.listContent / 手拼路径 = 自建 content） */
  private rowHost: Node | null = null;
  /** 翻页条五件的引用（挂在列表视口下，不进 Layout） */
  private pageIndicator: Node | null = null;
  private firstPageButton: Node | null = null;
  private prevPageButton: Node | null = null;
  private nextPageButton: Node | null = null;
  private lastPageButton: Node | null = null;
  /** 空态提示（一页都没内容时显示，前缀行池复用时只切 active） */
  private emptyTip: Node | null = null;

  //#endregion

  constructor(options: MailDialogOptions = {}) {
    this.options = options;
  }

  /**
   * 打开 / 关闭（重复点即关闭）
   *
   * #2214 缓存复用：整窗（含 4 行行池 + 翻页条）只在首次打开时建，关闭只隐藏；
   * 重开走下面 `reuse` 分支 —— 重新订阅 + 重拉 + 只填数据，不再 instantiate 整窗。
   * 场景切换把节点销毁后（`isValid` 为 false）走全量重建，引用在 reset 里清。
   * 与背包 `retainDialogOnClose` / 商城「关闭只隐藏」同一取向（治打开卡顿的那套做法）。
   */
  open() {
    if (this.isOpen()) {
      this.close();
      return;
    }
    // 重开：节点还在 UI 层（上次 close 只隐藏），只重新挂顶层 + 订阅 + 刷数据
    if (this.dialog && isValid(this.dialog)) {
      this.dialog.active = true;
      LayerManager.addDialogToUILayer(this.dialog);
      this.bindStore();
      this.page = 0;
      return;
    }
    // 首次：被关闭按钮 / 场景切换销毁过的残留引用在这里清掉再全量建
    this.reset();
    const dialog = GameUiHelper.createDialog(layout.name, layout.title, new Vec2(), layout.size);
    blockClickThrough(dialog);
    LayerManager.addDialogToUILayer(dialog);
    this.dialog = dialog;
    // prefab 路径：小结 / 两枚抬头键 / 五枚页签（含未读角标）/ 列表视口都是实体节点，
    // 只接线；缺件才退回手拼（#1627）
    if (!this.mountPrefab()) {
      this.body = UiHelper.createGroupNode(`${layout.name}_body`, new Vec2());
      dialog.addChild(this.body);
    }
    // #2202 内嵌壳在 MailBody prefab 里：必须先挂本体、后绑壳，
    // 否则 getComponentInChildren(DialogFrame) 在空宿主上必然找不到（先绑后挂会直接抛错）。
    bindNestedShell(dialog, layout);
    this.bindStore();
  }

  /**
   * 订阅 + 重拉（首次与重开共用）
   *
   * 每次打开都重拉：邮件是「有没有新的」这件事，缓存一份没有意义。
   * `reload` 会 emit → render；无变化时也保证行池/翻页条按当前数据刷一次。
   */
  private bindStore() {
    if (this.unsubscribe) this.unsubscribe();
    this.unsubscribe = MailStore.onChange(() => this.render());
    MailStore.reload();
    this.render();
  }

  close() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    // 子弹窗（删除确认）挂在 UI 层顶层，不随本窗隐藏，必须显式收掉
    this.closeRemoveConfirm();
    // 缓存复用：只隐藏，保留整窗节点与行池引用；场景切换销毁后 open 会重建
    if (this.dialog && isValid(this.dialog)) {
      this.dialog.active = false;
    }
  }

  isOpen(): boolean {
    return !!this.dialog && isValid(this.dialog) && this.dialog.active;
  }

  //#region 本体 prefab（#1627）

  /**
   * 挂本体 prefab
   *
   * prefab 里小结 / 两枚抬头键 / 五枚页签（含未读角标）/ 列表视口都是**实体节点**，
   * 这里只接线（文案、点击、显隐）；缺件一律退回旧路径 —— 弹窗不能因为 prefab 打不开。
   */
  private mountPrefab(): boolean {
    const prefab = MailBody.getPrefab();
    if (!prefab) {
      console.warn("MailDialog: mailDialogPrefab 未注入（Game.mailDialogPrefab），退回代码手拼（#1627）");
      return false;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(MailBody);
    if (!view || !view.isComplete()) {
      console.warn("MailDialog: prefab @property 引用不全，退回代码手拼（#1627）");
      node.destroy();
      return false;
    }
    this.view = view;
    // 页签条（#1681）：一条 `TabsAnchor` 静态页签条装下五枚页签 + 未读红点。
    // 文案唯一来源仍是 mailChannels；`TabStrip.setup` 内部对每个槽位只登记一次点击，重复调安全。
    const bar = view.tabBar;
    if (!bar) return false;
    this.tabBar = bar;
    bar.setup({
      keys: mailChannels.map((channel) => channel.key),
      texts: mailChannels.map((channel) => channel.label),
      active: MailStore.get().channel,
      namePrefix: layout.name,
      onSelect: (key) => MailStore.setChannel(key),
    });
    // 两枚抬头键：一键领取只领当前频道、公告入口转交持有方（与旧路径同一个回调）
    view.claimAll?.onTap(() => void this.onClaimAll(), this);
    view.announcement?.onTap(() => this.options.onOpenAnnouncement?.(), this);
    this.dialog!.addChild(node);
    return true;
  }

  //#endregion

  //#region 渲染

  private render() {
    const state = MailStore.get();
    const box = state.data;
    // 红点跟着这一份走（未读 + 未领都算「有东西要处理」，永远是全量而不是当前频道）
    this.options.onUnreadChange?.(box ? box.unread + box.unclaimed : 0);
    // prefab 路径：静态件只写文案 / 两态 / 角标，动态行仍运行时挂到实体视口
    const view = this.view;
    if (view) {
      this.renderHeaderPrefab(box ? box.unclaimed : 0);
      this.paintTabs();
      this.refreshTabDots();
      const content = view.listContent;
      if (!content || !isValid(content)) return;
      // 首次：隐藏 prefab 里的静态预览样例（编辑器里看得见，运行时不叠两份）+ 建行池 / 翻页条
      hideStaticPreview(content);
      this.ensureRowPool(content, view.list);
      this.renderPage(state);
      return;
    }
    const body = this.body;
    if (!body || !isValid(body)) return;
    // 手拼降级路径（prefab 缺件）：静态抬头 / 页签仍每次重建，行池 / 翻页条只在内容容器里建一次
    clearChildren(body);
    this.renderHeader(body, box ? box.unclaimed : 0);
    this.renderTabs(body);
    const list = GameUiHelper.createScrollView(layout.list.name, layout.list.position, layout.list.size);
    body.addChild(list);
    const content = list.getComponent(ScrollView)?.content;
    if (!content) return;
    const layoutComponent = content.getComponent(Layout);
    if (layoutComponent) layoutComponent.spacingY = layout.row.gap;
    // 降级路径每次 render 重建 scrollview，行池引用随之失效 —— 按新 content 重建即可（缺件本就是罕见路径）
    this.rows = [];
    this.rowHost = null;
    this.ensureRowPool(content, list);
    this.renderPage(state);
  }

  //#region 分页与行池（#2214）

  /**
   * 首次建行池：固定 pageSize 行骨架 + 翻页条五件 + 空态提示，之后 renderPage 只填数据。
   *
   * 行骨架沿用 createRow 的结构（一行五件 + 底板），但事件闭包不绑 id：回调时按行上
   * `__mailId` 现取当前邮件（同商城 `goodOnCard`），这样翻页后点到的仍是这一行显示的那封。
   */
  private ensureRowPool(content: Node, viewport: Node | null) {
    if (this.rowHost && isValid(this.rowHost) && this.rows.length === layout.pagination.pageSize) return;
    this.rowHost = content;
    this.rows = [];
    for (let i = 0; i < layout.pagination.pageSize; i++) {
      const row = this.createRow();
      // 行在纵向 Layout 里靠容器排版；首行建出来即占位，空位由 renderPage 切 active
      content.addChild(row);
      this.rows.push(row);
    }
    this.buildPager(viewport ?? content);
    this.emptyTip = UiHelper.createLabel(
      "mail_empty_text",
      texts.loading,
      layout.row.descColor,
      layout.row.titleFontSize,
      new Vec2(),
      new Size(layout.list.size.width, layout.row.size.height),
    );
    content.addChild(this.emptyTip);
    this.emptyTip.active = false;
  }

  /**
   * 切到某一页：页码夹进合法范围 → 把当前页数据填进行池 → 空位隐藏 → 刷新翻页条。
   *
   * 行池 / 事件 / 底板都只建一次，切频道与翻页不再 destroy + instantiate —— 与背包静态格、
   * 商城卡片池同一取向。切频道后页数可能变小，page 在这里夹回 [0, pageCount-1]。
   */
  private renderPage(state: ReturnType<typeof MailStore.get>) {
    if (this.rows.length === 0) return;
    const box = state.data;
    const visible = MailStore.visible(state);
    const size = layout.pagination.pageSize;
    this.pageCount = Math.max(1, Math.ceil(visible.length / size));
    this.page = Math.min(Math.max(this.page, 0), this.pageCount - 1);
    const start = this.page * size;
    const pageRows = visible.slice(start, start + size);
    const empty = pageRows.length === 0;
    this.rows.forEach((row, index) => {
      if (!isValid(row)) return;
      const mail = pageRows[index];
      row.active = Boolean(mail);
      if (mail) this.fillRow(row, mail, state.busyId === mail.id || state.busyId === "*");
    });
    if (this.emptyTip && isValid(this.emptyTip)) {
      this.emptyTip.active = empty;
      if (empty) {
        // 两种空要分开：整箱为空 vs 这一栏为空（后者切到「全部」还能看到别的）
        const tip = state.loading
          ? texts.loading
          : state.failed
            ? texts.failed
            : box && box.mails.length > 0
              ? texts.emptyChannel
              : texts.emptyList;
        this.emptyTip.getComponent(Label)!.string = tip;
      }
    }
    this.refreshPager();
  }

  /** 建翻页条五件（挂在列表视口下，不进 Layout）：首 / 上 / 页码 / 下 / 末 —— 与商城同款 */
  private buildPager(host: Node) {
    const p = layout.pagination;
    this.firstPageButton = this.createPageButton(host, "mail_first_page_button", p.firstX, texts.firstPage, () => this.gotoPage(0));
    // 上一页 / 下一页 / 末页的闭包在调用时读 this.page / this.pageCount，翻页后仍指向当前页
    this.prevPageButton = this.createPageButton(host, "mail_prev_page_button", p.prevX, texts.prevPage, () => this.gotoPage(this.page - 1));
    this.nextPageButton = this.createPageButton(host, "mail_next_page_button", p.nextX, texts.nextPage, () => this.gotoPage(this.page + 1));
    this.lastPageButton = this.createPageButton(host, "mail_last_page_button", p.lastX, texts.lastPage, () => this.gotoPage(this.pageCount - 1));
    this.pageIndicator = UiHelper.createLabel(
      "mail_page_indicator",
      texts.pageIndicator.split("{page}").join("1").split("{total}").join("1"),
      layout.row.metaColor,
      p.fontSize,
      new Vec2(0, p.y),
      new Size(120, p.buttonSize.height),
    );
    host.addChild(this.pageIndicator);
  }

  /** 翻页按钮：ghost 档 ToneButton，返回节点供可用性切换 */
  private createPageButton(host: Node, name: string, x: number, text: string, onClick: () => void): Node {
    const p = layout.pagination;
    const node = GameUiHelper.createToneButton(name, text, new Vec2(x, p.y), p.buttonSize, p.fontSize, "ghost");
    node.on(Node.EventType.TOUCH_END, onClick, this);
    host.addChild(node);
    return node;
  }

  /** 切页（夹范围后只重填，不重建节点） */
  private gotoPage(page: number) {
    this.page = Math.min(Math.max(page, 0), this.pageCount - 1);
    this.renderPage(MailStore.get());
  }

  /** 刷新页码文字与首/末页按钮可用性（已在边上时点不动并整体减淡，同商城） */
  private refreshPager() {
    if (this.pageIndicator && isValid(this.pageIndicator)) {
      this.pageIndicator.getComponent(Label)!.string = texts.pageIndicator
        .split("{page}").join(`${this.page + 1}`)
        .split("{total}").join(`${this.pageCount}`);
    }
    const atFirst = this.page <= 0;
    const atLast = this.page >= this.pageCount - 1;
    this.setPageButtonEnabled(this.firstPageButton, !atFirst);
    this.setPageButtonEnabled(this.prevPageButton, !atFirst);
    this.setPageButtonEnabled(this.nextPageButton, !atLast);
    this.setPageButtonEnabled(this.lastPageButton, !atLast);
  }

  private setPageButtonEnabled(node: Node | null, enabled: boolean) {
    if (!node || !isValid(node)) return;
    const button = node.getComponent(Button);
    if (button) button.interactable = enabled;
    const opacity = node.getComponent(UIOpacity) ?? node.addComponent(UIOpacity);
    opacity.opacity = enabled ? 255 : 110;
  }

  //#endregion

  /** prefab 路径的抬头：小结文案 + 一键领取的两态（键是实体节点，只写这两样） */
  private renderHeaderPrefab(unclaimed: number) {
    const view = this.view;
    if (!view) return;
    if (view.summary) view.summary.string = this.summaryText(unclaimed);
    // 一键领取只对「当前这一栏」生效：没有待领就别把它画成能点（solidGold 的禁用档 = 暗底弱边）
    view.claimAll?.setInteractable(this.unclaimedIn(MailStore.get().channel) > 0);
  }

  /** 页签两态（prefab 路径：底与字色由 `TabItem` 自己画，这里只切 active） */
  private paintTabs() {
    this.tabBar?.paint(MailStore.get().channel);
  }

  /**
   * 未读角标（prefab 路径）：`all` 用全量、其余用各自频道的数字；0 就整块隐藏
   *
   * 「>9 显示 9+」的上限在 `layout.tabs.dotCap`（两位数会把小圆点撑变形）——
   * 与旧 `createDot` 同一个判据。
   */
  private refreshTabDots() {
    const view = this.view;
    if (!view) return;
    const state = MailStore.get();
    const counts = new Map<string, number>();
    for (const summary of state.data?.channels ?? []) counts.set(summary.channel, summary.unread);
    const total = state.data?.unread ?? 0;
    mailChannels.forEach((channel) => {
      const unread = channel.key === "all" ? total : (counts.get(channel.key) ?? 0);
      if (unread <= 0) {
        view.setDot(channel.key, null);
        return;
      }
      view.setDot(channel.key, unread > layout.tabs.dotCap ? texts.dotOverflow : `${unread}`);
    });
  }

  /** 小结文案（「未读 N · 待领 N」；两条路径共用一份口径） */
  private summaryText(unclaimed: number): string {
    const box = MailStore.get().data;
    return texts.summary
      .split("{unread}")
      .join(`${box ? box.unread : 0}`)
      .split("{unclaimed}")
      .join(`${unclaimed}`);
  }

  /** 频道页签行（五个，横排居中；带未读角标） */
  private renderTabs(body: Node) {
    const config = layout.tabs;
    const state = MailStore.get();
    const counts = new Map<string, number>();
    for (const summary of state.data?.channels ?? []) counts.set(summary.channel, summary.unread);
    const total = state.data?.unread ?? 0;
    // 整行居中：n 个页签 + (n-1) 个间距
    const count = mailChannels.length;
    const rowWidth = count * config.width + (count - 1) * config.gap;
    const startX = -rowWidth / 2 + config.width / 2;
    mailChannels.forEach((channel, index) => {
      const unread = channel.key === "all" ? total : (counts.get(channel.key) ?? 0);
      body.addChild(this.createTab(channel.key, channel.label, unread, startX + index * (config.width + config.gap)));
    });
  }

  /** 单个页签：底色区分选中态，右上角挂未读角标 */
  private createTab(key: MailChannelKey, text: string, unread: number, x: number) {
    const config = layout.tabs;
    const active = MailStore.get().channel === key;
    const node = UiHelper.createNode(`mail_tab_${key}`, new Vec2(x, config.y), new Size(config.width, config.height));
    const size = new Size(config.width, config.height);
    const graphics = node.addComponent(Graphics);
    graphics.roundRect(-size.width / 2, -size.height / 2, size.width, size.height, config.radius);
    graphics.fillColor = active ? config.activeFill : config.fill;
    graphics.fill();
    node.addChild(
      UiHelper.createLabel(
        `mail_tab_label_${key}`,
        text,
        active ? config.activeTextColor : config.textColor,
        config.fontSize,
        new Vec2(),
        size,
      ),
    );
    if (unread > 0) node.addChild(this.createDot(key, unread));
    node.on(Node.EventType.TOUCH_END, () => MailStore.setChannel(key), this);
    // 点击音（#685）：频道页签 + 行内按钮都是手写的，不走 UiHelper.createButton
    SoundManager.bindClick(node);
    blockClickThrough(node);
    return node;
  }

  /** 未读角标（>9 显示 9+：两位数会把小圆点撑变形） */
  private createDot(key: MailChannelKey, unread: number) {
    const config = layout.tabs;
    const node = UiHelper.createNode(
      `mail_tab_dot_${key}`,
      config.dotOffset,
      new Size(config.dotRadius * 2, config.dotRadius * 2),
    );
    const graphics = node.addComponent(Graphics);
    graphics.circle(0, 0, config.dotRadius);
    graphics.fillColor = config.dotFill;
    graphics.fill();
    node.addChild(
      UiHelper.createLabel(
        `mail_tab_dot_label_${key}`,
        unread > config.dotCap ? texts.dotOverflow : `${unread}`,
        config.dotTextColor,
        config.dotFontSize,
        new Vec2(),
        new Size(config.dotRadius * 2, config.dotRadius * 2),
      ),
    );
    return node;
  }

  /** 顶部：小结（全量）+ 一键领取（当前频道）+ 公告入口 */
  private renderHeader(body: Node, unclaimed: number) {
    const state = MailStore.get();
    body.addChild(
      UiHelper.createLabel(
        "mail_summary",
        this.summaryText(unclaimed),
        layout.summary.color,
        layout.summary.fontSize,
        layout.summary.position,
        layout.summary.size,
      ),
    );
    // 一键领取只对「当前这一栏」生效：没有待领就别把它画成能点
    const pending = this.unclaimedIn(state.channel);
    body.addChild(this.createButton("mail_claim_all", texts.claimAll, layout.claimAll, "solidGold", pending > 0, () => void this.onClaimAll()));
    body.addChild(
      this.createButton("mail_announcement", texts.announcement, layout.announcement, "solidStone", true, () => this.options.onOpenAnnouncement?.()),
    );
  }

  /** 当前页签下有多少封待领（`all` 用全局数字） */
  private unclaimedIn(channel: MailChannelKey): number {
    const box = MailStore.get().data;
    if (!box) return 0;
    if (channel === "all") return box.unclaimed;
    return box.channels.find((item) => item.channel === channel)?.unclaimed ?? 0;
  }

  /**
   * 池化行骨架（#2214）：一次建满 pageSize 行，翻页 / 切频道只走 fillRow 填数据。
   *
   * 子节点用固定名（`ROW_CHILD`，不带邮件 id）—— 同一行翻页后显示的是另一封，名字带 id 会失配。
   * 事件闭包在骨架上绑一次，回调按行上现取的 `__mailId` / `__mailRow` 取当前邮件（同商城 goodOnCard）。
   */
  private createRow() {
    const config = layout.row;
    const node = createRoundedPanel("mail_row", config.size, config.fill, config.border, config.radius) as MailRowNode;
    node.__plateG = node.getComponent(Graphics) ?? undefined;

    const title = UiHelper.createLabel(
      ROW_CHILD.title, "", config.titleColor, config.titleFontSize,
      config.titlePosition, config.titleSize, Label.HorizontalAlign.LEFT,
    );
    title.getComponent(Label)!.overflow = Label.Overflow.SHRINK;
    node.addChild(title);

    const desc = UiHelper.createLabel(
      ROW_CHILD.desc, "", config.descColor, config.descFontSize,
      config.descPosition, config.descSize, Label.HorizontalAlign.LEFT,
    );
    desc.getComponent(Label)!.overflow = Label.Overflow.CLAMP;
    node.addChild(desc);

    node.addChild(this.createFlag());
    node.addChild(this.createMeta());
    node.addChild(this.createAction());
    node.addChild(this.createRemove());

    // 点行标已读（原逻辑：已读 / busy 不绑；这里绑一次，回调里按当前行状态判断）
    node.on(Node.EventType.TOUCH_END, () => {
      const mail = (node as MailRowNode).__mailRow;
      if (mail && !mail.read && !(node as MailRowNode).__mailBusy) void this.onRead(mail.id);
    }, this);
    SoundManager.bindClick(node);
    return node as Node;
  }

  /**
   * 给池化行填一封邮件的数据：只写文本 / 重绘 Graphics / 切交互，不建节点。
   *
   * Graphics 的 fillColor 变化必须 clear + 重画 —— 原生 JSB 复用节点时（active false→true）
   * 不会自动重建几何渲染数据（#2204 同坑），所以每次 fillRow 都按当前两态重绘四个底。
   */
  private fillRow(row: Node, mail: MailView, busy: boolean) {
    const config = layout.row;
    const slot = row as MailRowNode;
    slot.__mailId = mail.id;
    slot.__mailRow = mail;
    slot.__mailBusy = busy;

    const title = row.getChildByName(ROW_CHILD.title)?.getComponent(Label);
    if (title) {
      title.string = mail.title;
      title.color = mail.read ? config.titleColor : config.unreadTitleColor;
    }
    const desc = row.getChildByName(ROW_CHILD.desc)?.getComponent(Label);
    if (desc) desc.string = this.describe(mail);

    // 底板：已读 / 未读两态描边 + 底色
    const plate = slot.__plateG;
    if (plate) {
      plate.clear();
      plate.fillColor = mail.read ? config.border : config.unreadBorder;
      plate.roundRect(-config.size.width / 2, -config.size.height / 2, config.size.width, config.size.height, config.radius);
      plate.fill();
      plate.fillColor = mail.read ? config.fill : config.unreadFill;
      plate.roundRect(-config.size.width / 2 + 1, -config.size.height / 2 + 1, config.size.width - 2, config.size.height - 2, Math.max(0, config.radius - 1));
      plate.fill();
    }

    // 未读标记：金色实心 / 暗色小实心（保留原「已读不画 stroke」的引擎坑规避）
    const flag = slot.__flagG;
    if (flag) {
      flag.clear();
      const radius = config.flagSize.width / 2;
      flag.fillColor = mail.read ? config.flagOffColor : config.flagColor;
      flag.circle(0, 0, mail.read ? radius * 0.45 : radius);
      flag.fill();
    }

    // 来源 + 时间（固定名两行）
    const kind = row.getChildByName(ROW_CHILD.metaKind)?.getComponent(Label);
    if (kind) kind.string = mailKindLabels[mail.kind] ?? mail.kind;
    const time = row.getChildByName(ROW_CHILD.metaTime)?.getComponent(Label);
    if (time) time.string = this.formatTime(mail.createdAt);

    // 领取按钮：两态底色 + 文案 + 交互（已领 / busy 不响应）
    const claimed = mail.claimed;
    const action = row.getChildByName(ROW_CHILD.action) as MailRowNode | null;
    const actionG = action?.__actionG;
    if (actionG) {
      actionG.clear();
      actionG.fillColor = claimed ? config.claimedFill : config.claimFill;
      actionG.roundRect(-config.actionSize.width / 2, -config.actionSize.height / 2, config.actionSize.width, config.actionSize.height, config.actionRadius);
      actionG.fill();
    }
    const actionLabel = row.getChildByName(ROW_CHILD.actionLabel)?.getComponent(Label);
    if (actionLabel) {
      actionLabel.string = busy ? texts.claim : claimed ? texts.claimed : texts.claim;
      actionLabel.color = claimed ? config.lockedTextColor : config.actionTextColor;
    }

    // 删除按钮：附件没领画灰（点击只飘提示，服务端 50143 兜底）
    const removable = claimed || this.hasNoAttachment(mail);
    slot.__removable = removable;
    const remove = row.getChildByName(ROW_CHILD.remove) as MailRowNode | null;
    const removeG = remove?.__removeG;
    if (removeG) {
      removeG.clear();
      removeG.fillColor = removable ? config.removeFill : config.removeDisabledFill;
      removeG.roundRect(-config.removeSize.width / 2, -config.removeSize.height / 2, config.removeSize.width, config.removeSize.height, config.removeRadius);
      removeG.fill();
    }
    const removeLabel = row.getChildByName(ROW_CHILD.removeLabel)?.getComponent(Label);
    if (removeLabel) removeLabel.color = removable ? config.removeTextColor : config.removeDisabledTextColor;
  }

  /** 未读标记点骨架（两态在 fillRow 重绘） */
  private createFlag() {
    const config = layout.row;
    const node = UiHelper.createNode(ROW_CHILD.flag, config.flagPosition, config.flagSize) as MailRowNode;
    node.__flagG = node.addComponent(Graphics);
    return node as Node;
  }

  /** 来源 + 时间骨架（固定名两行，文案在 fillRow 写） */
  private createMeta() {
    const config = layout.row;
    const node = UiHelper.createNode("mail_meta", config.metaPosition, config.metaSize);
    const lineHeight = config.metaSize.height / 2;
    [ROW_CHILD.metaKind, ROW_CHILD.metaTime].forEach((name, index) => {
      node.addChild(
        UiHelper.createLabel(
          name, "", config.metaColor, config.metaFontSize,
          new Vec2(0, lineHeight / 2 - index * lineHeight),
          new Size(config.metaSize.width, lineHeight),
          Label.HorizontalAlign.RIGHT,
        ),
      );
    });
    return node;
  }

  /** 收到时间（稿的「今天 14:22」那种相对写法要读服务器时区，这里统一给绝对时间 MM-DD HH:mm） */
  private formatTime(timestamp: number): string {
    const at = new Date(timestamp);
    // 编译目标没有 ES2017 的 padStart，两位补零自己来（按长度判断，不写数值阈值）
    const pad = (value: number) => {
      const text = `${value}`;
      return text.length >= 2 ? text : `0${text}`;
    };
    return `${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
  }

  /** 附件摘要（绑定元宝 / 经验 / 物品）；没有附件就显示正文 */
  private describe(row: MailView): string {
    const parts: string[] = [];
    if (row.bindGold > 0) parts.push(texts.bindGold.split("{count}").join(`${row.bindGold}`));
    if (row.exp > 0) parts.push(texts.exp.split("{count}").join(`${row.exp}`));
    for (const item of row.attachments) {
      const name = items.get(item.goodId)?.label ?? item.goodId;
      parts.push(texts.item.split("{name}").join(name).split("{count}").join(`${item.count}`));
    }
    return parts.length > 0 ? parts.join(texts.separator) : row.body || texts.noAttachment;
  }

  /** 领取按钮骨架：回调现取当前行的邮件（绑一次，不随翻页重绑） */
  private createAction() {
    const config = layout.row;
    const node = UiHelper.createNode(ROW_CHILD.action, config.actionPosition, config.actionSize) as MailRowNode;
    node.__actionG = node.addComponent(Graphics);
    node.addChild(
      UiHelper.createLabel(
        ROW_CHILD.actionLabel, "", config.actionTextColor, config.actionFontSize,
        new Vec2(), config.actionSize,
      ),
    );
    node.on(Node.EventType.TOUCH_END, () => {
      const row = node.parent as MailRowNode | null;
      if (!row || row.__mailBusy || !row.__mailRow || row.__mailRow.claimed) return;
      void this.onClaim(row.__mailRow.id);
    }, this);
    SoundManager.bindClick(node);
    blockClickThrough(node);
    return node as Node;
  }

  /** 删除按钮骨架：回调现取当前行的邮件与可删态（绑一次） */
  private createRemove() {
    const config = layout.row;
    const node = UiHelper.createNode(ROW_CHILD.remove, config.removePosition, config.removeSize) as MailRowNode;
    node.__removeG = node.addComponent(Graphics);
    node.addChild(
      UiHelper.createLabel(
        ROW_CHILD.removeLabel, texts.remove, config.removeTextColor, config.removeFontSize,
        new Vec2(), config.removeSize,
      ),
    );
    node.on(Node.EventType.TOUCH_END, () => {
      const row = node.parent as MailRowNode | null;
      if (!row || row.__mailBusy || !row.__mailRow) return;
      this.onRemove(row.__mailRow, Boolean(row.__removable));
    }, this);
    SoundManager.bindClick(node);
    blockClickThrough(node);
    return node as Node;
  }

  /**
   * 通用小按钮（顶部那两颗）
   *
   * #1681：优先走 `ToneButton.prefab` 实例（`solidGold` / `solidStone` 两档实底），
   * 与 prefab 路径同一份外观 —— 两条路径不会再「长得不一样」。prefab 未注入时退回手画，
   * 保证降级路径仍能开窗。
   */
  private createButton(
    name: string,
    text: string,
    config: { position: Vec2; size: Size; radius: number; fill: Color; textColor: Color; fontSize: number },
    tone: ToneKey,
    enabled: boolean,
    onTap: () => void,
  ) {
    const prefab = ToneButton.getPrefab();
    if (prefab) {
      const node = instantiate(prefab);
      node.name = name;
      node.setPosition(config.position.x, config.position.y, 0);
      node.getComponent(UITransform)?.setContentSize(config.size);
      const button = node.getComponent(ToneButton);
      if (button) {
        button.setTone(tone);
        button.setText(text);
        button.setInteractable(enabled);
        if (enabled) button.onTap(onTap, this);
        return node;
      }
      node.destroy();
    }
    const node = UiHelper.createNode(name, config.position, config.size);
    const size = config.size;
    const graphics = node.addComponent(Graphics);
    graphics.roundRect(-size.width / 2, -size.height / 2, size.width, size.height, config.radius);
    graphics.fillColor = enabled ? config.fill : layout.claimAll.disabledFill;
    graphics.fill();
    node.addChild(
      UiHelper.createLabel(
        `${name}_label`,
        text,
        enabled ? config.textColor : layout.claimAll.disabledTextColor,
        config.fontSize,
        new Vec2(),
        config.size,
      ),
    );
    if (enabled) {
      node.on(Node.EventType.TOUCH_END, onTap, this);
      SoundManager.bindClick(node);
      blockClickThrough(node);
    }
    return node;
  }


  private hasNoAttachment(row: MailView): boolean {
    return row.bindGold <= 0 && row.exp <= 0 && row.attachments.length === 0;
  }

  //#endregion

  //#region 动作

  private async onRead(id: string) {
    await MailStore.read(id);
  }

  private async onClaim(id: string) {
    const result = await MailStore.claim(id);
    if (!this.isOpen()) return;
    if (result.ok) {
      GameUiHelper.createTipText(texts.claimSuccess);
      return;
    }
    GameUiHelper.createTipText(this.claimTip(result.code));
  }

  private claimTip(code: number): string {
    if (code === CODE_BAG_FULL) return texts.claimBagFull;
    if (code === CODE_ALREADY_CLAIMED) return texts.claimed;
    return texts.claimFailed;
  }

  private async onClaimAll() {
    const result = await MailStore.claimAll();
    if (!this.isOpen()) return;
    if (result.ok) {
      GameUiHelper.createTipText(this.claimAllTip(result));
      return;
    }
    GameUiHelper.createTipText(result.code === CODE_BAG_FULL ? texts.claimBagFull : texts.claimFailed);
  }

  /**
   * 一键领取飘什么字（#870）
   *
   * 一键领取是**逐封**的，所以「领了 2 封、1 封没领到」是正常结果。只说「已领取 2 封」
   * 会让玩家以为清完了 —— 而箱里还留着一封，且它多半正是背包满了的那封。
   * 三种情况分开说：全领到 / 部分领到 / 一封都没领到。
   */
  private claimAllTip(result: MailClaimAllOutcome): string {
    if (result.failedCount === 0) {
      return texts.claimAllDone.split("{count}").join(`${result.claimedCount}`);
    }
    if (result.claimedCount === 0) {
      // 一封都没领到：背包满是唯一「值得让玩家去清格子」的原因，其余给通用文案
      return result.stoppedByBag ? texts.claimAllStopped : texts.claimFailed;
    }
    return texts.claimAllPartial.split("{ok}").join(`${result.claimedCount}`).split("{fail}").join(`${result.failedCount}`);
  }

  /**
   * 删除一封邮件（稿 09 onote：**先弹确认框**，确认后才真的删）
   *
   * 不可恢复的动作不给「随手一点就没了」的机会：确定 = 走接口，取消 = 什么都不发生。
   */
  private onRemove(row: MailView, removable: boolean) {
    if (!removable) {
      GameUiHelper.createTipText(texts.removeUnclaimed);
      return;
    }
    this.closeRemoveConfirm();
    const confirm = new ConfirmDialog({
      title: texts.removeConfirmTitle,
      message: texts.removeConfirmText.split("{title}").join(row.title),
      confirmText: getText("label_confirm_ok"),
      cancelText: getText("label_confirm_cancel"),
      onConfirm: () => {
        this.removeConfirm = null;
        void this.doRemove(row.id);
      },
      onCancel: () => {
        this.removeConfirm = null;
      },
    });
    this.removeConfirm = confirm;
    // 确认框自身是全屏模态（盖住整屏并独占输入），挂 UI 层顶层
    LayerManager.addDialogToUILayer(confirm);
  }

  /** 真正删除（确认框点了「确定」才走到这里） */
  private async doRemove(id: string) {
    const result = await MailStore.remove(id);
    if (!this.isOpen()) return;
    if (!result.ok) GameUiHelper.createTipText(result.code === CODE_UNCLAIMED ? texts.removeUnclaimed : texts.removeFailed);
  }

  /** 收掉删除确认框（关邮件窗 / 再弹一封之前调用；没开着时什么也不做） */
  private closeRemoveConfirm() {
    if (this.removeConfirm && isValid(this.removeConfirm)) this.removeConfirm.destroy();
    this.removeConfirm = null;
  }

  //#endregion

  private reset() {
    this.closeRemoveConfirm();
    this.dialog = null;
    this.body = null;
    this.view = null;
    this.tabBar = null;
    // 分页 / 行池引用（场景切换后节点失效，下次 open 全量重建时重新填）
    this.page = 0;
    this.pageCount = 1;
    this.rows = [];
    this.rowHost = null;
    this.pageIndicator = null;
    this.firstPageButton = null;
    this.prevPageButton = null;
    this.nextPageButton = null;
    this.lastPageButton = null;
    this.emptyTip = null;
  }
}
