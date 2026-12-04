import { _decorator, Color, Component, Graphics, Label, Node, Size, Sprite, UITransform, Vec2 } from "cc";
import { T } from "../../../configs/hudLayout";
import GameUiHelper from "../../helpers/GameUiHelper";
import GlassPanel from "../common/GlassPanel";
import UiHelper from "../../helpers/UiHelper";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 怪物信息面板的固定外观（#1632 批 3 / #1913 全量 prefab 化）
 *
 * 结构只有一份在 `ui/prefabs/hud/MonsterInfoPanel.prefab`：
 * 根（本组件，屏幕上方居中的位置 0/484 也烘在 prefab 根上）+ 底板 `MonsterInfoBg`（GlassPanel）+
 * 名称 `MonsterName` + 等级 `MonsterLevel` + 血条槽 `MonsterHpBar` + 血量文字 `MonsterHpText` +
 * 头像框 `MonsterAvatarFrame`（内嵌贴图槽 `MonsterAvatarPic`）。
 *
 * 换目标时面板复用、只改文案与液面（旧代码是「清空重建」，现在静态件留在 prefab 不重建）；
 * 头像**帧随怪物变**（`setAvatar` 只换 spriteFrame），头像框几何与描边色烘在 prefab、
 * 框底由本组件 `onLoad` 现画（Graphics 指令不进 prefab，口径同血条）。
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
  /** 头像框（几何与描边色在 prefab；框底 Graphics 由本组件现画） */
  @property({ type: Node })
  public avatarFrameNode: Node | null = null;
  /** 头像贴图槽（帧随怪物变，运行时只换 spriteFrame） */
  @property({ type: Node })
  public avatarPicNode: Node | null = null;
  /** 头像贴图（#1676：宿主只拿节点上的 Sprite） */
  public get avatarPic(): Sprite | null {
    return this.avatarPicNode?.getComponent(Sprite) ?? null;
  }
  /** 血条填充色（敌人 = 朱红） */
  @property(Color)
  public hpFill: Color = T.ember[2].clone();
  /** 头像框描边色（敌人 = 半透明朱红；真相源是 prefab 里序列化的同名属性） */
  @property(Color)
  public avatarBorder: Color = T.ember[2].clone();

  /** 矢量条的重画入口（槽位没配好时是 null） */
  private setProgress: ((p: number) => void) | null = null;
  /** 最近一次的液面高度（面板构造期就 select 一次，那时还没画，先记下来） */
  private pendingRate = 1;

  protected onLoad() {
    this.paint();
  }

  /** 缺件判据：任一零件没绑就退回旧路径（不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return Boolean(this.plate && this.nameLabel && this.levelLabel && this.hpBar && this.hpText && this.avatarFrameNode && this.avatarPicNode);
  }

  /** 换目标：名称 / 等级 / 血量文字 / 液面一次填齐 */
  public setMonster(name: string, levelText: string, hpText: string, rate: number): void {
    if (this.nameLabel) this.nameLabel.string = name;
    if (this.levelLabel) this.levelLabel.string = levelText;
    this.setHp(rate, hpText);
  }

  /** 换头像帧（资源路径同 `UiHelper.createSprite` 的口径；换图是数据，静态槽位不重建） */
  public setAvatar(icon: string): void {
    if (!this.avatarPic) return;
    UiHelper.loadSprite(icon, (spriteFrame) => {
      if (!this.avatarPic) return;
      this.avatarPic.spriteFrame = spriteFrame;
    });
  }

  /** 只刷血量（每帧 update 走这里） */
  public setHp(rate: number, hpText: string): void {
    if (this.hpText) this.hpText.string = hpText;
    this.pendingRate = rate;
    this.setProgress?.(rate);
  }

  /** 按槽位尺寸建一条矢量血条 + 画头像框底（底 + 填充/描边都现画） */
  private paint(): void {
    if (this.hpBar && !this.setProgress) {
      const contentSize = this.hpBar.getComponent(UITransform)?.contentSize;
      if (contentSize && contentSize.width > 0 && contentSize.height > 0) {
        const bar = GameUiHelper.createVectorBar("monster_hp", this.pendingRate, new Vec2(), new Size(contentSize.width, contentSize.height), this.hpFill);
        this.hpBar.addChild(bar.node);
        this.setProgress = bar.setProgress;
      }
    }
    this.paintAvatarFrame();
  }

  /** 头像框底：整块描边色圆角矩形 + 内缩 1px 深褐底（稿 `.monster .face`，1px 描边用填两块画） */
  private paintAvatarFrame(): void {
    const frame = this.avatarFrameNode;
    if (!frame || frame.getComponent(Graphics)) return;
    const size = frame.getComponent(UITransform)?.contentSize;
    if (!size || size.width <= 0 || size.height <= 0) return;
    const graphics = frame.addComponent(Graphics);
    const radius = T.radius.r2;
    graphics.fillColor = this.avatarBorder;
    graphics.roundRect(-size.width / 2, -size.height / 2, size.width, size.height, radius);
    graphics.fill();
    graphics.fillColor = T.surface[2];
    graphics.roundRect(-size.width / 2 + 1, -size.height / 2 + 1, size.width - 2, size.height - 2, Math.max(0, radius - 1));
    graphics.fill();
  }
}
