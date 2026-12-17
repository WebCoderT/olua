import { instantiate, Node, Prefab } from "cc";
import RoleDisplay from "./RoleDisplay";


/**
 * 角色 prefab 静态持有（#2174）
 *
 * `BasicRole.prefab` 是一棵**完整可见**的角色节点树：根节点挂 RoleDisplay（Component），
 * 下挂裸模 cloth（默认 spriteFrame 指向男裸模首帧，编辑器打开就能看到人物）、武器、
 * 名字条、头顶栏（军衔/血条/血量）；UITransform / 刚体 / 碰撞圆全烘在 prefab。
 *
 * 主角与远端玩家（OtherPlayerManager）共用这同一份 prefab：都走 `spawnCharacter()`，
 * 区别只是主角 `display.bind(role)` 接完整数据 + 输入，远端只填互见数据。
 *
 * ## 注入
 *
 * Game 场景 `@property(Prefab)` 静态注入（同 NPC/传送点），不 resources.load，缺注入 fail-fast。
 */
export default class RoleParts {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    RoleParts.prefab = prefab;
  }

  /** 实例化一份完整角色：返回根节点与它上面的 RoleDisplay 组件 */
  public static spawnCharacter(): { node: Node; display: RoleDisplay } {
    if (!RoleParts.prefab) {
      throw new Error("[role-parts] BasicRole.prefab 未注入：请确认 Game 场景的 basicRolePrefab 已绑定");
    }
    const node = instantiate(RoleParts.prefab) as Node;
    const display = node.getComponent(RoleDisplay);
    if (!display) throw new Error("[role-parts] BasicRole.prefab 根上缺 RoleDisplay 组件");
    return { node, display };
  }
}

/** Game.ts 注入入口（沿用旧函数名） */
export function setRolePartsPrefab(prefab: Prefab | null): void {
  RoleParts.setPrefab(prefab);
}
