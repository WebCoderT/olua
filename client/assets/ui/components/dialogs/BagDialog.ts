import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Label, Node, Size } from "cc";
import StorageManager from "../../core/StorageManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import BagGridView, { BagCellAction } from "../panel/BagGridView";
import BagBody from "./BagBody";
import BaseDialog from "./dialog-kit";
import ConfirmDialog from "./ConfirmDialog";
import ContextMenu from "./ContextMenu";
import { getItem } from "../../../configs/items";
import { getGoodDisplayName } from "../../core/storage/shared";
import type { ContextMenuAction } from "../../../configs/context-menu";
import AutoRecycleDialog from "./AutoRecycleDialog";
import AutoUseDialog from "./AutoUseDialog";
import RoleUIManager from "../../core/RoleUIManager";
import { getText } from "../../../configs/texts";
import { BagCellPos } from "../../../types/good";
import GuideStore from "../../core/GuideStore";
import { GUIDE_EVENT } from "../../../types/guide";

/**
 * openFrame 外壳入参（原 configs/layout/dialogs/economy.ts 的 bagDialogLayout，#1869 内联）
 *
 * 弹窗静态件（底部三键 / 网格槽位 / 计数行 / 页脚带）已全部烘进 `BagDialog.prefab`
 * （几何真相在 gen-grid-dialog-prefabs.cjs 的快照常量），运行时只需要外壳三样：
 * 名字、标题（texts.ts 单一真相）、尺寸。
 */
const BAG_FRAME = {
  name: "bag_dialog",
  title: getText("bag_dialog_title"),
  size: Size.ZERO.clone().set(600, 460),
};

/**
 * 背包弹窗
 * 只负责开关与组装（弹窗框 + 背包格子网格 + 底部按钮），并把界面操作翻译成数据层调用：
 * - 左键（触屏点击）→ 使用物品：StorageManager.useGood 按物品大类分发（装备穿戴 / 药品服用 / …）
 * - 右键 → 穿戴装备：StorageManager.equipFromBag（非装备会给出提示）
 * - 「一键整理」→ StorageManager.tidyBag（合并同类可叠加物 + 按等级/部位重排，规则在数据层与配置表）
 * - 「一键回收」→ 打开 AutoRecycleDialog（勾选部位×等级段 + 弹窗内两步确认的一键回收；背包满时的
 *   自动回收也在那里配置。05 稿把它画在脚部左侧金键，文案取 `label_bag_recycle`）
 * - 「自动使用」→ 开关 AutoUseDialog（勾选后背包里有就自动用，#1278）
 * - **把物品拖到弹窗外面松手** → 弹全屏确认框（确定 = 销毁该格、取消 = 物品回原位，见 onDropOutside）
 * - 按住物品拖到别的格子 → StorageManager.moveBagGood（空格=移动 / 同种可叠加=合并 / 其余=交换；
 *   手势与幽灵图标在 BagGridView 里，落点规则在数据层）
 * 物品的使用/丢弃/搬运规则、成败提示统一在数据层，本类不做任何规则判断，新增物品用法只需改数据层
 * 实例由使用方（BottomBar）创建持有，不导出全局单例
 *
 * #1599 批 3b 起内容层优先来自 `ui/prefabs/dialogs/BagDialog.prefab`（`BagBody`）：
 * 底部三键 / 网格槽位 / 计数行在 prefab 里，本类只挂格子网格；prefab 未注入或引用不全时
 * 退回手拼（与批 2 / 批 3a 同一套三级降级）。
 */
export default class BagDialog extends BaseDialog {
  /**
   * 满包时 66 格 + 物品节点全量铺一次有明显首帧开销：关闭只隐藏、下次打开直接复用整窗。
   * 场景切换把 UI 层销毁后节点失效，openFrame 仍会按老路径重建。
   */
  protected retainDialogOnClose = true;

  /** 背包格子网格 */
  private bagGrid: BagGridView | null = null;
  /** 计数行左边的「已用 / 总数 格」（每次刷新背包都要改字，所以留引用） */
  private countLabel: Label | null = null;
  /** 拖出弹窗后弹出的销毁确认框（全屏模态，挂 UI 层顶层；同一时刻最多一个） */
  private confirmDialog: ConfirmDialog | null = null;
  /** 自动回收弹窗（#1278；持有实例，「再点一次按钮 = 关闭」靠它） */
  private autoRecycleDialog = new AutoRecycleDialog();
  /** 自动使用弹窗（#1278；同上） */
  private autoUseDialog = new AutoUseDialog();

  /** 打开/关闭弹窗 */
  open() {
    const opened = this.openFrame(BAG_FRAME, (dialog) => this.build(dialog), () => this.reopen());
    // 引导（#402）：「看看背包」那一步就是「打开过背包」—— 事件在**真打开**之后发，
    // 切换关闭不该算一次（玩家关窗不该被当成学会了）
    if (opened) GuideStore.notify(GUIDE_EVENT.OPEN_BAG);
  }

  /** 复用缓存弹窗：只按当前背包数据增量刷新，不再 instantiate 66 格静态 prefab */
  private reopen() {
    this.bagGrid?.refresh(StorageManager.findOnlineRole());
    this.refreshCount();
  }

  /** 组装弹窗框与背包格子（66 格静态烘在 prefab 里，这里只接引用与逻辑） */
  private build(dialog: Node) {
    const view = this.mountPrefab(dialog);
    // 按钮自带鼠标通道拦穿透（ToneButton.onTap），不需要再挂 blockClickThrough
    view.tidyButton?.onTap(() => this.tidy(), this);
    view.autoRecycleButton?.onTap(() => this.openAutoRecycle(), this);
    view.autoUseButton?.onTap(() => this.openAutoUse(), this);
    this.countLabel = view.countLabel;
    const host: Node | null = view.gridSlot;
    if (!host) throw new Error("[bag] bagDialogPrefab 缺少 bag_grid_slot 静态网格宿主");
    this.bagGrid = new BagGridView(
      (row, col, action, anchor) => this.onCellAction(row, col, action, anchor),
      // 受理区 = 弹窗自身：把物品拖到它外面松手即「要销毁」（确认框见 onDropOutside）
      { area: dialog, onDropOutside: (from) => this.onDropOutside(from) },
      host,
    );
    this.bagGrid.refresh(StorageManager.findOnlineRole());
    // 不再把 BagGridView 当子节点挂进 bag_grid_slot：宿主上挂着 Layout，多一个子节点
    // 就会被排成第 7 行。网格只持有逻辑与引用，事件挂在宿主上（见 setupTouchOwnership）。
    // 网格区域的触摸被宿主收住（拖动不传给弹窗背景，见 BagGridView.setupTouchOwnership），
    // 于是这次 TOUCH_START 到不了弹窗根 —— 在宿主上再挂一次「点到我 = 所属弹窗置顶」
    // （鼠标通道不受影响：MOUSE_DOWN 照旧冒泡到弹窗根，这里只是把触摸通道补齐）
    GameUiHelper.bindDialogRaiseOnPress(host);
    this.refreshCount();
  }

  /**
   * 实例化本体 prefab 并接管静态件引用（#1857 fail fast）。
   * 旧降级路径只建三枚按钮、漏建计数行且静默 —— 假兜底，删。
   */
  private mountPrefab(dialog: Node): BagBody {
    const prefab = BagBody.getPrefab();
    if (!prefab) {
      throw new Error("[bag] bagDialogPrefab not injected: Game.scene bagDialogPrefab unbound (#1857 fail fast)");
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(BagBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[bag] prefab incomplete: check BagBody @property / generator refKeys (#1857 fail fast)");
    }
    dialog.addChild(node);
    return view;
  }

  /**
   * 「一键整理」：合并同类可叠加物并重排
   *
   * 先退出丢弃模式：免得整理完再点格子又丢东西。整理算法不改动存储时返回 false，
   * 这里补一句反馈，免得玩家以为按钮没反应（#556 之后整理要往服务端跑一趟：排布发过去、服务端验守恒再落库）。
   */
  private tidy() {
    void StorageManager.tidyBag().then((changed) => {
      if (!changed) GameUiHelper.createTip("bag_tidy_noop_tip");
    });
  }

  /** 「自动回收」：底部按钮与丢弃模式互斥，先退出再开（勾选清单 + 弹窗内一键回收，见 AutoRecycleDialog） */
  private openAutoRecycle() {
    this.autoRecycleDialog.open();
  }

  /** 「自动使用」：同上（见 AutoUseDialog） */
  private openAutoUse() {
    this.autoUseDialog.open();
  }

  /** 刷新背包（物品变更后调用，弹窗未打开时忽略） */
  refresh() {
    if (!this.dialog || !isValid(this.dialog) || !this.dialog.active) return;
    // 拖出弹窗、正等销毁确认的那件物品同理：格子即将重建，先放开扣留（恢复不透明度，之后节点即销毁）
    this.bagGrid?.releaseDiscardHold();
    this.bagGrid?.refresh(StorageManager.findOnlineRole());
    this.refreshCount();
  }

  /**
   * 每帧刷新格子的使用冷却显示（#2037，Game.update → RoleUIManager.updateBagCooldowns 驱动）
   * 弹窗未打开时忽略（与 refresh 同一道闸）；开着才逐格比对冷却钟
   */
  updateCooldowns() {
    if (!this.dialog || !isValid(this.dialog) || !this.dialog.active) return;
    this.bagGrid?.updateCooldowns();
  }

  //#region 计数行


  /** 当前开着的右键菜单（同屏只留一个；关弹窗/重复弹出前先收掉） */
  private contextMenu: ContextMenu | null = null;

  /**
   * 格子操作：左键使用；右键按「仓库是否打开」分流（#2058）
   * - 仓库弹窗开着 → 右键背包物品 = **存入仓库**（#1410：双开存取的唯一例外，不弹菜单）；
   * - 只开背包 → 右键 = 弹通用菜单（穿戴 / 丢弃 / 卖出都变成菜单项，见 configs/context-menu）。
   * 规则判定与提示都在数据层（本类只做模式分流）
   */
  private async onCellAction(row: number, col: number, action: BagCellAction, anchor: Node) {
    // useGood → useDrug 已收权到服务端（#308），await 等结算完成再返回（调用方不消费返回值）
    if (action === "menu") {
      if (RoleUIManager.isWarehouseDialogOpen()) {
        await StorageManager.depositToWarehouse(row, col);
        return;
      }
      this.openContextMenu(row, col, anchor);
      return;
    }
    await StorageManager.useGood(row, col);
  }

  /** 弹右键菜单（关掉上一份先；菜单动作由 handleMenuAction 统一翻译为数据层调用） */
  private openContextMenu(row: number, col: number, anchor: Node) {
    const cell = StorageManager.findOnlineRole()?.bag[row]?.[col];
    if (!cell) return;
    const good = getItem(cell.id);
    if (!good) return;
    this.closeContextMenu();
    const count = (cell as { count?: number }).count ?? 1;
    const menu = new ContextMenu(good, count, row, col, (action) => this.handleMenuAction(action, row, col));
    menu.placeByAnchor(anchor);
    this.contextMenu = menu;
  }

  /** 关掉右键菜单（幂等） */
  private closeContextMenu() {
    this.contextMenu?.destroy();
    this.contextMenu = null;
  }

  /** 菜单项 → 数据层动作（只翻译，不判规则；禁用态由 ToneButton.onTap 拦掉） */
  private handleMenuAction(action: ContextMenuAction, row: number, col: number) {
    switch (action) {
      case "use":
        void StorageManager.useGood(row, col);
        break;
      case "useAll":
        // 整格用完：一次请求（服务端 bagUseBatch 逐条判，用不动的留在包里）
        void StorageManager.useBagCellAll(row, col);
        break;
      case "equip":
        void StorageManager.equipFromBag(row, col);
        break;
      case "discard":
        this.confirmSellOrDiscard(row, col, "discard");
        break;
      case "sell":
        this.confirmSellOrDiscard(row, col, "sell");
        break;
      default:
        // 拆分 / 锁定 / 寄售 / 交易 / 卸下：配置表恒灰，点不到（详见 configs/context-menu）
        break;
    }
  }

  /** 丢弃 / 卖出共用二次确认（不可恢复 / 资金路径都要明确二选一，确认左取消右） */
  private confirmSellOrDiscard(row: number, col: number, kind: "discard" | "sell") {
    const cell = StorageManager.findOnlineRole()?.bag[row]?.[col];
    if (!cell) return;
    const good = getItem(cell.id);
    if (!good) return;
    const name = getGoodDisplayName(good) || good.id || "";
    const confirm = new ConfirmDialog({
      title: kind === "discard" ? getText("bag_discard_confirm_title") : getText("bag_sell_confirm_title", { name }),
      message:
        kind === "discard"
          ? getText("bag_discard_confirm_text", { name, count: cell.count })
          : getText("bag_sell_confirm_text", { name, count: cell.count }),
      confirmText: getText("label_confirm_ok"),
      cancelText: getText("label_confirm_cancel"),
      onConfirm: () => {
        this.confirmDialog = null;
        if (kind === "discard") void StorageManager.discardBagGood(row, col);
        else void StorageManager.sellBagCell(row, col);
      },
      onCancel: () => {
        this.confirmDialog = null;
      },
    });
    this.confirmDialog = confirm;
    LayerManager.addDialogToUILayer(confirm);
  }

  //#region 计数行

  /**
   * 计数行文案「已用 / 总数 格」
   *
   * 都从 `role.bag` 现算（服务端权威，客户端零副本）：不写死 66，
   * 服务端改容量时这里自动跟上。
   */
  private refreshCount() {
    if (!this.countLabel || !isValid(this.countLabel.node)) return;
    const bag = StorageManager.findOnlineRole()?.bag ?? [];
    let total = 0;
    let used = 0;
    for (const row of bag) {
      for (const cell of row) {
        total += 1;
        if (cell) used += 1;
      }
    }
    this.countLabel.string = getText("bag_count_line", { used, total });
  }

  //#endregion

  //#region 拖出弹窗销毁（全屏确认框）

  /**
   * 把物品拖到背包弹窗**外面**松手：弹全屏确认框（确定 = 销毁整格，取消 = 物品回原位）
   *
   * 与「丢弃」按钮的两步确认目的相同（不可恢复的操作不让一次动作生效），形态不同：
   * 拖动松手是一次性动作 —— 没有可以再点一次的按钮或格子，只能立一个确认框问清楚。
   *
   * 「取消则物品回到原位」不需要任何复原动作：拖动期间**数据从未改过**，
   * 唯一被改的是源格物品的不透明度（拖动压暗 → 扣留保持压暗），取消时放开扣留即恢复原样。
   */
  private onDropOutside(from: BagCellPos) {
    // 前置校验借数据层的预览（空格 / 越界都返回 null）：没有可丢的东西就把扣留放开，安静收场
    const preview = StorageManager.getBagDiscardPreview(from.row, from.col);
    if (!preview) {
      this.bagGrid?.releaseDiscardHold();
      return;
    }
    // 保险：上一次的确认框还挂着（极端时序）先收掉，同一时刻只留一个
    this.closeDiscardConfirm();
    const confirm = new ConfirmDialog({
      title: getText("bag_discard_confirm_title"),
      message: getText("bag_discard_confirm_text", { name: preview.label, count: preview.count }),
      confirmText: getText("label_confirm_ok"),
      cancelText: getText("label_confirm_cancel"),
      // 确定：真的丢弃（落盘 + 刷新背包；扣留由 refresh 统一放开）
      onConfirm: () => {
        this.confirmDialog = null;
        void StorageManager.discardBagGood(from.row, from.col);
      },
      // 取消：数据没动过，放开扣留就是「回到原位」
      onCancel: () => {
        this.confirmDialog = null;
        this.bagGrid?.releaseDiscardHold();
      },
    });
    this.confirmDialog = confirm;
    // 确认框自身是全屏模态（盖住整个屏幕并独占输入，见 ConfirmDialog）：挂在 UI 层顶层
    LayerManager.addDialogToUILayer(confirm);
  }

  /** 关掉销毁确认框（关背包弹窗 / 重复弹出前调用；没开着时什么也不做） */
  private closeDiscardConfirm() {
    this.confirmDialog?.destroy();
    this.confirmDialog = null;
  }

  //#endregion

  /** 关闭弹窗（销毁与清弹窗引用在 BaseDialog.close） */
  protected onClose() {
    // 右键菜单与确认框都挂在 UI 层（不随弹窗销毁），必须显式收掉
    this.closeContextMenu();
    // 销毁确认框挂在 UI 层（不随弹窗销毁），必须显式收掉 —— 否则留一个盖住屏幕的模态黑幕
    this.closeDiscardConfirm();
    // 拖动中关弹窗：幽灵与落点高亮挂在弹窗下会随弹窗销毁，这里先让网格把拖动状态收干净
    this.bagGrid?.cancelDrag();
    // 两个自动弹窗一起收（它们挂在 UI 层，不随本弹窗销毁）
    this.autoRecycleDialog.close();
    this.autoUseDialog.close();
    // 缓存复用时保留网格引用与已建好的物品节点；只有场景切换走到 reset 才清。
  }

  /** 弹窗节点已失效（场景切换）时清引用，下次打开按全量重建走 */
  protected reset() {
    this.bagGrid = null;
    this.countLabel = null;
    this.confirmDialog = null;
    this.contextMenu = null;
  }
}
