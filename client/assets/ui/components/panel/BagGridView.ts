import { EventMouse, EventTouch, isValid, Label, Node, Sprite, UITransform, Vec2, Vec3 } from "cc";
import { Role } from "../../../entities/Role";
import { cursorConfig, getGoodCursorStyle } from "../../../configs/cursor";
import { getItem } from "../../../configs/items";
import { itemUseKindOfGoodType } from "../../../configs/itemUse";
import { BagCell, BagCellPos, isEquipment } from "../../../types/good";
import CursorManager from "../../core/CursorManager";
import StorageManager from "../../core/StorageManager";
import GameUiHelper from "../../helpers/GameUiHelper";
import ItemCooldowns from "../../core/storage/item-cooldown";
import { bindPointerAction, getHitWindowId, getPointerButton, notePointerWindowId, PointerButton } from "../../utils/input/Pointer";
import { markClickThrough } from "../../utils/input/UiHit";
import { bagGridLayout } from "../../../configs/role";
import GoodIconView from "../common/GoodIconView";
import ItemFxView from "../common/ItemFxView";

/**
 * 背包格子的操作动作
 * - use：使用（左键/触屏点击，按物品大类分发）
 * - menu：通用右键菜单（#2058，所有有物品的格子右键都弹；仓库开着时由弹窗改判为存入仓库）
 *
 * 原先「右键 = 穿戴」的语义已收进菜单里的「穿戴」项（设计稿 38 号：右键统一弹菜单）。
 */
export type BagCellAction = "use" | "menu";

/**
 * 背包格子操作回调：由弹窗注入（规则判定与提示在数据层，本组件只上报操作）
 * @param anchor 被点的格子节点（右键菜单按它摆位；纯数据动作忽略即可）
 */
export type BagCellHandler = (row: number, col: number, action: BagCellAction, anchor: Node) => void;

/** 背包「受理区」：把物品拖到它外面松手 = 玩家想销毁这件东西（确认流程见 BagDialog） */
export interface BagDropArea {
  /** 受理区节点（背包弹窗）：拖出它的矩形范围即视为要丢弃 */
  area: Node | null;
  /**
   * 拖到受理区外面松手
   * 此时物品已被**扣住**（源格物品保持压暗，让玩家看清是哪一格），
   * 确认或取消后由弹窗调 BagGridView.releaseDiscardHold 放开
   */
  onDropOutside: (from: BagCellPos) => void;
}

/** 一次拖动的进行中状态（没在按下/拖动时为 null） */
interface BagDragState {
  /** 起点格 */
  from: BagCellPos;
  /** 按下时的屏幕坐标（判断是否越过拖动阈值；必须 clone，见 onCellTouchStart 的说明） */
  start: Vec2;
  /** 是否已越过阈值、真的进入拖动（进入之前一律按点击处理） */
  active: boolean;
  /** 起点格物品的图标地址（幽灵图标按它取图） */
  icon: string;
  /** 起点格里的物品图标节点（拖动中压暗，松手/取消时恢复） */
  sourceGood: Node | null;
  /** 跟随指针的幽灵图标（进入拖动时才创建，挂在弹窗下） */
  ghost: Node | null;
  /** 落点高亮框（进入拖动时才创建，摆在指针下的格子上） */
  highlight: Node | null;
  /** 当前指针下的落点格（没落在格子上为 null） */
  target: BagCellPos | null;
}

/**
 * 背包格子网格组件（自身即背包网格容器）
 *
 * 三件事：
 * 1. 按角色背包数据填充物品图标（左右键操作：左键使用、右键穿戴，规则判定在数据层）；
 * 2. 新增物品时，鼠标移到物品上显示该大类对应的指针颜色；
 * 3. **按住物品拖动改变所在格子**：空格 = 移动、同种可叠加 = 合并、其余 = 交换（规则在数据层
 *    `configs/items.moveBagCellGrid`，本组件只负责手势与表现）；
 *    而**拖到背包弹窗外面**松手 = 玩家想销毁这件东西（物品先被扣住保持压暗，上报弹窗弹确认框，
 *    确认才丢、取消则原样留在原格；判定与文案在弹窗，见 BagDropArea）。
 *
 * 网格内的触摸归网格自己：弹窗背景是可拖动的（弹窗可以整体搬走），而触摸事件会冒泡，
 * 不把网格区域的触摸收住的话，一拖物品整个弹窗就跟着跑（见 setupTouchOwnership）。
 *
 * 拖动为什么走 touch 通道（TOUCH_START / TOUCH_MOVE / TOUCH_END）而不是鼠标通道：
 * 鼠标环境引擎会把 MOUSE_DOWN/MOVE/UP **模拟**成 TOUCH_START/MOVE/END（见引擎 input 的
 * `_simulateEventTouch`，与 ui/utils/input/Pointer 的说明一致），于是同一套代码在触屏原生环境
 * （本来就是 TOUCH_*）与鼠标环境都能用；而 touch 通道还有「TOUCH_START 命中的节点独占整段触摸」
 * 的语义 —— 按下之后不管指针拖到哪儿、松在谁身上，结束事件都回到起点格，落点则用指针位置自己算，
 * 不必担心中途经过别的按钮被抢走事件。反过来，鼠标通道**不能**用来拖动：节点上注册 MOUSE_MOVE
 * 会吞掉全局的指针追踪（光标样式与按住走路都会卡住，见 Pointer/blockClickThrough 的长注释）。
 *
 * 「独占」还有一层必须知道的引擎行为（3.8.7 node-event-processor._handleTouchEnd，踩过一次）：
 * 派发 TOUCH_END 前引擎会对**认领节点自身**再做一次命中测试，松手点不在认领节点上时，
 * 事件会被**改判成 TOUCH_CANCEL** 再派发 —— 拖到别的格子上松手，起点格收到的恰恰是 CANCEL。
 * 所以落子收尾必须同时挂在 TOUCH_END 与 TOUCH_CANCEL 上（见 onCellTouchEnd 的说明）；
 * 只挂 END 的话，物品永远拖不动：松回原格才产生 END，而那是原地点回原地。
 */
export default class BagGridView extends Node {
  /** `BagDialog.prefab` 里的静态网格宿主（`bag_grid_slot`）；格子/行都是它的子节点 */
  private host: Node;
  /** 格子节点（[行][列]） */
  private cells: Node[][] = [];
  /**
   * 每格的渲染签名（#1300）：`id / count / bound / from` 拼一起，空格为 null
   *
   * 增量刷新的依据：签名没变的格子原样保留（节点、事件监听、悬停注册都不动），
   * 只重建变了的格子。以前每次 refresh 都把 40 格全部 clearChildren + 重建 ——
   * 拾取一波 / 自动使用逐格都会连发 refresh，网格重建本身 10ms 级，连发就是秒级卡顿。
   */
  private rendered: (string | null)[][] = [];
  /**
   * 每格悬停详情的退订函数（静态图标节点复用，事件按物品重绑）
   * 不先退订就重绑的话，满包反复换物会把 MOUSE_ENTER / NODE_DESTROYED 闭包越积越多。
   */
  private hoverCleanups = new Map<Node, () => void>();
  /** 格子操作回调（由弹窗注入） */
  private handleCellAction: BagCellHandler;
  /** 受理区与「拖出受理区」上报（由弹窗注入） */
  private dropArea: BagDropArea;
  /** 进行中的拖动（按下后到松手/取消之间才有值） */
  private drag: BagDragState | null = null;
  /**
   * 被「扣住」的物品图标：拖到受理区外面松手后，源格物品保持压暗、等销毁确认
   * 确认或取消后由弹窗调 releaseDiscardHold 恢复（见 BagDropArea.onDropOutside）
   */
  private heldGood: Node | null = null;
  /**
   * 本次按压是否已经拖动过物品
   *
   * 拖动松手后，同一次抬起的「点击」回调还会来（鼠标环境是 MOUSE_UP、触屏是 TOUCH_END 上的
   * 点击监听），不拦掉就会顺手把物品用掉/穿上。这里用「本次按压拖动过」这个标记拦：
   * 它在**下一次按下**（TOUCH_START）时复位，于是不管点击回调与拖动落点谁先执行都不会漏。
   */
  private pressDragged = false;
  /** 本次按压是不是鼠标右键（touch 通道看不出按键；右键按住只做穿戴，不该拖动物品） */
  private rightPress = false;

  constructor(onCellAction: BagCellHandler, dropArea: BagDropArea, host: Node) {
    super(bagGridLayout.name);
    this.handleCellAction = onCellAction;
    this.dropArea = dropArea;
    this.host = host;
    // 格子已全量烘进 BagDialog.prefab 的 bag_grid_slot（行/列 Layout 也在 prefab 上）：
    // 这里按固定名字从**宿主**取回复用，**禁止运行时生成**。
    // 注意不能从 `this` 取 —— new 出来的网格节点此刻还没挂到宿主下，它的 children 是空的。
    // 动态生成会丢掉编辑器里替换的 Sprite 图片底，并触发 Graphics/Sprite 组件冲突。
    this.cells = GameUiHelper.collectStaticBagCells(host);
    // 渲染签名与格子同形，初始全空（第一次 refresh 全量铺）
    this.rendered = this.cells.map((row) => row.map(() => null));
    // 网格内的触摸不外传（否则一拖物品，整个弹窗也跟着拖）
    this.setupTouchOwnership();
    // 事件只绑一次：静态内容节点复用后不再随物品重建，满包打开时省掉 66×6 次监听注册。
    // 光标悬停仍按当前格数据判定，空格时在 refresh 里注销。
    this.cells.forEach((line, row) =>
      line.forEach((cell, col) => {
        cell.on(Node.EventType.TOUCH_START, (event: EventTouch) => this.onCellTouchStart(row, col, event), this);
        cell.on(Node.EventType.TOUCH_MOVE, (event: EventTouch) => this.onCellTouchMove(event), this);
        cell.on(Node.EventType.TOUCH_END, (event: EventTouch) => this.onCellTouchEnd(event), this);
        cell.on(Node.EventType.TOUCH_CANCEL, (event: EventTouch) => this.onCellTouchEnd(event), this);
        // 右键按住不该拖动物品：TOUCH_* 事件不带按键，另在鼠标通道记一笔（触屏环境收不到，恒为左键）
        cell.on(Node.EventType.MOUSE_DOWN, (event: EventMouse) => this.onCellMouseDown(event), this);
        bindPointerAction(cell, (button) => this.onCellAction(row, col, this.toAction(button), cell), this);
        // 静态角标 / 冷却标签是纯展示，不参与 UI 命中判定
        const badge = cell.getChildByName(GameUiHelper.BAG_SLOT_CONTENT.badge);
        const cooldown = cell.getChildByName(GameUiHelper.BAG_SLOT_CONTENT.cooldown);
        if (badge) markClickThrough(badge);
        if (cooldown) markClickThrough(cooldown);
      }),
    );
  }

  /**
   * 按背包数据刷新：**增量**（#1300）—— 逐格比对渲染签名，只重建变了的格子
   *
   * 单格换数据（复用静态图标/角标/冷却节点，只改精灵帧与文案）收敛在 renderCell；
   * 签名没变的格子什么都不动，重复 refresh 的主线程开销从「全量重建格子」
   * 降到「逐格字符串比较」。
   */
  refresh(role: Role) {
    // 刷新会重建变化的格子，进行中的拖动（幽灵、高亮、压暗）随之作废，先收干净
    this.endDrag();
    this.cells.forEach((row, rowIndex) =>
      row.forEach((cell, colIndex) => {
        // 角色缺失（登出瞬间弹窗还开着）按整包空处理；bag 尺寸与格子不一致时越界读按空格处理
        const bagCell = role?.bag[rowIndex]?.[colIndex] ?? null;
        const signature = bagCell
          ? `${bagCell.id}\u0001${bagCell.count}\u0001${bagCell.bound ? 1 : 0}\u0001${bagCell.from ?? ""}`
          : null;
        if (this.rendered[rowIndex]?.[colIndex] === signature) return;
        this.renderCell(cell, rowIndex, colIndex, bagCell, signature);
      }),
    );
  }

  /**
   * 每帧刷新格子冷却显示（#2037）：冷却中的物品图标置灰 + 居中倒计时（最多 2 位小数）
   *
   * 表现与技能快捷键槽同一套口径（ShortcutKeySlot.updateCooldown：grayscale + toFixed(2)）。
   * 数据源是物品冷却钟（item-cooldown，成功使用即起表）—— 服务端那道冷却闸不在这里复刻，
   * 钟上没有的 id 一律视为就绪；钟过期后自动恢复原样。
   *
   * 由 Game.update → RoleUIManager.updateBagCooldowns → BagDialog.updateCooldowns 驱动；
   * 弹窗关着时 BagDialog 那层就短路，这里不用管节点是否可见。
   *
   * 图标按 Slot.prefab 的固定节点名取（与 beginDrag 同一口径），置灰只改图标自身，
   * 边框 / 角标不跟着变灰。
   */
  updateCooldowns() {
    const role = StorageManager.findOnlineRole();
    this.cells.forEach((row, rowIndex) =>
      row.forEach((cell, colIndex) => {
        const bagCell = role?.bag[rowIndex]?.[colIndex] ?? null;
        // 按物品类型取剩余（#2062）：只有该格物品所属的那一类在冷却时才置灰；
        // 材料 / 其他没有使用行为，永远不显示倒计时
        const cooldownKind = bagCell ? itemUseKindOfGoodType(getItem(bagCell.id)?.type) : null;
        const remaining = cooldownKind ? ItemCooldowns.remainingOf(cooldownKind) : 0;
        const icon = cell.getChildByName(GameUiHelper.BAG_SLOT_CONTENT.icon)?.getComponent(Sprite) ?? null;
        const label = cell.getChildByName(GameUiHelper.BAG_SLOT_CONTENT.cooldown)?.getComponent(Label);
        if (remaining > 0 && icon && label) {
          icon.grayscale = true;
          label.node.active = true;
          label.string = (remaining / 1000).toFixed(2);
        } else {
          if (icon) icon.grayscale = false;
          if (label) label.node.active = false;
        }
      }),
    );
  }

  /**
   * 给一个格子换数据（静态内容件复用，见 refresh 的说明）
   *
   * 空格 / 配置表里认不出的物品：收起图标等静态件、退订悬停详情，签名照记，下一轮同样跳过。
   */
  private renderCell(cell: Node, rowIndex: number, colIndex: number, bagCell: BagCell | null, signature: string | null) {
    if (!this.rendered[rowIndex]) this.rendered[rowIndex] = [];
    this.rendered[rowIndex][colIndex] = signature;
    // 图标节点是复用的：先退订上一件物品的悬停详情闭包，再绑新的
    this.hoverCleanups.get(cell)?.();
    this.hoverCleanups.delete(cell);
    CursorManager.unregisterHover(cell);
    // 格子只存物品 key，显示数据实时解析（id 失效的格子跳过不渲染）
    const good = bagCell ? getItem(bagCell.id) : null;
    if (!bagCell || !good) {
      GoodIconView.clearSlot(cell);
      return;
    }
    // 传格子数量 → 可叠加物右下角画数量角标（画不画、画多少由 configs/items.getStackBadge 决定）
    // compareWornProvider → 悬停装备按住 Ctrl 时与身上同槽位穿戴对比（身上装备槽不传，不对比）
    // meta → 这一格的绑定与掉落溯源（#789，详情弹窗据此显示「已绑定」与掉落来源）
    this.hoverCleanups.set(
      cell,
      GoodIconView.fillSlot(cell, good, bagCell.count, {
        compareWornProvider: () => (isEquipment(good) ? StorageManager.getWornEquipment(good.slot) : null),
        meta: { bound: bagCell.bound, from: bagCell.from },
      }),
    );
    // 鼠标移到格子里的物品上时显示该物品大类对应的指针颜色（界面物品优先于世界对象）
    CursorManager.registerHover(cell, cursorConfig.priority.ui, () => getGoodCursorStyle(good.type));
  }

  /** 指针按键转背包动作（左键使用、右键统一弹菜单 #2058） */
  private toAction(button: PointerButton): BagCellAction {
    return button === "right" ? "menu" : "use";
  }

  /** 格子点击：本次按压拖动过物品就不再算点击（见 pressDragged 的说明） */
  private onCellAction(row: number, col: number, action: BagCellAction, anchor: Node) {
    if (this.pressDragged) return;
    this.handleCellAction(row, col, action, anchor);
  }

  //#region 触摸归属（网格内的触摸不外传）

  /**
   * 把网格区域内的触摸收在网格里：四个触摸事件一律停住冒泡，不再往上传给弹窗
   *
   * 为什么必须收：弹窗的拖拽柄在标题栏（GameUiHelper.createDialog → components/input/Draggable，
   * #1090 起只有标题栏可拖动弹窗），网格触摸照理会冒泡到弹窗根触发「点中弹窗浮层」；
   * 收住之后网格区域的按下不再算「点中弹窗」，同时确保一拖物品不会牵连任何弹窗级行为。
   *
   * 为什么登记在网格容器上、而不是每个格子各收各的（两种按下一次兜住）：
   * · 按在有物品的格子上：格子自己注册了 TOUCH_START，先独占这次触摸，之后事件从格子往上冒泡
   *   （格子 → 行容器 → 网格容器 → 弹窗），路过这里就被停下，弹窗收不到；
   * · 按在空格子或网格的空白处：没有更深的节点认领，这次触摸由**网格容器自己**独占
   *   （它在命中列表里、也有 UITransform），事件同样到不了弹窗。
   * 于是「网格区域内怎么按都不牵连弹窗」，而「按住物品拖动的是物品」照旧成立。
   */
  private setupTouchOwnership() {
    // 事件从格子往上冒泡经过宿主 bag_grid_slot；本网格节点只是挂在宿主下的空壳，
    // 注册在宿主上才能拦住「拖物品把整个弹窗拖走」。
    this.host.on(Node.EventType.TOUCH_START, this.stopTouchBubble, this);
    this.host.on(Node.EventType.TOUCH_MOVE, this.stopTouchBubble, this);
    this.host.on(Node.EventType.TOUCH_END, this.stopTouchBubble, this);
    this.host.on(Node.EventType.TOUCH_CANCEL, this.stopTouchBubble, this);
  }

  /** 停住这次触摸的冒泡（不再传给弹窗背景的拖动，见 setupTouchOwnership 的说明） */
  private stopTouchBubble(event: EventTouch) {
    event.propagationStopped = true;
  }

  //#endregion

  //#region 拖动改变格子

  /**
   * 取消进行中的拖动（收掉幽灵、高亮与压暗，不动数据）
   * 弹窗关闭前调用：那些临时节点虽然挂在弹窗下会随弹窗销毁，但引用留在这里，先清干净更省心
   * （含被扣住等确认的物品 —— 确认框还开着时关弹窗，这次销毁就此作废）
   */
  cancelDrag() {
    this.releaseDiscardHold();
    this.endDrag();
  }

  /** 按下：只记起点，此时还不知道玩家是要点击还是要拖动 */
  private onCellTouchStart(row: number, col: number, event: EventTouch) {
    // 新的一次按压开始：上一次按压留下的「已拖动」标记在这里复位（见 pressDragged 的说明）
    this.pressDragged = false;
    this.endDrag();
    const cell = StorageManager.findOnlineRole()?.bag[row]?.[col];
    const good = cell ? getItem(cell.id) : null;
    // 空格、或配置表里认不出的物品（界面上也没渲染出来）不参与拖动
    if (!good) {
      this.drag = null;
      return;
    }
    // 屏幕坐标必须 clone：事件对象的 getLocation 返回的是会被下一次事件改写的同一个向量
    // 窗口 id 顺手记上（hitTest 要带，见 Pointer.getHitWindowId / #1328；触屏链路不走 getHitScreenPoint）
    notePointerWindowId(event);
    this.drag = {
      from: { row, col },
      start: event.getLocation().clone(),
      active: false,
      icon: good.icon,
      sourceGood: null,
      ghost: null,
      highlight: null,
      target: null,
    };
  }

  /** 鼠标按下：记下是不是右键（右键按住不拖动物品，只弹菜单，见 rightPress） */
  private onCellMouseDown(event: EventMouse) {
    this.rightPress = getPointerButton(event) === "right";
  }

  /** 移动：越过阈值才算拖动（阈值内的位移仍按点击处理），拖动中更新幽灵与落点高亮 */
  private onCellTouchMove(event: EventTouch) {
    const drag = this.drag;
    if (!drag) return;
    if (!drag.active && this.rightPress) return;
    notePointerWindowId(event);
    const point = event.getLocation();
    if (!drag.active) {
      if (Vec2.distance(point, drag.start) < bagGridLayout.drag.threshold) return;
      this.beginDrag(drag);
    }
    this.updateDrag(drag, point);
  }

  /**
   * 落子收尾：TOUCH_END 与 TOUCH_CANCEL 共用（见类注释与注册处的说明）
   *
   * 为什么 CANCEL 不能当「取消」处理：引擎在松手点不在认领节点上时把 END 改判成 CANCEL——
   * 而「松手在别的格子上」恰恰是拖动最正常的结果。落到这里的 CANCEL 有两种来源：
   * · 引擎改判（松手在起点格外）：`event.getLocation()` 仍是准确的松手点，按落子走；
   * · 真正的系统中断（来电/切后台等）：事件里带的是最后已知指针位置，也按那里落子 ——
   *   与玩家拖动中的意图一致，且落点规则（空格移动/同种合并/其余交换）本身是安全的。
   *
   * 按指针位置定去向：
   * · 落在受理区（背包弹窗）**外面** → 玩家想销毁这件东西：物品先被扣住保持压暗，上报弹窗弹确认框
   *   （确认才真的丢，取消则由弹窗放开扣留，物品原样留在原格）—— 这条判定**优先**，
   *   只看松手点本身，不受拖动途中记下的落点影响
   * · 落在某个格子上 → 搬过去（空格移动 / 同种合并 / 其余交换，规则在数据层）
   * · 其余情况（没越过阈值仍算点击、落在弹窗内但不在格子上）→ 什么都不做，物品回原位
   */
  private onCellTouchEnd(event: EventTouch) {
    const drag = this.drag;
    if (!drag) return;
    const active = drag.active;
    const from = drag.from;
    // 屏幕坐标必须当下取：判定要用「松手点」，不是拖动中记下的最后一个落点
    notePointerWindowId(event);
    const point = event.getLocation();
    const hit = active ? this.hitCell(point) : null;
    // 弹窗外优先判：松手点确实在弹窗矩形外就按销毁走，不受拖动途中记下的落点影响
    if (active && !hit && this.isOutsideDropArea(point)) {
      // 扣住物品：endDrag(true) 跳过透明度恢复，压暗留到确认/取消时由 releaseDiscardHold 收
      this.heldGood = drag.sourceGood;
      this.endDrag(true);
      this.dropArea.onDropOutside(from);
      return;
    }
    // 落在弹窗内：以松手点为准，松手点没落在格子上时沿用拖动中记下的最后一个落点
    // （指针在末尾几帧飘出格子仍按玩家看到的落点处理；弹窗内落空则是 null，等于放回原处）
    const landing = hit ?? drag.target;
    // 先收干净再落子：搬运会刷新网格（格子节点重建），幽灵与高亮不能留到那之后
    this.endDrag();
    if (!active || !landing) return;
    // 搬运要往服务端跑一趟（#556：服务端验守恒后落库）；本地先摆好、失败还原，见 moveBagGood
    void StorageManager.moveBagGood(from.row, from.col, landing.row, landing.col);
  }

  /**
   * 放开扣住的物品（确认销毁 / 取消 / 关弹窗后调用）：恢复它的不透明度并忘掉引用
   * 节点已随背包刷新被销毁时 setNodeOpacity 内部会跳过（isValid 校验），无需调用方判断
   */
  releaseDiscardHold() {
    const good = this.heldGood;
    this.heldGood = null;
    GameUiHelper.setNodeOpacity(good, bagGridLayout.drag.restoreOpacity);
  }

  /** 进入拖动：压暗源格物品 + 建出幽灵图标与落点高亮框 */
  private beginDrag(drag: BagDragState) {
    drag.active = true;
    this.pressDragged = true;
    const sourceCell = this.cells[drag.from.row]?.[drag.from.col];
    drag.sourceGood = sourceCell?.getChildByName(GameUiHelper.BAG_SLOT_CONTENT.icon) ?? null;
    GameUiHelper.setNodeOpacity(drag.sourceGood, bagGridLayout.drag.sourceOpacity);
    // 幽灵与高亮挂在宿主的父节点（弹窗 body）下、排在原有子节点之后 → 画在最上层。
    // BagGridView 自身不入场景（宿主有 Layout，多挂一个空节点会被排成第 7 行），
    // 所以这里取宿主的 parent，而不是 this.parent。
    const layer = this.host.parent;
    if (!layer || !isValid(layer)) return;
    drag.ghost = ItemFxView.spawnDragGhost(drag.icon);
    drag.highlight = ItemFxView.spawnDragHighlight();
    drag.highlight.active = false;
    layer.addChild(drag.ghost);
    layer.addChild(drag.highlight);
  }

  /** 拖动中：幽灵跟随指针，落点高亮摆到指针下的格子上 */
  private updateDrag(drag: BagDragState, point: Vec2) {
    if (drag.ghost) GameUiHelper.followScreenPoint(drag.ghost, Vec3.ZERO.clone().set(point.x, point.y, 0));
    const target = this.hitCell(point);
    // 落点没变就不折腾高亮（拖动期间每帧都在移动，这里省掉无谓的换算）
    const current = drag.target;
    if ((!target && !current) || (target && current && target.row === current.row && target.col === current.col)) return;
    drag.target = target;
    if (!drag.highlight || !isValid(drag.highlight)) return;
    const targetCell = target ? this.cells[target.row]?.[target.col] : null;
    if (!targetCell) {
      drag.highlight.active = false;
      return;
    }
    GameUiHelper.alignNodeToNode(drag.highlight, targetCell);
    drag.highlight.active = true;
  }

  /**
   * 收掉拖动：恢复源格物品的透明度并销毁幽灵与高亮（不动数据，落子与取消都走它）
   * @param keepSourceDimmed 是否保留源格物品的压暗（拖到受理区外时由调用方扣住物品，见 heldGood）
   */
  private endDrag(keepSourceDimmed = false) {
    const drag = this.drag;
    this.drag = null;
    if (!drag) return;
    if (!keepSourceDimmed) GameUiHelper.setNodeOpacity(drag.sourceGood, bagGridLayout.drag.restoreOpacity);
    if (drag.ghost && isValid(drag.ghost)) drag.ghost.destroy();
    if (drag.highlight && isValid(drag.highlight)) drag.highlight.destroy();
  }

  /**
   * 屏幕坐标命中的背包格子（含空格子；没落在网格上返回 null）
   * 一律用 UITransform.hitTest（屏幕坐标口径，与怪物选中/走路换算一致；废弃的 isHit 会随窗口尺寸偏移）
   */
  private hitCell(screenPoint: Vec2): BagCellPos | null {
    for (let row = 0; row < this.cells.length; row++) {
      const line = this.cells[row];
      for (let col = 0; col < line.length; col++) {
      const transform = line[col].getComponent(UITransform);
      if (transform && transform.hitTest(screenPoint, getHitWindowId())) return { row, col };
      }
    }
    return null;
  }

  /**
   * 该屏幕点是否落在受理区（背包弹窗）**外面**
   * 判定与格子的命中检测同一口径（屏幕坐标 + UITransform.hitTest）；
   * 受理区节点缺失/已销毁时判 false —— 宁可什么都不发生，也不要凭空弹销毁确认
   */
  private isOutsideDropArea(screenPoint: Vec2): boolean {
    const area = this.dropArea.area;
    if (!area || !isValid(area)) return false;
    const transform = area.getComponent(UITransform);
    if (!transform) return false;
    return !transform.hitTest(screenPoint, getHitWindowId());
  }

  //#endregion
}
