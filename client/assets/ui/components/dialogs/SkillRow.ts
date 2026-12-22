import { _decorator, Component, EventTouch, isValid, Label, Node, Sprite, Vec2, Vec3 } from "cc";
import { skills } from "../../../configs/skill";
import type { Goods } from "../../../types/good";
import { getText } from "../../../configs/texts";
import type { Role } from "../../../entities/Role";
import { SkillId } from "../../../types/skill";
import GameUiHelper from "../../helpers/GameUiHelper";
import StorageManager from "../../core/StorageManager";
import LayerManager, { Layer } from "../../core/LayerManager";
import ShortcutKeyBar from "../hud/ShortcutKeyBar";
import { blockClickThrough } from "../../utils/input/UiHit";
import { notePointerWindowId } from "../../utils/input/Pointer";
import ToneButton from "../common/ToneButton";
import ItemFxView from "../common/ItemFxView";
import GoodSlotView from "../common/GoodSlotView";
import { buildSkillDetail } from "../../helpers/parts/dialog-builder";

const { ccclass, property } = _decorator;

/**
 * 技能列表的一行（#1651，`LeaderboardRow` / `ListRow` 同款「行 prefab + 组件」范式）
 *
 * 骨架本体是 `ui/prefabs/dialogs/SkillRow.prefab`：
 * root（本组件 + UITransform）+ `Slot` 图标插槽（运行时挂 GoodSlot 填技能图标）+
 * `skill_name` / `skill_desc` / `skill_shortcut` 三枚 Label + `skill_upgrade`（`ToneButton` 组件载体）。
 *
 * ## 为什么要有它
 *
 * 改前技能行是 `GameUiHelper.createSkillItem()` 逐行 `new` 的（每行 7–8 个节点、坐标按
 * configs 现算）：弹窗 prefab 里只有三行 `roundRect` 画的**假示意**，而且那三行带底板、
 * 真实行**没有底板** —— 预览与真实已经不一致。做成 prefab 以后，打开弹窗 prefab 看到的
 * 就是真实结构，改行内间距 / 字号在编辑器里直接看得到。
 *
 * ## 静态几何全在 prefab（#2260）
 *
 * 行尺寸固定 478×85（说明列按最多 4 行烘死），图标 / 名称 / 说明 / 快捷键 / 按钮的
 * 位置与尺寸都在 prefab 里摆好；`apply()` 只写动态文本、显隐与事件，不碰几何。
 * 改行内间距 / 行高改生成器 `lib/skill-row-parts.cjs` 并重跑 `gen-skill-row-prefab.cjs`。
 *
 * 图标插槽的 Sprite / 底图归 prefab 所有，代码只在插槽下挂 GoodSlot 填图，不写宿主 Sprite。
 *
 * ## 谁来引用它
 *
 * 不是场景静态注入，而是**弹窗本体 prefab 上的字段引用**（#1655）：`SkillListDialog.prefab`
 * 根节点的 `SkillListBody` 组件有一个 `rowPrefab` 槽，指向本文件对应的 `SkillRow.prefab`。
 * 打开弹窗 prefab 选中根节点，右侧属性面板就能看到这条引用、点它跳到 prefab 资源 ——
 * 与各窗静态页签里的 `TabItem` 组件（#1422）同一套做法。
 */
@ccclass("SkillRow")
export default class SkillRow extends Component {
  // ── 子件（prefab 里引用；缺一个就退回不了，`isComplete()` 会挡） ──
  @property({ type: Node })
  public iconNode: Node | null = null;
  @property({ type: Node })
  public nameLabelNode: Node | null = null;
  /** `nameLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get nameLabel(): Label | null {
    return this.nameLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public descLabelNode: Node | null = null;
  /** `descLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get descLabel(): Label | null {
    return this.descLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public shortcutLabelNode: Node | null = null;
  /** `shortcutLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get shortcutLabel(): Label | null {
    return this.shortcutLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public upgradeButtonNode: Node | null = null;
  /** `upgradeButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get upgradeButton(): ToneButton | null {
    return this.upgradeButtonNode?.getComponent(ToneButton) ?? null;
  }
  /**
   * 详情按钮（2026-12-16）：点开技能详情弹窗，替代悬停图标。
   * 位置 / 尺寸 / 文本全烘在 prefab（生成器 lib/skill-row-parts），这里只绑事件、不碰样式。
   */
  @property({ type: Node })
  public infoButtonNode: Node | null = null;
  public get infoButton(): ToneButton | null {
    return this.infoButtonNode?.getComponent(ToneButton) ?? null;
  }

  // ── 拖拽设键（#1837）：状态只在本行内，落点命中走 ShortcutKeyBar.dropTargets ──
  /**
   * 本行的技能 id（拖拽落子用）；rebuild 复用行实例，每次 apply 重写
   *
   * #2125 起基础攻击也在这份里：它从「左键专用、不占键位」改为**可以绑快捷栏**，
   * 绑上后按数字键走 `SkillManager.release`，与左键普攻同一条施法路径。
   */
  private dragSkillId: SkillId | null = null;
  /** 按下时的屏幕点（判「是否真的在拖」用） */
  private dragStart: Vec2 | null = null;
  /** 是否已越过拖拽阈值（越过后松手才按设键走，原地按住不动 = 点击） */
  private dragging = false;
  /** 本行技能的图标地址（幽灵图标按它取图） */
  private dragIcon = "";
  /** 拖动中跟随指针的幽灵图标（越阈值才建，松手/取消/复用行时销毁） */
  private dragGhost: Node | null = null;
  /** 拖动中的落点高亮框（命中快捷栏格时摆到那一格上） */
  private dragHighlight: Node | null = null;

  /** 拖动距离阈值（px）：越过才算拖拽，避免点击时的手抖误判 */
  private static readonly DRAG_THRESHOLD = 12;

  private onIconDragStart(event: EventTouch) {
    notePointerWindowId(event);
    this.dragStart = event.getLocation().clone();
    this.dragging = false;
  }

  private onIconDragMove(event: EventTouch) {
    if (!this.dragStart) return;
    notePointerWindowId(event);
    const point = event.getLocation();
    if (!this.dragging) {
      if (point.subtract(this.dragStart).length() <= SkillRow.DRAG_THRESHOLD) return;
      this.dragging = true;
      this.beginDragVisual();
    }
    this.updateDragVisual(point);
  }

  /**
   * 进入拖动：建出跟随指针的幽灵图标与快捷栏落点高亮。
   *
   * 挂到**弹窗根**而不是行 / ScrollView 内容节点：技能列表在 ScrollArea 的 cc.ScrollView 里，
   * 挂在行上会跟着内容滚动跑偏；followScreenPoint 按父节点 UITransform 把屏幕点换算成局部坐标，
   * 弹窗根是稳定的宿主。运行时新建节点 layer 恒为 DEFAULT，要显式挂 UI 层才渲染得出来。
   */
  private beginDragVisual() {
    const host = this.dragHost();
    if (!host) return;
    this.dragGhost = ItemFxView.spawnDragGhost(this.dragIcon);
    this.dragHighlight = ItemFxView.spawnDragHighlight();
    this.dragHighlight.active = false;
    host.addChild(this.dragGhost);
    host.addChild(this.dragHighlight);
    LayerManager.setNodeToLayer(this.dragGhost, Layer.UI);
    LayerManager.setNodeToLayer(this.dragHighlight, Layer.UI);
  }

  /** 拖动中：幽灵跟随指针，高亮摆到指针命中的快捷栏格上（没命中就隐藏） */
  private updateDragVisual(point: Vec2) {
    if (this.dragGhost && isValid(this.dragGhost)) {
      GameUiHelper.followScreenPoint(this.dragGhost, Vec3.ZERO.clone().set(point.x, point.y, 0));
    }
    if (!this.dragHighlight || !isValid(this.dragHighlight)) return;
    const slot = ShortcutKeyBar.hitSlot(point);
    const target = slot >= 0 ? ShortcutKeyBar.dropTargets[slot] : null;
    if (target && isValid(target)) {
      GameUiHelper.alignNodeToNode(this.dragHighlight, target);
      this.dragHighlight.active = true;
    } else {
      this.dragHighlight.active = false;
    }
  }

  /** 收掉拖动视觉（落子、真取消、行复用、组件销毁都走它），不动手势状态 */
  private endDragVisual() {
    if (this.dragGhost && isValid(this.dragGhost)) this.dragGhost.destroy();
    if (this.dragHighlight && isValid(this.dragHighlight)) this.dragHighlight.destroy();
    this.dragGhost = null;
    this.dragHighlight = null;
  }

  /** 幽灵 / 高亮的宿主：从本行往上走到 UI 层之下那层（弹窗根），ScrollView 滚动带不走它 */
  private dragHost(): Node | null {
    let host: Node | null = this.node;
    while (host.parent && isValid(host.parent) && host.parent !== LayerManager.UILayer) host = host.parent;
    return isValid(host) ? host : null;
  }

  private onIconDragEnd(event: EventTouch) {
    notePointerWindowId(event);
    // 先收视觉再结算：落子会触发列表重建 / 切场景，残留的幽灵挂错父节点
    this.endDragVisual();
    const wasDragging = this.dragging;
    this.dragging = false;
    this.dragStart = null;
    if (!wasDragging || !this.dragSkillId) return;
    const slot = ShortcutKeyBar.hitSlot(event.getLocation());
    if (slot < 0) return;
    // 基础攻击同样落子（#2125）：设键入口只有这一条，不再有「拖了只弹提示」的分支
    StorageManager.changeShortcutKey(slot, this.dragSkillId);
  }

  private onIconDragCancel(event: EventTouch) {
    // 技能列表套在 ScrollView（ScrollArea.prefab，cancelInnerEvents: true）里。
    // 手指移动 >7px 时引擎会向图标派发一个 **simulate=true 的假 CANCEL**（「开始滚动」信号，
    // 见 scroll-view._onTouchMoved）。若把它当松手结算，dragStart 被清空、dragging 复位
    // （此刻通常才 7px，还没到 12px 阈值），后续 TOUCH_MOVE 全部早退 —— 图标再也拖不到快捷栏，
    // 拖拽设键彻底失效（#1837）。
    // 真松手（落点在图标外，引擎把 END 改判成 CANCEL）与系统中断都带 simulate=false，走同一条路径。
    if (event.simulate) return;
    // 引擎把「松手在认领节点外」改判成 CANCEL（见 BagGridView 的注释）—— 那正是拖拽设键
    // 最正常的落点，所以 CANCEL 与 END 同一条路径；真正的系统中断里 getLocation 也是最后已知点
    this.onIconDragEnd(event);
  }

  protected onLoad() {
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（#1407 / #1636 同一口径）
    // 图标是点击元素（设快捷键）：鼠标通道要拦穿透，否则点图标会穿透到世界层
    if (this.iconNode) blockClickThrough(this.iconNode);
  }

  /** `@property` 引用是否齐全（缺一个就别用这份 prefab，让调用方退回） */
  public isComplete(): boolean {
    return !!(this.iconNode && this.nameLabel && this.descLabel && this.shortcutLabel && this.upgradeButton && this.infoButton);
  }

  /**
   * 技能图标：宿主 Slot 的 Sprite / 底图归 prefab 所有，本类不写它。
   * 运行时按组件找（不依赖节点名）挂一枚 GoodSlot 进插槽，把技能图标填进它的 good_icon；
   * 悬停详情走 GoodSlot 内建链路，技能信息作为自定义详情挂进去；未学习只置灰图标。
   */
  private applySkillIcon(iconPath: string, grayscale: boolean, skillId: SkillId): void {
    const host = this.iconNode;
    if (!host) return;
    let view = host.getComponentInChildren(GoodSlotView);
    if (!view) {
      const node = GoodSlotView.instantiate();
      host.addChild(node);
      view = node.getComponent(GoodSlotView)!;
    }
    view.apply({ good: { icon: iconPath } as Goods, ...buildSkillDetail(skillId) });
    const sprite = view.getIconNode().getComponent(Sprite);
    if (sprite) sprite.grayscale = grayscale;
  }

  /**
   * 填一行技能
   *
   * @param onUpgrade      点「升级」→ 走服务端（扣点与等级推进都在服务端）
   * @param onOpenDetail   点技能名 / 说明 → 打开技能详情弹窗（#1711；未学的也能看后台配置）
   */
  public apply(
    role: Role,
    skillId: SkillId,
    shortcutText: string,
    onUpgrade: () => void,
    onOpenDetail: () => void,
  ): void {
    // 行实例会被 rebuild 复用：上一轮没落子的拖拽视觉先收干净，别跟着数据漂到下一行
    this.endDragVisual();
    const skillConfig = skills.get(skillId);
    const level = role.skills[skillId];
    const learned = !!level;
    // 基础攻击技能（#1743）：永远 1 级，不参与升级 —— 行尾不给升级按钮
    const basicAttack = skillConfig.isBasicAttack === true;
    const descText = skillConfig.description ?? "";

    // 节点名 = 技能 id：列表按名字取行 / 排查时一眼看出是哪一条（改前 createSkillItem 同名）
    this.node.name = skillId;

    // ── 图标（宿主 Slot 归 prefab，运行时挂 GoodSlot 填图；这里只置灰 / 绑拖拽） ──
    if (this.iconNode) {
      // 名字换成技能 id：列表按 `getChildByName(skillId)` 取图标的地方（悬停提示）仍能用
      this.iconNode.name = skillId;
      this.applySkillIcon(skillConfig.icon, !learned, skillId);
      // 重绑前先解掉上一次的（同一行实例会被 rebuild 复用；不摘会叠监听）
      this.iconNode.targetOff(this);
      if (learned) {
        blockClickThrough(this.iconNode);
        // 拖拽设键（#1837：键位弹窗已删）：按住图标拖到快捷栏某一格松手 = 绑到那格。
        // 基础攻击也能绑（#2125）：它的按键行为 = 左键普攻（`SkillManager.release` 同一条路）；
        // 未拖过阈值 = 普通点击，走回调
        this.iconNode.on(Node.EventType.TOUCH_START, this.onIconDragStart, this);
        this.iconNode.on(Node.EventType.TOUCH_MOVE, this.onIconDragMove, this);
        this.iconNode.on(Node.EventType.TOUCH_END, this.onIconDragEnd, this);
        this.iconNode.on(Node.EventType.TOUCH_CANCEL, this.onIconDragCancel, this);
        this.dragSkillId = skillId;
        this.dragIcon = skillConfig.icon;
      }
    }

    // ── 名称 / 说明 / 快捷键（几何与名称让位在 prefab 烘焙，这里只写文本与显隐） ──
    if (this.nameLabel) {
      // 基础攻击不显示「N 级」：它永远 1 级，写个等级只会让人以为还能升（#1743）
      const suffix = !learned
        ? getText("label_skill_unlearned")
        : basicAttack
          ? getText("skill_basic_level_note")
          : getText("label_skill_level", { level });
      this.nameLabel.string = `${skillConfig.label} (${suffix})`;
    }
    if (this.descLabel) {
      this.descLabel.string = descText;
    }
    if (this.shortcutLabel) {
      // 没绑键位就不占位（改前：`shortcutLabel` 为空时根本不建这个节点）
      this.shortcutLabel.node.active = !!shortcutText;
      if (shortcutText) this.shortcutLabel.string = shortcutText;
    }

    // ── 详情入口（#1711）：名称与说明都能点，未学技能也给看后台配置 ──
    // 行实例会被 rebuild 复用，先摘旧监听再绑；blockClickThrough 保证点文字只开详情、不穿透到世界
    for (const node of [this.nameLabelNode, this.descLabelNode]) {
      if (!node) continue;
      blockClickThrough(node);
      node.targetOff(this);
      node.on(Node.EventType.TOUCH_END, onOpenDetail, this);
    }

    // ── 升级按钮（只有学过的技能才有；到顶的也留着 —— 点了服务端回 20036 比少个按钮好懂） ──
    // 基础攻击技能例外（#1743）：永远 1 级，服务端直接拒，客户端连按钮都不出
    if (this.upgradeButton) {
      const node = this.upgradeButton.node;
      node.active = learned && !basicAttack;
      if (learned && !basicAttack) {
        node.targetOff(this);
        this.upgradeButton.onTap(onUpgrade, this);
      }
    }

    // ── 详情按钮（2026-12-16）：位置 / 尺寸 / 文本全在 prefab，这里只绑事件、切显隐 ──
    // 所有技能行都显示（含未学 / 基础攻击）—— 看后台配置与「能不能升级」无关。
    if (this.infoButton) {
      this.infoButton.node.targetOff(this);
      this.infoButton.onTap(onOpenDetail, this);
    }
  }

  protected onDestroy() {
    // 弹窗关闭 / 切场景会销毁行，幽灵与高亮挂在弹窗根上不会随行自动收走
    this.endDragVisual();
  }
}
