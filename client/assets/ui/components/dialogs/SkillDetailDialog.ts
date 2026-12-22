import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Label, Node, Size, Vec2 } from "cc";
import { skillDetailOf, type SkillDetailData } from "../../../configs/skill-detail";
import { skillTargetTypeLabels, skillTypeLabels, skills } from "../../../configs/skill";
import { getText, type uiTexts } from "../../../configs/texts";
import type { SkillId } from "../../../types/skill";
import StorageManager from "../../core/StorageManager";
import ToneButton from "../common/ToneButton";
import BaseDialog from "./dialog-kit";
import SkillDetailBody from "./SkillDetailBody";

type TextKey = keyof typeof uiTexts;

/** 视图引用：全部来自 prefab 静态槽位，render 只认这一组 */
interface DetailView {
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
 * 这里只做展示：字段值全部来自 `configs/skill-detail` 的只读快照，升级走服务端 `upgradeSkillOnServer` ——
 * 客户端不按后台字段算任何战斗数值（#670 / 服务端权威）。
 *
 * 开关语义：同一技能再点一次 = 关；点另一个技能 = 收起旧的再开新的（不叠窗）。
 * 升级成功后就地重绘本窗并回调列表重建（技能行上的等级 / 技能点要跟着变）。
 */
/**
 * 技能详情弹窗布局（07-skill 稿的扩展窗）
 *
 * 600×520：比技能列表大一圈。滚动区里的字段行与头部 / 底部控件全部烘进 prefab，
 * 运行时只按服务端快照填值；字段数量由 prefab 决定，不再按配置动态建行。
 *
 * #1891 自 configs/layout/dialogs/character.ts 内联（单组件独享）；prefab 节点契约
 * 在 SkillDetailBody.skillDetailDialogPrefab。
 */
const layout = {
  name: "skill_detail_dialog",
  title: "技能详情",
  size: Size.ZERO.clone().set(600, 520),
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
        this.view = this.mountPrefab();
        this.render();
      },
    );
  }

  /**
   * prefab 路径：实例化本体并接管静态件引用。
   * 两类失败分开报（#1857 fail-fast）：场景没绑 prefab vs prefab 内 @property 引用不全。
   */
  private mountPrefab(): DetailView {
    const prefab = SkillDetailBody.getPrefab();
    if (!prefab) {
      throw new Error("[skill-detail] 技能详情 prefab 未注入：Game.scene 的 skillDetailDialogPrefab 未绑定（Game.start → SkillDetailBody.setPrefab，#1857 fail fast）");
    }
    const node = mountPrefab(prefab);
    const body = node.getComponent(SkillDetailBody);
    if (!body || !body.isComplete()) {
      node.destroy();
      throw new Error("[skill-detail] 技能详情 prefab @property 引用不全：检查 SkillDetailDialog.prefab 中 SkillDetailBody 的静态槽位绑定（#1857 fail fast）");
    }
    this.dialog?.addChild(node);
    return {
      title: body.title,
      level: body.level,
      content: body.content,
      points: body.points,
      upgradeButton: body.upgradeButton,
    };
  }

  /** 重绘：头部 + prefab 字段行 + 底部升级区，全部按当前快照与在线角色 */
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
    if (view.upgradeButton) {
      // 基础攻击没有升级这回事：按钮整个收掉（服务端也会拒），不是置灰让人点
      view.upgradeButton.node.active = learned && !basicAttack;
      if (learned && !basicAttack) {
        view.upgradeButton.setText(getText("skill_detail_upgrade"));
        view.upgradeButton.node.targetOff(this);
        view.upgradeButton.onTap(() => void this.upgrade(), this);
      }
    }

    // content 里的字段行已烘进 prefab（生成器 gen-skill-detail-static），运行时只填值。
    if (detail) this.renderDetail(detail);
  }

  /**
   * 字段填值：prefab 只保留 type / target / distance / crit_rate / crit_damage /
   * def_ignore / require_target 七行，其余字段行用户已从 prefab 删除，代码一并清掉。
   */
  private renderDetail(detail: SkillDetailData): void {
    this.setField("skill_detail_field_type", this.enumText(skillTypeLabels as Record<string, string>, detail.category));
    this.setField("skill_detail_field_target", this.enumText(skillTargetTypeLabels as Record<string, string>, detail.targetType));
    this.setField("skill_detail_field_distance", detail.distance > 0 ? getText("skill_detail_value_px", { value: detail.distance }) : getText("skill_detail_value_unlimited"));
    this.setField("skill_detail_field_crit_rate", detail.critRate > 0 ? getText("skill_detail_value_percent", { value: +(detail.critRate * 100).toFixed(2) }) : getText("skill_detail_value_none"));
    this.setField("skill_detail_field_crit_damage", detail.critDamage > 1 ? getText("skill_detail_value_x", { value: detail.critDamage }) : getText("skill_detail_value_none"));
    this.setField("skill_detail_field_def_ignore", detail.defIgnore > 0 ? getText("skill_detail_value_percent", { value: +(detail.defIgnore * 100).toFixed(2) }) : getText("skill_detail_value_none"));
    this.setField("skill_detail_field_require_target", detail.requireTarget ? getText("skill_detail_value_yes") : getText("skill_detail_value_no"));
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

  /** 枚举值翻译：后台存的是码，表里没有就显示原值，不造一个「未知」 */
  private enumText(map: Record<string, string>, key: string): string {
    return map[key] || key || getText("skill_detail_value_none");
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

