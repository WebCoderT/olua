import { _decorator, Color, Component, Graphics, Label, Node, Prefab, Size, UITransform } from "cc";
import { T } from "../../../configs/layout/tokens";

const { ccclass, property, executeInEditMode } = _decorator;

/** 行绘制规格（= `leaderboardDialogLayout.row`，apply() 从 configs 覆写 —— configs 是唯一来源） */
export interface LeaderboardRowSpec {
  size: Size;
  fill: Color;
  border: Color;
  radius: number;
  selfFill: Color;
  selfBorder: Color;
  rankX: number;
  rankSize: Size;
  rankFontSize: number;
  rankColor: Color;
  topRankColor: Color;
  topRankThreshold: number;
  nameX: number;
  nameSize: Size;
  nameFontSize: number;
  nameColor: Color;
  metaX: number;
  metaSize: Size;
  metaFontSize: number;
  metaColor: Color;
}

/**
 * 排行榜的一行名次（#1474，#1436 ListRow「底板 + 三列文字」范式的排行榜版）
 *
 * 骨架本体是 `ui/prefabs/dialogs/LeaderboardRow.prefab`：root（本组件 + UITransform + Graphics）
 * + rank / name / meta 三个 Label 子件（名次居中 / 名字左对齐 / 数值右对齐）。一行一份样式，
 * 运行时按榜单 entries 实例化 N 份（#1387 GrowthEntryButton 同款口径）。
 *
 * **外观规格走 configs 覆写（#1436 ListRow 同款）**：prefab 的 @property 是 token 缺省
 * （仅编辑器预览），运行时 `apply(leaderboardDialogLayout.row, …)` 整套覆写 —— configs 是
 * 唯一来源（rank/name/meta 列几何有 #477 的bbox 口径注释，留在 configs 里别搬进 prefab）。
 * 底板画法与 createRoundedPanel 逐行一致（1px 描边实机不渲染 → 先描边色铺满再内缩填底色）；
 * 「我自己那一行」换 selfFill/selfBorder、「前三名」名次数字换金色，都由 apply 的 isMe /
 * rank 判据决定。字体注入由调用方做（prefab 序列化的 Label 是系统字体）。
 */
@ccclass("LeaderboardRow")
@executeInEditMode
export default class LeaderboardRow extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（ListRow 同款静态引用） */
  private static prefab: Prefab | null = null;

  public static setPrefab(prefab: Prefab | null): void {
    LeaderboardRow.prefab = prefab;
  }

  public static getPrefab(): Prefab | null {
    return LeaderboardRow.prefab;
  }

  // ── 行数据（编辑器可改预览；运行时 apply 写） ──
  @property
  public rankText: string = "1";
  @property
  public nameText: string = "";
  @property
  public metaText: string = "";
  /** 我自己那一行：底/边换高亮（金色边），名字也提亮 */
  @property
  public isMe: boolean = false;

  // ── 绘制规格（token 缺省 = 编辑器预览值；apply 被 leaderboardDialogLayout.row 覆写） ──
  @property
  public fill: Color = T.surface[1].clone();
  @property
  public border: Color = T.surface[3].clone();
  @property
  public selfFill: Color = T.surface[3].clone();
  @property
  public selfBorder: Color = T.gold[4].clone();
  @property
  public rankColor: Color = T.text[3].clone();
  @property
  public nameColor: Color = T.text[1].clone();
  @property
  public metaColor: Color = T.text[3].clone();
  /** 前三名的名次数字用金色（一眼看出榜头） */
  @property
  public topRankColor: Color = T.gold[4].clone();
  /** 金色名次的界线：名次 ≤ 这个数就用金色（第 4 名开始是普通灰） */
  @property
  public topRankThreshold: number = 3;
  @property
  public radius: number = T.radius.r2;
  @property
  public rankFontSize: number = 14;
  @property
  public nameFontSize: number = 13;
  @property
  public metaFontSize: number = 11;

  // ── 列几何（token 缺省；apply 覆写） ──
  @property
  public rankX: number = -252;
  @property
  public rankWidth: number = 44;
  @property
  public rankHeight: number = 20;
  @property
  public nameX: number = -112;
  @property
  public nameWidth: number = 220;
  @property
  public nameHeight: number = 20;
  @property
  public metaX: number = 134;
  @property
  public metaWidth: number = 240;
  @property
  public metaHeight: number = 18;

  // ── 子件 ──
  @property({ type: Node })
  public rankLabelNode: Node | null = null;
  /** `rankLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get rankLabel(): Label | null {
    return this.rankLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public nameLabelNode: Node | null = null;
  /** `nameLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get nameLabel(): Label | null {
    return this.nameLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public metaLabelNode: Node | null = null;
  /** `metaLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get metaLabel(): Label | null {
    return this.metaLabelNode?.getComponent(Label) ?? null;
  }

  /** 上次画板时的尺寸（未变化不重画） */
  private lastWidth = 0;
  private lastHeight = 0;
  private graphics: Graphics | null = null;

  protected onLoad() {
    this.graphics = this.getComponent(Graphics) ?? this.addComponent(Graphics);
    this.repaint();
  }

  protected update() {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const { width, height } = transform.contentSize;
    if (width === this.lastWidth && height === this.lastHeight) return;
    this.repaint();
  }

  /** 套用外部规格 + 行数据（configs 是唯一来源；写完即重画） */
  public apply(spec: LeaderboardRowSpec, rankText: string, nameText: string, metaText: string, isMe: boolean) {
    this.getComponent(UITransform)?.setContentSize(spec.size.width, spec.size.height);
    this.fill = spec.fill;
    this.border = spec.border;
    this.radius = spec.radius;
    this.selfFill = spec.selfFill;
    this.selfBorder = spec.selfBorder;
    this.rankColor = spec.rankColor;
    this.nameColor = spec.nameColor;
    this.metaColor = spec.metaColor;
    this.topRankColor = spec.topRankColor;
    this.topRankThreshold = spec.topRankThreshold;
    this.rankFontSize = spec.rankFontSize;
    this.nameFontSize = spec.nameFontSize;
    this.metaFontSize = spec.metaFontSize;
    this.rankX = spec.rankX;
    this.rankWidth = spec.rankSize.width;
    this.rankHeight = spec.rankSize.height;
    this.nameX = spec.nameX;
    this.nameWidth = spec.nameSize.width;
    this.nameHeight = spec.nameSize.height;
    this.metaX = spec.metaX;
    this.metaWidth = spec.metaSize.width;
    this.metaHeight = spec.metaSize.height;
    this.rankText = rankText;
    this.nameText = nameText;
    this.metaText = metaText;
    this.isMe = isMe;
    this.repaint();
  }

  /** 重画底板与三列文字（与 createRoundedPanel + 原 LeaderboardDialog.createRow 逐行一致） */
  public repaint() {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    this.lastWidth = width;
    this.lastHeight = height;
    // 底板：先铺外框色 → 内缩填主体（1px 描边实机整条不渲染，引擎坑）
    this.graphics.clear();
    this.graphics.fillColor = this.isMe ? this.selfBorder : this.border;
    this.graphics.roundRect(-width / 2, -height / 2, width, height, this.radius);
    this.graphics.fill();
    this.graphics.fillColor = this.isMe ? this.selfFill : this.fill;
    this.graphics.roundRect(-width / 2 + 1, -height / 2 + 1, width - 2, height - 2, Math.max(0, this.radius - 1));
    this.graphics.fill();
    const rankColor = Number(this.rankText) <= this.topRankThreshold ? this.topRankColor : this.rankColor;
    if (this.rankLabel) {
      this.rankLabel.string = this.rankText;
      this.rankLabel.color = rankColor;
      this.rankLabel.fontSize = this.rankFontSize;
      this.rankLabel.node.setPosition(this.rankX, 0, 0);
      this.rankLabel.node.getComponent(UITransform)?.setContentSize(this.rankWidth, this.rankHeight);
    }
    if (this.nameLabel) {
      this.nameLabel.string = this.nameText;
      // 我自己那一行的名字也提亮（金色），跟底板高亮一起认
      this.nameLabel.color = this.isMe ? this.topRankColor : this.nameColor;
      this.nameLabel.fontSize = this.nameFontSize;
      this.nameLabel.node.setPosition(this.nameX, 0, 0);
      this.nameLabel.node.getComponent(UITransform)?.setContentSize(this.nameWidth, this.nameHeight);
    }
    if (this.metaLabel) {
      this.metaLabel.string = this.metaText;
      this.metaLabel.color = this.metaColor;
      this.metaLabel.fontSize = this.metaFontSize;
      this.metaLabel.node.setPosition(this.metaX, 0, 0);
      this.metaLabel.node.getComponent(UITransform)?.setContentSize(this.metaWidth, this.metaHeight);
    }
  }
}
