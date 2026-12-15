import { Color, Graphics, Label, Layout, Node, ScrollView, Size, UITransform, Vec2, instantiate, isValid } from "cc";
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
import { clearChildren } from "../../utils/node/NodeTree";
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

  constructor(options: MailDialogOptions = {}) {
    this.options = options;
  }

  /** 打开 / 关闭（重复点即关闭） */
  open() {
    if (this.isOpen()) {
      this.close();
      return;
    }
    if (this.dialog && !isValid(this.dialog)) this.reset();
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
    this.unsubscribe = MailStore.onChange(() => this.render());
    // 每次打开都重拉：邮件是「有没有新的」这件事，缓存一份没有意义
    MailStore.reload();
    this.render();
  }

  close() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    if (this.dialog && isValid(this.dialog)) this.dialog.destroy();
    this.reset();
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
    // prefab 路径：静态件只写文案 / 两态 / 角标，动态行仍重建到实体视口里
    const view = this.view;
    if (view) {
      this.renderHeaderPrefab(box ? box.unclaimed : 0);
      this.paintTabs();
      this.refreshTabDots();
      const content = view.listContent;
      if (!content || !isValid(content)) return;
      clearChildren(content);
      this.fillList(content, state);
      return;
    }
    const body = this.body;
    if (!body || !isValid(body)) return;
    clearChildren(body);
    this.renderHeader(body, box ? box.unclaimed : 0);
    this.renderTabs(body);
    const list = GameUiHelper.createScrollView(layout.list.name, layout.list.position, layout.list.size);
    body.addChild(list);
    const content = list.getComponent(ScrollView)?.content;
    if (!content) return;
    const layoutComponent = content.getComponent(Layout);
    if (layoutComponent) layoutComponent.spacingY = layout.row.gap;
    this.fillList(content, state);
  }

  /**
   * 填邮件行（两条路径共用：行都是数据驱动的，一行五件全由 `createRow` 现建）
   *
   * 空态分三种（整箱为空 / 这一栏为空 / 加载失败），文案与旧版一致。
   */
  private fillList(content: Node, state: ReturnType<typeof MailStore.get>) {
    const box = state.data;
    const rows = MailStore.visible(state);
    if (rows.length === 0) {
      // 两种空要分开：整箱为空 vs 这一栏为空（后者切到「全部」还能看到别的）
      const text = state.loading
        ? texts.loading
        : state.failed
          ? texts.failed
          : box && box.mails.length > 0
            ? texts.emptyChannel
            : texts.emptyList;
      content.addChild(
        UiHelper.createLabel(
          "mail_empty_text",
          text,
          layout.row.descColor,
          layout.row.titleFontSize,
          new Vec2(),
          layout.list.size,
        ),
      );
      return;
    }
    for (const row of rows) content.addChild(this.createRow(row, state.busyId === row.id || state.busyId === "*"));
  }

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

  /** 一封邮件：标题（未读更亮）+ 附件摘要 / 正文 + 领取 + 删除 */
  private createRow(row: MailView, busy: boolean) {
    const config = layout.row;
    const node = createRoundedPanel(
      `mail_row_${row.id}`,
      config.size,
      row.read ? config.fill : config.unreadFill,
      row.read ? config.border : config.unreadBorder,
      config.radius,
    );
    const title = UiHelper.createLabel(
      `mail_title_${row.id}`,
      row.title,
      row.read ? config.titleColor : config.unreadTitleColor,
      config.titleFontSize,
      config.titlePosition,
      config.titleSize,
      Label.HorizontalAlign.LEFT,
    );
    title.getComponent(Label).overflow = Label.Overflow.SHRINK;
    node.addChild(title);
    const desc = UiHelper.createLabel(
      `mail_desc_${row.id}`,
      this.describe(row),
      config.descColor,
      config.descFontSize,
      config.descPosition,
      config.descSize,
      Label.HorizontalAlign.LEFT,
    );
    desc.getComponent(Label).overflow = Label.Overflow.CLAMP;
    node.addChild(desc);
    node.addChild(this.createFlag(row));
    node.addChild(this.createMeta(row));
    node.addChild(this.createAction(row, busy));
    node.addChild(this.createRemove(row, busy));
    // 点行标已读（已读的行不用再请求）
    if (!row.read && !busy) {
      node.on(Node.EventType.TOUCH_END, () => void this.onRead(row.id), this);
      SoundManager.bindClick(node);
    }
    return node;
  }

  /**
   * 未读标记点（稿 09-mail 的 `.flag`）：未读 = 金色实心，已读 = 一圈弱线空心
   *
   * 与行底色两套信号叠用是有意的：底色在满屏列表里要扫一眼才看得出，
   * 左边一个点亮的小金点在同一列上排下去，一眼就知道上面几封没读。
   */
  private createFlag(row: MailView) {
    const config = layout.row;
    const node = UiHelper.createNode(`mail_flag_${row.id}`, config.flagPosition, config.flagSize);
    const graphics = node.addComponent(Graphics);
    const radius = config.flagSize.width / 2;
    if (row.read) {
      // 已读：一圈 1px 级 stroke 实机不渲染（引擎坑），改为小一号的实心暗点
      graphics.fillColor = config.flagOffColor;
      graphics.circle(0, 0, radius * 0.45);
      graphics.fill();
    } else {
      graphics.fillColor = config.flagColor;
      graphics.circle(0, 0, radius);
      graphics.fill();
    }
    return node;
  }

  /**
   * 来源与时间（稿 `.meta`：右对齐两行，贴在两枚按钮左边）
   *
   * 上一行来源标签取 `mailKindLabels`（服务端 `kind` 的中文，映射不到就原样显示），
   * 下一行是收到时间 `MM-DD HH:mm`。
   */
  private createMeta(row: MailView) {
    const config = layout.row;
    const node = UiHelper.createNode(`mail_meta_${row.id}`, config.metaPosition, config.metaSize);
    const lineHeight = config.metaSize.height / 2;
    const lines = [mailKindLabels[row.kind] ?? row.kind, this.formatTime(row.createdAt)];
    lines.forEach((text, index) => {
      node.addChild(
        UiHelper.createLabel(
          `mail_meta_${index === 0 ? "kind" : "time"}_${row.id}`,
          text,
          config.metaColor,
          config.metaFontSize,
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

  /** 领取按钮：可领（绿）/ 已领（灰，不绑点击） */
  private createAction(row: MailView, busy: boolean) {
    const config = layout.row;
    const node = UiHelper.createNode(`mail_action_${row.id}`, config.actionPosition, config.actionSize);
    const size = config.actionSize;
    const graphics = node.addComponent(Graphics);
    graphics.roundRect(-size.width / 2, -size.height / 2, size.width, size.height, config.actionRadius);
    graphics.fillColor = row.claimed ? config.claimedFill : config.claimFill;
    graphics.fill();
    node.addChild(
      UiHelper.createLabel(
        `mail_action_label_${row.id}`,
        busy ? texts.claim : row.claimed ? texts.claimed : texts.claim,
        row.claimed ? config.lockedTextColor : config.actionTextColor,
        config.actionFontSize,
        new Vec2(),
        config.actionSize,
      ),
    );
    if (!row.claimed && !busy) {
      node.on(Node.EventType.TOUCH_END, () => void this.onClaim(row.id), this);
      SoundManager.bindClick(node);
      blockClickThrough(node);
    }
    return node;
  }

  /** 删除按钮：附件没领画灰（点了给一句提示，不静默失败） */
  private createRemove(row: MailView, busy: boolean) {
    const config = layout.row;
    const removable = row.claimed || this.hasNoAttachment(row);
    const node = UiHelper.createNode(`mail_remove_${row.id}`, config.removePosition, config.removeSize);
    const size = config.removeSize;
    const graphics = node.addComponent(Graphics);
    graphics.roundRect(-size.width / 2, -size.height / 2, size.width, size.height, config.removeRadius);
    graphics.fillColor = removable ? config.removeFill : config.removeDisabledFill;
    graphics.fill();
    node.addChild(
      UiHelper.createLabel(
        `mail_remove_label_${row.id}`,
        texts.remove,
        removable ? config.removeTextColor : config.removeDisabledTextColor,
        config.removeFontSize,
        new Vec2(),
        config.removeSize,
      ),
    );
    if (!busy) {
      node.on(Node.EventType.TOUCH_END, () => void this.onRemove(row, removable), this);
      SoundManager.bindClick(node);
      blockClickThrough(node);
    }
    return node;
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
  }
}
