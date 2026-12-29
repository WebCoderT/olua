import { _decorator, Component, Label, Node, ProgressBar } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 怪物信息面板的固定外观（#1632 / #1913 / #2276）
 *
 * 结构只有一份在 `ui/features/map-world/MonsterInfoPanel.prefab`：根（本组件）+ 底板 `MonsterInfoBg` +
 * 名称 / 等级 / 血条槽 / 血量文字 / 头像框。底槽、填充色、圆角、头像框几何全烘在 prefab；
 * 代码只写文案、按资源 key 换图与喂血量比例。
 *
 * 血条是引擎 `cc.ProgressBar`（HORIZONTAL + 单张填充 Sprite，见 monster_hp 节点），
 * 不再用旧的 24 段 VectorBarFill：setHp 只写 progress，裁剪与摆位由引擎按 barSprite 计算。
 */
@ccclass("MonsterInfoPanelView")
@executeInEditMode
export default class MonsterInfoPanelView extends Component {
  @property({ type: Node })
  public nameLabelNode: Node | null = null;
  public get nameLabel(): Label | null {
    return this.nameLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public levelLabelNode: Node | null = null;
  public get levelLabel(): Label | null {
    return this.levelLabelNode?.getComponent(Label) ?? null;
  }
  @property(Node)
  public hpBar: Node | null = null;
  /** 血条载体节点（引擎 cc.ProgressBar 挂在这里，barSprite 在 prefab 里绑好） */
  @property(Node)
  public hpProgressBarNode: Node | null = null;
  @property({ type: Node })
  public hpTextNode: Node | null = null;
  public get hpText(): Label | null {
    return this.hpTextNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public avatarFrameNode: Node | null = null;
  @property({ type: Node })
  public avatarPicNode: Node | null = null;

  private get hpProgressBar(): ProgressBar | null {
    return this.hpProgressBarNode?.getComponent(ProgressBar) ?? null;
  }

  /** 最近一次的液面高度（面板构造期就 select 一次，那时还没 onLoad，先记下来） */
  private pendingRate = 1;

  protected onLoad() {
    const progress = this.hpProgressBar;
    if (progress) progress.progress = this.pendingRate;
  }

  public isComplete(): boolean {
    return Boolean(
      this.nameLabel && this.levelLabel && this.hpBar && this.hpProgressBar &&
      this.hpText && this.avatarFrameNode && this.avatarPicNode,
    );
  }

  /** 换目标：名称 / 等级 / 血量文字 / 液面一次填齐 */
  public setMonster(name: string, levelText: string, hpText: string, rate: number): void {
    if (this.nameLabel) this.nameLabel.string = name;
    if (this.levelLabel) this.levelLabel.string = levelText;
    this.setHp(rate, hpText);
  }

  /** 按资源 key 换头像（换图是数据，静态槽位不重建） */
  public setAvatar(icon: string): void {
    if (!this.avatarPicNode) return;
    GameUiHelper.updateNodeIcon(this.avatarPicNode, icon);
  }

  /** 只刷血量（每帧 update 走这里）：进度条比例由引擎 ProgressBar 驱动 */
  public setHp(rate: number, hpText: string): void {
    if (this.hpText) this.hpText.string = hpText;
    this.pendingRate = rate;
    const progress = this.hpProgressBar;
    if (progress) progress.progress = rate;
  }
}
