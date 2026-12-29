import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { instantiate, Node, isValid } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import MailStore from "../../core/MailStore";
import type { MailClaimAllOutcome } from "../../core/MailStore";
import SoundManager from "../../core/SoundManager";
import { items } from "../../../configs/items";
import { mailKindLabels, mailTexts as texts } from "../../../configs/mail";
import { blockClickThrough } from "../../utils/input/UiHit";
import type { MailView } from "../../utils/net/ApiModels";
import MailBody from "./MailBody";
import MailRow from "./MailRow";
import ToneButton from "../base/ToneButton";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";
import ConfirmDialog from "../shell/ConfirmDialog";
import { getText } from "../../../configs/texts";

/** 业务码（与 `common/constants/biz-code` 同值）：背包满 / 已领 / 附件没领不能删 */
const CODE_BAG_FULL = 20012;
const CODE_ALREADY_CLAIMED = 50142;
const CODE_UNCLAIMED = 50143;

/** 一屏固定 4 行；行池从 MailRow.prefab 实例化后复用 */
const PAGE_SIZE = 4;

/** 空态顺序与 `MailBody.emptyTips` 一致：loading / failed / channel / list（无频道页签，channel 不点亮） */
const EMPTY_STATE = { loading: 0, failed: 1, list: 3 } as const;

type MailRowNode = Node & {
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

/**
 * 邮件面板（#429）
 *
 * ## 文案与样式的唯一真相都在 prefab
 *
 * 标题 / 两枚抬头键 / 行内「领取」「删除」 / 四种空态 / 翻页条全部烘在 prefab。
 * TS 只做三件事：写随数据变化的数字与文本、改按钮可用性、接线。
 *
 * ## 一行一封，不做「左列表 + 右详情」
 * 邮件的正文通常就一两句，附件也能压成一行摘要 —— 再拆左右两栏只会多两次点击。
 *
 * ## 频道页签已移除
 * 编辑器精简后不再有频道页签条与未读角标；显示全量收件箱，一键领取只领当前页显示的邮件，
 * 且恒可点击。勾选「领取后自动删除」后，手动领取或一键领取成功即直接删邮件。
 *
 * ## 领取失败不清列表
 * 背包满（20012）时只飘一句提示，邮件原样留着。
 *
 * ## 已领取态
 * 服务端 `claimed` 为权威；领取后行内领取按钮文字切「已领取」并禁用置灰，删除按钮恢复。
 * 服务端仍以 50142 / 50143 兜底重复领取与附件没领的删除。
 */
export default class MailDialog extends BaseDialog {
  /** 缓存复用：关闭只隐藏整窗（含 4 行行池 + 翻页条），重开只订阅 + 重拉 */
  protected retainDialogOnClose = true;
  /** MailStore 订阅（打开期间有效） */
  private unsubscribe: (() => void) | null = null;
  /** prefab 本体引用（缺件直接 fail fast，不再代码手拼一套 UI） */
  private view: MailBody | null = null;
  /** 删除确认框（全屏模态，挂 UI 层顶层；同一时刻最多一个） */
  private removeConfirm: ConfirmDialog | null = null;
  private readonly options: MailDialogOptions;

  //#region 分页与行池

  /** 当前页（0 基） */
  private page = 0;
  /** 当前筛选下的总页数（至少 1） */
  private pageCount = 1;
  /** 从 MailRow.prefab 实例化的固定 4 行（翻页只填数据，不建不销毁） */
  private rows: Node[] = [];

  //#endregion

  constructor(options: MailDialogOptions = {}) {
    super();
    this.options = options;
  }

  /**
   * 打开 / 关闭（重复点即关闭）
   *
   * 根即整窗：`MailDialog.prefab` 直接作为 dialog 根节点入 UI 层（底板 / 关闭键 /
   * Draggable / DialogFocusRaise 全在 prefab 里），不再套空宿主与内嵌壳。
   * 缓存复用由 `retainDialogOnClose` 负责：关闭只隐藏，重开走 `onReopen` 只重订阅 + 重拉。
   */
  open() {
    this.openStaticRoot(() => this.build(), () => this.onReopen());
  }

  /** 复用已隐藏的整窗：只重新订阅 + 重拉 + 回第一页 */
  private onReopen() {
    this.page = 0;
    this.bindStore();
  }

  /** 订阅 + 重拉（首次与重开共用） */
  private bindStore() {
    if (this.unsubscribe) this.unsubscribe();
    this.unsubscribe = MailStore.onChange(() => this.render());
    MailStore.reload();
    this.render();
  }

  /** 关闭前退订 Store 并收掉删除确认框（销毁 / 隐藏由 BaseDialog.close 管） */
  protected onClose() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    this.closeRemoveConfirm();
  }

  isOpen(): boolean {
    return !!this.dialog && isValid(this.dialog) && this.dialog.active;
  }

  //#region 本体 prefab（根即整窗；#1627 / 2026-12-16 静态文案整改）

  /** 挂本体 prefab 作为 dialog 根；缺注入 / 缺件直接抛错——静态文案只有 prefab 一份，不能退回手拼 */
  private build(): Node {
    const prefab = MailBody.getPrefab();
    if (!prefab) {
      throw new Error("MailDialog.prefab 未注入：请确认 Game 场景的 mailDialogPrefab 字段已绑定（#1857 fail fast）");
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(MailBody);
    const missing = view ? view.missingRefs() : MailBody.contractFields.slice();
    if (!view || missing.length > 0) {
      node.destroy();
      throw new Error(
        `[mail-dialog] MailDialog.prefab 引用不全：请把 ${missing.join(" / ")} 拖入 MailBody 的 @property`
        + "（closeButton 拖 DialogCloseButton 里的 cc.Button，#1857 fail fast）",
      );
    }
    this.view = view;

    this.createRows();
    view.claimAll?.onTap(() => void this.onClaimAll(), this);
    view.announcement?.onTap(() => this.options.onOpenAnnouncement?.(), this);
    this.wireRows();
    this.wirePager();
    bindRootCloseButton(view.closeButton!, node);
    this.bindStore();
    return node;
  }

  /** 从 MailRow.prefab 实例化固定 4 行放进 listContent（一次建好，之后翻页只换数据） */
  private createRows() {
    const view = this.view;
    if (!view || !view.rowPrefab || !view.listContent) return;
    for (let i = 0; i < PAGE_SIZE; i++) {
      const row = instantiate(view.rowPrefab);
      const rowView = row.getComponent(MailRow);
      const missing = rowView ? rowView.missingRefs() : MailRow.contractFields.slice();
      if (!rowView || !rowView.isComplete() || missing.length > 0) {
        row.destroy();
        throw new Error(
          `[mail-dialog] MailRow.prefab 引用不全：请把 ${missing.join(" / ")} 拖入 MailRow 的 @property`
          + "（titleNode / descNode / metaKindNode / metaTimeNode / actionLabelNode 拖文字节点，"
          + "actionButton / removeButton 拖 cc.Button，#1857 fail fast）",
        );
      }
      row.active = false;
      view.listContent.addChild(row);
      this.rows.push(row);
    }
  }

  /** 行 / 领取 / 删除的闭包只绑一次；回调按行上现取的 __mailRow 判，不带旧 id */
  private wireRows() {
    for (const row of this.rows) {
      const slot = row as MailRowNode;
      const rowView = row.getComponent(MailRow);
      if (!rowView) continue;
      if (slot.__wired) continue;
      slot.__wired = true;
      row.on(Node.EventType.TOUCH_END, () => {
        const mail = slot.__mailRow;
        if (mail && !mail.read && !slot.__mailBusy) void this.onRead(mail.id);
      }, this);
      SoundManager.bindClick(row);

      const actionNode = rowView.actionButton!.node;
      actionNode.on(Node.EventType.TOUCH_END, () => {
        const mail = slot.__mailRow;
        if (!mail || slot.__mailBusy || mail.claimed) return;
        void this.onClaim(mail.id);
      }, this);
      SoundManager.bindClick(actionNode);
      blockClickThrough(actionNode);

      const removeNode = rowView.removeButton!.node;
      removeNode.on(Node.EventType.TOUCH_END, () => {
        const mail = slot.__mailRow;
        if (!mail || slot.__mailBusy) return;
        this.onRemove(mail, Boolean(slot.__removable));
      }, this);
      SoundManager.bindClick(removeNode);
      blockClickThrough(removeNode);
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
    // 未读 + 未领都算「有东西要处理」，永远是全量
    this.options.onUnreadChange?.(box ? box.unread + box.unclaimed : 0);
    const view = this.view;
    if (!view || !isValid(view.node)) return;
    this.renderHeader(box ? box.unclaimed : 0);
    const content = view.listContent;
    if (!content || !isValid(content)) return;
    this.renderPage(state);
  }

  /** 抬头：前缀是 prefab 静态字，代码只写两枚数字；一键领取恒可用（只领当前页） */
  private renderHeader(unclaimed: number) {
    const view = this.view;
    if (!view) return;
    const box = MailStore.get().data;
    const unread = view.summaryUnread;
    const claimed = view.summaryUnclaimed;
    if (unread) unread.string = `${box ? box.unread : 0}`;
    if (claimed) claimed.string = `${unclaimed}`;
    view.claimAll?.setInteractable(true);
  }

  /** 当前页显示的邮件（与行池同口径切片，一键领取只动这一页） */
  private visiblePageRows(): MailView[] {
    const visible = MailStore.visible(MailStore.get());
    const start = this.page * PAGE_SIZE;
    return visible.slice(start, start + PAGE_SIZE);
  }

  /** 「领取后自动删除」勾选行现取（编辑器未拖入 CheckRow 时按未勾选） */
  private isAutoDeleteChecked(): boolean {
    return !!this.view?.autoDeleteToggle?.isChecked();
  }

  /**
   * 切到某一页：页码夹进合法范围 → 把当前页数据填进 4 行行池 → 空行隐藏 → 刷翻页条。
   * 行节点不重建，翻页只换数据与 active。
   */
  private renderPage(state: ReturnType<typeof MailStore.get>) {
    if (this.rows.length === 0) return;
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
    this.showEmptyTip(empty ? state.loading ? EMPTY_STATE.loading : state.failed ? EMPTY_STATE.failed : EMPTY_STATE.list : -1);
    this.refreshPager();
  }

  /** 四种空态的文案全在 prefab；运行时只按当前状态点亮其中一枚 */
  private showEmptyTip(which: number) {
    const tips = this.view?.emptyTips ?? [];
    tips.forEach((tip, index) => active(tip, index === which));
  }

  /**
   * 给行池填一封邮件：只写动态文本 / 改按钮可用性，不建节点、不写颜色字号。
   * 底板、文字样式与按钮外观全由 `MailRow.prefab` 静态节点提供；
   * 领取后行内按钮文字切 `actionClaimed` 并靠 interactable=false 置灰。
   */
  private fillRow(row: Node, mail: MailView, busy: boolean) {
    const slot = row as MailRowNode;
    const rowView = row.getComponent(MailRow);
    if (!rowView) return;
    slot.__mailRow = mail;
    slot.__mailBusy = busy;

    const title = rowView.titleLabel;
    if (title) title.string = mail.title;

    const summary = this.describe(mail);
    const desc = rowView.descLabel;
    if (desc) desc.string = summary;

    const kind = rowView.metaKindLabel;
    if (kind) kind.string = mailKindLabels[mail.kind] ?? mail.kind;
    const time = rowView.metaTimeLabel;
    if (time) time.string = this.formatTime(mail.createdAt);

    const claimed = mail.claimed;
    const actionLabel = rowView.actionLabel;
    if (actionLabel) actionLabel.string = claimed ? texts.actionClaimed : texts.actionClaim;
    const action = rowView.actionButton;
    if (action) action.interactable = !claimed && !busy;

    // 删除按钮：未领取置灰、领取后恢复
    slot.__removable = claimed;
    const remove = rowView.removeButton;
    if (remove) remove.interactable = claimed && !busy;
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

  /** 附件摘要（绑定元宝 / 经验 / 物品）；无附件且无正文时返回空串 */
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

  //#endregion

  //#region 动作

  private async onRead(id: string) {
    await MailStore.read(id);
  }

  private async onClaim(id: string) {
    const autoDelete = this.isAutoDeleteChecked();
    const result = await MailStore.claim(id);
    if (!this.isOpen()) return;
    if (!result.ok) {
      GameUiHelper.createTipText(this.claimTip(result.code));
      return;
    }
    if (autoDelete) {
      const removed = await MailStore.remove(id);
      if (!this.isOpen()) return;
      if (!removed.ok) {
        GameUiHelper.createTipText(texts.removeFailed);
        return;
      }
    }
    GameUiHelper.createTipText(texts.claimSuccess);
  }

  private claimTip(code: number): string {
    if (code === CODE_BAG_FULL) return texts.claimBagFull;
    if (code === CODE_ALREADY_CLAIMED) return texts.alreadyClaimed;
    return texts.claimFailed;
  }

  /** 一键领取：只领当前页显示的邮件，勾了自动删除则领成功一封删一封 */
  private async onClaimAll() {
    const ids = this.visiblePageRows().filter((mail) => !mail.claimed).map((mail) => mail.id);
    if (ids.length === 0) return;
    const result = await MailStore.claimAll(ids, this.isAutoDeleteChecked());
    if (!this.isOpen()) return;
    if (!result.ok) {
      GameUiHelper.createTipText(result.code === CODE_BAG_FULL ? texts.claimBagFull : texts.claimFailed);
      return;
    }
    if (result.claimedCount === 0 && result.failedCount === 0) return;
    GameUiHelper.createTipText(this.claimAllTip(result));
    if ((result.removeFailedCount ?? 0) > 0) GameUiHelper.createTipText(texts.removeFailed);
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

  protected reset() {
    this.closeRemoveConfirm();
    this.view = null;
    this.page = 0;
    this.pageCount = 1;
    this.rows = [];
  }
}
