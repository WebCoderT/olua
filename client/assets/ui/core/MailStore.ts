import { GameMailApi, RoleApi } from "../utils/net/Api";
import type { MailBox, MailView } from "../utils/net/ApiModels";
import StorageManager from "./StorageManager";
import RoleUIManager from "./RoleUIManager";

/** 背包满（与 `common/constants/biz-code` 同值） */
const CODE_BAG_FULL = 20012;

/** 邮件仓的本地状态 */
export interface MailState {
  /** 服务端给的整份收件箱（null = 还没取到） */
  data: MailBox | null;
  /** 正在请求（列表显示「正在取邮件…」而不是「空箱子」） */
  loading: boolean;
  /** 上一次请求失败了（显示「没取到」，不装作「一封邮件都没有」） */
  failed: boolean;
  /** 正在处理的邮件 id（防连点；空串 = 空闲） */
  busyId: string;
}

/** 一次「有反馈」的操作结果（弹窗据此决定飘什么字） */
export interface MailActionResult {
  ok: boolean;
  /** 业务码：0 成功 / 20012 背包满 / 50142 已领 / 50143 附件没领不能删 */
  code: number;
}

/**
 * 一键领取的结果（多几个字段：领了几封、有没有被背包挡、几封没领到）
 *
 * `failedCount` 来自服务端的失败清单（#870）：一键领取是**逐封**的，一封失败
 * 不影响其他封 —— 所以「领了 3 封 + 2 封没领到」是一种合法结果，不是失败。
 */
export interface MailClaimAllOutcome extends MailActionResult {
  claimedCount: number;
  stoppedByBag: boolean;
  /** 没领到的封数（0 = 全部领到） */
  failedCount: number;
  /** 勾选自动删除时删失败的封数（领取已落账，邮件原样留着） */
  removeFailedCount?: number;
}

/**
 * 邮件仓（#429）
 *
 * 与成就 / 排行榜同一取向：**整份快照、不缓存**。`GET /mails/me` 一次给全量，
 * 领取 / 已读 / 删除也都返回整份，所以成功路径直接覆盖，不需要本地拼装，
 * 也不会出现「刚领完那封还显示未领」。
 *
 * 失败路径反过来：**只清 `busyId`，状态原样保留**。背包满（20012）时玩家清完格子
 * 直接再点一次就行，界面不该因为一次失败变成空列表 —— 那会让人以为邮件丢了。
 *
 * ## 频道不参与请求（#436）
 * 服务端一次给全量 + 每个频道的角标；客户端页签条已移除，只显示全量收件箱，
 * 一键领取只领当前页显示的邮件。小结与入口红点永远按全量算。
 */
export default class MailStore {
  private static state: MailState = {
    data: null,
    loading: false,
    failed: false,
    busyId: "",
  };
  private static listeners: Array<() => void> = [];

  static get(): MailState {
    return this.state;
  }

  /** 当前要显示的邮件（全量） */
  static visible(state: MailState = MailStore.state): MailView[] {
    return state.data?.mails ?? [];
  }

  /** 重拉（打开面板 / 领取后补一次都走这里；正在拉的请求不叠加） */
  static reload(): void {
    if (this.state.loading) return;
    void this.load();
  }

  /** 标已读（打开一封邮件时调；重复标服务端不会改写第一次的时刻） */
  static async read(id: string): Promise<MailActionResult> {
    return this.run(id, async () => GameMailApi.read(id));
  }

  /** 领一封的附件（服务端已发奖，回执只带收件箱，本地角色快照要另行对齐） */
  static async claim(id: string): Promise<MailActionResult> {
    const result = await this.run(id, async () => GameMailApi.claim(id));
    if (result.ok) await this.syncRoleAfterClaim();
    return result;
  }

  /** 删一封（附件没领会被服务端拒掉，50143） */
  static async remove(id: string): Promise<MailActionResult> {
    return this.run(id, async () => GameMailApi.remove(id));
  }

  /**
   * 一键领取指定几封（当前页显示的邮件），逐封独立；`autoDelete` 时领成功立即删
   *
   * 服务端 `POST /mails/claim-all` 只支持按频道领全量，没有「按邮件 id 领」的口子；
   * 当前页要只领这一页，就逐封走 `POST /mails/:id/claim`（每封独立事务，一封失败不拖累其他封）。
   * 每次成功响应都带回整份收件箱快照，直接覆盖，不本地拼装。
   *
   * `busyId` 用 `"*"` 占位：它和单封操作互斥（同一封邮件被两条路径同时发奖是完全可以避免的）。
   */
  static async claimAll(ids: string[], autoDelete = false): Promise<MailClaimAllOutcome> {
    const empty: MailClaimAllOutcome = { ok: true, code: 0, claimedCount: 0, stoppedByBag: false, failedCount: 0, removeFailedCount: 0 };
    if (this.state.busyId || ids.length === 0) return empty;
    this.state = { ...this.state, busyId: "*" };
    this.emit();
    let box: MailBox | null = this.state.data;
    let claimedCount = 0;
    let failedCount = 0;
    let stoppedByBag = false;
    let removeFailedCount = 0;
    try {
      for (const id of ids) {
        try {
          const claimResult = await GameMailApi.claim(id);
          box = toBox(claimResult);
          claimedCount += 1;
          this.state = { ...this.state, data: box, loading: false, failed: false };
          this.emit();
          if (autoDelete) {
            try {
              const removeResult = await GameMailApi.remove(id);
              box = toBox(removeResult);
              this.state = { ...this.state, data: box };
              this.emit();
            } catch {
              // 领取已落账，删失败只留着这封，不把已领算成领取失败
              removeFailedCount += 1;
            }
          }
        } catch (error) {
          failedCount += 1;
          if (codeOf(error) === CODE_BAG_FULL) stoppedByBag = true;
        }
      }
      this.state = { ...this.state, data: box, loading: false, failed: false, busyId: "" };
      this.emit();
      if (claimedCount > 0) await this.syncRoleAfterClaim();
      // `ok: true` 表示「这次请求本身成功了」；哪几封没领到要看 failedCount ——
      // 部分成功也是成功，不该走失败提示（那会让玩家以为一封都没领到）
      return { ok: true, code: 0, claimedCount, stoppedByBag, failedCount, removeFailedCount };
    } catch (error) {
      this.state = { ...this.state, busyId: "" };
      this.emit();
      return { ok: false, code: codeOf(error), claimedCount, stoppedByBag, failedCount, removeFailedCount };
    }
  }

  /** 切角色 / 回登录：收件箱是「这个角色的」 */
  static clear(): void {
    this.state = { data: null, loading: false, failed: false, busyId: "" };
    // #1857 批 7：会话结束清仓，订阅者已随场景销毁（传送 / 退出会绕过弹窗 onClose）；
    // 再 emit 就是往已销毁节点回调。清仓语义 = 连订阅一起清，不通知任何人。
    this.listeners = [];
  }

  /** 订阅变化（弹窗打开期间挂上；返回退订函数） */
  static onChange(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((item) => item !== listener);
    };
  }

  /**
   * 领取附件后把服务端权威角色快照拉回本地缓存并刷新背包
   *
   * 邮件领取由服务端 `grantAll` 直接改背包 / 绑定元宝 / 经验，回执只带收件箱与
   * 「本次到手」的清单，不带整份背包网格。若这里只更新收件箱，本地角色缓存仍是
   * 领取前的旧网格 —— 开着的背包看不到附件，得重选角色（`RoleApi.select` 重取
   * 完整角色）才显示。与 `RoleSync.onConflict` 走同一条权威对齐路径：
   * 拉详情 → `cacheServerRole` 覆盖缓存与 revision → 刷信息栏 → 刷背包弹窗。
   *
   * 同步失败不改变领取结果（服务端已落账），后续选角 / 角色同步会自然对齐。
   */
  private static async syncRoleAfterClaim(): Promise<void> {
    const online = StorageManager.findOnlineRole();
    if (!online) return;
    try {
      const fresh = await RoleApi.detail(online.id, { silent: true });
      const role = StorageManager.cacheServerRole(fresh);
      if (!role) return;
      RoleUIManager.updateRoleData(role);
      RoleUIManager.refreshBag();
    } catch {
      // 领取已成功，这里只做本地对齐；静默，不叠通用错误提示
    }
  }

  /** 单封动作的公共壳：置忙 → 请求 → 成功覆盖整份 / 失败保留旧数据 */
  private static async run(id: string, call: () => Promise<MailBox | MailClaimResultLike>): Promise<MailActionResult> {
    if (this.state.busyId) return { ok: false, code: 0 };
    this.state = { ...this.state, busyId: id };
    this.emit();
    try {
      const result = await call();
      this.state = { ...this.state, data: toBox(result), loading: false, failed: false, busyId: "" };
      this.emit();
      return { ok: true, code: 0 };
    } catch (error) {
      this.state = { ...this.state, busyId: "" };
      this.emit();
      return { ok: false, code: codeOf(error) };
    }
  }

  private static async load(): Promise<void> {
    this.state = { ...this.state, loading: true, failed: false };
    this.emit();
    try {
      const data = await GameMailApi.mine();
      this.state = { ...this.state, data: data ?? null, loading: false, failed: false, busyId: "" };
    } catch {
      this.state = { ...this.state, loading: false, failed: true };
    }
    this.emit();
  }

  private static emit(): void {
    for (const listener of this.listeners) listener();
  }
}

/** 领取结果比收件箱多几个字段，但「箱子」那四个字段一直在 —— 只取这四个 */
interface MailClaimResultLike {
  mails: MailBox["mails"];
  unread: number;
  unclaimed: number;
  channels: MailBox["channels"];
}

/**
 * 各种响应形状 → 收件箱快照
 *
 * 领取接口返回的是「箱子 + 本次到手」，`mails` / `unread` / `unclaimed` / `channels` 四个字段
 * 与 `GET /mails/me` 完全一致；这里只挑这四个，免得本地多出一份「本次领了多少」
 * 的临时状态 —— 那是弹窗飘字用的，不该进仓。
 *
 * `channels` 一定带过来：保持与服务端收件箱快照同形，客户端不再用它画页签角标。
 */
function toBox(result: MailBox | MailClaimResultLike): MailBox {
  return {
    mails: result.mails,
    unread: result.unread,
    unclaimed: result.unclaimed,
    channels: result.channels ?? [],
  };
}

/** 业务码在 ApiError 上；拿不到就当一般失败（0） */
function codeOf(error: unknown): number {
  return (error as { code?: number }).code ?? 0;
}
