import ItemFxView from "../../components/common/ItemFxView";
import LayerManager from "../LayerManager";
import SoundManager from "../SoundManager";

/**
 * 升级演出（特效 + 音效）的唯一入口
 *
 * 为什么要有这个文件：升级在客户端有**四条**接回来的路径 ——
 * 击杀奖励（`BattleApplier.applyKillReward`）、队友分账（`applyPartyExpGain`）、
 * 升级卷轴单条（`BagService.useLevelScroll`）、自动使用批量（`BagService.useGoodsBatch`）。
 * 四条的演出必须完全一样，判据也只有一条：**服务端说升了才演**，客户端不自己比等级。
 *
 * 这三行曾被分别抄在两条路径上，而卷轴那两条从一开始就没抄（#787 / #1304）—— 表现是
 * 「用升级卷轴升级，等级涨了、属性也变了，就是没有那一道光」，玩家只会以为是客户端卡了。
 * 收敛成一个函数之后，新增升级路径只调它，不再各自拼节点（漏一处就是一次静默的表现缺失）。
 *
 * 两个口径（改之前先看这两条）：
 * - **特效可关**：`ui_effects` 里 `upgrade` 行 `enabled = false` 时 `createUpgradeEffect()`
 *   返回 null，这里连节点都不建（不是建一个透明的），与 #724「没有兜底参数」一致；
 * - **音效与特效同一处触发，但不受那个开关管**（#683）：关特效应是「不演那道光」，
 *   不是「升级没声音了」。要静音走音量设置，别在这里加判断。
 */
export function playLevelUpShow(): void {
  const upgradeEffect = ItemFxView.spawnUpgradeEffect();
  if (upgradeEffect) LayerManager.addToUILayer(upgradeEffect);
  void SoundManager.play("level_up");
}
