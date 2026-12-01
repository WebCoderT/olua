import { _decorator, Component, Label, Node, Sprite, UITransform } from "cc";
import { skillListDialogLayout } from "../../../configs/hudLayout";
import { skills } from "../../../configs/skill";
import { getText } from "../../../configs/texts";
import type { Role } from "../../../entities/Role";
import { SkillId } from "../../../types/skill";
import UiHelper from "../../helpers/UiHelper";
import { wrappedHeight } from "../../helpers/TextLayout";
import { blockClickThrough } from "../../utils/input/UiHit";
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
 * 与 `TabStrip.tabItemPrefab → TabItem.prefab`（#1422）同一套做法。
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

  protected onLoad() {
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（#1407 / #1636 同一口径）
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    // 图标是点击元素（设快捷键）：鼠标通道要拦穿透，否则点图标会穿透到世界层
    if (this.iconNode) blockClickThrough(this.iconNode);
  }

  /** `@property` 引用是否齐全（缺一个就别用这份 prefab，让调用方退回） */
  public isComplete(): boolean {
    return !!(this.iconNode && this.nameLabel && this.descLabel && this.shortcutLabel && this.upgradeButton);
  }

  /**
   * 填一行技能
   *
   * @param onOpenShortcut 点图标 → 打开快捷键设置弹窗（**只有已学的技能**会绑）
   * @param onUpgrade      点「升级」→ 走服务端（扣点与等级推进都在服务端）
   * @param onOpenDetail   点技能名 / 说明 → 打开技能详情弹窗（#1711；未学的也能看后台配置）
   */
  public apply(
    role: Role,
    skillId: SkillId,
    shortcutText: string,
    onOpenShortcut: () => void,
    onUpgrade: () => void,
    onOpenDetail: () => void,
  ): void {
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
        this.iconNode.on(Node.EventType.TOUCH_END, onOpenShortcut, this);
      }
    }

    // ── 名称 / 说明 / 快捷键 ──
    const nameCenterY = top - descCfg.paddingY - descCfg.nameHeight / 2;
    if (this.nameLabel) {
      // 基础攻击不显示「N 级」：它永远 1 级，写个等级只会让人以为还能升（#1743）
      const suffix = !learned
        ? getText("label_skill_unlearned")
        : basicAttack
          ? getText("skill_basic_level_note")
          : getText("label_skill_level", { level });
      this.nameLabel.string = `${skillConfig.label} (${suffix})`;
      this.placeLabel(this.nameLabel, descLeft + descCfg.width / 2, nameCenterY, descCfg.width, descCfg.nameHeight);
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
      const shortcutCfg = cfg.shortcut;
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
      // 名称要避让快捷键标注（右对齐那一列），否则长名字会压上去
      if (this.nameLabel) {
        const nameWidth = shortcutText ? descCfg.width - shortcutCfg.width : descCfg.width;
        this.nameLabel.node.getComponent(UITransform)?.setContentSize(nameWidth, descCfg.nameHeight);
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
  }

  /** 摆一个 Label：位置给中心点、尺寸给文本框（三个 Label 都是 0.5 / 0.5 锚点） */
  private placeLabel(label: Label, x: number, y: number, width: number, height: number) {
    label.node.setPosition(x, y, 0);
    label.node.getComponent(UITransform)?.setContentSize(width, height);
  }
}
