import { instantiate, isValid, Label, Node, Size } from "cc";
import TabStrip from "./TabStrip";
import LotteryFrame from "./LotteryFrame";
import LotteryItemCell from "./LotteryItemCell";
import { getText } from "../../../configs/texts";
import { getItem } from "../../../configs/items";
import { getGoodDisplayName } from "../../core/storage/shared";
import LotteryService from "../../core/storage/lottery-service";
import RoleCache from "../../core/storage/role-cache";
import { updateRoleUi } from "../../core/storage/ui-bridge";
import RoleUIManager from "../../core/RoleUIManager";
import UiHelper from "../../helpers/UiHelper";
import type { LotteryPoolView } from "../../utils/net/ApiModels";
import BaseDialog from "./dialog-kit";
import LotteryResultDialog from "./LotteryResultDialog";

/**
 * openFrame 外壳入参（原 configs/layout/dialogs/economy.ts 的 lotteryDialogLayout，#1875 内联）
 *
 * 静态件（小结 / 余额胶囊 / 滚动列表 / 空态 / 页脚四件）已烘进 `LotteryDialog.prefab`
 * （几何真相在 gen-lottery-dialog-prefabs.cjs 的快照常量），运行时只需要外壳三样：
 * 名字、标题（texts.ts 单一真相）、尺寸。
 */
const LOTTERY_FRAME = {
  name: "lottery_dialog",
  title: getText("lottery_dialog_title"),
  size: new Size(760, 460),
  /** 每页陈列的奖品数（#2031 分页：100 条的池分 5 页，全部可达；概率仍按全量算） */
  pageSize: 20,
};

/**
 * 奖池页签条参数（原 lotteryDialogLayout.tabs，#1875 内联）
 *
 * 页签已烘进 `LotteryDialog.prefab` 的 `lottery_tabs_anchor`（当前启用池数），
 * TS 只按后台下发的池名写文案 / 选中态 —— 这四个值只给 TabStrip.setup。
 */
const LOTTERY_TABS = { itemWidth: 120, itemHeight: 28, fontSize: 12, gap: 8 };

/**
 * 抽奖弹窗（#1818）
 *
 * 奖池 = 运营在管理端配的多份 `lottery_pools` 行（启用且有奖品才下发），
 * 奖品概率（chancePct）与今日已抽次数（drawnToday）都是服务端算好的视图字段，
 * 本类只做陈列与请求，**零决策**：
 * - 页签：prefab 里按当前启用池数烘好静态页签，TS 按后台池名写文案，点页签切池；
 * - 网格：当前池的奖品密排陈列（LotteryItemCell.prefab 56×94 格 + GRID Layout 自动换列）；
 * - 开奖：单抽 / 十连都在服务端结算（扣费、入包、限抽占位一次落库），回执带
 *   「奖品 + 扣费后余额 + 发奖后背包 + 修订号」，本地以回执为准整体替换 ——
 *   失败（余额不足 / 次数用完 / 池不可用）提示由请求层弹，余额与背包不动；
 *   成功后另开独立 `LotteryResultDialog` 展示物品，**本窗永远停在奖池页**（#1989）；
 *   重开弹窗总是回到池视图。
 *
 * 实例由使用方（BottomBar）创建持有，不导出全局单例。
 */
export default class LotteryDialog extends BaseDialog {
  /**
   * 关闭只隐藏：骨架 / 页签条 / 一页格子都留着，重开只重拉奖池数据。
   * 场景切换把 UI 层销毁后 openFrame 仍会全量重建。
   */
  protected retainDialogOnClose = true;

  /** 静态骨架（prefab 未注入 = 场景配置错误，抛错暴露，LeaderboardFrame 同款） */
  private frame: LotteryFrame | null = null;
  /** 页签条（prefab 锚点上的 TabStrip 组件，静态页签已烘好） */
  private tabStrip: TabStrip | null = null;
  /** 奖池（打开时拉一次；服务端已按 sort_order 排好序） */
  private pools: LotteryPoolView[] = [];
  /** 当前池 id（页签键 = 池 id 的字符串形式） */
  private activePoolId = 0;
  /** 当前页（#2031 分页：切池重置到第一页；页码夹进 [0, pageCount-1]） */
  private page = 0;
  /** 奖品格子池：一次建满 pageSize，切池 / 翻页只填数据不重建 */
  private cells: Node[] = [];
  /** 打开次数：异步奖池回执只认最后一次打开 */
  private refreshSeq = 0;
  /** 开奖请求在途标记（防连点：一次开奖是「占位 + 扣钱 + 落库」事务，重复点击只多弹一次失败） */
  private drawing = false;

  /** 打开弹窗（重复点即关闭） */
  open() {
    this.openFrame(LOTTERY_FRAME, () => this.build(), () => this.reopen());
  }

  /** 复用缓存弹窗：重拉奖池，格子只填数据 */
  private reopen() {
    this.refreshSeq += 1;
    this.drawing = false;
    this.page = 0;
    this.render();
    void this.loadPools(this.refreshSeq);
  }

  /** 关闭弹窗：只清在途标记；节点与格子池留给下次重开 */
  protected onClose() {
    this.drawing = false;
  }

  /** 弹窗节点已失效（场景切换）时清引用，下次打开按全量重建走 */
  protected reset() {
    this.frame = null;
    this.tabStrip = null;
    this.pools = [];
    this.activePoolId = 0;
    this.page = 0;
    this.cells = [];
    this.drawing = false;
  }

  //#region 组装

  /** 组装：静态骨架 + 页签条 + 拉奖池数据首绘（数据没到时列表空着，到了重绘） */
  private build() {
    const prefab = LotteryFrame.getPrefab();
    if (!prefab) {
      throw new Error("LotteryFrame.prefab 未注入：请确认 Game 场景 Game 组件的 lotteryDialogPrefab 字段已绑定（#1818）");
    }
    const node = instantiate(prefab);
    const frame = node.getComponent(LotteryFrame);
    if (!frame || !frame.isComplete()) {
      throw new Error("LotteryDialog: prefab @property 引用不全（LotteryFrame.prefab 被改坏了？#1818）");
    }
    this.frame = frame;
    this.body!.addChild(node);
    // prefab 的 Label 是系统字体：运行时注入默认字体（#1407 同款）
    node.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    // 页签条是骨架锚点上的静态件（编辑器可直接改），这里只取组件写后台池名 / 选中态
    this.tabStrip = frame.tabsAnchor?.getComponent(TabStrip) ?? null;
    if (!this.tabStrip) {
      throw new Error("LotteryDialog: lottery_tabs_anchor 上缺 TabStrip 组件（prefab 被改坏了？）");
    }
    // 页脚三键
    frame.drawOneButton?.onTap(() => void this.draw(1), this);
    frame.drawTenButton?.onTap(() => void this.draw(10), this);
    // 翻页行（#2031：每页 20 条）
    frame.prevPageButton?.onTap(() => this.renderPage(this.page - 1), this);
    frame.nextPageButton?.onTap(() => this.renderPage(this.page + 1), this);
    // 数据没到前先按空态收干净（#1988：打开瞬间就是「暂无可用奖池」，不闪默认骨架）
    this.render();
    // 奖池异步拉（不阻塞打开；拉到才铺页签与列表，失败 = 空态提示）
    this.refreshSeq += 1;
    void this.loadPools(this.refreshSeq);
  }

  /** 拉一次奖池（失败保持空态提示，不给假数据） */
  private async loadPools(seq = this.refreshSeq) {
    const info = await LotteryService.loadLottery();
    if (seq !== this.refreshSeq || !this.frame || !isValid(this.frame.node)) return;
    this.pools = info?.pools ?? [];
    this.activePoolId = this.pools[0]?.id ?? 0;
    // 静态页签数由 prefab 决定：后台新增池时需重烘 prefab；这里先按槽位数截断，别让 setup 抛错
    const poolSlots = this.tabStrip?.slots.length ?? 0;
    const pools = poolSlots > 0 && this.pools.length > poolSlots ? this.pools.slice(0, poolSlots) : this.pools;
    if (pools.length !== this.pools.length) {
      console.warn(`[LotteryDialog] 后台奖池 ${this.pools.length} 个，prefab 只有 ${poolSlots} 颗页签；请重新生成 LotteryDialog.prefab`);
    }
    if (pools.length > 0) {
      this.tabStrip?.setup({
        keys: pools.map((pool) => `${pool.id}`),
        texts: pools.map((pool) => pool.name),
        active: pools.some((pool) => pool.id === this.activePoolId) ? `${this.activePoolId}` : `${pools[0].id}`,
        namePrefix: LOTTERY_FRAME.name,
        onSelect: (key) => this.selectPool(Number(key)),
        itemWidth: LOTTERY_TABS.itemWidth,
        itemHeight: LOTTERY_TABS.itemHeight,
        fontSize: LOTTERY_TABS.fontSize,
        gap: LOTTERY_TABS.gap,
      });
    }
    this.render();
  }

  /** 切到某奖池：换页签高亮 + 回到第一页（原窗始终是池视图，#1989） */
  private selectPool(poolId: number) {
    if (this.activePoolId === poolId) return;
    this.activePoolId = poolId;
    this.page = 0;
    this.tabStrip?.paint(`${poolId}`);
    this.render();
  }

  //#endregion

  //#region 渲染

  /** 按当前视图（池陈列 / 开奖结果）重绘列表、小结与页脚按钮 */
  private render() {
    const frame = this.frame;
    if (!frame || !isValid(frame.node)) return;
    const pool = this.poolOf(this.activePoolId);
    const isEmpty = this.pools.length === 0;
    this.paintEmpty(isEmpty);
    this.renderSummary(pool);
    this.renderCells();
    this.renderFooter(pool, isEmpty);
    if (!isEmpty) this.refreshBalance();
  }

  /**
   * 空态开关（还没建池 / 全停用 / 拉取失败）：只留「暂无可用奖池」一行，
   * 余额胶囊、页签锚点、滚动网格、翻页行、今日次数整组收掉（#1988：不给默认骨架一大堆）
   */
  private paintEmpty(empty: boolean) {
    const frame = this.frame;
    if (!frame) return;
    if (frame.emptyTipNode) frame.emptyTipNode.active = empty;
    if (frame.tabsAnchor) frame.tabsAnchor.active = !empty;
    if (frame.scroll) frame.scroll.active = !empty;
    if (frame.balanceNode) frame.balanceNode.active = !empty;
    if (frame.prevPageButtonNode) frame.prevPageButtonNode.active = !empty;
    if (frame.pageIndicatorNode) frame.pageIndicatorNode.active = !empty;
    if (frame.nextPageButtonNode) frame.nextPageButtonNode.active = !empty;
    if (frame.drawnTodayLabelNode) frame.drawnTodayLabelNode.active = !empty;
  }

  /** 顶部小结：始终是池名 + 每抽消耗（结果另开独立弹窗，#1989） */
  private renderSummary(pool: LotteryPoolView | null) {
    const text = pool ? getText("lottery_pool_summary", { name: pool.name, value: pool.costBindGold }) : "";
    if (this.frame?.summaryLabel) this.frame.summaryLabel.string = text;
  }

  /**
   * 网格：当前池的奖品按页陈列（#2031 分页，每页 20 条）。
   *
   * 格子池一次建满，切池 / 翻页只换数据与显隐，不再 clearChildren + instantiate ——
   * 与商城卡片、背包静态格同一口径：结构一次成型，运行时只填数据。
   * 概率（chancePct）仍是服务端按全量条目算好的，分页不改口径。
   */
  private renderCells() {
    const content = this.frame?.content;
    if (!content || !isValid(content)) return;
    const items = this.poolOf(this.activePoolId)?.items ?? [];
    const pageCount = Math.max(1, Math.ceil(items.length / LOTTERY_FRAME.pageSize));
    this.page = Math.min(Math.max(this.page, 0), pageCount - 1);
    const start = this.page * LOTTERY_FRAME.pageSize;
    const pageItems = items.slice(start, start + LOTTERY_FRAME.pageSize);

    while (this.cells.length < LOTTERY_FRAME.pageSize) {
      const node = this.buildCell();
      this.cells.push(node);
      content.addChild(node);
    }
    this.cells.forEach((node, index) => {
      if (!isValid(node)) return;
      const item = pageItems[index];
      node.active = Boolean(item);
      if (!item) return;
      this.applyCell(node, item.goodId, item.count, item.chancePct);
    });
    this.renderPager(items.length, pageCount);
  }

  /** 翻页行：页码「N/M页 · 共X件」+ 两键到头置灰（单页的池两键都灰，页码只有一页） */
  private renderPager(total: number, pageCount: number) {
    const frame = this.frame;
    if (!frame) return;
    if (frame.pageIndicator) {
      frame.pageIndicator.string = getText("lottery_page_indicator", { page: this.page + 1, count: pageCount, total });
    }
    frame.prevPageButton?.setInteractable(this.page > 0);
    frame.nextPageButton?.setInteractable(this.page < pageCount - 1);
  }

  /** 跳到某页（页码先夹进合法范围再重绘） */
  private renderPage(page: number) {
    this.page = page;
    this.renderCells();
  }

  /** 建一个空格子：prefab 只 instantiate 到池上限，之后按槽位复用 */
  private buildCell() {
    const prefab = this.frame?.cellPrefab;
    if (!prefab) {
      throw new Error("LotteryItemCell.prefab 未注入：LotteryFrame.cellPrefab 字段未绑定（#1818）");
    }
    const node = instantiate(prefab);
    node.name = `lottery_cell_slot_${this.cells.length}`;
    return node;
  }

  /** 复用格子：数据签名没变就一笔不写，变了才写图标 / 名称 / 件数 / 概率 */
  private applyCell(node: Node, goodId: string, count: number, chancePct: number | null) {
    const cell = node.getComponent(LotteryItemCell);
    if (!cell) throw new Error("LotteryItemCell.prefab 缺 LotteryItemCell 组件（#1818）");
    const signature = `${goodId}\u0001${count}\u0001${chancePct ?? ""}`;
    const slot = node as Node & { __lotterySignature?: string };
    if (slot.__lotterySignature === signature) return;
    slot.__lotterySignature = signature;

    const good = getItem(goodId);
    const chanceText = chancePct === null ? "" : getText("lottery_chance", { pct: chancePct });
    cell.apply(
      good?.icon ?? "",
      good ? getGoodDisplayName(good) : goodId,
      getText("lottery_count_suffix", { count }),
      chanceText,
    );
  }

  /** 页脚：今日次数（左）+ 抽奖/返回键切换；今日次数用满时抽奖键置灰（服务端数据，仍是权威校验） */
  private renderFooter(pool: LotteryPoolView | null, isEmpty: boolean) {
    const frame = this.frame;
    if (!frame) return;
    if (frame.drawnTodayLabel) {
      frame.drawnTodayLabel.string = pool
        ? pool.dailyLimit > 0
          ? getText("lottery_daily_drawn", { drawn: pool.drawnToday, limit: pool.dailyLimit })
          : getText("lottery_daily_unlimited", { drawn: pool.drawnToday })
        : "";
    }
    // 原窗永远停在池视图：只展示单抽 / 十连；结果另开独立弹窗（#1989）
    if (frame.drawOneButtonNode) frame.drawOneButtonNode.active = !isEmpty;
    if (frame.drawTenButtonNode) frame.drawTenButtonNode.active = !isEmpty;
    const dailyFull = !!pool && pool.dailyLimit > 0 && pool.drawnToday >= pool.dailyLimit;
    frame.drawOneButton?.setInteractable(!dailyFull);
    frame.drawTenButton?.setInteractable(!dailyFull);
  }

  /** 余额胶囊（打开 / 开奖回执后刷新；抽奖只花绑定元宝，服务端权威） */
  private refreshBalance() {
    const role = RoleCache.findOnlineRole();
    if (!this.frame?.balanceLabel || !role) return;
    this.frame.balanceLabel.string = getText("label_bind_gold", { value: role.bindGold });
  }

  //#endregion

  //#region 开奖

  /**
   * 开奖（单抽 / 十连）：结算全在服务端，回执为准刷新本地存档并切结果视图
   *
   * 本地预检只有「角色在不在」一条 —— 次数 / 余额 / 背包容量服务端都判（20047 / 20011 / 20012），
   * 失败提示由请求层弹出，余额与背包不动。
   */
  private async draw(count: 1 | 10) {
    if (this.drawing) return;
    const role = RoleCache.findOnlineRole();
    if (!role) return;
    this.drawing = true;
    const result = await LotteryService.drawLottery(role, this.activePoolId, count);
    this.drawing = false;
    if (!result) return;
    // 回执为准：余额 / 背包 / 修订号整体对齐（背包是服务端放好货的那份网格）
    role.bindGold = result.bindGold;
    let bagChanged = false;
    if (Array.isArray(result.bag)) {
      role.bag = result.bag as typeof role.bag;
      bagChanged = true;
    }
    // 落缓存 → 刷信息栏 → 刷背包：updateRoleUi 只刷信息栏 / 底栏 / 血条，
    // 不刷背包弹窗；少了最后这一拍，开着的背包要关掉重开才看得见抽到的东西。
    RoleCache.updateOnlineRole(role);
    updateRoleUi(role);
    if (bagChanged) RoleUIManager.refreshBag();
    // 抽完的次数就地 +count（重开弹窗 / 下次 info 才会从服务端拿权威值）
    const pool = this.poolOf(this.activePoolId);
    if (pool) pool.drawnToday += count;
    this.render();
    // 获得的物品另开独立弹窗展示；原抽奖窗保持奖池页（#1989）
    LotteryResultDialog.show(result.results);
  }

  /** 按 id 找池（找不到 = 弹窗开着时池被后台停用 / 删除，按空池处理） */
  private poolOf(poolId: number): LotteryPoolView | null {
    return this.pools.find((pool) => pool.id === poolId) ?? null;
  }

  //#endregion
}
