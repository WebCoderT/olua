import { _decorator, Color, Component, Label, Node, Size, UITransform, Vec2 } from "cc";
import { T } from "../../../configs/hudLayout";
import GameUiHelper from "../../helpers/GameUiHelper";
import GlassPanel from "../common/GlassPanel";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 怪物信息面板的固定外观（#1632 批 3）
 *
 * 结构只有一份在 `ui/prefabs/hud/MonsterInfoPanel.prefab`：
 * 根（本组件）+ 底板 `MonsterInfoBg`（GlassPanel）+ 名称 `MonsterName` + 等级 `MonsterLevel` +
 * 血条槽 `MonsterHpBar` + 血量文字 `MonsterHpText`。
 *
 * 换目标时面板复用、只改文案与液面（旧代码是「清空重建」，现在静态件留在 prefab 不重建）；
 * **头像与技能行仍是运行时生成**（头像帧、技能清单都随怪物变，见 MonsterInfoPanel.select）。
 * 血条是矢量几何（填充宽度随血量变）→ prefab 只给同尺寸槽位，`onLoad` 现画，口径同经验条。
 */
@ccclass("MonsterInfoPanelView")
@executeInEditMode
export default class MonsterInfoPanelView extends Component {
  /** 面板底板节点（#1795：GlassPanel 实例，组件从节点上取） */
  @property({ type: Node })
  public plateNode: Node | null = null;
  /** 底板 GlassPanel 组件（暗底 + 朱红描边） */
  public get plate(): GlassPanel | null {
    return this.plateNode?.getComponent(GlassPanel) ?? null;
  }
  /** 怪物名称（左对齐） */
  @property({ type: Node })
  public nameLabelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get nameLabel(): Label | null {
    return this.nameLabelNode?.getComponent(Label) ?? null;
  }
  /** 等级（`N 级`） */
  @property({ type: Node })
  public levelLabelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get levelLabel(): Label | null {
    return this.levelLabelNode?.getComponent(Label) ?? null;
  }
  /** 血条槽位（尺寸 = 条宽 × 条高，矢量条画在它下面） */
  @property(Node)
  public hpBar: Node | null = null;
  /** 血量文字（盖在条上居中） */
  @property({ type: Node })
  public hpTextNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get hpText(): Label | null {
    return this.hpTextNode?.getComponent(Label) ?? null;
  }
  /** 血条填充色（敌人 = 朱红） */
  @property(Color)
  public hpFill: Color = T.ember[2].clone();

  /** 矢量条的重画入口（槽位没配好时是 null） */
  private setProgress: ((p: number) => void) | null = null;
  /** 最近一次的液面高度（面板构造期就 select 一次，那时还没画，先记下来） */
  private pendingRate = 1;

  protected onLoad() {
    this.paint();
  }

  /** 缺件判据：任一零件没绑就退回旧路径（不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return Boolean(this.plate && this.nameLabel && this.levelLabel && this.hpBar && this.hpText);
  }

  /** 换目标：名称 / 等级 / 血量文字 / 液面一次填齐 */
  public setMonster(name: string, levelText: string, hpText: string, rate: number): void {
    if (this.nameLabel) this.nameLabel.string = name;
    if (this.levelLabel) this.levelLabel.string = levelText;
    this.setHp(rate, hpText);
  }

  /** 只刷血量（每帧 update 走这里） */
  public setHp(rate: number, hpText: string): void {
    if (this.hpText) this.hpText.string = hpText;
    this.pendingRate = rate;
    this.setProgress?.(rate);
  }

  /** 按槽位尺寸建一条矢量血条（底 + 填充都由 createVectorBar 现画） */
  private paint(): void {
    if (this.setProgress || !this.hpBar) return;
    const contentSize = this.hpBar.getComponent(UITransform)?.contentSize;
    if (!contentSize || contentSize.width <= 0 || contentSize.height <= 0) return;
    const bar = GameUiHelper.createVectorBar("monster_hp", this.pendingRate, new Vec2(), new Size(contentSize.width, contentSize.height), this.hpFill);
    this.hpBar.addChild(bar.node);
    this.setProgress = bar.setProgress;
  }
}
