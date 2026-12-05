import { instantiate, isValid, Label, Size } from "cc";
import TabStrip from "./TabStrip";
import LotteryFrame from "./LotteryFrame";
import LotteryItemCell from "./LotteryItemCell";
import { getText } from "../../../configs/texts";
import { getItem } from "../../../configs/items";
import { getGoodDisplayName } from "../../core/storage/shared";
import LotteryService from "../../core/storage/lottery-service";
import RoleCache from "../../core/storage/role-cache";
import { updateRoleUi } from "../../core/storage/ui-bridge";
import { clearChildren } from "../../utils/node/NodeTree";
import UiHelper from "../../helpers/UiHelper";
import type { LotteryDrawResult, LotteryPoolView } from "../../utils/net/ApiModels";
import BaseDialog from "./dialog-kit";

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
};

/**
 * 奖池页签条参数（原 lotteryDialogLayout.tabs，#1875 内联）
 *
 * 页签是运行时 TabBar.prefab（个数随运营配），条根摆位在 prefab 的 tabsAnchor，
 * 条内按 setup 居中均分 —— 这四个值只给 TabStrip.setup。
 */
const LOTTERY_TABS = { itemWidth: 120, itemHeight: 28, fontSize: 12, gap: 8 };

/**
 * 抽奖弹窗（#1818）
 *
 * 奖池 = 运营在管理端配的多份 `lottery_pools` 行（启用且有奖品才下发），
 * 奖品概率（chancePct）与今日已抽次数（drawnToday）都是服务端算好的视图字段，
 * 本类只做陈列与请求，**零决策**：
 * - 页签：奖池一池一颗页签（TabBar.prefab，个数随运营配置），点页签切池；
 * - 网格：当前池的奖品密排陈列（LotteryItemCell.prefab 56×94 格 + GRID Layout 自动换列）；
 * - 开奖：单抽 / 十连都在服务端结算（扣费、入包、限抽占位一次落库），回执带
 *   「奖品 + 扣费后余额 + 发奖后背包 + 修订号」，本地以回执为准整体替换 ——
 *   失败（余额不足 / 次数用完 / 池不可用）提示由请求层弹，余额与背包不动；
 * - 结果视图：开奖后网格换成奖品清单（同上格 prefab，概率留空），页脚
 *   「返回」键亮出 —— 回到奖池陈列；重开弹窗总是回到池视图。
 *
 * 实例由使用方（BottomBar）创建持有，不导出全局单例。
 */
export default class LotteryDialog extends BaseDialog {
  /** 静态骨架（prefab 未注入 = 场景配置错误，抛错暴露，LeaderboardFrame 同款） */
  private frame: LotteryFrame | null = null;
  /** 页签条（TabBar.prefab 骨架，#1417） */
  private tabStrip: TabStrip | null = null;
  /** 奖池（打开时拉一次；服务端已按 sort_order 排好序） */
  private pools: LotteryPoolView[] = [];
  /** 当前池 id（页签键 = 池 id 的字符串形式） */
  private activePoolId = 0;
  /** 结果视图的奖品清单（null = 池视图；开奖后切结果、点返回切回） */
  private results: LotteryDrawResult[] | null = null;
  /** 开奖请求在途标记（防连点：一次开奖是「占位 + 扣钱 + 落库」事务，重复点击只多弹一次失败） */
  private drawing = false;

  /** 打开弹窗（重复点即关闭） */
  open() {
    this.openFrame(LOTTERY_FRAME, () => this.build());
  }

  /** 关闭弹窗：清引用（销毁在 BaseDialog.close） */
  protected onClose() {
    this.frame = null;
    this.tabStrip = null;
    this.pools = [];
    this.activePoolId = 0;
    this.results = null;
    this.drawing = false;
  }

  protected reset() {
    this.frame = null;
    this.tabStrip = null;
    this.pools = [];
    this.activePoolId = 0;
    this.results = null;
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
    // 页签条骨架：TabBar.prefab + TabItem.prefab（两态配色字号归 TabItem 单一来源）；
    // 条根挂到骨架的锚点上（摆位在 prefab），条内按 setup 居中均分
    const stripPrefab = TabStrip.getPrefab();
    if (!stripPrefab) {
      throw new Error("TabBar.prefab 未注入：请确认 Game 场景 Game 组件的 tabStripPrefab 字段已绑定（#1417）");
    }
    const stripNode = instantiate(stripPrefab);
    stripNode.name = `${LOTTERY_FRAME.name}_tabs`;
    this.tabStrip = stripNode.getComponent(TabStrip)!;
    frame.tabsAnchor!.addChild(stripNode);
    stripNode.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    // 页脚三键
    frame.drawOneButton?.onTap(() => void this.draw(1), this);
    frame.drawTenButton?.onTap(() => void this.draw(10), this);
    frame.backButton?.onTap(() => this.showPoolView(), this);
    // 数据没到前先按空态收干净（#1988：打开瞬间就是「暂无可用奖池」，不闪默认骨架）
    this.render();
    // 奖池异步拉（不阻塞打开；拉到才铺页签与列表，失败 = 空态提示）
    void this.loadPools();
  }

  /** 拉一次奖池（失败保持空态提示，不给假数据） */
  private async loadPools() {
    const info = await LotteryService.loadLottery();
    if (!this.frame || !isValid(this.frame.node)) return;
    this.pools = info?.pools ?? [];
    this.activePoolId = this.pools[0]?.id ?? 0;
    if (this.pools.length > 0) {
      this.tabStrip?.setup({
        keys: this.pools.map((pool) => `${pool.id}`),
        texts: this.pools.map((pool) => pool.name),
        active: `${this.activePoolId}`,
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

  /** 切到某奖池：换页签高亮并回到池视图 */
  private selectPool(poolId: number) {
    if (this.activePoolId === poolId && this.results === null) return;
    this.activePoolId = poolId;
    this.results = null;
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
   * 余额胶囊、页签锚点、滚动网格、今日次数整组收掉（#1988：不给默认骨架一大堆）
   */
  private paintEmpty(empty: boolean) {
    const frame = this.frame;
    if (!frame) return;
    if (frame.emptyTipNode) frame.emptyTipNode.active = empty;
    if (frame.tabsAnchor) frame.tabsAnchor.active = !empty;
    if (frame.scroll) frame.scroll.active = !empty;
    if (frame.balanceNode) frame.balanceNode.active = !empty;
    if (frame.drawnTodayLabelNode) frame.drawnTodayLabelNode.active = !empty;
  }

  /** 顶部小结：池视图 = 池名 + 每抽消耗；结果视图 = 「本次获得」 */
  private renderSummary(pool: LotteryPoolView | null) {
    const text = this.results !== null
      ? getText("lottery_result_heading")
      : pool
        ? getText("lottery_pool_summary", { name: pool.name, value: pool.costBindGold })
        : "";
    if (this.frame?.summaryLabel) this.frame.summaryLabel.string = text;
  }

  /** 网格：池视图 = 当前池的奖品；结果视图 = 开奖清单（概率留空）。格整批重建，GRID Layout 排布 */
  private renderCells() {
    const content = this.frame?.content;
    if (!content || !isValid(content)) return;
    clearChildren(content);
    const cells: Array<{ goodId: string; count: number; chancePct: number | null }> =
      this.results !== null
        ? this.results.map((result) => ({ ...result, chancePct: null }))
        : (this.poolOf(this.activePoolId)?.items ?? []).map((item) => ({ ...item, chancePct: item.chancePct }));
    cells.forEach((cell) => content.addChild(this.createCell(cell.goodId, cell.count, cell.chancePct)));
  }

  /** 一格奖品 / 结果：instantiate LotteryItemCell.prefab + 只填数据（样式归 prefab） */
  private createCell(goodId: string, count: number, chancePct: number | null) {
    const prefab = this.frame?.cellPrefab;
    if (!prefab) {
      throw new Error("LotteryItemCell.prefab 未注入：LotteryFrame.cellPrefab 字段未绑定（#1818）");
    }
    const node = instantiate(prefab);
    node.name = `lottery_cell_${goodId}`;
    const good = getItem(goodId);
    const chanceText = chancePct === null ? "" : getText("lottery_chance", { pct: chancePct });
    node.getComponent(LotteryItemCell)!.apply(
      good?.icon ?? "",
      good ? getGoodDisplayName(good) : goodId,
      getText("lottery_count_suffix", { count }),
      chanceText,
    );
    return node;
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
    const inResultView = this.results !== null;
    if (frame.drawOneButtonNode) frame.drawOneButtonNode.active = !isEmpty && !inResultView;
    if (frame.drawTenButtonNode) frame.drawTenButtonNode.active = !isEmpty && !inResultView;
    if (frame.backButtonNode) frame.backButtonNode.active = !isEmpty && inResultView;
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
    if (Array.isArray(result.bag)) role.bag = result.bag as typeof role.bag;
    RoleCache.updateOnlineRole(role);
    updateRoleUi(role);
    // 抽完的次数就地 +count（重开弹窗 / 下次 info 才会从服务端拿权威值）
    const pool = this.poolOf(this.activePoolId);
    if (pool) pool.drawnToday += count;
    this.results = result.results;
    this.render();
  }

  /** 回到奖池陈列（结果视图的「返回」） */
  private showPoolView() {
    this.results = null;
    this.render();
  }

  /** 按 id 找池（找不到 = 弹窗开着时池被后台停用 / 删除，按空池处理） */
  private poolOf(poolId: number): LotteryPoolView | null {
    return this.pools.find((pool) => pool.id === poolId) ?? null;
  }

  //#endregion
}
