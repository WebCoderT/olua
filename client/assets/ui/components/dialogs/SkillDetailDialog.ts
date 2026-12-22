import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Label, Node, Size, Vec2 } from "cc";
import { skillDetailOf, type SkillDetailData } from "../../../configs/skill-detail";
import { cooldownSecondsOf, mpCostOf, skillTargetTypeLabels, skillTypeLabels, skills } from "../../../configs/skill";
import { getText, type uiTexts } from "../../../configs/texts";
import type { SkillId } from "../../../types/skill";
import type { Goods } from "../../../types/good";
import StorageManager from "../../core/StorageManager";
import ToneButton from "../common/ToneButton";
import GoodSlotView from "../common/GoodSlotView";
import BaseDialog from "./dialog-kit";
import SkillDetailBody from "./SkillDetailBody";

type TextKey = keyof typeof uiTexts;

/** 两条路径（prefab / 手拼）共用的视图：render 只认这一组引用 */
interface DetailView {
  /** 图标插槽节点（宿主 Slot 由 prefab 拥有；运行时在它下面挂 GoodSlot 填图） */
  iconSlot: Node | null;
  title: Label | null;
  level: Label | null;
  content: Node | null;
  points: Label | null;
  upgradeButton: ToneButton | null;
}

/**
 * 技能详情弹窗（#1711）
 *
 * 入口（2026-12-16 改）：技能列表行尾「详情」按钮 / 点技能名称 / 说明打开。
 * 不再有「悬停图标弹详情」（原 #1718 的 `show()` / `closeIfHovered()` 已废）。
 * 这里只做展示：四段字段（基础 / 成长 / 战斗特效 / 特效槽位）全部来自
 * `configs/skill-detail` 的只读快照，升级走服务端 `upgradeSkillOnServer` ——
 * 客户端不按后台字段算任何战斗数值（#670 / 服务端权威）。
 *
 * 开关语义：同一技能再点一次 = 关；点另一个技能 = 收起旧的再开新的（不叠窗）。
 * 升级成功后就地重绘本窗并回调列表重建（技能行上的等级 / 技能点要跟着变）。
 */
/**
 * 技能详情弹窗布局（07-skill 稿的扩展窗）
 *
 * 620×560：比技能列表大一圈，因为要把后台「技能配置」里的字段尽量摊开 ——
 * 基础信息 / 成长数值 / 战斗特效 / 特效槽位四段都在一个滚动区里，下面留技能点与升级。
 *
 * 数值全部来自服务端快照；这里只放**几何与分段方式**，没有一个字段是「出厂配置」。
 * 详情行是数据驱动的（段数随后台配的特效槽位 / 系数档数变），不烘进 prefab。
 *
 * #1891 自 configs/layout/dialogs/character.ts 内联（单组件独享）；prefab 节点契约
 * 在 SkillDetailBody.skillDetailDialogPrefab。
 */
const layout = {
  name: "skill_detail_dialog",
  title: "技能详情",
  size: Size.ZERO.clone().set(600, 520),
  /** 头部三件：图标 + 技能名 + 熟练等级（稿 `.sd-head` 558×56 中心 y 176，分隔线 y 140） */
  icon: { name: "skill_detail_icon", position: Vec2.ZERO.clone().set(-251, 176), size: Size.ZERO.clone().set(56, 56) },
  /** 详情滚动区（分隔线 140 → 脚部上沿 -206） */
  list: { name: "skill_detail_scroll", position: Vec2.ZERO.clone().set(0, -33), size: Size.ZERO.clone().set(558, 346) },
  /** 底部三件（升级钮 / 剩余技能点）的摆位与样式已烘进 SkillDetailDialog.prefab */
  // 动态档数 / 字段行的几何、字号、配色已全烘进 prefab 的 `sd_tpl` / `sd_f_*` 行（#2155）：
  // 编辑器里改模板即改运行时每一行，TS 只换文本、不摆位、不造节点。
};


export default class SkillDetailDialog extends BaseDialog {
  /** 当前展示的技能（关闭时清掉，用于「同技能再点即关」） */
  private skillId: SkillId | null = null;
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
    this.showDetail(skillId, onUpgraded);
  }

  /** 开窗（先收旧窗，避免两个详情叠在一起） */
  private showDetail(skillId: SkillId, onUpgraded: (() => void) | undefined): void {
    this.close();
    this.skillId = skillId;
    this.onUpgraded = onUpgraded ?? null;
    const cfg = layout;
    this.openFrame(
      { name: cfg.name, title: cfg.title, size: cfg.size },
      () => {
        const view = this.mountPrefab();
        if (!view) throw new Error("[skill-detail] SkillDetailDialog.prefab not injected: Game.scene skillDetailDialogPrefab unbound (#1857 fail fast)");
        this.view = view;
        this.render();
      },
    );
  }

  /** prefab 路径：实例化本体；缺注入 / 缺件返回 null，由手拼路径兜底 */
  private mountPrefab(): DetailView | null {
    const prefab = SkillDetailBody.getPrefab();
    if (!prefab) {
      console.warn("SkillDetailDialog: skillDetailDialogPrefab 未注入（Game.skillDetailDialogPrefab），退回代码手拼");
      return null;
    }
    const node = mountPrefab(prefab);
    const body = node.getComponent(SkillDetailBody);
    if (!body || !body.isComplete()) {
      console.warn("SkillDetailDialog: prefab @property 引用不全，退回代码手拼");
      node.destroy();
      return null;
    }
    this.dialog?.addChild(node);
    return {
      iconSlot: body.iconNode,
      title: body.title,
      level: body.level,
      content: body.content,
      points: body.points,
      upgradeButton: body.upgradeButton,
    };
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
    // 技能书（#2164）：未学技能不给升级按钮，底部直接写「需要对应技能书」
    const learned = level > 0;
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
    if (view.points) {
      view.points.string = !learned && !basicAttack
        ? getText("skill_detail_need_book")
        : getText("skill_detail_points", { points: role?.skillPoints ?? 0 });
    }
    const iconPath = detail?.icon || skill?.icon;
    if (view.iconSlot && iconPath) this.fillSkillIcon(view.iconSlot, iconPath);

    if (view.upgradeButton) {
      // 基础攻击没有升级这回事：按钮整个收掉（服务端也会拒），不是置灰让人点
      view.upgradeButton.node.active = learned && !basicAttack;
      if (learned && !basicAttack) {
        view.upgradeButton.setText(getText("skill_detail_upgrade"));
        view.upgradeButton.node.targetOff(this);
        view.upgradeButton.onTap(() => void this.upgrade(), this);
      }
    }

    // 2026-12-16：content 里四段标题 + 固定字段行已烘进 prefab（生成器 gen-skill-detail-static），
    // 运行时不再 removeAllChildren 全动态建行 —— 只重置静态行的显隐 / 值，再填档数动态容器。
    this.resetStatic();
    if (!detail) {
      this.setTextRow("sd_desc", getText("skill_detail_empty"));
      return;
    }
    this.renderDetail(detail, level);
  }

  /**
   * 技能图标插槽：宿主 Slot 的 Sprite / 底图归 prefab 所有，本类不写它。
   * 运行时按组件找（不依赖节点名）挂一枚 GoodSlot 进去，把技能图标填进它的 good_icon；
   * 技能不是物品，传 { icon } 最小数据并禁掉物品详情悬停，边框 / 角标 / 冷却全部留空。
   */
  private fillSkillIcon(slot: Node, iconPath: string): void {
    let view = slot.getComponentInChildren(GoodSlotView);
    if (!view) {
      const node = GoodSlotView.instantiate();
      slot.addChild(node);
      view = node.getComponent(GoodSlotView)!;
    }
    view.apply({ good: { icon: iconPath } as Goods }, { onHover: () => {} });
  }

  /**
   * 重置静态框架（每次 render 先走一遍）：隐藏所有字段行 / 文本行、清空动态档数容器。
   * 不 removeAllChildren 整棵 content —— prefab 里的静态行与模板行 sd_tpl 是唯一结构，删了就再也填不回去。
   *
   * 动态容器 sd_dyn_* 里常驻一枚 `sd_tpl` 模板行（#2155：烘在 prefab，编辑器里改样式即生效）。
   * 每轮只 destroy 上一轮 clone 出来的 `detail_field_*` 行，模板行保留并收起，供 addFieldTo 再次 instantiate。
   */
  private resetStatic(): void {
    const content = this.view?.content;
    if (!content || !isValid(content)) return;
    for (const child of content.children) {
      if (!isValid(child)) continue;
      if (child.name.startsWith("sd_dyn_")) {
        for (const row of Array.from(child.children)) {
          if (!isValid(row)) continue;
          if (row.name === "sd_tpl") {
            row.active = false; // 模板常驻但隐藏，只当克隆源
          } else {
            row.destroy(); // 上一轮 clone 的档数行，回收
          }
        }
        continue;
      }
      // 字段行 sd_f_* 与文本行 sd_desc / sd_effect_* / sd_tier_current 默认收起，
      // renderDetail 按当前技能逐条点亮。
      if (child.name.startsWith("sd_f_") || child.name === "sd_desc" || child.name === "sd_effect_main" || child.name === "sd_effect_extra" || child.name === "sd_tier_current") {
        child.active = false;
      }
    }
  }

  /** 四段内容：固定字段填 prefab 静态行，随配置变化的档数行仍动态建到对应容器 */
  private renderDetail(detail: SkillDetailData, level: number): void {
    // 段标题已烘死在 prefab（四段固定），不再动态建
    if (detail.description) this.setTextRow("sd_desc", detail.description);
    this.setField("skill_detail_field_type", this.enumText(skillTypeLabels as Record<string, string>, detail.category));
    this.setField("skill_detail_field_target", this.enumText(skillTargetTypeLabels as Record<string, string>, detail.targetType));
    this.setField("skill_detail_field_occupation", this.occupationText(detail.occupation));
    this.setField("skill_detail_field_level_req", `${detail.levelReq}`);
    this.setField("skill_detail_field_distance", detail.distance > 0 ? getText("skill_detail_value_px", { value: detail.distance }) : getText("skill_detail_value_unlimited"));
    // #2216：伤害半径 / 最大目标数只对区域(0)/群体(2)技能有意义，其余不展示；
    // 0 = 沿用旧口径（半径=施法距离、上限=8）。静态行在 prefab 里默认 inactive，按条件点亮。
    if (detail.targetType === "0" || detail.targetType === "2") {
      const radiusText = detail.aoeRadius > 0
        ? getText("skill_detail_value_px", { value: detail.aoeRadius })
        : getText("skill_detail_value_inherit_distance");
      this.setField("skill_detail_field_aoe_radius", radiusText);
      this.setField("skill_detail_field_max_targets", detail.maxTargets > 0 ? `${detail.maxTargets}` : "8");
    }
    this.setField("skill_detail_field_behavior", this.enumText({
      attack: getText("skill_detail_behavior_attack"),
      status: getText("skill_detail_behavior_status"),
      dash: getText("skill_detail_behavior_dash"),
    }, detail.behavior));
    this.setField("skill_detail_field_action", detail.action || getText("skill_detail_value_none"));

    // 成长段：熟练等级是静态行；冷却 / 魔法 / 伤害系数档数随后台配置变，仍动态建到专用容器
    this.setField(
      "skill_detail_field_level",
      detail.isBasicAttack
        ? getText("skill_basic_level_note")
        : level > 0
          ? getText("skill_detail_value_level", { level })
          : getText("label_skill_unlearned"),
    );
    this.addTiers("sd_dyn_cooldown", "skill_detail_field_cooldown", detail.cooldowns, (v) => `${v}`);
    this.addTiers("sd_dyn_mp", "skill_detail_field_mp", detail.mpCosts, (v) => `${v}`);
    detail.damageCoefficients.forEach((entry, i) => {
      this.addFieldTo("sd_dyn_damage", "skill_detail_field_damage", getText("skill_detail_tier", {
        label: entry.baseType || getText("skill_detail_value_none"),
        level: i + 1,
        value: getText("skill_detail_value_x", { value: entry.baseTypeRate }),
      }));
    });

    // 战斗段：全部静态行填值
    this.setField("skill_detail_field_crit_rate", detail.critRate > 0 ? getText("skill_detail_value_percent", { value: +(detail.critRate * 100).toFixed(2) }) : getText("skill_detail_value_none"));
    this.setField("skill_detail_field_crit_damage", detail.critDamage > 1 ? getText("skill_detail_value_x", { value: detail.critDamage }) : getText("skill_detail_value_none"));
    this.setField("skill_detail_field_def_ignore", detail.defIgnore > 0 ? getText("skill_detail_value_percent", { value: +(detail.defIgnore * 100).toFixed(2) }) : getText("skill_detail_value_none"));
    this.setField("skill_detail_field_second_hit", detail.secondHitRatio > 0 ? getText("skill_detail_value_x", { value: detail.secondHitRatio }) : getText("skill_detail_value_none"));
    this.setField("skill_detail_field_push", detail.pushDistance > 0 ? getText("skill_detail_value_px", { value: detail.pushDistance }) : getText("skill_detail_value_none"));
    this.setField("skill_detail_field_push_chance", detail.pushChance > 0 ? getText("skill_detail_value_percent", { value: +(detail.pushChance * 100).toFixed(2) }) : getText("skill_detail_value_none"));
    this.setField("skill_detail_field_pull", detail.pullDistance > 0 ? getText("skill_detail_value_px", { value: detail.pullDistance }) : getText("skill_detail_value_none"));
    this.setField("skill_detail_field_status", detail.statusId || getText("skill_detail_status_none"));
    this.setField("skill_detail_field_require_target", detail.requireTarget ? getText("skill_detail_value_yes") : getText("skill_detail_value_no"));
    this.setField("skill_detail_field_can_auto", detail.canAuto ? getText("skill_detail_value_yes") : getText("skill_detail_value_no"));

    // 特效段：静态文本行填值（#1742：动作伴随特效只有一条，没有槽位维）
    const effect = detail.effect;
    if (!effect) {
      this.setTextRow("sd_effect_main", getText("skill_detail_value_none"));
    } else {
      this.setTextRow("sd_effect_main", getText("skill_detail_effect_main", {
        name: effect.name || getText("skill_detail_value_none"),
        resource: effect.resource,
      }));
      this.setTextRow("sd_effect_extra", getText("skill_detail_effect_extra", {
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
      this.setTextRow("sd_tier_current", getText("skill_detail_row", {
        label: getText("hover_skill_cooldown", { seconds: cooldownSecondsOf(skill, level) }),
        value: getText("hover_skill_mp", { cost: mpCostOf(skill, level) }),
      }));
    }
  }

  /** UI 文案 key → prefab 节点短名（skill_detail_field_xxx → xxx） */
  private static shortKey(labelKey: TextKey): string {
    return labelKey.replace(/^skill_detail_field_/, "");
  }

  /** 给 prefab 里一枚静态字段行填值并点亮（key = skill_detail_field_xxx） */
  private setField(labelKey: TextKey, value: string): void {
    const content = this.view?.content;
    if (!content) return;
    const short = SkillDetailDialog.shortKey(labelKey);
    const row = content.getChildByName(`sd_f_${short}`);
    if (!row) return;
    row.active = true;
    const valueNode = row.getChildByName(`sd_v_${short}`) ?? row.getChildByName("value");
    const label = valueNode?.getComponent(Label);
    if (label) label.string = value;
  }

  /** 给一枚静态文本行填值（描述 / 特效 / 当前档） */
  private setTextRow(name: string, value: string): void {
    const node = this.view?.content?.getChildByName(name);
    if (!node) return;
    node.active = true;
    const label = node.getComponent(Label) ?? node.getChildByName("label")?.getComponent(Label);
    if (label) label.string = value;
  }

  /**
   * 按等级表逐档列到动态容器；空数组 = 0（不限制），不在这条分支上写「回落第一档」。
   * 档数随后台配置变 —— 这几行是 DYNAMIC_CONTENT，运行时建到 prefab 预留的 sd_dyn_* 容器。
   */
  private addTiers(containerName: string, labelKey: TextKey, tiers: number[], format: (value: number) => string): void {
    if (tiers.length === 0) {
      this.addFieldTo(containerName, labelKey, getText("skill_detail_value_none"));
      return;
    }
    tiers.forEach((value, i) => {
      this.addFieldTo(containerName, labelKey, getText("skill_detail_tier", {
        label: getText(labelKey),
        level: i + 1,
        value: format(value),
      }));
    });
  }

  /**
   * 动态档数行：instantiate 动态容器里的 `sd_tpl` 模板行（#2155），只改两个 Label 的 string。
   * 模板行的几何 / 字号 / 配色全在 prefab —— 编辑器里改模板即改运行时的每一行，TS 不摆位、不造节点。
   * 右列值来自后端快照（由调用方 renderDetail 传入），此处不写死任何数值。
   */
  private addFieldTo(containerName: string, labelKey: TextKey, value: string): void {
    const container = this.view?.content?.getChildByName(containerName);
    if (!container) return;
    const tpl = container.getChildByName("sd_tpl");
    if (!tpl) return;
    const row = mountPrefab(tpl);
    row.name = `detail_field_${labelKey}_${this.childCount()}`;
    row.active = true;
    const label = row.getChildByName("field_label")?.getComponent(Label);
    if (label) label.string = getText(labelKey);
    const val = row.getChildByName("field_value")?.getComponent(Label);
    if (val) val.string = value;
    container.addChild(row);
  }

  /** 当前动态行数（只用于给动态节点起唯一名字，不参与布局） */
  private childCount(): number {
    let n = 0;
    for (const name of ["sd_dyn_cooldown", "sd_dyn_mp", "sd_dyn_damage"]) {
      n += this.view?.content?.getChildByName(name)?.children.length ?? 0;
    }
    return n;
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

  /** 关闭时清引用 */
  protected onClose(): void {
    this.view = null;
    this.skillId = null;
    this.onUpgraded = null;
  }
}

