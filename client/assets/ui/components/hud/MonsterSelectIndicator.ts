import { instantiate, isValid, Node, Prefab } from "cc";
import { selectIndicator } from "../../../configs/game-config";
import MonsterManager from "../../core/MonsterManager";
import OtherPlayerManager from "../../core/OtherPlayerManager";
import AnimationHelper from "../../helpers/AnimationHelper";
import GameUiHelper from "../../helpers/GameUiHelper";
import MonsterSelectIndicatorView from "./MonsterSelectIndicatorView";

/**
 * 选中怪物指示器组件（怪物脚下的循环光圈）
 * 选中怪物时由创建器（RoleUIManager 注入）new 出来挂特效层，取消选中/目标失效时由 RoleUIManager 销毁；
 * 已有指示器时切换目标只改跟随对象（select），不重建特效
 *
 * 光圈节点只有一份在 `ui/prefabs/hud/MonsterSelectIndicator.prefab`（#1632 批 3）：节点名
 * `monster_select_effect` 就是动画名（`playLoopWithFrames` 的首参），prefab 里只放空 Sprite，
 * 帧在图集异步加载后循环播。缺注入或缺件时退回旧路径。
 *
 * 光圈图集/挂点偏移/帧率统一在 configs/effect.selectIndicator
 */
export default class MonsterSelectIndicator extends Node {
  /** 由 Game 场景在 start 时注入（同其它 HUD 固定件口径，不走 resources.load） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    MonsterSelectIndicator.prefab = prefab;
  }

  /** 当前跟随的怪物节点 */
  private target: Node | null = null;
  /** 光圈精灵节点（图集帧动画的载体，跟随由本组件统一驱动） */
  private effectNode: Node;

  constructor(target: Node) {
    super("monster_select_indicator");
    // 光圈零件（锚点居中、原始尺寸，与角色/怪物外观同一套口径），位置随本节点移动
    const view = MonsterSelectIndicator.mount(this);
    this.effectNode = view ? view.effect! : GameUiHelper.createSkillEffect("monster_select_effect");
    if (!view) this.addChild(this.effectNode);
    this.select(target);
    // 图集帧异步加载：加载完成后循环播放（期间可能已被销毁/换图，装载前校验）
    AnimationHelper.loadFramesFromAtlas(selectIndicator.atlas).then((frames) => {
      if (!isValid(this.effectNode) || !frames.length) return;
      AnimationHelper.playLoopWithFrames(this.effectNode.name, this.effectNode, frames, selectIndicator.frameRate);
    });
  }

  /** 挂 prefab（优先）；缺注入 / 缺件返回 null，由调用方退回旧拼装 */
  private static mount(host: Node): MonsterSelectIndicatorView | null {
    const prefab = MonsterSelectIndicator.prefab;
    if (!prefab) {
      console.warn("[monster-select] prefab 未注入：请确认 Game 场景的 monsterSelectIndicatorPrefab 字段已绑定");
      return null;
    }
    const instance = instantiate(prefab) as Node;
    const view = instance.getComponent(MonsterSelectIndicatorView);
    if (!view || !view.isComplete()) {
      console.warn("[monster-select] prefab 缺 MonsterSelectIndicatorView 或光圈未绑，退回代码绘制");
      instance.destroy();
      return null;
    }
    host.addChild(instance);
    return view;
  }

  /** 切换跟随的怪物（同一指示器复用，仅改跟随目标，下一帧 update 生效） */
  select(target: Node) {
    this.target = target;
  }

  /** 指示器节点是否仍存活（Node 子类无 node 属性，供管理器校验并清理引用） */
  isValidNode(): boolean {
    return isValid(this);
  }

  /**
   * 每帧跟随目标脚下
   * @returns 是否仍需显示：返回 false 表示目标已死亡/移除，指示器将被销毁
   */
  update(): boolean {
    // 判据与怪物信息面板（MonsterInfoPanel.update）完全一致：节点失效 **或** 怪物数据已消失/血量归零都算失效。
    // 只判 isValid(节点) 不够——引擎的 isValid 默认不检查「已标记待销毁」(ToDestroy)，
    // 怪物死亡当帧节点仍算有效，光圈会比信息面板多活一帧；
    // 那一帧若正好有新目标接管选中，旧光圈就会失去引用被永久留在场上（见 core/RoleUIManager.selectMonster）
    if (!this.target || !isValid(this.target)) return false;
    // 目标可以是怪物，也可以是远端玩家（#2119 PVP：点人选中与点怪同一套口径）。
    // 玩家节点没有怪物数据，`getMonsterData` 恒 null —— 只认怪物数据会让「点中人」的光圈
    // 下一帧就被销毁（表现为点人没有选中光圈、点怪正常）。所以玩家回落「节点存活」判据。
    const monster = MonsterManager.getMonsterData(this.target);
    const alive = monster ? monster.hp > 0 : OtherPlayerManager.isAliveNode(this.target);
    if (!alive) return false;
    const position = this.target.getWorldPosition();
    this.setWorldPosition(position.x + selectIndicator.offset.x, position.y + selectIndicator.offset.y, position.z);
    return true;
  }
}
