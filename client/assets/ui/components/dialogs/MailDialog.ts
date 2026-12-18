import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { Button, Label, Node, isValid } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import MailStore from "../../core/MailStore";
import type { MailClaimAllOutcome } from "../../core/MailStore";
import SoundManager from "../../core/SoundManager";
import { items } from "../../../configs/items";
import { mailKindLabels, mailTexts as texts } from "../../../configs/mail";
import type { MailChannelKey } from "../../../configs/mail";
import { blockClickThrough } from "../../utils/input/UiHit";
import { hideStaticPreview } from "../../utils/node/NodeTree";
import type { MailView } from "../../utils/net/ApiModels";
import MailBody from "./MailBody";
import TabStrip from "./TabStrip";
import ToneButton from "../common/ToneButton";
import { createStaticDialogHost, mountShellBody } from "./dialog-kit";
import ConfirmDialog from "./ConfirmDialog";
import { getText } from "../../../configs/texts";

/** 业务码（与 `common/constants/biz-code` 同值）：背包满 / 已领 / 附件没领不能删 */
const CODE_BAG_FULL = 20012;
const CODE_ALREADY_CLAIMED = 50142;
const CODE_UNCLAIMED = 50143;

/** 弹窗名（仅作节点名 / 节点前缀，不是文案） */
const DIALOG_NAME = "mail_dialog";
/** 一屏固定 4 行；未读角标超过 9 写「9+」（走 prefab 的 Dot 组件） */
const PAGE_SIZE = 4;
const DOT_CAP = 9;

/** 行内固定子件名：两态底板 / 两态文字都在 prefab 里，运行时只切 active */
const ROW = {
  plateRead: "mail_plate_read",
  plateUnread: "mail_plate_unread",
  flagRead: "mail_flag_read",
  flagUnread: "mail_flag_unread",
  titleRead: "mail_title_read",
  titleUnread: "mail_title_unread",
  desc: "mail_desc",
  descNone: "mail_desc_none",
  metaKind: "mail_meta_kind",
  metaTime: "mail_meta_time",
  action: "mail_action",
  actionBgClaim: "mail_action_bg_claim",
  actionBgClaimed: "mail_action_bg_claimed",
  actionLabelClaim: "mail_action_label_claim",
  actionLabelClaimed: "mail_action_label_claimed",
  remove: "mail_remove",
  removeBgOn: "mail_remove_bg_on",
  removeBgOff: "mail_remove_bg_off",
  removeLabelOn: "mail_remove_label_on",
  removeLabelOff: "mail_remove_label_off",
} as const;

/** 空态顺序与 `MailBody.emptyTips` 一致：loading / failed / channel / list */
const EMPTY_STATE = { loading: 0, failed: 1, channel: 2, list: 3 } as const;

type MailRowNode = Node & {
  __mailId?: string;
  __mailRow?: MailView | null;
  __mailBusy?: boolean;
  __removable?: boolean;
  __wired?: boolean;
};

/** 弹窗对外要的两件事：未读数回给入口红点、公告板由持有方打开 */
export interface MailDialogOptions {
  /** 未读数变化（入口小红点由持有方画，本类不关心红点长什么样） */
  onUnreadChange?: (unread: number) => void;
  /** 打开公告板（公告板块从邮件面板进，见 SmallMap 的入口注释） */
  onOpenAnnouncement?: () => void;
}

function active(node: Node | null | undefined, on: boolean) {
  if (node && isValid(node)) node.active = on;
}

function child(node: Node, name: string): Node | null {
  return node.getChildByName(name);
}

function label(node: Node, name: string): Label | null {
  return child(node, name)?.getComponent(Label) ?? null;
}

/**
 * 邮件面板（#429，频道化 #436）
 *
 * ## 文案与样式的唯一真相都在 prefab
 *
 * 标题 / 页签顺序与文案 / 两枚抬头键 / 行内「领取」「已领取」「删除」 / 四种空态 /
 * 翻页条五件全部烘在 `MailDialog.prefab`。原先 `mail.ts` 持有这些静态字、运行时再覆盖
 * prefab 一份，等于给界面留了两个真相 —— 编辑器里改了也白改。现在 TS 只做三件事：
 * 写随数据变化的数字与文本、切 prefab 里的两态节点、接线。
 *
 * ## 一行一封，不做「左列表 + 右详情」
 * 邮件的正文通常就一两句，附件也能压成一行摘要 —— 再拆左右两栏只会多两次点击。
 *
 * ## 频道页签只筛不请求
 * 服务端一次给全量 + 每个频道的角标，切页签是纯本地动作；角标画在页签右上角。
 *
 * ## 一键领取跟着页签走
 * 在「奖励」页签点一键领取只领奖励那栏，不误伤社交 / 战斗通知。
 *
 * ## 领取失败不清列表
 * 背包满（20012）时只飘一句提示，邮件原样留着。
 *
 * ## 已领的邮件也能删
 * 附件没领的删不掉（服务端 50143，客户端先把按钮画灰并给提示）。
 */
export default class MailDialog {
  private dialog: Node | null = null;
  /** MailStore 订阅（打开期间有效） */
  private unsubscribe: (() => void) | null = null;
  /** prefab 本体引用（缺件直接 fail fast，不再代码手拼一套 UI） */
  private view: MailBody | null = null;
  /** 频道页签条（静态锚点；文案与顺序从 prefab 的 TabStrip.keys 读） */
  private tabBar: TabStrip | null = null;
  /** 删除确认框（全屏模态，挂 UI 层顶层；同一时刻最多一个） */
  private removeConfirm: ConfirmDialog | null = null;
  private readonly options: MailDialogOptions;

  //#region 分页与行池（#2214 治打开卡顿，同商城卡片池）

  /** 当前页（0 基） */
  private page = 0;
  /** 当前筛选下的总页数（至少 1） */
  private pageCount = 1;
  /** prefab 里烘好的固定 4 行（翻页只填数据，不建不销毁） */
  private rows: Node[] = [];
  /** 静态预览样例只隐藏一次（重开不再扫） */
  private previewHidden = false;

  //#endregion

  constructor(options: MailDialogOptions = {}) {
    this.options = options;
  }

  /**
   * 打开 / 关闭（重复点即关闭）
   *
   * 缓存复用：整窗（含 4 行行池 + 翻页条）只在首次打开时 instantiate，关闭只隐藏；
   * 重开只重新订阅 + 重拉 + 填数据。场景切换销毁后走全量重建。
   */
  open() {
    if (this.isOpen()) {
      this.close();
      return;
    }
    if (this.dialog && isValid(this.dialog)) {
      this.dialog.active = true;
      LayerManager.addDialogToUILayer(this.dialog);
      this.bindStore();
      this.page = 0;
      return;
    }
    this.reset();
    // 空宿主只承载层级 / 置顶；标题、尺寸、底板全在本体 prefab 的内嵌壳里
    const host = createStaticDialogHost(DIALOG_NAME);
    blockClickThrough(host);
    LayerManager.addDialogToUILayer(host);
    this.dialog = host;
    this.mountPrefab(host);
    this.bindStore();
  }

  /** 订阅 + 重拉（首次与重开共用） */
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
    this.closeRemoveConfirm();
    // 缓存复用：只隐藏，保留整窗节点与行池引用；场景切换销毁后 open 会重建
    if (this.dialog && isValid(this.dialog)) {
      this.dialog.active = false;
    }
  }

  isOpen(): boolean {
    return !!this.dialog && isValid(this.dialog) && this.dialog.active;
  }

  //#region 本体 prefab（#1627 / 2026-12-16 静态文案整改）

  /** 挂本体 prefab；缺注入 / 缺件直接抛错——静态文案只有 prefab 一份，不能退回手拼 */
  private mountPrefab(host: Node) {
    const prefab = MailBody.getPrefab();
    if (!prefab) throw new Error("MailDialog: Game.mailDialogPrefab is not injected");
    const node = mountPrefab(prefab);
    const view = node.getComponent(MailBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("MailDialog: prefab @property refs incomplete (rows / emptyTips / pager)");
    }
    this.view = view;
    this.rows = view.rows.filter((row) => !!row && isValid(row));
    host.addChild(node);
    blockClickThrough(node);
    // 内嵌壳：只把开关 / 拖拽 / 置顶接到宿主，不写标题与尺寸（那两样在 prefab 里）
    mountShellBody(node, host);

    const bar = view.tabBar;
    if (!bar) throw new Error("MailDialog: prefab has no TabStrip");
    this.tabBar = bar;
    // 文案 / 顺序读 prefab，代码只按 key 接回调（TabStrip.bindStatic 不写文字与摆位）
    bar.bindStatic({
      active: MailStore.get().channel,
      namePrefix: DIALOG_NAME,
      onSelect: (key) => MailStore.setChannel(key as MailChannelKey),
    });
    view.claimAll?.onTap(() => void this.onClaimAll(), this);
    view.announcement?.onTap(() => this.options.onOpenAnnouncement?.(), this);
    this.wireRows();
    this.wirePager();
  }

  /** 行 / 领取 / 删除的闭包只绑一次；回调按行上现取的 __mailRow 判，不带旧 id */
  private wireRows() {
    for (const row of this.rows) {
      const slot = row as MailRowNode;
      if (slot.__wired) continue;
      slot.__wired = true;
      row.on(Node.EventType.TOUCH_END, () => {
        const mail = slot.__mailRow;
        if (mail && !mail.read && !slot.__mailBusy) void this.onRead(mail.id);
      }, this);
      SoundManager.bindClick(row);

      const action = child(row, ROW.action);
      if (action) {
        action.on(Node.EventType.TOUCH_END, () => {
          const mail = slot.__mailRow;
          if (!mail || slot.__mailBusy || mail.claimed) return;
          void this.onClaim(mail.id);
        }, this);
        SoundManager.bindClick(action);
        blockClickThrough(action);
      }
      const remove = child(row, ROW.remove);
      if (remove) {
        remove.on(Node.EventType.TOUCH_END, () => {
          const mail = slot.__mailRow;
          if (!mail || slot.__mailBusy) return;
          this.onRemove(mail, Boolean(slot.__removable));
        }, this);
        SoundManager.bindClick(remove);
        blockClickThrough(remove);
      }
    }
  }

  /** 翻页条五件也是 prefab 实体：按钮只接线，页码两个数字由运行时写 */
  private wirePager() {
    const view = this.view;
    if (!view) return;
    const first = view.pagerFirst?.getComponent(ToneButton);
    const prev = view.pagerPrev?.getComponent(ToneButton);
    const next = view.pagerNext?.getComponent(ToneButton);
    const last = view.pagerLast?.getComponent(ToneButton);
    first?.onTap(() => this.gotoPage(0), this);
    prev?.onTap(() => this.gotoPage(this.page - 1), this);
    next?.onTap(() => this.gotoPage(this.page + 1), this);
    last?.onTap(() => this.gotoPage(this.pageCount - 1), this);
  }

  //#endregion

  //#region 渲染

  private render() {
    const state = MailStore.get();
    const box = state.data;
    // 未读 + 未领都算「有东西要处理」，永远是全量而不是当前频道
    this.options.onUnreadChange?.(box ? box.unread + box.unclaimed : 0);
    const view = this.view;
    if (!view || !isValid(view.node)) return;
    this.renderHeader(box ? box.unclaimed : 0);
    this.paintTabs();
    this.refreshTabDots();
    const content = view.listContent;
    if (!content || !isValid(content)) return;
    if (!this.previewHidden) {
      // prefab 里的静态首屏样例编辑器可见；运行时只藏一次，不碰真正的行池
      hideStaticPreview(content);
      this.previewHidden = true;
    }
    this.renderPage(state);
  }

  /** 抬头：前缀是 prefab 静态字，代码只写两枚数字 + 一键领取的可用性 */
  private renderHeader(unclaimed: number) {
    const view = this.view;
    if (!view) return;
    const box = MailStore.get().data;
    const unread = view.summaryUnread;
    const claimed = view.summaryUnclaimed;
    if (unread) unread.string = `${box ? box.unread : 0}`;
    if (claimed) claimed.string = `${unclaimed}`;
    view.claimAll?.setInteractable(this.unclaimedIn(MailStore.get().channel) > 0);
  }

  /** 页签两态（底与字色由 TabItem 按 prefab 字段画，这里只切 key） */
  private paintTabs() {
    this.tabBar?.paint(MailStore.get().channel);
  }

  /**
   * 未读角标：`all` 用全量、其余用各自频道的数字；0 就整块隐藏。
   * 键顺序来自 prefab 的 TabStrip.keys，界面文案与顺序都不再经过 TS。
   */
  private refreshTabDots() {
    const view = this.view;
    const bar = this.tabBar;
    if (!view || !bar) return;
    const state = MailStore.get();
    const counts = new Map<string, number>();
    for (const summary of state.data?.channels ?? []) counts.set(summary.channel, summary.unread);
    const total = state.data?.unread ?? 0;
    for (const key of bar.boundKeys) {
      const channel = key as MailChannelKey;
      const unread = channel === "all" ? total : (counts.get(channel) ?? 0);
      view.setDot(channel, unread <= 0 ? null : unread > DOT_CAP ? texts.dotOverflow : `${unread}`);
    }
  }

  /**
   * 切到某一页：页码夹进合法范围 → 把当前页数据填进 prefab 行池 → 空行隐藏 → 刷翻页条。
   * 行节点不重建，切频道 / 翻页只换数据与 active。
   */
  private renderPage(state: ReturnType<typeof MailStore.get>) {
    if (this.rows.length === 0) return;
    const box = state.data;
    const visible = MailStore.visible(state);
    this.pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
    this.page = Math.min(Math.max(this.page, 0), this.pageCount - 1);
    const start = this.page * PAGE_SIZE;
    const pageRows = visible.slice(start, start + PAGE_SIZE);
    const empty = pageRows.length === 0;
    this.rows.forEach((row, index) => {
      if (!isValid(row)) return;
      const mail = pageRows[index];
      active(row, Boolean(mail));
      if (mail) this.fillRow(row, mail, state.busyId === mail.id || state.busyId === "*");
    });
    this.showEmptyTip(empty ? state.loading ? EMPTY_STATE.loading : state.failed ? EMPTY_STATE.failed : box && box.mails.length > 0 ? EMPTY_STATE.channel : EMPTY_STATE.list : -1);
    this.refreshPager();
  }

  /** 四种空态的文案全在 prefab；运行时只按当前状态点亮其中一枚 */
  private showEmptyTip(which: number) {
    const tips = this.view?.emptyTips ?? [];
    tips.forEach((tip, index) => active(tip, index === which));
  }

  /**
   * 给 prefab 行池填一封邮件：只写动态文本 / 切两态节点 / 改交互，不建节点、不写颜色字号。
   * 底板、未读点、标题两态色、领取/删除两态底与字，全部由 prefab 静态节点提供。
   */
  private fillRow(row: Node, mail: MailView, busy: boolean) {
    const slot = row as MailRowNode;
    slot.__mailId = mail.id;
    slot.__mailRow = mail;
    slot.__mailBusy = busy;

    const read = mail.read;
    active(child(row, ROW.plateRead), read);
    active(child(row, ROW.plateUnread), !read);
    active(child(row, ROW.flagRead), read);
    active(child(row, ROW.flagUnread), !read);

    // 两态标题各有各的字色，翻页复用时两枚都写，active 只决定显示哪一枚
    const readTitle = label(row, ROW.titleRead);
    const unreadTitle = label(row, ROW.titleUnread);
    if (readTitle) readTitle.string = mail.title;
    if (unreadTitle) unreadTitle.string = mail.title;

    const summary = this.describe(mail);
    const desc = label(row, ROW.desc);
    if (desc) desc.string = summary;
    active(child(row, ROW.desc), summary.length > 0);
    active(child(row, ROW.descNone), summary.length === 0);

    const kind = label(row, ROW.metaKind);
    if (kind) kind.string = mailKindLabels[mail.kind] ?? mail.kind;
    const time = label(row, ROW.metaTime);
    if (time) time.string = this.formatTime(mail.createdAt);

    const claimed = mail.claimed;
    active(child(row, ROW.actionBgClaim), !claimed);
    active(child(row, ROW.actionBgClaimed), claimed);
    active(child(row, ROW.actionLabelClaim), !claimed);
    active(child(row, ROW.actionLabelClaimed), claimed);
    const action = child(row, ROW.action)?.getComponent(Button);
    if (action) action.interactable = !claimed && !busy;

    const removable = claimed || this.hasNoAttachment(mail);
    slot.__removable = removable;
    active(child(row, ROW.removeBgOn), removable);
    active(child(row, ROW.removeBgOff), !removable);
    active(child(row, ROW.removeLabelOn), removable);
    active(child(row, ROW.removeLabelOff), !removable);
    const remove = child(row, ROW.remove)?.getComponent(Button);
    if (remove) remove.interactable = !busy;
  }

  /** 收到时间：统一绝对时间 MM-DD HH:mm（不读服务器时区假设） */
  private formatTime(timestamp: number): string {
    const at = new Date(timestamp);
    const pad = (value: number) => {
      const text = `${value}`;
      return text.length >= 2 ? text : `0${text}`;
    };
    return `${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
  }

  /** 附件摘要（绑定元宝 / 经验 / 物品）；无附件且无正文时返回空串，交给 prefab 的「无附件」 */
  private describe(row: MailView): string {
    const parts: string[] = [];
    if (row.bindGold > 0) parts.push(texts.bindGold.split("{count}").join(`${row.bindGold}`));
    if (row.exp > 0) parts.push(texts.exp.split("{count}").join(`${row.exp}`));
    for (const item of row.attachments) {
      const name = items.get(item.goodId)?.label ?? item.goodId;
      parts.push(texts.item.split("{name}").join(name).split("{count}").join(`${item.count}`));
    }
    return parts.length > 0 ? parts.join(texts.separator) : row.body || "";
  }

  /** 切页（夹范围后只重填，不重建节点） */
  private gotoPage(page: number) {
    this.page = Math.min(Math.max(page, 0), this.pageCount - 1);
    this.renderPage(MailStore.get());
  }

  /** 页码两个数字是唯一需要运行时写的翻页文字；按钮文字与可用性外观都在 prefab / ToneButton 里 */
  private refreshPager() {
    const view = this.view;
    if (!view) return;
    const pageNumber = view.pageNumber;
    const pageTotal = view.pageTotal;
    if (pageNumber) pageNumber.string = `${this.page + 1}`;
    if (pageTotal) pageTotal.string = `${this.pageCount}`;
    const atFirst = this.page <= 0;
    const atLast = this.page >= this.pageCount - 1;
    this.setPageButtonEnabled(view.pagerFirst?.getComponent(ToneButton), !atFirst);
    this.setPageButtonEnabled(view.pagerPrev?.getComponent(ToneButton), !atFirst);
    this.setPageButtonEnabled(view.pagerNext?.getComponent(ToneButton), !atLast);
    this.setPageButtonEnabled(view.pagerLast?.getComponent(ToneButton), !atLast);
  }

  private setPageButtonEnabled(button: ToneButton | null | undefined, enabled: boolean) {
    button?.setInteractable(enabled);
  }

  /** 当前页签下有多少封待领（`all` 用全局数字） */
  private unclaimedIn(channel: MailChannelKey): number {
    const box = MailStore.get().data;
    if (!box) return 0;
    if (channel === "all") return box.unclaimed;
    return box.channels.find((item) => item.channel === channel)?.unclaimed ?? 0;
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
    if (code === CODE_ALREADY_CLAIMED) return texts.alreadyClaimed;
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
   * 一键领取飘什么字（#870）：逐封领取，全成功 / 部分成功 / 一封没领到分开说。
   * 这里的内容由本次领取结果决定，属于必须运行时写入的文字。
   */
  private claimAllTip(result: MailClaimAllOutcome): string {
    if (result.failedCount === 0) {
      return texts.claimAllDone.split("{count}").join(`${result.claimedCount}`);
    }
    if (result.claimedCount === 0) {
      return result.stoppedByBag ? texts.claimAllStopped : texts.claimFailed;
    }
    return texts.claimAllPartial.split("{ok}").join(`${result.claimedCount}`).split("{fail}").join(`${result.failedCount}`);
  }

  /** 删除一封：先弹确认框，确认后才真的删（不可逆动作不给随手一点的机会） */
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
    this.view = null;
    this.tabBar = null;
    this.page = 0;
    this.pageCount = 1;
    this.rows = [];
    this.previewHidden = false;
  }
}
