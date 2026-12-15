import { _decorator, Color, Component, Graphics, Label, Node, Prefab, UITransform } from "cc";
import { T } from "../../../configs/tokens";
import { markClickThrough } from "../../utils/input/UiHit";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 提示红点组件（#1681 组件库批次三）
 *
 * 骨架本体是 `ui/prefabs/lib/Dot.prefab`：root（本组件 + UITransform + Graphics）+ Label 子件。
 *
 * 为什么需要它：`createDot` 时代是 `graphics.circle + fill` 现画圆点 —— 代码 Graphics 现画的
 * 东西烘进 prefab 必然消失（引擎坑），所以各弹窗只好各自塞一枚 `FillCircle` 节点 + 一段写数字
 * 的代码，尺寸 / 配色 / 右上角偏移各写一遍（#1681 实测 12 份 prefab 有零散 FillCircle）。
 * 这个组件把「一个提示点」收成一处：颜色归 `tone`、直径取自身 UITransform 短边、数字归子件 Label。
 *
 * 两种形态**同一个预制体**，靠 `setText` 切换：
 * - 纯圆点（`text` 为 null / 空串）：只画圆，直径 = 短边 —— 邮件页签的「有新消息」小点；
 * - 带数字（`text` 有值）：圆 + 居中数字（`9+` 这种由调用方拼，见 MailDialog.ts 内联 layout.tabs.dotCap（#1879 起配置已删））。
 *
 * 配色档位与按钮 / 角标共用一套语义色：`ember`(红) / `gold`(黄) / `jade`(绿) / `muted`(灰)。
 * 1px 描边不用 `stroke` —— 实机整条不渲染（引擎坑，同 Badge / ToneButton），改用
 * 「先填边框色、再内缩 borderWidth 填底色」；`borderWidth` 缺省 0（提示点就是一块满色，无描边）。
 *
 * 提示点是**纯展示**：`start` 里标 click-through，不参与 UI 命中判定（不该挡下层页签/格子的点击）。
 */
@ccclass("Dot")
@executeInEditMode
export default class Dot extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（ToneButton / Badge 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    Dot.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return Dot.prefab;
  }

  /** 配色档位（编辑器里改这个字段即换整批外观） */
  @property
  public tone: DotTone = "ember";
  /** 边框线宽（0 = 无描边，提示点缺省如此；四条填充画，不用 stroke） */
  @property
  public borderWidth: number = 0;
  /** 数字字号 */
  @property
  public fontSize: number = T.fontSize.f10;
  /** 数字子件（`TextLabel.prefab` 实例根节点，Label 见 getter） */
  @property({ type: Node })
  public labelNode: Node | null = null;
  /** `labelNode` 的 Label（#1676：文字是 `TextLabel` 实例，引用按节点给、Label 现取） */
  public get label(): Label | null {
    return this.labelNode?.getComponent(Label) ?? null;
  }

  /** 上次重画时的直径（未变化不重画） */
  private lastDiameter = 0;
  /** 当前数字（null / 空串 = 纯圆点） */
  private text: string | null = null;

  /**
   * 节点重新激活时重画（#2204）：Graphics 在原生 JSB 下 active=false→true 只换材质、不补几何，
   * 缓存复用弹窗（retainDialogOnClose）重开后底板/描边会整块消失。onLoad + 尺寸变化 update 都不覆盖
   * 这条路径，这里补一次幂等 repaint（clear + 重画，与首次同口径）。
   */
  protected onEnable() {
    this.repaint();
  }

  protected onLoad() {
    if (!this.node.getComponent(Graphics)) this.node.addComponent(Graphics);
    this.text = this.label?.string || null;
    this.repaint();
  }

  protected start() {
    // 提示点纯展示，不挡下层点击（与 FillCircle 角标同款）
    markClickThrough(this.node);
  }

  protected update() {
    const transform = this.getComponent(UITransform);
    if (!transform) return;
    const diameter = Math.min(transform.contentSize.width, transform.contentSize.height);
    if (diameter === this.lastDiameter) return;
    this.repaint();
  }

  /**
   * 写数字（`null` / 空串 = 纯圆点；`""` 与 `null` 同义，调用方不必区分）
   *
   * 显隐也归这里：`hide()` 等价于 `setText(null)` 且整块 `active = false` ——
   * 「有新消息」的语义是「点存在」，没有消息就该连节点一起藏，留个 `active` 的空节点
   * 会让上层 Layout / 命中区域多算一块。
   */
  public setText(text: string | null): void {
    const next = text ?? "";
    if (this.text === next) return;
    this.text = next;
    this.repaint();
  }

  /** 显隐（`false` 时连同节点一起藏；与 `setText(null)` 的差别是不清数字） */
  public setVisible(visible: boolean): void {
    if (this.node.active !== visible) this.node.active = visible;
  }

  /** 换色调档位（重画） */
  public setTone(tone: DotTone): void {
    if (this.tone === tone) return;
    this.tone = tone;
    this.repaint();
  }

  /** 按当前数字与尺寸重画：圆（可选描边）+ 数字配色 */
  public repaint(): void {
    const transform = this.getComponent(UITransform);
    const graphics = this.node.getComponent(Graphics);
    if (!transform || !graphics) return;
    const diameter = Math.min(transform.contentSize.width, transform.contentSize.height);
    if (diameter <= 0) return;
    this.lastDiameter = diameter;
    const palette = dotTone[this.tone];
    const radius = diameter / 2;
    graphics.clear();
    if (this.borderWidth > 0) {
      // 先填边框色、再内缩 borderWidth 填底色（1px stroke 实机不渲染）
      graphics.fillColor = palette.border;
      graphics.circle(0, 0, radius);
      graphics.fill();
      graphics.fillColor = palette.fill;
      graphics.circle(0, 0, Math.max(0, radius - this.borderWidth));
      graphics.fill();
    } else {
      graphics.fillColor = palette.fill;
      graphics.circle(0, 0, radius);
      graphics.fill();
    }
    const label = this.label;
    if (!label) return;
    const hasText = !!this.text;
    label.string = this.text ?? "";
    label.fontSize = this.fontSize;
    // 数字比圆点小一圈才塞得进：窄于圆点就直接缩字，不靠调用方算宽度
    label.color = palette.text;
    label.node.active = hasText;
  }
}

/** 提示点四档配色（与按钮 tone / 角标 badge 同一套语义色，唯一来源 = T token） */
export const dotTone: Record<DotTone, { fill: Color; border: Color; text: Color }> = {
  /** 未读 / 待办：朱红（= tab 页签右上角那小点） */
  ember: { fill: T.ember[2], border: T.ember[3], text: T.text.onEmber },
  /** 待领取 / 有更新：金 */
  gold: { fill: T.gold[3], border: T.gold[4], text: T.text.onGold },
  /** 完成 / 可交付：玉绿 */
  jade: { fill: T.jade, border: T.jadeBorder, text: T.text.onGold },
  /** 中性 / 已读：暗灰（不做填充强调，只占位） */
  muted: { fill: T.surface[5], border: T.line[2], text: T.text[2] },
};

export type DotTone = "ember" | "gold" | "jade" | "muted";
