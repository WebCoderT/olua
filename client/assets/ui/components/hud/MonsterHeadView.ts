import { _decorator, Component, isValid, Label, Node } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import MonsterHpBar from "./MonsterHpBar";

const { ccclass, property } = _decorator;

/**
 * 怪物头顶 UI 的 View（#2271）
 *
 * `MonsterHead.prefab` 烘好了血条外槽 / 血量文字 / 名字两态（主动红、被动黄）与全部几何、
 * 颜色、字号；本组件只做三件数据活：
 * 1. `place()` 把两块锚点按服务端怪物尺寸摆到「头顶 +14 / 身体中心」（位置是快照数据，
 *    不是样式 —— prefab 内部的相对几何一律不碰）；
 * 2. `setName()` 写名字并切主动/被动两态 active；
 * 3. `apply()` 写血量文字与血条比例（不再按 children 下标翻子件）。
 *
 * 所有子件引用走 @property({type: Node})（嵌套实例里的组件引用不到），组件现取。
 */
@ccclass("MonsterHeadView")
export default class MonsterHeadView extends Component {
  @property({ type: Node })
  public headAnchorNode: Node | null = null;

  @property({ type: Node })
  public nameAnchorNode: Node | null = null;

  @property({ type: Node })
  public hpTextNode: Node | null = null;

  @property({ type: Node })
  public hpFillNode: Node | null = null;

  @property({ type: Node })
  public aggressiveNameNode: Node | null = null;

  @property({ type: Node })
  public passiveNameNode: Node | null = null;

  private get hpLabel(): Label | null {
    return this.hpTextNode?.getComponent(Label) ?? null;
  }

  private get hpBar(): MonsterHpBar | null {
    return this.hpFillNode?.getComponent(MonsterHpBar) ?? null;
  }

  /** 六件引用齐全才做事（缺注入 fail-fast 由 MonsterManager 负责，这里只防运行时销毁） */
  public isComplete(): boolean {
    return !!(
      this.headAnchorNode &&
      this.nameAnchorNode &&
      this.hpTextNode &&
      this.hpFillNode &&
      this.aggressiveNameNode &&
      this.passiveNameNode &&
      isValid(this.headAnchorNode) &&
      isValid(this.nameAnchorNode) &&
      isValid(this.hpTextNode) &&
      isValid(this.hpFillNode) &&
      isValid(this.aggressiveNameNode) &&
      isValid(this.passiveNameNode)
    );
  }

  /**
   * 按怪物尺寸摆位：headY = contentSize.height + 14（锚点脚底，上缘之外），
   * nameY = monsterBodyLift(monster) = contentSize.height / 2（身体正中心）。
   * 只写这两块锚点的位置；prefab 内部 offset / 尺寸 / 锚点一律不碰。
   */
  public place(headY: number, nameY: number): void {
    if (!this.isComplete()) return;
    GameUiHelper.placeMonsterHeadAnchors(this.headAnchorNode, this.nameAnchorNode, headY, nameY);
  }

  /** 名字是业务数据；颜色两态烘在 prefab，运行时只切 active */
  public setName(text: string, aggressive: boolean): void {
    if (!this.isComplete()) return;
    const aggressiveLabel = this.aggressiveNameNode.getComponent(Label);
    const passiveLabel = this.passiveNameNode.getComponent(Label);
    if (aggressiveLabel) aggressiveLabel.string = text;
    if (passiveLabel) passiveLabel.string = text;
    this.aggressiveNameNode.active = aggressive;
    this.passiveNameNode.active = !aggressive;
  }

  /** 血量文字 + 比例：MonsterManager.updateHead 的唯一出口 */
  public apply(hpText: string, ratio: number): void {
    if (!this.isComplete()) return;
    const label = this.hpLabel;
    if (label) label.string = hpText;
    this.hpBar?.setRatio(ratio);
  }

  /** 死亡后只藏头顶条，名字留在身体上（与旧 createMonsterHead 单独隐藏的口径一致） */
  public setHeadVisible(visible: boolean): void {
    if (!this.isComplete()) return;
    this.headAnchorNode.active = visible;
  }
}
