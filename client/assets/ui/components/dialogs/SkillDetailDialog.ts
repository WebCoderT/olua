import { instantiate, isValid, Label, Layout, Node, Size, Sprite, UITransform, Vec2 } from "cc";
import { skillDetailOf, type SkillDetailData } from "../../../configs/skill-detail";
import { skillDetailDialogLayout } from "../../../configs/hudLayout";
import { cooldownSecondsOf, mpCostOf, skillTargetTypeLabels, skillTypeLabels, skills } from "../../../configs/skill";
import { getText, type uiTexts } from "../../../configs/texts";
import type { SkillEffectSlot, SkillId } from "../../../types/skill";
import StorageManager from "../../core/StorageManager";
import UiHelper from "../../helpers/UiHelper";
import { wrappedHeight } from "../../helpers/TextLayout";
import { blockClickThrough } from "../../utils/input/UiHit";
import ToneButton from "../common/ToneButton";
import BaseDialog from "./dialog-kit";
import SkillDetailBody from "./SkillDetailBody";

type TextKey = keyof typeof uiTexts;

/** 两条路径（prefab / 手拼）共用的视图：render 只认这一组引用 */
interface DetailView {
  icon: Sprite | null;
  title: Label | null;
  level: Label | null;
  content: Node | null;
  points: Label | null;
  upgradeButton: ToneButton | null;
}

/**
 * 技能详情弹窗（#1711）
 *
 * 两条入口：技能列表点技能名称 / 说明打开（开关语义，#1711）；
 * 鼠标停在技能行图标上打开（#1718，`show()`），移出图标即关（`closeIfHovered()`）。
 * 悬停入口不与轻量 hover 提示叠在一起 —— 图标上只出这一份详情。
 * 这里只做展示：四段字段（基础 / 成长 / 战斗特效 / 特效槽位）全部来自
 * `configs/skill-detail` 的只读快照，升级走服务端 `upgradeSkillOnServer` ——
 * 客户端不按后台字段算任何战斗数值（#670 / 服务端权威）。
 *
 * 开关语义：同一技能再点一次 = 关；点另一个技能 = 收起旧的再开新的（不叠窗）。
 * 悬停语义相反：再次进入同一个图标仍要显示（不能被「再点即关」当成关窗），
 * 由 `hovered` 单独记来源，只让 `closeIfHovered()` 收悬停打开的那一份。
 * 升级成功后就地重绘本窗并回调列表重建（技能行上的等级 / 技能点要跟着变）。
 */
export default class SkillDetailDialog extends BaseDialog {
  /** 当前展示的技能（关闭时清掉，用于「同技能再点即关」） */
  private skillId: SkillId | null = null;
  /** 本次是否由「悬停图标」打开（只由 closeIfHovered 收，点开的窗不受移出影响） */
  private hovered = false;
  /** 升级成功后的外部刷新（技能列表就地重建，不重开列表弹窗） */
  private onUpgraded: (() => void) | null = null;
  /** 两条路径共用的视图引用 */
  private view: DetailView | null = null;
  /** 防连点：一次升级只发一个请求 */
  private upgrading = false;

  /**
   * 打开（或关闭）详情
   *
   * @param skillId 技能 id
   * @param onUpgraded 升级成功后回调（列表重建）
   */
  open(skillId: SkillId, onUpgraded?: () => void): void {
    // 点击入口保留 #1711 的开关语义：同一技能再点 = 关
    if (this.skillId === skillId && this.dialog && isValid(this.dialog) && this.dialog.active) {
      this.close();
      return;
    }
    this.showDetail(skillId, onUpgraded, false);
  }

  /**
   * 悬停入口（#1718）：移出图标由 `closeIfHovered()` 收，不参与「再点即关」
   *
   * 再次进入同一个图标时 `open()` 的判据会把窗关掉，所以这里走独立的 show ——
   * 悬停是「指到哪看哪」，不是开关。
   */
  show(skillId: SkillId, onUpgraded?: () => void): void {
    this.showDetail(skillId, onUpgraded, true);
  }

  /** 两种入口共用的开窗路径（先收旧窗，避免两个详情叠在一起） */
  private showDetail(skillId: SkillId, onUpgraded: (() => void) | undefined, hovered: boolean): void {
    this.close();
    this.skillId = skillId;
    this.onUpgraded = onUpgraded ?? null;
    this.hovered = hovered;
    const cfg = skillDetailDialogLayout;
    this.openFrame(
      { name: cfg.name, title: cfg.title, eyebrow: cfg.eyebrow, size: cfg.size },
      () => {
        this.view = this.mountPrefab() ?? this.buildLegacy();
        this.render();
      },
    );
    // 悬停窗挪到技能列表右侧：盖住图标的话开窗当场就 MOUSE_LEAVE，会闪一下就关（#1718）
    if (hovered && this.dialog && isValid(this.dialog)) {
      this.dialog.setPosition(cfg.hoverPosition.x, cfg.hoverPosition.y, 0);
    }
  }

  /** 鼠标移出图标（#1718）：只收悬停打开的那一份，点名称打开的窗不受影响 */
  closeIfHovered(): void {
    if (!this.hovered) return;
    this.close();
  }

  /** prefab 路径：实例化本体；缺注入 / 缺件返回 null，由手拼路径兜底 */
  private mountPrefab(): DetailView | null {
    const prefab = SkillDetailBody.getPrefab();
    if (!prefab) {
      console.warn("SkillDetailDialog: skillDetailDialogPrefab 未注入（Game.skillDetailDialogPrefab），退回代码手拼");
      return null;
    }
    const node = instantiate(prefab);
    const body = node.getComponent(SkillDetailBody);
    if (!body || !body.isComplete()) {
      console.warn("SkillDetailDialog: prefab @property 引用不全，退回代码手拼");
      node.destroy();
      return null;
    }
    this.dialog?.addChild(node);
    return {
      icon: body.icon,
      title: body.title,
      level: body.level,
      content: body.content,
      points: body.points,
      upgradeButton: body.upgradeButton,
    };
  }

  /** 手拼兜底：没有 prefab 时也能看到同样的四段内容（外观归 prefab，这里只保证可用） */
  private buildLegacy(): DetailView {
    const cfg = skillDetailDialogLayout;
    const host = this.body;
    if (!host) throw new Error("SkillDetailDialog: BaseDialog.body is missing");
    const icon = UiHelper.createNode(cfg.icon.name, cfg.icon.position, cfg.icon.size);
    icon.addComponent(Sprite);
    const title = this.labelNode(`${cfg.name}_title`, "", cfg.titleLabel.color, cfg.titleLabel.fontSize, cfg.titleLabel.size);
    const level = this.labelNode(`${cfg.name}_level`, "", cfg.level.color, cfg.level.fontSize, cfg.level.size);
    const scroll = UiHelper.createNode(cfg.list.name, cfg.list.position, cfg.list.size);
    const content = UiHelper.createNode(`${cfg.name}_content`, new Vec2(0, cfg.list.size.height / 2), new Size(cfg.list.size.width, cfg.list.size.height));
    content.getComponent(UITransform)?.setAnchorPoint(0.5, 1);
    const layout = content.addComponent(Layout);
    layout.type = Layout.Type.VERTICAL;
    layout.resizeMode = Layout.ResizeMode.CONTAINER;
    scroll.addChild(content);
    blockClickThrough(scroll);
    const points = this.labelNode(`${cfg.name}_points`, "", cfg.points.color, cfg.points.fontSize, cfg.points.size);
    const button = ToneButton.create({
      name: cfg.upgrade.name,
      text: getText("skill_detail_upgrade"),
      size: cfg.upgrade.size,
      position: cfg.upgrade.position,
      fontSize: cfg.points.fontSize,
    });
    host.addChild(icon);
    host.addChild(title);
    host.addChild(level);
    host.addChild(scroll);
    host.addChild(points);
    host.addChild(button);
    return {
      icon: icon.getComponent(Sprite),
      title: title.getComponent(Label),
      level: level.getComponent(Label),
      content,
      points: points.getComponent(Label),
      upgradeButton: button.getComponent(ToneButton),
    };
  }

  /** 建一枚代码拼的 Label 节点（UiHelper 内部已注入全局字体） */
  private labelNode(name: string, text: string, color: Label["color"], fontSize: number, size: Size, align = Label.HorizontalAlign.LEFT): Node {
    return UiHelper.createLabel(name, text, color, fontSize, new Vec2(), size, align);
  }

  /** 重绘：头部 + 四段详情 + 底部升级区，全部按当前快照与在线角色 */
  private render(): void {
    const id = this.skillId;
    const view = this.view;
    if (!id || !view || !view.content || !isValid(view.content)) return;
    const detail = skillDetailOf(id);
    const skill = skills.get(id);
    const role = StorageManager.findOnlineRole();
    const level = role?.skills[id] ?? 0;
    // 基础攻击技能（#1743）：永远 1 级、不可升级 —— 详情的等级位写「基础攻击」，底部不出升级按钮
    const basicAttack = detail?.isBasicAttack === true || skill?.isBasicAttack === true;

    if (view.title) view.title.string = detail?.label || skill?.label || id;
    if (view.level) {
      view.level.string = basicAttack
        ? getText("skill_basic_level_note")
        : level > 0
          ? getText("skill_detail_value_level", { level })
          : getText("label_skill_unlearned");
    }
    if (view.points) view.points.string = getText("skill_detail_points", { points: role?.skillPoints ?? 0 });
    const iconPath = detail?.icon || skill?.icon;
    if (view.icon && iconPath) UiHelper.loadSprite(iconPath, (frame) => {
      if (view.icon && isValid(view.icon.node)) view.icon.spriteFrame = frame;
    });

    if (view.upgradeButton) {
      // 基础攻击没有升级这回事：按钮整个收掉（服务端也会拒），不是置灰让人点
      view.upgradeButton.node.active = !basicAttack;
      if (!basicAttack) {
        view.upgradeButton.setText(getText("skill_detail_upgrade"));
        view.upgradeButton.node.targetOff(this);
        view.upgradeButton.onTap(() => void this.upgrade(), this);
      }
    }

    view.content.removeAllChildren();
    if (!detail) {
      this.addTextRow(getText("skill_detail_empty"));
      return;
    }
    this.renderDetail(detail, level);
  }

  /** 四段内容（段数取决于后台配置，特效槽位有几条就显示几条） */
  private renderDetail(detail: SkillDetailData, level: number): void {
    this.addSection(getText("skill_detail_section_basic"));
    if (detail.description) this.addDescription(detail.description);
    this.addField("skill_detail_field_type", this.enumText(skillTypeLabels as Record<string, string>, detail.category));
    this.addField("skill_detail_field_target", this.enumText(skillTargetTypeLabels as Record<string, string>, detail.targetType));
    this.addField("skill_detail_field_occupation", this.occupationText(detail.occupation));
    this.addField("skill_detail_field_level_req", `${detail.levelReq}`);
    this.addField("skill_detail_field_distance", detail.distance > 0 ? getText("skill_detail_value_px", { value: detail.distance }) : getText("skill_detail_value_unlimited"));
    this.addField("skill_detail_field_behavior", this.enumText({
      attack: getText("skill_detail_behavior_attack"),
      status: getText("skill_detail_behavior_status"),
      dash: getText("skill_detail_behavior_dash"),
    }, detail.behavior));
    this.addField("skill_detail_field_action", detail.action || getText("skill_detail_value_none"));

    this.addSection(getText("skill_detail_section_growth"));
    this.addField(
      "skill_detail_field_level",
      detail.isBasicAttack
        ? getText("skill_basic_level_note")
        : level > 0
          ? getText("skill_detail_value_level", { level })
          : getText("label_skill_unlearned"),
    );
    this.addTiers("skill_detail_field_cooldown", detail.cooldowns, (v) => `${v}`);
    this.addTiers("skill_detail_field_mp", detail.mpCosts, (v) => `${v}`);
    detail.damageCoefficients.forEach((entry, i) => {
      this.addField("skill_detail_field_damage", getText("skill_detail_tier", {
        label: entry.baseType || getText("skill_detail_value_none"),
        level: i + 1,
        value: getText("skill_detail_value_x", { value: entry.baseTypeRate }),
      }));
    });

    this.addSection(getText("skill_detail_section_combat"));
    this.addField("skill_detail_field_crit_rate", detail.critRate > 0 ? getText("skill_detail_value_percent", { value: +(detail.critRate * 100).toFixed(2) }) : getText("skill_detail_value_none"));
    this.addField("skill_detail_field_crit_damage", detail.critDamage > 1 ? getText("skill_detail_value_x", { value: detail.critDamage }) : getText("skill_detail_value_none"));
    this.addField("skill_detail_field_def_ignore", detail.defIgnore > 0 ? getText("skill_detail_value_percent", { value: +(detail.defIgnore * 100).toFixed(2) }) : getText("skill_detail_value_none"));
    this.addField("skill_detail_field_second_hit", detail.secondHitRatio > 0 ? getText("skill_detail_value_x", { value: detail.secondHitRatio }) : getText("skill_detail_value_none"));
    this.addField("skill_detail_field_push", detail.pushDistance > 0 ? getText("skill_detail_value_px", { value: detail.pushDistance }) : getText("skill_detail_value_none"));
    this.addField("skill_detail_field_push_chance", detail.pushChance > 0 ? getText("skill_detail_value_percent", { value: +(detail.pushChance * 100).toFixed(2) }) : getText("skill_detail_value_none"));
    this.addField("skill_detail_field_pull", detail.pullDistance > 0 ? getText("skill_detail_value_px", { value: detail.pullDistance }) : getText("skill_detail_value_none"));
    this.addField("skill_detail_field_status", detail.statusId || getText("skill_detail_status_none"));
    this.addField("skill_detail_field_cast_lock", detail.castLockMs > 0 ? getText("skill_detail_value_ms", { value: detail.castLockMs }) : getText("skill_detail_value_none"));
    this.addField("skill_detail_field_require_target", detail.requireTarget ? getText("skill_detail_value_yes") : getText("skill_detail_value_no"));
    this.addField("skill_detail_field_can_auto", detail.canAuto ? getText("skill_detail_value_yes") : getText("skill_detail_value_no"));

    this.addSection(getText("skill_detail_section_effects"));
    if (detail.effects.length === 0) this.addTextRow(getText("skill_detail_value_none"));
    for (const effect of detail.effects) {
      this.addTextRow(getText("skill_detail_effect_main", {
        slot: getText(effectSlotKey(effect.slot)),
        name: effect.name || getText("skill_detail_value_none"),
        resource: effect.resource,
      }));
      this.addTextRow(getText("skill_detail_effect_extra", {
        mode: this.enumText({
          once: getText("skill_detail_mode_once"),
          loop: getText("skill_detail_mode_loop"),
          hold_last: getText("skill_detail_mode_hold"),
        }, effect.playMode),
        layer: this.enumText({
          over: getText("skill_detail_layer_over"),
          under: getText("skill_detail_layer_under"),
        }, effect.layer),
        duration: effect.duration,
        scale: effect.scale,
        offsets: effect.hasOffsets ? getText("skill_detail_offset_yes") : getText("skill_detail_offset_none"),
      }));
    }
    // 当前等级下的实际冷却 / 耗蓝（按等级取档的规则在 configs/skill，与服务端同一套）
    const skill = skills.get(detail.id);
    if (skill && level > 0) {
      this.addTextRow(getText("skill_detail_row", {
        label: getText("hover_skill_cooldown", { seconds: cooldownSecondsOf(skill, level) }),
        value: getText("hover_skill_mp", { cost: mpCostOf(skill, level) }),
      }));
    }
  }

  /** 按等级表逐档列；空数组 = 0（不限制），不在这条分支上写「回落第一档」 */
  private addTiers(labelKey: TextKey, tiers: number[], format: (value: number) => string): void {
    if (tiers.length === 0) {
      this.addField(labelKey, getText("skill_detail_value_none"));
      return;
    }
    tiers.forEach((value, i) => {
      this.addField(labelKey, getText("skill_detail_tier", {
        label: getText(labelKey),
        level: i + 1,
        value: format(value),
      }));
    });
  }

  /** 段标题（独行，金色） */
  private addSection(text: string): void {
    const cfg = skillDetailDialogLayout.row;
    const row = UiHelper.createNode(`detail_section_${this.childCount()}`, new Vec2(), new Size(cfg.width, cfg.height));
    const label = this.labelNode("section_title", text, cfg.sectionColor, cfg.sectionFontSize, new Size(cfg.width, cfg.height));
    row.addChild(label);
    this.view?.content?.addChild(row);
  }

  /** 字段名 / 值两列（名字与数值各自对齐，长名字不会把值挤跑） */
  private addField(labelKey: TextKey, value: string): void {
    const cfg = skillDetailDialogLayout.row;
    const row = UiHelper.createNode(`detail_field_${labelKey}_${this.childCount()}`, new Vec2(), new Size(cfg.width, cfg.height));
    row.addChild(this.labelNode("field_label", getText(labelKey), cfg.labelColor, cfg.fontSize, new Size(cfg.labelWidth, cfg.height)));
    const right = this.labelNode("field_value", value, cfg.valueColor, cfg.fontSize, new Size(cfg.valueWidth, cfg.height));
    right.setPosition(-cfg.width / 2 + cfg.labelWidth + cfg.valueWidth / 2, 0, 0);
    row.addChild(right);
    this.view?.content?.addChild(row);
  }

  /** 整行文字（描述 / 特效明细 / 空态） */
  private addTextRow(text: string): void {
    const cfg = skillDetailDialogLayout.row;
    const height = wrappedHeight(text, cfg.descWidth, cfg.fontSize, cfg.descLineHeight, cfg.descMaxLines);
    const node = this.labelNode("detail_row", text, cfg.descColor, cfg.fontSize, new Size(cfg.descWidth, height));
    const label = node.getComponent(Label);
    if (label) {
      label.overflow = Label.Overflow.RESIZE_HEIGHT;
      label.enableWrapText = true;
      label.lineHeight = cfg.descLineHeight;
    }
    this.view?.content?.addChild(node);
  }

  /** 技能描述：与详情行同款换行策略，按宽度估算高度（最多 descMaxLines 行） */
  private addDescription(text: string): void {
    this.addTextRow(text);
  }

  /** 当前内容行数（只用于给动态节点起唯一名字，不参与布局） */
  private childCount(): number {
    return this.view?.content?.children.length ?? 0;
  }

  /** 枚举值翻译：后台存的是码，表里没有就显示原值，不造一个「未知」 */
  private enumText(map: Record<string, string>, key: string): string {
    return map[key] || key || getText("skill_detail_value_none");
  }

  /** 职业码 → 文案（沿用登录页的三职业叫法，避免同一个职业两种写法） */
  private occupationText(code: string): string {
    if (code === "1") return getText("login_class_warrior");
    if (code === "2") return getText("login_class_mage");
    if (code === "3") return getText("login_class_taoist");
    if (code === "4") return getText("skill_detail_occupation_all");
    return code || getText("skill_detail_value_none");
  }

  /** 外部（技能列表）升级成功后就地重绘本窗；没开着就是 no-op */
  public refresh(): void {
    if (this.dialog && isValid(this.dialog) && this.dialog.active) this.render();
  }

  /** 升级（扣点与等级推进都在服务端；成功后本窗与列表都就地刷新） */
  private async upgrade(): Promise<void> {
    const id = this.skillId;
    if (this.upgrading || !id) return;
    this.upgrading = true;
    try {
      const ok = await StorageManager.upgradeSkillOnServer(id);
      if (ok && this.skillId === id) {
        this.render();
        this.onUpgraded?.();
      }
    } finally {
      this.upgrading = false;
    }
  }

  /** 关闭时清引用：悬停提示 / 子弹窗都不挂在自己身上，这里只收自己的状态 */
  protected onClose(): void {
    this.view = null;
    this.skillId = null;
    this.onUpgraded = null;
    this.hovered = false;
  }
}

/** 特效槽位 → 文案 key（四个槽位与服务端 skill_effects 类别逐值一致） */
function effectSlotKey(slot: SkillEffectSlot): TextKey {
  if (slot === "attack") return "skill_detail_slot_attack";
  if (slot === "skill") return "skill_detail_slot_skill";
  if (slot === "target") return "skill_detail_slot_target";
  return "skill_detail_slot_area";
}
