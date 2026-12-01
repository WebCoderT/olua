import { _decorator, Component, instantiate, Label, Node, Prefab } from "cc";
import GlassPanel from "../common/GlassPanel";
import UiHelper from "../../helpers/UiHelper";
import { skillShortcutSettingDialogLayout as layout, T } from "../../../configs/hudLayout";

const { ccclass, property } = _decorator;

/**
 * 技能快捷键设置弹窗**本体**组件（#1593 批 3a）
 *
 * 本体是 `ui/prefabs/dialogs/SkillShortcutSettingDialog.prefab`，由 Game 场景的
 * `Game.skillShortcutSettingDialogPrefab` 静态注入。外壳仍由 `DialogFrame.prefab` 提供 ——
 * 这里承载外壳里的两件静态件：
 * - 副标题（`skill_shortcut_setting_dialog_hint`，「选择一个键位，立即生效并关闭」）；
 * - 五张键位卡（`shortcut_key_options` 下的 `shortcut_key_option_1..5`，每张 = GlassPanel 底板 +
 *   大号数字 + 下方技能名）。
 *
 * 键位数量来自 `initialShortcutKeys`（1..5，`role-cache` 开局就归一成这五条），所以卡片是
 * **实体节点**而不是模板；仍保留「不够就克隆最后一张」的兜底，配置改多键位时不会缺卡。
 *
 * 选中态（当前技能已在这个键位上）是金框金字：改 GlassPanel 的 fill / border 再 `repaint()`，
 * 与旧代码 `paintCard` 的两块填充逐值一致（1px 描边用「填边框色再内缩 1px」的画法）。
 */
@ccclass("SkillShortcutSettingBody")
export default class SkillShortcutSettingBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    SkillShortcutSettingBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return SkillShortcutSettingBody.prefab;
  }

  /** 仅编辑器可见的外壳（真底板 / 标题 / 眉题 / 关闭键 / 标题金线）；运行时整块隐藏 */
  @property({ type: Node })
  public editorPreview: Node | null = null;
  /** 副标题（标题下方一行灰字） */
  @property({ type: Node })
  public hintNode: Node | null = null;
  /** `hint` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get hint(): Label | null {
    return this.hintNode?.getComponent(Label) ?? null;
  }
  /** 键位卡容器（横向 Layout，间距 = layout.optionsRow.spacing） */
  @property({ type: Node })
  public options: Node | null = null;
  /** 键位卡（按 configs/role.initialShortcutKeys 的顺序；prefab 里放了 5 张） */
  @property({ type: [Node] })
  public cards: Node[] = [];

  protected onLoad() {
    if (this.editorPreview) this.editorPreview.active = false;
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return !!(this.hint && this.options && this.cards.length > 0 && this.cards.every((card) => !!card));
  }

  /** 写副标题 */
  public setHint(text: string): void {
    if (this.hint) this.hint.string = text;
  }

  /** 现有卡片数（键位多于它时由调用方克隆补足） */
  public cardCount(): number {
    return this.cards.length;
  }

  /** 克隆最后一张卡并接到容器尾（配置把键位改多时的兜底） */
  public appendCard(): Node | null {
    const template = this.cards[this.cards.length - 1];
    if (!template || !this.options) return null;
    // 直接克隆节点树（底板 / 两个 Label 一起带走），再按新下标改名 —— 卡名与两个子件的
    // `<卡名>_num` / `<卡名>_skill` 契约要一起换（paintCard 按名字找子件）
    const clone = instantiate(template);
    const base = template.name.replace(/_\d+$/, "");
    const index = this.cards.length + 1;
    clone.name = `${base}_${index}`;
    for (const child of clone.children) {
      if (child.name.startsWith(template.name)) {
        child.name = `${clone.name}${child.name.slice(template.name.length)}`;
      }
    }
    this.options.addChild(clone);
    this.cards.push(clone);
    return clone;
  }

  /**
   * 写一张卡的键位数字与绑定技能名，并按选中态重画底板与字色
   *
   * @param index 卡片下标（= `role.shortcutKeys` 的下标）
   * @param keyLabel 键位数字（1..5）
   * @param skillText 该键位当前绑定的技能名（空 = 「空」）
   * @param selected 是否为当前正在设置的技能所在键位
   */
  public paintCard(index: number, keyLabel: string, skillText: string, selected: boolean): void {
    const card = this.cards[index];
    if (!card) return;
    const num = card.getChildByName(`${card.name}_num`)?.getComponent(Label) ?? null;
    const skill = card.getChildByName(`${card.name}_skill`)?.getComponent(Label) ?? null;
    if (num) {
      num.string = keyLabel;
      num.color = (selected ? layout.optionsRow.selected.number : layout.optionsRow.number.color).clone();
    }
    if (skill) {
      skill.string = skillText;
      skill.color = (selected ? layout.optionsRow.selected.label : layout.optionsRow.label.color).clone();
    }
    const plate = card.getComponent(GlassPanel);
    if (plate) {
      plate.fill = (selected ? T.surface[4] : T.surface[3]).clone();
      plate.border = (selected ? layout.optionsRow.selected.border : T.line[2]).clone();
      plate.repaint();
    }
  }

  /** 卡片节点（调用方绑点击用） */
  public cardAt(index: number): Node | null {
    return this.cards[index] ?? null;
  }
}
