import { _decorator, Color, Component, Graphics, Label, Node, Prefab, UITransform } from "cc";
import { T } from "../../../configs/tokens";
import { markClickThrough } from "../../utils/input/UiHit";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 通用角标组件（#1436 组件库批次二样板，createGoodStackBadge / 设计稿 BADGE 六档的组件化）
 *
 * 骨架本体是 `ui/prefabs/lib/Badge.prefab`：root（本组件 + UITransform + Graphics）
 * + Label 子件。两种形态由 `showPlate` 切换：
 * - **纯文字角标**（showPlate=false，缺省）：背包格子的叠加数量角标（设计稿 slot-num，
 *   右对齐贴格子右下角，满叠换 ember 色）——绘制与旧工厂 createGoodStackBadge 一字不差；
 * - **胶囊状态标**（showPlate=true）：设计稿 BADGE 六档（default/gold/jade/ember/amber/muted），
 *   圆角底板 + 1px 边框（四条填充代替 stroke，1px 描边实机不渲染的引擎坑）+ 居中文字，
 *   用于任务/邮件/排行榜的状态标（可交 / 已领 / 9+ 等）。
 *
 * 配色（`tone` / `full`）与圆角、字号全是 @property token 缺省，`executeInEditMode`
 * + onLoad 首绘，编辑器里改 prefab 所见即运行时所得。摆位由调用方（挂到图标节点下）
 * 决定，文案由 setText 运行时写。点击穿透在 start 接线：角标是纯展示，不参与 UI 命中判定。
 *
 * prefab 由 Game 场景的 `Game.badgePrefab` 静态注入（ToneButton 同款，不走 resources.load）。
 * 推广路径：先在背包数量角标接入（#1436 验证场），旧工厂 createGoodStackBadge 保留降级。
 */
@ccclass("Badge")
@executeInEditMode
export default class Badge extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（ToneButton 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    Badge.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return Badge.prefab;
  }

  /** 色调档位（设计稿 BADGE 六档；编辑器里改这个字段即换整批配色） */
  @property
  public tone: BadgeTone = "default";
  /** 是否画胶囊底板（false=纯文字角标=背包数量角标；true=设计稿状态标） */
  @property
  public showPlate: boolean = false;
  /** 满叠标记（纯文字角标用：换 ember 亮色提示这堆到顶了） */
  @property
  public full: boolean = false;
  /** 圆角半径（胶囊底板用；缺省 = 设计稿 --r-pill，execute 里按 min(r, height/2) 钳制） */
  @property
  public radius: number = T.radius.rPill;
  /** 边框线宽（1px，四条填充画） */
  @property
  public borderWidth: number = 1;
  /** 字号 */
  @property
  public fontSize: number = T.fontSize.f10;
  /** 文字子件 */
  @property({ type: Node })
  public labelNode: Node | null = null;
  /** `label` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get label(): Label | null {
    return this.labelNode?.getComponent(Label) ?? null;
  }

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
    this.repaint();
  }

  protected start() {
    // 角标是纯展示，标为点击穿透（与 createGoodStackBadge 同款，不挡下层格子点击）
    markClickThrough(this.node);
  }

  /** 写文案 */
  public setText(text: string) {
    if (this.label) this.label.string = text;
  }

  /** 换色调档位（重画） */
  public setTone(tone: BadgeTone) {
    this.tone = tone;
    this.repaint();
  }

  /** 切满叠态（重画） */
  public setFull(full: boolean) {
    this.full = full;
    this.repaint();
  }

  /** 改字号（重画；调用方按布局覆写 prefab 缺省值，保证与旧工厂绘制一致） */
  public setFontSize(size: number) {
    this.fontSize = size;
    this.repaint();
  }

  /** 重画：底板（可选）+ 文字配色 */
  public repaint() {
    const graphics = this.node.getComponent(Graphics);
    const transform = this.getComponent(UITransform);
    if (!graphics || !transform) return;
    graphics.clear();
    const palette = badgeTone[this.tone];
    if (this.label) {
      // 纯文字角标满叠换 ember 亮色；胶囊状态标走 tone 档的文字色
      this.label.color = !this.showPlate && this.full ? T.ember[4] : palette.text;
      this.label.fontSize = this.fontSize;
      this.label.horizontalAlign = this.showPlate ? Label.HorizontalAlign.CENTER : Label.HorizontalAlign.RIGHT;
      this.label.verticalAlign = Label.VerticalAlign.CENTER;
    }
    if (!this.showPlate) return;
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    const r = Math.min(this.radius, height / 2);
    // 1px 边框用「整块填边框色 + 内缩 1px 填底色」代替 stroke（1px 描边实机不渲染）
    graphics.fillColor = palette.border;
    graphics.roundRect(-width / 2, -height / 2, width, height, r);
    graphics.fill();
    graphics.fillColor = palette.fill;
    graphics.roundRect(-width / 2 + this.borderWidth, -height / 2 + this.borderWidth, width - 2 * this.borderWidth, height - 2 * this.borderWidth, Math.max(0, r - this.borderWidth));
    graphics.fill();
  }
}

/** 设计稿 BADGE 六档（ui.css .badge--*）的 fill/border/text 配色，唯一来源 = T.badge token */
export const badgeTone: Record<BadgeTone, { fill: Color; border: Color; text: Color }> = T.badge;

export type BadgeTone = "default" | "gold" | "jade" | "ember" | "amber" | "muted";
