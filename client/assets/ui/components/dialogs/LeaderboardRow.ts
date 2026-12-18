import { _decorator, Color, Component, Graphics, Label, Node, Prefab, UITransform } from "cc";
import { T } from "../../../configs/tokens";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 排行榜的一行名次（#1474，#1436 ListRow「底板 + 三列文字」范式的排行榜版）
 *
 * 骨架本体是 `ui/prefabs/dialogs/LeaderboardRow.prefab`：root（本组件 + UITransform + Graphics）
 * + 五枚 TextLabel 嵌套实例（rank / rank_top / name / name_self / meta）。
 *
 * **静态外观唯一来源 = prefab（#2257）**：行尺寸、三列几何、字号、颜色全烘在 prefab 的
 * TextLabel override 与 root @property，运行时 `apply()` 只写 string 与 active 切换，
 * 不再从 `LeaderboardDialog` 收 layout 规格覆写样式。底板 draw 仍由本组件 Graphics
 * 按 prefab @property（fill / border / selfFill / selfBorder / radius）自绘，
 * 「我自己那一行」只切 selfFill/selfBorder；「前三名金色名次」「我自己金色名字」
 * 由 prefab 两套 Label 的 _color override 烘死，代码只切 active。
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

  // ── 绘制规格（prefab @property = 底板自绘的唯一来源） ──
  @property
  public fill: Color = T.surface[1].clone();
  @property
  public border: Color = T.surface[3].clone();
  @property
  public selfFill: Color = T.surface[3].clone();
  @property
  public selfBorder: Color = T.gold[4].clone();
  /** 金色名次的界线：名次 ≤ 这个数就用金色（第 4 名开始是普通灰） */
  @property
  public topRankThreshold: number = 3;
  @property
  public radius: number = T.radius.r2;

  // ── 子件（prefab 引用；两套文字态的颜色/字号/几何全烘在实例 override） ──
  @property({ type: Node })
  public rankLabelNode: Node | null = null;
  /** 普通名次文字（TextLabel.prefab 实例，Label 现取） */
  public get rankLabel(): Label | null {
    return this.rankLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public rankTopLabelNode: Node | null = null;
  /** 前三名的金色名次（prefab 实例，仅 _name/_color override 不同） */
  public get rankTopLabel(): Label | null {
    return this.rankTopLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public nameLabelNode: Node | null = null;
  /** 普通名字文字（TextLabel.prefab 实例，Label 现取） */
  public get nameLabel(): Label | null {
    return this.nameLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public nameSelfLabelNode: Node | null = null;
  /** 我自己那行的金色名字（prefab 实例，仅 _name/_color override 不同） */
  public get nameSelfLabel(): Label | null {
    return this.nameSelfLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public metaLabelNode: Node | null = null;
  /** 数值列文字（TextLabel.prefab 实例，Label 现取） */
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

  /** 套用行数据：三列只写 string，两对文字态只切 active（外观全部来自 prefab） */
  public apply(rankText: string, nameText: string, metaText: string, isMe: boolean) {
    this.rankText = rankText;
    this.nameText = nameText;
    this.metaText = metaText;
    this.isMe = isMe;

    // 名次：rank / rank_top 写同一串，颜色/字号/摆位已在 prefab 烘死
    if (this.rankLabel) this.rankLabel.string = rankText;
    if (this.rankTopLabel) this.rankTopLabel.string = rankText;
    // 名字：name / name_self 写同一串
    if (this.nameLabel) this.nameLabel.string = nameText;
    if (this.nameSelfLabel) this.nameSelfLabel.string = nameText;
    // 数值列
    if (this.metaLabel) this.metaLabel.string = metaText;

    // 前三名切金色名次，我自己那行切金色名字（两套实例都在 prefab，切换只改 active）
    const isTopRank = Number(rankText) <= this.topRankThreshold;
    if (this.rankLabelNode) this.rankLabelNode.active = !isTopRank;
    if (this.rankTopLabelNode) this.rankTopLabelNode.active = isTopRank;
    if (this.nameLabelNode) this.nameLabelNode.active = !isMe;
    if (this.nameSelfLabelNode) this.nameSelfLabelNode.active = isMe;

    this.repaint();
  }

  /** 底板自绘（与 createRoundedPanel 逐行一致；1px 描边实机不渲染 → 先描边色铺满再内缩填底色） */
  public repaint() {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    this.lastWidth = width;
    this.lastHeight = height;
    this.graphics.clear();
    this.graphics.fillColor = this.isMe ? this.selfBorder : this.border;
    this.graphics.roundRect(-width / 2, -height / 2, width, height, this.radius);
    this.graphics.fill();
    this.graphics.fillColor = this.isMe ? this.selfFill : this.fill;
    this.graphics.roundRect(-width / 2 + 1, -height / 2 + 1, width - 2, height - 2, Math.max(0, this.radius - 1));
    this.graphics.fill();
  }
}
