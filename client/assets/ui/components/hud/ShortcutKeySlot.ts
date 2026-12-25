import { EventKeyboard, EventMouse, EventTouch, Input, input, Node, Vec2, isValid } from "cc";
import SkillManager from "../../core/SkillManager";
import { autoBorderPickOf, toggleSkillAuto } from "../../core/storage/skill-auto-cast";
import { blockClickThrough } from "../../utils/input/UiHit";
import { getPointerButton, HAS_MOUSE, notePointerWindowId } from "../../utils/input/Pointer";
import { isTextEditing } from "../../utils/input/TextInputState";
import ShortcutSlotDragVisual from "../../utils/input/ShortcutSlotDragVisual";
import StorageManager from "../../core/StorageManager";
import { SkillId } from "../../../types/skill";
import type { AppearanceEffect } from "../../../types/appearance";
import type { Goods } from "../../../types/good";
import GoodSlotView from "../common/GoodSlotView";
import { buildSkillDetail, resetGoodDetailHover } from "../../helpers/parts/dialog-builder";

/**
 * 技能快捷键槽（#1813：外观就是 BottomBar.prefab 里 ShortcutBar 锚点下的 `shortcut_n` 节点；
 * 每格下挂了 Slot 图标宿主 —— 本类把 GoodSlot 实例化后挂进那个 Slot 节点填图标 / 冷却，
 * 事件与落点仍绑在 `shortcut_n` 本身，宿主 Slot 的底图与尺寸归 prefab 所有，代码只挂不改）
 *
 * 键盘事件只在全局 input 上派发（节点上监听不到），因此监听全局键盘按下并按按键码过滤
 * 冷却显示由外部每帧驱动 updateCooldown()：冷却中居中显示剩余秒数（最多 2 位小数）
 */
export default class ShortcutKeySlot {
  /** prefab 里的 `shortcut_n` 节点（事件 / 落点绑定的载体；GoodSlot 挂在它下面的 Slot 子节点里） */
  public readonly node: Node;
  /** 运行时挂在 slot 下的通用物品格（图标 / 冷却都走它，fail-fast 不降级） */
  private readonly goodSlot: GoodSlotView;
  /** 监听的键盘输入 */
  private listenKey: number;
  /** 图标 */
  private spriteSrc?: string;
  /** 触发回调 */
  private onClick?: Function;
  /** 绑定的技能 id（冷却查询用，未绑定无冷却显示） */
  private skillId?: SkillId;
  /** 当前显示的自动释放边框（右键切换时只刷边框，不重建图标 / 悬停详情） */
  private autoBorderKey?: string;
  private autoBorderEffect?: AppearanceEffect;
  /** 本次鼠标按压是否为右键（引擎会把右键也模拟成 TOUCH_START/END，需在 TOUCH_END 里挡住施法） */
  private rightPressing = false;

  // ── 从快捷栏往外拖（#快捷栏移除/换位）──
  /** 槽位在 role.shortcutKeys / ShortcutKeyBar.dropTargets 中的下标（换位与移除的 from 口径） */
  private readonly index: number;
  /** 拖动视觉（幽灵 + 落点高亮），只在拖拽期间存在 */
  private dragVisual = new ShortcutSlotDragVisual();
  /** 按下时的屏幕点；只有绑定了技能才起拖（空槽点击无意义） */
  private dragStart: Vec2 | null = null;
  /** 是否已越过拖拽阈值 */
  private dragging = false;
  /** 拖动距离阈值（屏幕像素，与 SkillRow 同口径：小于它按点击处理） */
  private static readonly DRAG_THRESHOLD = 12;
  /** 落点解析（由 ShortcutKeyBar 注入，避免本类 import bar 成环）：返回落点槽下标与节点，栏外为 null */
  private dropResolver: ((point: Vec2) => { index: number; node: Node } | null) | null;

  /**
   * @param index 槽位下标（= role.shortcutKeys 顺序 = ShortcutKeyBar.dropTargets 下标）
   * @param dropResolver 落点解析回调；未注入时槽位只响应点击，不参与拖拽
   */
  constructor(
    node: Node,
    label: string,
    listenKey: number,
    spriteSrc?: string,
    onClick?: Function,
    skillId?: SkillId,
    index = 0,
    dropResolver?: (point: Vec2) => { index: number; node: Node } | null,
  ) {
    this.dropResolver = dropResolver ?? null;
    this.node = node;
    this.listenKey = listenKey;
    this.index = index;
    this.goodSlot = this.mountGoodSlot(node);
    // 点击与「往外拖」共用同一枚槽：四件套手势，松手时按是否越过阈值分流
    node.on(Node.EventType.TOUCH_START, this.onSlotTouchStart, this);
    node.on(Node.EventType.TOUCH_MOVE, this.onSlotTouchMove, this);
    node.on(Node.EventType.TOUCH_END, this.onSlotTouchEnd, this);
    node.on(Node.EventType.TOUCH_CANCEL, this.onSlotTouchEnd, this);
    blockClickThrough(node);
    // 右键只走鼠标通道（触屏没有右键）：按下即切「客户端允许自动释放」，
    // 同时记下 rightPressing，让同一次按压模拟出来的 TOUCH_END 不触发释放技能
    if (HAS_MOUSE) {
      node.on(Node.EventType.MOUSE_DOWN, this.onSlotMouseDown, this);
      node.on(Node.EventType.MOUSE_UP, this.onSlotMouseUp, this);
    }
    // 场景销毁时移除全局键盘监听 + 收拖拽视觉（挂在父节点上，不随槽自动收走）
    node.once(Node.EventType.NODE_DESTROYED, () => {
      this.offKeyDown();
      this.dragVisual.end();
    });
    this.updateIcon(spriteSrc, onClick, skillId);
  }

  /** 在 `shortcut_n/Slot` 下挂 GoodSlot（按组件复用，不写 Slot.prefab 本身的图标 / 底图） */
  private mountGoodSlot(shortcutNode: Node): GoodSlotView {
    // 图标宿主是 shortcut_n 下的 Slot 子节点；找不到就 fail-fast（不降级、不在 shortcut_n 上另起一层）
    const host = shortcutNode.getChildByName("Slot");
    if (!host) throw new Error(`[shortcut-slot] ${shortcutNode.name} 下缺 Slot 图标宿主节点`);
    const existing = host.getComponentInChildren(GoodSlotView);
    if (existing) return existing;
    const node = GoodSlotView.instantiate();
    host.addChild(node);
    return node.getComponent(GoodSlotView)!;
  }

  /** 修改图标（同时更新点击回调、悬停详情与绑定技能） */
  public updateIcon(spriteSrc?: string, onClick?: Function, skillId?: SkillId) {
    this.spriteSrc = spriteSrc;
    this.onClick = onClick;
    this.skillId = skillId;
    // 悬停详情已统一由 GoodSlot 内建链路管理，父节点不再绑技能提示
    this.offKeyDown();
    // 键盘监听只看「有没有回调」，与图标无关（#2129）：技能没配图标（`skills.icon` 为空，
    // DB icon 表并非全量）时，原先 `if (!this.spriteSrc) return` 会连监听都一起跳过 ——
    // 回调明明更新了，按数字键却静默无反应。图标只负责显示，不该决定能不能释放
    if (this.onClick) {
      input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    }
    // 图标 / 空槽都走 GoodSlot（有图填图，无图清槽）；悬停详情统一由 GoodSlot 内建链路弹，
    // 技能信息作为自定义详情挂进 GoodSlot，不再单独绑父节点（MOUSE_ENTER 不冒泡到父节点）。
    const good: Goods | null = this.spriteSrc ? ({ icon: this.spriteSrc } as Goods) : null;
    // 空槽也走 GoodSlot 清槽（#2129 缺图标技能按键仍有效）：apply 必须在任何早退之前
    const detail = this.skillId ? buildSkillDetail(this.skillId) : {};
    const pick = autoBorderPickOf(this.skillId);
    this.autoBorderKey = pick?.key;
    this.autoBorderEffect = pick?.effect;
    this.goodSlot.apply({ good, ...detail, borderKey: this.autoBorderKey, borderEffect: this.autoBorderEffect });
  }

  /** 右键按下：切换客户端自动释放开关，并即时刷本槽边框 */
  private onSlotMouseDown(event: EventMouse) {
    if (getPointerButton(event) !== "right") return;
    this.rightPressing = true;
    resetGoodDetailHover();
    if (this.skillId) {
      toggleSkillAuto(this.skillId);
      this.refreshAutoBorder();
    }
  }

  /** 右键抬起：清掉按压标记（右键抬起不改技能释放状态） */
  private onSlotMouseUp() {
    this.rightPressing = false;
  }

  /** 右键切换后只刷新本槽自动释放边框（双允许才显示管理端配的边框） */
  public refreshAutoBorder() {
    const pick = autoBorderPickOf(this.skillId);
    const key = pick?.key;
    const effect = pick?.effect;
    if (key === this.autoBorderKey && effect === this.autoBorderEffect) return;
    this.autoBorderKey = key;
    this.autoBorderEffect = effect;
    this.goodSlot.setBorderKey(key, effect);
  }

  // ── 从快捷栏往外拖：拖到别的槽 = 换位，拖到栏外 = 移除 ──
  /** 按下：只有绑定了技能且注入了落点解析才进入拖拽候选（空槽点击无意义） */
  private onSlotTouchStart(event: EventTouch) {
    this.rightPressing = false;
    if (!this.skillId || !this.dropResolver) return;
    notePointerWindowId(event);
    this.dragStart = event.getLocation().clone();
    this.dragging = false;
    // 拖动即收悬停详情（否则详情跟着幽灵飘，挡住落点）
    resetGoodDetailHover();
  }

  /** 移动：越过阈值才建视觉；幽灵跟随指针，高亮只标在命中的其他槽上 */
  private onSlotTouchMove(event: EventTouch) {
    if (!this.dragStart) return;
    notePointerWindowId(event);
    const point = event.getLocation();
    if (!this.dragging) {
      if (point.subtract(this.dragStart).length() <= ShortcutKeySlot.DRAG_THRESHOLD) return;
      this.dragging = true;
      // 幽灵 / 高亮挂到 ShortcutBar 的父节点（BottomBar 根，带 UITransform、无 Layout）：
      // ShortcutBar 有 Layout + 自适应尺寸，往它下面挂节点会被算进排布撑变父组件尺寸；
      // 换到根上坐标换算仍走世界坐标（followScreenPoint / alignNodeToNode 按宿主 UITransform 换算），不会跑偏。
      const host = this.node.parent?.parent;
      if (host && isValid(host)) this.dragVisual.begin(host, this.spriteSrc ?? "");
    }
    const drop = this.dropResolver?.(point) ?? null;
    // 落到自己这格不算换位目标（保持高亮隐藏 = 放回原处无变化）
    const target = drop && drop.index !== this.index ? drop.node : null;
    this.dragVisual.move(point, target);
  }

  /**
   * 松手 / 取消：先收视觉再结算（结算会触发列表重建 / 图标刷新），避免残留挂错父节点。
   * TOUCH_END 与 TOUCH_CANCEL 共用：快捷栏不在 ScrollView 里，没有滚动假取消；
   * 真松手在节点外引擎改判 CANCEL，正是「拖到栏外移除」的正常落点，getLocation 是最后已知点。
   */
  private onSlotTouchEnd(event: EventTouch) {
    notePointerWindowId(event);
    this.dragVisual.end();
    const wasDragging = this.dragging;
    this.dragging = false;
    this.dragStart = null;
    // 右键由 onSlotMouseDown 处理（切自动释放），同一次按压模拟出的 TOUCH_END 绝不释放技能
    if (this.rightPressing) return;
    // 没越过阈值 = 普通点击，走原释放技能回调（保留 #2129 点击口径）
    if (!wasDragging) {
      this.onSlotClick();
      return;
    }
    const drop = this.dropResolver?.(event.getLocation()) ?? null;
    if (!drop || drop.index === this.index) {
      // 栏外 / 落回自己：移除本槽（换位以外的拖出都视为「取下来」）
      void StorageManager.changeShortcutKey(this.index, null);
      return;
    }
    // 落到别的槽：一次请求交换两格，避免两次 revision 冲突
    void StorageManager.moveShortcutKey(this.index, drop.index);
  }

  /** 槽位点击：走绑定时给的回调（未绑技能 = 空槽，onClick 为空，点了没反应） */
  private onSlotClick() {
    // 判据只认回调（#2129）：图标缺失不该让点击也失效，与键盘同一条口径
    this.onClick?.();
  }

  /** 刷新冷却显示（由外部每帧驱动）：冷却中居中显示剩余秒数 */
  public updateCooldown() {
    if (!this.skillId) return;
    const remaining = SkillManager.getCooldownRemaining(this.skillId);
    this.goodSlot.setCooldown(remaining > 0 ? remaining.toFixed(2) : null);
  }

  /** 全局键盘按下：命中监听的按键码时触发回调（输入框编辑时让路，数字是玩家在打字：#2041） */
  private onKeyDown(event: EventKeyboard) {
    if (isTextEditing()) return;
    if (event.keyCode === this.listenKey) {
      // 键盘释放同样收掉悬停详情（与鼠标点击一致）
      resetGoodDetailHover();
      this.onClick?.();
    }
  }

  /** 移除全局键盘监听（幂等） */
  private offKeyDown() {
    input.off(Input.EventType.KEY_DOWN, this.onKeyDown, this);
  }
}
