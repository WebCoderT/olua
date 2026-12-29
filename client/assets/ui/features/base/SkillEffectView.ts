import { _decorator, Component, isValid, Node, Prefab, Sprite } from "cc";
import { spawnFromPrefab } from "../../helpers/parts/view-bindings";

const { ccclass } = _decorator;

/**
 * 技能 / 状态特效节点的数据接口（#2287）
 *
 * `ui/features/base/SkillEffect.prefab` 烘死 Sprite 的 RAW 尺寸模式与不裁剪（特效与角色美术天然
 * 对齐、逐帧不抖动）；本组件只实例化并按调用方给的动画名命名节点，帧装载 / 播放仍由
 * AnimationHelper 负责。缺 prefab 或缺 Sprite 一律 fail-fast。
 */
@ccclass("SkillEffectView")
export default class SkillEffectView extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    SkillEffectView.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return SkillEffectView.prefab;
  }

  /** 实例化一个特效节点（动画名写进 node.name，供 AnimationHelper 命名片段） */
  public static spawn(name: string): Node {
    const prefab = SkillEffectView.prefab;
    if (!prefab || !isValid(prefab)) throw new Error("[skill-fx] SkillEffect.prefab 未注入：请确认 Game 场景 skillEffectPrefab 已绑定（#2287 fail-fast）");
    const node = spawnFromPrefab(prefab);
    const view = node.getComponent(SkillEffectView);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[skill-fx] SkillEffect.prefab 根上缺 SkillEffectView / Sprite");
    }
    node.name = name;
    return node;
  }

  public isComplete(): boolean {
    return !!this.getComponent(Sprite);
  }
}
