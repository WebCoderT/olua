import { _decorator, Component, EventTouch, isValid, Label, Node, Sprite, UITransform, Vec2, Vec3 } from "cc";
import { skillListDialogLayout } from "../../../configs/character";
import { skills } from "../../../configs/skill";
import { getText } from "../../../configs/texts";
import type { Role } from "../../../entities/Role";
import { SkillId } from "../../../types/skill";
import UiHelper from "../../helpers/UiHelper";
import GameUiHelper from "../../helpers/GameUiHelper";
import StorageManager from "../../core/StorageManager";
import LayerManager, { Layer } from "../../core/LayerManager";
import ShortcutKeyBar from "../hud/ShortcutKeyBar";
import { wrappedHeight } from "../../helpers/TextLayout";
import { blockClickThrough } from "../../utils/input/UiHit";
import { notePointerWindowId } from "../../utils/input/Pointer";
import ToneButton from "../common/ToneButton";

const { ccclass, property } = _decorator;

/**
 * 技能列表的一行（#1651，`LeaderboardRow` / `ListRow` 同款「行 prefab + 组件」范式）
 *
 * 骨架本体是 `ui/prefabs/dialogs/SkillRow.prefab`：
 * root（本组件 + UITransform）+ `skill_icon`（Sprite 槽）+ `skill_name` / `skill_desc` /
 * `skill_shortcut` 三枚 Label + `skill_upgrade`（`ToneButton` 组件载体）。
 *
 * ## 为什么要有它
 *
 * 改前技能行是 `GameUiHelper.createSkillItem()` 逐行 `new` 的（每行 7–8 个节点、坐标按
 * configs 现算）：弹窗 prefab 里只有三行 `roundRect` 画的**假示意**，而且那三行带底板、
 * 真实行**没有底板** —— 预览与真实已经不一致。做成 prefab 以后，打开弹窗 prefab 看到的
 * 就是真实结构，改行内间距 / 字号在编辑器里直接看得到。
 *
 * ## 几何仍归 configs
 *
 * `@property` 的缺省值只是「编辑器里摆得对不对」的参考，运行时 `apply()` 一律按
 * `skillListDialogLayout.row` 整套覆写 —— 与 `LeaderboardRow` 同一条口径（configs 是
 * 唯一来源，别在这里维护第二份几何）。
 *
 * ## 行高不是固定的
 *
 * 说明文字普遍 40~73 字，按 `row.desc` 的宽度换行后 2~4 行（`wrappedHeight` 估算），
 * 所以 `apply()` 会改自己的 `UITransform` 高度再把子件重摆一遍 —— prefab 里编不出来。
 *
 * 图标是异步加载的（`UiHelper.loadSprite`），第一帧是空槽，与改前 `createSprite` 一致。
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
    this.dragGhost = GameUiHelper.createBagDragGhost(this.dragIcon);
    this.dragHighlight = GameUiHelper.createBagDragHighlight();
    this.dragHighlight.active = false;
    host.addChild(this.dragGhost);
    host.addChild(this.dragHighlight);
    LayerManager.setNodeToLayer(this.dragGhost, Layer.UI);
    LayerManager.setNodeToLayer(this.dragHighlight, Layer.UI);
  }

  /** 拖动中：幽灵跟随指针，高亮摆到指针命中的快捷栏格上（没命中就隐藏） */
  private updateDragVisual(point: Vec2) {
    if (this.dragGhost && isValid(this.dragGhost)) {
      GameUiHelper.followScreenPoint(this.dragGhost, new Vec3(point.x, point.y, 0));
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
    const cfg = skillListDialogLayout.row;
    const descCfg = cfg.desc;
    const skillConfig = skills.get(skillId);
    const level = role.skills[skillId];
    const learned = !!level;
    // 基础攻击技能（#1743）：永远 1 级，不参与升级 —— 行尾不给升级按钮
    const basicAttack = skillConfig.isBasicAttack === true;
    const descText = skillConfig.description ?? "";

    // 节点名 = 技能 id：列表按名字取行 / 排查时一眼看出是哪一条（改前 createSkillItem 同名）
    this.node.name = skillId;

    // 行高：图标与「名称 + 间距 + 说明」谁高取谁（说明换行后会比图标高）
    const descHeight = wrappedHeight(descText, descCfg.width, descCfg.fontSize, descCfg.lineHeight, descCfg.maxLines);
    const rowHeight = Math.max(cfg.iconSize, descCfg.nameHeight + descCfg.gap + descHeight + descCfg.paddingY * 2);
    this.getComponent(UITransform)?.setContentSize(cfg.width, rowHeight);

    const left = -cfg.width / 2;
    const top = rowHeight / 2;
    const iconCenterY = top - descCfg.paddingY - cfg.iconSize / 2;
    const descLeft = left + cfg.iconInsetLeft + cfg.iconSize + cfg.gap;

    // ── 图标 ──
    if (this.iconNode) {
      const transform = this.iconNode.getComponent(UITransform);
      transform?.setContentSize(cfg.iconSize, cfg.iconSize);
      this.iconNode.setPosition(left + cfg.iconInsetLeft + cfg.iconSize / 2, iconCenterY, 0);
      // 名字换成技能 id：列表按 `getChildByName(skillId)` 取图标的地方（悬停提示）仍能用
      this.iconNode.name = skillId;
      const sprite = this.iconNode.getComponent(Sprite);
      if (sprite) {
        // 未学习置灰（改前：`skillIcon.getComponent(Sprite).grayscale = true`）
        sprite.grayscale = !learned;
        UiHelper.loadSprite(skillConfig.icon, (frame) => {
          if (!this.isValid || !this.iconNode) return;
          const target = this.iconNode.getComponent(Sprite);
          if (target) target.spriteFrame = frame;
        });
      }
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

    // ── 名称 / 说明 / 快捷键 ──
    const nameCenterY = top - descCfg.paddingY - descCfg.nameHeight / 2;
    // 名称可用宽度要扣掉右侧快捷键列，**中心点也按可用宽度算**（#1771）：
    // 只缩宽度不改 x，左缘会从说明列左缘右移半个快捷键宽（45px），长名字会压到快捷键上
    const shortcutCfg = cfg.shortcut;
    const nameWidth = shortcutText ? descCfg.width - shortcutCfg.width : descCfg.width;
    if (this.nameLabel) {
      // 基础攻击不显示「N 级」：它永远 1 级，写个等级只会让人以为还能升（#1743）
      const suffix = !learned
        ? getText("label_skill_unlearned")
        : basicAttack
          ? getText("skill_basic_level_note")
          : getText("label_skill_level", { level });
      this.nameLabel.string = `${skillConfig.label} (${suffix})`;
      this.placeLabel(this.nameLabel, descLeft + nameWidth / 2, nameCenterY, nameWidth, descCfg.nameHeight);
    }
    if (this.descLabel) {
      this.descLabel.string = descText;
      this.placeLabel(
        this.descLabel,
        descLeft + descCfg.width / 2,
        top - descCfg.paddingY - descCfg.nameHeight - descCfg.gap - descHeight / 2,
        descCfg.width,
        descHeight,
      );
    }
    if (this.shortcutLabel) {
      // 没绑键位就不占位（改前：`shortcutLabel` 为空时根本不建这个节点）
      this.shortcutLabel.node.active = !!shortcutText;
      if (shortcutText) {
        this.shortcutLabel.string = shortcutText;
        this.placeLabel(
          this.shortcutLabel,
          descLeft + descCfg.width - shortcutCfg.width / 2,
          nameCenterY,
          shortcutCfg.width,
          descCfg.nameHeight,
        );
      }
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
      const upgradeCfg = cfg.upgrade;
      const node = this.upgradeButton.node;
      node.active = learned && !basicAttack;
      if (learned && !basicAttack) {
        const transform = node.getComponent(UITransform);
        transform?.setContentSize(upgradeCfg.width, upgradeCfg.height);
        node.setPosition(cfg.width / 2 - cfg.insetRight - upgradeCfg.width / 2, iconCenterY, 0);
        this.upgradeButton.setText(upgradeCfg.label);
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

  /** 摆一个 Label：位置给中心点、尺寸给文本框（三个 Label 都是 0.5 / 0.5 锚点） */
  private placeLabel(label: Label, x: number, y: number, width: number, height: number) {
    label.node.setPosition(x, y, 0);
    label.node.getComponent(UITransform)?.setContentSize(width, height);
  }
}
