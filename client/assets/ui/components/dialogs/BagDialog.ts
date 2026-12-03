import { instantiate, isValid, Label, Node } from "cc";
import StorageManager from "../../core/StorageManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import BagGridView, { BagCellAction } from "../panel/BagGridView";
import BagBody from "./BagBody";
import BaseDialog from "./dialog-kit";
import ConfirmDialog from "./ConfirmDialog";
import AutoRecycleDialog from "./AutoRecycleDialog";
import AutoUseDialog from "./AutoUseDialog";
import RoleUIManager from "../../core/RoleUIManager";
import { bagDialogLayout, uiSize } from "../../../configs/hudLayout";
import { getText } from "../../../configs/texts";
import { BagCellPos } from "../../../types/good";
import GuideStore from "../../core/GuideStore";
import { GUIDE_EVENT } from "../../../types/guide";

/**
 * 背包弹窗
 * 只负责开关与组装（弹窗框 + 背包格子网格 + 底部按钮），并把界面操作翻译成数据层调用：
 * - 左键（触屏点击）→ 使用物品：StorageManager.useGood 按物品大类分发（装备穿戴 / 药品服用 / …）
 * - 右键 → 穿戴装备：StorageManager.equipFromBag（非装备会给出提示）
 * - 「一键整理」→ StorageManager.tidyBag（合并同类可叠加物 + 按等级/部位重排，规则在数据层与配置表）
 * - 「自动回收」→ 开关 AutoRecycleDialog（勾选清单 + 弹窗内一键回收；背包满时的自动回收也在那里配置，
 *   #1278 起底部不再直接放一键回收按钮）
 * - 「自动使用」→ 开关 AutoUseDialog（勾选后背包里有就自动用，#1278）
 * - 「丢弃」按钮 → 开关丢弃模式，开启后点格子里的物品即丢弃该格（**两步确认**，不可恢复）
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
    const opened = this.openFrame(bagDialogLayout, (dialog) => this.build(dialog));
    // 引导（#402）：「看看背包」那一步就是「打开过背包」—— 事件在**真打开**之后发，
    // 切换关闭不该算一次（玩家关窗不该被当成学会了）
    if (opened) GuideStore.notify(GUIDE_EVENT.OPEN_BAG);
  }

  /** 组装弹窗框与背包格子（静态件在 prefab / 手拼两条路径里二选一，格子网格总是运行时建） */
  private build(dialog: Node) {
    const view = this.mountPrefab(dialog);
    let host: Node | null;
    if (view) {
      // 按钮自带鼠标通道拦穿透（ToneButton.onTap），不需要再挂 blockClickThrough
      view.tidyButton?.onTap(() => this.tidy(), this);
      view.autoRecycleButton?.onTap(() => this.openAutoRecycle(), this);
      view.autoUseButton?.onTap(() => this.openAutoUse(), this);
      this.countLabel = view.countLabel;
      host = view.gridSlot;
    } else {
      host = this.buildLegacy(dialog);
    }
    this.bagGrid = new BagGridView(
      (row, col, action) => this.onCellAction(row, col, action),
      // 受理区 = 弹窗自身：把物品拖到它外面松手即「要销毁」（确认框见 onDropOutside）
      { area: dialog, onDropOutside: (from) => this.onDropOutside(from) },
    );
    this.bagGrid.refresh(StorageManager.findOnlineRole());
    host?.addChild(this.bagGrid);
    // 网格区域的触摸被自己收住（拖动不传给弹窗背景，见 BagGridView.setupTouchOwnership），
    // 于是这次 TOUCH_START 到不了弹窗根 —— 在网格上再挂一次「点到我 = 所属弹窗置顶」
    // （鼠标通道不受影响：MOUSE_DOWN 照旧冒泡到弹窗根，这里只是把触摸通道补齐）
    GameUiHelper.bindDialogRaiseOnPress(this.bagGrid);
    this.refreshCount();
  }

  /**
   * prefab 路径：实例化本体并接管静态件引用
   *
   * @returns 成功时返回 Body；未注入 / 引用不全返回 null（调用方退回手拼）
   */
  private mountPrefab(dialog: Node): BagBody | null {
    const prefab = BagBody.getPrefab();
    if (!prefab) {
      console.warn("BagDialog: bagDialogPrefab 未注入（Game.bagDialogPrefab），退回代码手拼（#1599）");
      return null;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(BagBody);
    if (!view || !view.isComplete()) {
      console.warn("BagDialog: prefab @property 引用不全，退回代码手拼（#1599）");
      node.destroy();
      return null;
    }
    dialog.addChild(node);
    return view;
  }

  /**
   * 代码手拼路径（prefab 未注入时的兜底）：底部四键 + 计数行
   *
   * 底部四键按 05 稿的色调分档：整理 = ghost（次要）、两个自动 = 金键（次要主动作）、丢弃 = 危险（暗朱）。
   *
   * @returns 网格要挂的宿主节点（本窗网格不是滚动区，直接挂弹窗根；位置由 BagGridView 自己设）
   */
  private buildLegacy(dialog: Node): Node {
    const tidyButton = GameUiHelper.createToneButton(
      bagDialogLayout.tidyButton.name,
      getText("label_bag_tidy"),
      bagDialogLayout.tidyButton.position,
      bagDialogLayout.buttonSize,
      uiSize.middleButtonFontSize,
      "ghost",
    );
    tidyButton.on(Node.EventType.TOUCH_END, () => this.tidy(), this);
    dialog.addChild(tidyButton);
    const autoRecycleButton = GameUiHelper.createToneButton(
      bagDialogLayout.autoRecycleButton.name,
      getText("label_bag_auto_recycle"),
      bagDialogLayout.autoRecycleButton.position,
      bagDialogLayout.buttonSize,
      uiSize.middleButtonFontSize,
      "gold",
    );
    autoRecycleButton.on(Node.EventType.TOUCH_END, () => this.openAutoRecycle(), this);
    dialog.addChild(autoRecycleButton);
    const autoUseButton = GameUiHelper.createToneButton(
      bagDialogLayout.autoUseButton.name,
      getText("label_bag_auto_use"),
      bagDialogLayout.autoUseButton.position,
      bagDialogLayout.buttonSize,
      uiSize.middleButtonFontSize,
      "gold",
    );
    autoUseButton.on(Node.EventType.TOUCH_END, () => this.openAutoUse(), this);
    dialog.addChild(autoUseButton);
    return dialog;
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

  //#region 计数行


  /**
   * 格子操作：丢弃模式下点格子 = 丢弃；否则左键使用物品、右键按「仓库是否开着」分流
   * - 仓库弹窗开着 → 右键背包物品 = **存入仓库**（#1410：双开存取，穿戴语义被替换，不叠加）；
   * - 只开背包 → 右键 = 穿戴装备（现状不变）。
   * 规则判定与提示都在数据层（本类只做模式分流）
   */
  private async onCellAction(row: number, col: number, action: BagCellAction) {
    // useGood → useDrug 已收权到服务端（#308），await 等结算完成再返回（调用方不消费返回值）
    if (action === "equip") {
      if (RoleUIManager.isWarehouseDialogOpen()) {
        await StorageManager.depositToWarehouse(row, col);
        return;
      }
      await StorageManager.equipFromBag(row, col);
    } else {
      await StorageManager.useGood(row, col);
    }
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
    // 销毁确认框挂在 UI 层（不随弹窗销毁），必须显式收掉 —— 否则留一个盖住屏幕的模态黑幕
    this.closeDiscardConfirm();
    // 拖动中关弹窗：幽灵与落点高亮挂在弹窗下会随弹窗销毁，这里先让网格把拖动状态收干净
    this.bagGrid?.cancelDrag();
    // 两个自动弹窗一起收（它们挂在 UI 层，不随本弹窗销毁）
    this.autoRecycleDialog.close();
    this.autoUseDialog.close();
    this.bagGrid = null;
  }
}
