import { isValid, Node } from "cc";
import MonsterManager from "./MonsterManager";
import OtherPlayerManager from "./OtherPlayerManager";

/**
 * 「这个目标还活着吗」的唯一出口（#2131）
 *
 * 世界侧的目标有两种：怪物（`MonsterManager` 里的实例，血量是服务端结算下来的权威值）与
 * 远端玩家（`OtherPlayerManager` 的互见视图，血量来自互见帧）。选中状态、脚下光圈、
 * 自动战斗、人物信息面板四处都要判它，以前各写一份「`getMonsterData` 有且 hp > 0」——
 * 那份判据对玩家恒 false（玩家节点没有怪物数据），于是**点中人选中一帧就被清掉**。
 *
 * 收成一处之后，再加目标类型（掉落物、NPC…）只改这份文件，别再四处补「if 玩家」。
 *
 * 判据：
 * - 节点必须有效（引擎 `isValid` 只查 Destroyed，已标记待销毁的当帧仍算有效 ——
 *   调用方不必自己再判，这里也只做到「节点能读」，血量归零由各分支自己表示）；
 * - 有怪物数据 → 看 `hp > 0`（与旧口径一致）；
 * - 没有怪物数据 → 按远端玩家判（`isAliveNode`：有账号归属、没倒下、hp > 0）；
 * - 两者都不是 → false（无效目标，等同「已失效」）。
 */
export function isSelectableTargetAlive(target: Node | null): boolean {
  if (!target || !isValid(target)) return false;
  const monster = MonsterManager.getMonsterData(target);
  if (monster) return monster.hp > 0;
  return OtherPlayerManager.isAliveNode(target);
}
