import { EventTouch, instantiate, isValid, Node, Prefab, Vec2 } from "cc";
import { Role } from "../../../entities/Role";
import { cursorConfig, getGoodCursorStyle } from "../../../configs/cursor";
import { getItem } from "../../../configs/items";
import { BagCell } from "../../../types/good";
import CursorManager from "../../core/CursorManager";
import GoodSlotView, { GOOD_SLOT_NODE_NAME } from "../base/GoodSlotView";
import { collectStaticWarehouseCells } from "../../helpers/parts/item-parts";
import { bindPointerAction } from "../../utils/input/Pointer";
import { warehouseGridLayout } from "../../../configs/role";

/**
 * 仓库格子网格组件（#1410）：自身即仓库网格容器，装进弹窗的滚动视图里
 *
 * 与 BagGridView 同一套增量刷新口径（逐格渲染签名，只重建变了的格子 —— #1300），
 * 但**小得多**：仓库没有拖拽换位（整理交给一键整理、跨容器移动交给右键/点击存取）、
 * 没有拖出弹窗销毁（丢弃在背包里做）、也没有左右键分工 —— 点物品（左键/触屏）与右键
 * 都是「取出到背包」，落点由服务端决定（第一个空格）。
 *
 * **网格触摸必须放行给滚动视图**：仓库 28 行内容套在 ScrollView 里，滚动就是「按住格子拖」，
 * 这里不能像 BagGridView 那样停掉触摸冒泡（停了就滚不动）。代价是「点击」与「滚动」
 * 要自己区分：按下记起点、移动超过阈值视为滚动并拦掉随后的点击上报（pressScrolled，
 * 与 BagGridView.pressDragged 同一个模式 —— 引擎不会替你取消已经派给格子的点击回调）。
 *
 * 触摸放行还有个副产品：触摸会一路冒泡到弹窗根，挂在弹窗根上的 `DialogFocusRaise`
 * 在捕获阶段即完成提层，无需网格补挂任何东西（背包网格收住了触摸，同样由根的捕获阶段接管）。
 */
export default class WarehouseGridView extends Node {
  /** 28×11 静态格子骨架（#2281：仓库格子不再运行时生成） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    WarehouseGridView.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return WarehouseGridView.prefab;
  }

  /** 格子节点（[行][列]）—— 插槽，物品内容 GoodSlot 作为子节点挂进去 */
  private cells: Node[][] = [];
  /** 每格下的 GoodSlotView（构造时运行时实例化挂进空槽并复用，与背包 / 首饰盒同一口径） */
  private slotViews: GoodSlotView[][] = [];
  /** 每格的渲染签名（`id / count / bound / from` 拼一起，空格为 null；增量刷新依据，同 #1300） */
  private rendered: (string | null)[][] = [];
  /** 格子操作回调（由弹窗注入）：只上报坐标，取出与否的判定在数据层 */
  private handleCellAction: (row: number, col: number) => void;
  /** 本次按压是否已经滚动过（滚动过的按压不再算点击，见类注释） */
  private pressScrolled = false;
  /** 按下时的屏幕坐标（判断是否滚动了；必须 clone，事件对象的 getLocation 会被复写） */
  private pressStart: Vec2 | null = null;

  constructor(onCellAction: (row: number, col: number) => void) {
    super(warehouseGridLayout.name);
    this.handleCellAction = onCellAction;
    // 行容器 / 28×11 格子全烘在 WarehouseGrid.prefab；缺注入直接抛错（不留手拼兜底）
    const prefab = WarehouseGridView.prefab;
    if (!prefab || !isValid(prefab)) throw new Error("[warehouse] WarehouseGrid.prefab 未注入：请确认 Game 场景 warehouseGridPrefab 已绑定（#2281 fail-fast）");
    const grid = instantiate(prefab);
    this.addChild(grid);
    this.cells = collectStaticWarehouseCells(grid);
    // 插槽是插槽、物品是物品：warehouse_slot_* 只留底图，物品内容 GoodSlot 是独立 prefab，
    // 每格运行时实例化一枚挂进空槽并复用（与背包 / 首饰盒 holy_* 同一口径）。
    this.slotViews = this.cells.map((line) =>
      line.map((cell) => {
        let view = cell.getChildByName(GOOD_SLOT_NODE_NAME)?.getComponent(GoodSlotView);
        if (!view) {
          const goodSlot = GoodSlotView.instantiate();
          goodSlot.name = GOOD_SLOT_NODE_NAME;
          cell.addChild(goodSlot);
          view = goodSlot.getComponent(GoodSlotView)!;
        }
        if (!view.isComplete()) {
          throw new Error(`[warehouse] warehouse_slot 下 ${GOOD_SLOT_NODE_NAME} 四件节点缺 Sprite / Label 组件`);
        }
        return view;
      }),
    );
    this.rendered = this.cells.map((row) => row.map(() => null));
    // 触摸 / 点击事件只绑一次：内容节点复用后不再随物品重建（与背包构造同一口径）
    this.cells.forEach((line, row) =>
      line.forEach((cell, col) => {
        cell.on(Node.EventType.TOUCH_START, (event: EventTouch) => this.onCellTouchStart(event), this);
        cell.on(Node.EventType.TOUCH_MOVE, (event: EventTouch) => this.onCellTouchMove(event), this);
        bindPointerAction(cell, () => this.onCellTap(row, col), this);
      }),
    );
  }

  /**
   * 按仓库数据刷新：**增量**（逐格比对渲染签名，只重建变了的格子，同 BagGridView #1300）
   *
   * 不需要收拖动状态 —— 仓库网格没有拖拽，滚动归 ScrollView 管，这里无状态可收。
   */
  refresh(role: Role) {
    this.cells.forEach((row, rowIndex) =>
      row.forEach((cell, colIndex) => {
        // 角色缺失（登出瞬间弹窗还开着）按整包空处理；尺寸与格子不一致时越界读按空格处理
        const cellData = role?.warehouse[rowIndex]?.[colIndex] ?? null;
        const signature = cellData
          ? `${cellData.id}\u0001${cellData.count}\u0001${cellData.bound ? 1 : 0}\u0001${cellData.from ?? ""}`
          : null;
        if (this.rendered[rowIndex]?.[colIndex] === signature) return;
        this.renderCell(cell, rowIndex, colIndex, cellData, signature);
      }),
    );
  }

  /**
   * 换一个格子的物品（内容节点复用，见 refresh 的说明）
   * 空格 / 配置表里认不出的物品：清掉物品内容后直接返回（签名照记，下一轮同样跳过）
   */
  private renderCell(cell: Node, rowIndex: number, colIndex: number, cellData: BagCell | null, signature: string | null) {
    if (!this.rendered[rowIndex]) this.rendered[rowIndex] = [];
    this.rendered[rowIndex][colIndex] = signature;
    CursorManager.unregisterHover(cell);
    const view = this.slotViews[rowIndex][colIndex];
    const good = cellData ? getItem(cellData.id) : null;
    if (!cellData || !good) {
      view.clear();
      return;
    }
    // 数量 → 角标；meta → 绑定与掉落溯源（#789，详情弹窗据此显示「已绑定」与掉落来源）
    view.apply({ good, count: cellData.count, meta: { bound: cellData.bound, from: cellData.from } });
    // 鼠标移到格子里的物品上时显示该物品大类对应的指针颜色（界面物品优先于世界对象）
    CursorManager.registerHover(cell, cursorConfig.priority.ui, () => getGoodCursorStyle(good.type));
  }

  /** 按下：只记起点，此时还不知道玩家是要点击还是要滚动 */
  private onCellTouchStart(event: EventTouch) {
    this.pressScrolled = false;
    this.pressStart = event.getLocation().clone();
  }

  /** 移动：越过阈值视为滚动（滚动视图接手），随后的点击上报会被拦掉 */
  private onCellTouchMove(event: EventTouch) {
    if (!this.pressStart || this.pressScrolled) return;
    if (Vec2.distance(event.getLocation(), this.pressStart) >= warehouseGridLayout.tapScrollThreshold) {
      this.pressScrolled = true;
    }
  }

  /** 格子点击：本次按压滚动过就不再算点击（见 pressScrolled 的说明） */
  private onCellTap(row: number, col: number) {
    if (this.pressScrolled) return;
    this.handleCellAction(row, col);
  }
}
